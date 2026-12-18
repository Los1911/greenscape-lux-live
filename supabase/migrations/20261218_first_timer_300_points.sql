-- GreenScape Rewards: first-timer 300 points without a referral code.
-- Carlos Dec 18, 2026 ("Fix"): landing promises "Start with 300 points"
-- to every new client, but Phase 1 only created the offer row on referral
-- attribution. This migration extends the claim flow so a genuinely new
-- client gets the same one-time 300 points (worth $3 toward the second
-- completed service) with or without a referral code.
--
-- Rules unchanged: one offer per genuinely new client (unique constraint),
-- blocked once a completed paid service already exists before claim,
-- offer becomes eligible after the first qualifying completed paid
-- service, Phase 2 issuance/checkout redemption still later.
-- Rerunnable. No deletes. No sends. No money movement.

CREATE OR REPLACE FUNCTION public.gsl_refresh_first_timer_offer(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_offer public.referral_offers%ROWTYPE;
  v_completed_count integer;
BEGIN
  SELECT * INTO v_offer
  FROM public.referral_offers
  WHERE user_id = p_user_id
    AND offer_type = 'second_service_3_off'
  FOR UPDATE;
  IF NOT FOUND OR v_offer.status IN ('redeemed', 'expired', 'reversed') THEN
    RETURN;
  END IF;

  v_completed_count := public.gsl_referral_completed_paid_count(
    p_user_id, v_offer.created_at
  );

  UPDATE public.referral_offers
  SET status = CASE WHEN v_completed_count >= 1 THEN 'eligible' ELSE 'locked' END,
      unlocked_at = CASE
        WHEN v_completed_count >= 1 THEN coalesce(unlocked_at, now())
        ELSE unlocked_at
      END,
      updated_at = now()
  WHERE id = v_offer.id;
END $$;
REVOKE ALL ON FUNCTION public.gsl_refresh_first_timer_offer(uuid)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.gsl_claim_first_timer_offer()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing public.referral_offers%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT * INTO v_existing
  FROM public.referral_offers
  WHERE user_id = v_user_id
    AND offer_type = 'second_service_3_off';
  IF FOUND THEN
    PERFORM public.gsl_refresh_first_timer_offer(v_user_id);
    SELECT * INTO v_existing
    FROM public.referral_offers
    WHERE user_id = v_user_id
      AND offer_type = 'second_service_3_off';
    RETURN jsonb_build_object(
      'status', 'already_claimed',
      'offer_status', v_existing.status,
      'points', 300,
      'amount_cents', v_existing.amount_cents
    );
  END IF;

  IF public.gsl_referral_is_admin() THEN
    RETURN jsonb_build_object('status', 'not_eligible_admin');
  END IF;

  -- One reward per genuinely new client: no retroactive claim after a
  -- completed paid service. The app claims automatically at signup/login,
  -- before the first service, so first-timers are covered.
  IF public.gsl_referral_completed_paid_count(v_user_id, NULL) > 0 THEN
    RETURN jsonb_build_object('status', 'existing_client_blocked');
  END IF;

  INSERT INTO public.referral_offers (user_id, referred_user_id)
  VALUES (v_user_id, v_user_id)
  ON CONFLICT (referred_user_id, offer_type) DO NOTHING;

  RETURN jsonb_build_object(
    'status', 'claimed',
    'offer_status', 'locked',
    'points', 300,
    'amount_cents', 300
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_claim_first_timer_offer() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_claim_first_timer_offer() TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_my_referral_rewards()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_code text;
  v_referred uuid;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  v_code := public.gsl_ensure_referral_code();

  -- First-timer 300 points: every genuinely new client gets the offer,
  -- referred or not. Idempotent; existing clients with a completed paid
  -- service are blocked inside the claim function.
  PERFORM public.gsl_claim_first_timer_offer();
  PERFORM public.gsl_refresh_first_timer_offer(v_user_id);

  FOR v_referred IN
    SELECT referred_user_id FROM public.referral_attributions
    WHERE referrer_user_id = v_user_id OR referred_user_id = v_user_id
  LOOP
    PERFORM public.gsl_refresh_referral_attribution(v_referred);
  END LOOP;

  RETURN jsonb_build_object(
    'referral_code', v_code,
    'referral_link_path', '/portal-login?mode=signup&ref=' || v_code,
    'points_balance', coalesce((
      SELECT sum(points_delta) FROM public.referral_ledger WHERE user_id = v_user_id
    ), 0),
    'credit_balance_cents', coalesce((
      SELECT sum(credit_cents_delta) FROM public.referral_ledger WHERE user_id = v_user_id
    ), 0),
    'next_expiration_at', (
      SELECT min(expires_at) FROM public.referral_ledger
      WHERE user_id = v_user_id AND credit_cents_delta > 0 AND expires_at > now()
    ),
    'friends', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'first_name', coalesce(
          nullif(p.first_name, ''),
          nullif(split_part(coalesce(p.full_name, ''), ' ', 1), ''),
          'Friend'
        ),
        'status', a.status,
        'qualifying_spend_cents', a.qualifying_spend_cents,
        'remaining_cents', greatest(0, 10000 - a.qualifying_spend_cents),
        'progress_percent', least(100, round(a.qualifying_spend_cents * 100.0 / 10000)::integer),
        'created_at', a.created_at,
        'qualified_at', a.qualified_at,
        'rewarded_at', a.rewarded_at
      ) ORDER BY a.created_at DESC)
      FROM public.referral_attributions a
      LEFT JOIN public.profiles p ON p.id = a.referred_user_id
      WHERE a.referrer_user_id = v_user_id
    ), '[]'::jsonb),
    'ledger', coalesce((
      SELECT jsonb_agg(row_to_json(l)::jsonb ORDER BY l.created_at DESC)
      FROM (
        SELECT id, entry_type, points_delta, credit_cents_delta, expires_at,
               related_job_id, metadata, created_at
        FROM public.referral_ledger
        WHERE user_id = v_user_id
        ORDER BY created_at DESC
        LIMIT 50
      ) l
    ), '[]'::jsonb),
    'offers', coalesce((
      SELECT jsonb_agg(row_to_json(o)::jsonb ORDER BY o.created_at DESC)
      FROM (
        SELECT id, offer_type, amount_cents, status, unlocked_at,
               redeemed_at, expires_at, created_at
        FROM public.referral_offers
        WHERE user_id = v_user_id
        ORDER BY created_at DESC
      ) o
    ), '[]'::jsonb),
    'terms', jsonb_build_object(
      'referrerPoints', 500,
      'referrerCreditCents', 500,
      'qualifyingSpendCents', 10000,
      'newClientPoints', 300,
      'newClientSecondServiceCents', 300,
      'redemptionCapPercent', 10,
      'creditExpiryMonths', 12
    )
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_my_referral_rewards() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_my_referral_rewards() TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_admin_referral_overview()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_referred uuid;
  v_total integer;
  v_qualified integer;
  v_rewarded integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_referral_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  FOR v_referred IN SELECT referred_user_id FROM public.referral_attributions LOOP
    PERFORM public.gsl_refresh_referral_attribution(v_referred);
  END LOOP;

  FOR v_referred IN SELECT DISTINCT user_id FROM public.referral_offers LOOP
    PERFORM public.gsl_refresh_first_timer_offer(v_referred);
  END LOOP;

  SELECT count(*)::integer,
         count(*) FILTER (WHERE status = 'qualified')::integer,
         count(*) FILTER (WHERE status = 'rewarded')::integer
  INTO v_total, v_qualified, v_rewarded
  FROM public.referral_attributions;

  RETURN jsonb_build_object(
    'total_referrals', v_total,
    'first_timer_offers', (SELECT count(*) FROM public.referral_offers),
    'first_timer_eligible', (SELECT count(*) FROM public.referral_offers WHERE status = 'eligible'),
    'pending_referrals', (SELECT count(*) FROM public.referral_attributions WHERE status = 'pending'),
    'qualified_referrals', v_qualified,
    'rewarded_referrals', v_rewarded,
    'rejected_referrals', (SELECT count(*) FROM public.referral_attributions WHERE status IN ('rejected','reversed')),
    'conversion_rate_percent', CASE WHEN v_total = 0 THEN 0
      ELSE round((v_qualified + v_rewarded) * 100.0 / v_total)::integer END,
    'credits_issued_cents', coalesce((SELECT sum(credit_cents_delta) FROM public.referral_ledger
      WHERE entry_type = 'referrer_credit_issued' AND credit_cents_delta > 0), 0),
    'credits_redeemed_cents', coalesce((SELECT sum(abs(credit_cents_delta)) FROM public.referral_ledger
      WHERE entry_type = 'credit_redeemed'), 0),
    'credits_expired_cents', coalesce((SELECT sum(abs(credit_cents_delta)) FROM public.referral_ledger
      WHERE entry_type = 'credit_expired'), 0),
    'credits_reversed_cents', coalesce((SELECT sum(abs(credit_cents_delta)) FROM public.referral_ledger
      WHERE entry_type = 'credit_reversed'), 0),
    'outstanding_liability_cents', coalesce((SELECT sum(credit_cents_delta) FROM public.referral_ledger), 0),
    'points_outstanding', coalesce((SELECT sum(points_delta) FROM public.referral_ledger), 0),
    'pending_threshold', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'referrer_name', coalesce(nullif(rp.full_name,''), nullif(rp.first_name,''), 'Client'),
        'referred_name', coalesce(nullif(dp.full_name,''), nullif(dp.first_name,''), 'Client'),
        'qualifying_spend_cents', a.qualifying_spend_cents,
        'remaining_cents', greatest(0, 10000 - a.qualifying_spend_cents),
        'created_at', a.created_at
      ) ORDER BY a.qualifying_spend_cents DESC, a.created_at ASC)
      FROM (
        SELECT * FROM public.referral_attributions
        WHERE status = 'pending'
        ORDER BY qualifying_spend_cents DESC, created_at ASC
        LIMIT 25
      ) a
      LEFT JOIN public.profiles rp ON rp.id = a.referrer_user_id
      LEFT JOIN public.profiles dp ON dp.id = a.referred_user_id
    ), '[]'::jsonb),
    'top_referrers', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'referrer_name', coalesce(nullif(p.full_name,''), nullif(p.first_name,''), 'Client'),
        'referrals', t.referrals,
        'rewarded', t.rewarded,
        'credit_issued_cents', t.credit_issued_cents
      ) ORDER BY t.rewarded DESC, t.referrals DESC)
      FROM (
        SELECT a.referrer_user_id,
               count(*)::integer AS referrals,
               count(*) FILTER (WHERE a.status = 'rewarded')::integer AS rewarded,
               coalesce((
                 SELECT sum(l.credit_cents_delta) FROM public.referral_ledger l
                 WHERE l.user_id = a.referrer_user_id
                   AND l.entry_type = 'referrer_credit_issued'
                   AND l.credit_cents_delta > 0
               ), 0)::integer AS credit_issued_cents
        FROM public.referral_attributions a
        GROUP BY a.referrer_user_id
        ORDER BY rewarded DESC, referrals DESC
        LIMIT 10
      ) t
      LEFT JOIN public.profiles p ON p.id = t.referrer_user_id
    ), '[]'::jsonb),
    'recent_ledger', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id,
        'user_name', coalesce(nullif(p.full_name,''), nullif(p.first_name,''), 'Client'),
        'entry_type', l.entry_type,
        'points_delta', l.points_delta,
        'credit_cents_delta', l.credit_cents_delta,
        'expires_at', l.expires_at,
        'related_job_id', l.related_job_id,
        'metadata', l.metadata,
        'created_at', l.created_at
      ) ORDER BY l.created_at DESC)
      FROM (
        SELECT * FROM public.referral_ledger ORDER BY created_at DESC LIMIT 50
      ) l
      LEFT JOIN public.profiles p ON p.id = l.user_id
    ), '[]'::jsonb),
    'terms', jsonb_build_object(
      'referrerPoints', 500,
      'referrerCreditCents', 500,
      'qualifyingSpendCents', 10000,
      'newClientPoints', 300,
      'newClientSecondServiceCents', 300,
      'redemptionCapPercent', 10,
      'creditExpiryMonths', 12
    )
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_referral_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_referral_overview() TO authenticated;
