-- GreenScape Rewards Phase 2 (approved Jan 2, 2027).
-- Issuance on qualification plus checkout redemption.
-- Approved terms (Dec 15, 2026, unchanged):
--   Referrer: 500 points = 500 cents after the referred client reaches
--             10000 cents in completed, paid, cleared net charges.
--   New client: 300 cents toward the second service.
--   Redemption cap: 10 percent of the job price.
--   Expiry: 12 months after issuance.
--   Founding import clients generate no referral rewards for anyone.
-- Additive and rerunnable. No deletes. No money movement in this file.

ALTER TABLE public.referral_offers
  ADD COLUMN IF NOT EXISTS issued_at timestamptz;

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS referral_credit_applied_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS referral_credit_applied_at timestamptz,
  ADD COLUMN IF NOT EXISTS referral_credit_ledger_id uuid REFERENCES public.referral_ledger(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS referral_credit_client_due_cents integer;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_referral_credit_applied_nonnegative') THEN
    ALTER TABLE public.jobs ADD CONSTRAINT jobs_referral_credit_applied_nonnegative CHECK (
      referral_credit_applied_cents >= 0
      AND coalesce(referral_credit_client_due_cents, 0) >= 0
    ) NOT VALID;
  END IF;
END $$;

-- Availability, lot by lot. Positive lots are consumed earliest first by
-- every negative delta. A lot counts only while unexpired, so expired
-- credit can never be redeemed even before the expiry sweep runs.
CREATE OR REPLACE FUNCTION public.gsl_referral_available_credit_cents(p_user_id uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH spends AS (
    SELECT coalesce(sum(-credit_cents_delta), 0)::bigint AS total_spent
    FROM public.referral_ledger
    WHERE user_id = p_user_id AND credit_cents_delta < 0
  ),
  lots AS (
    SELECT credit_cents_delta AS amt,
           expires_at,
           sum(credit_cents_delta) OVER (ORDER BY created_at, id) AS cum
    FROM public.referral_ledger
    WHERE user_id = p_user_id AND credit_cents_delta > 0
  )
  SELECT coalesce(sum(
    CASE WHEN expires_at IS NULL OR expires_at > now()
      THEN greatest(0, least(amt, cum - (SELECT total_spent FROM spends)))
      ELSE 0 END
  ), 0)::integer
  FROM lots;
$$;
REVOKE ALL ON FUNCTION public.gsl_referral_available_credit_cents(uuid)
  FROM PUBLIC, anon, authenticated;

-- Expiry sweep. Writes one credit_expired row per expired lot for its
-- unspent remainder. Idempotent by key, so reruns write nothing twice.
-- The availability function above is the redemption gate; this sweep is
-- bookkeeping so ledger sums reflect expiry as well.
CREATE OR REPLACE FUNCTION public.gsl_expire_referral_credits()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_written integer := 0;
  r record;
  v_id uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_referral_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  FOR r IN
    WITH spends AS (
      SELECT user_id,
             coalesce(sum(-credit_cents_delta), 0)::bigint AS total_spent_cents,
             coalesce(sum(-points_delta), 0)::bigint AS total_spent_points
      FROM public.referral_ledger
      WHERE credit_cents_delta < 0 OR points_delta < 0
      GROUP BY user_id
    ),
    lots AS (
      SELECT l.id, l.user_id, l.referred_user_id,
             l.credit_cents_delta AS amt_cents,
             l.points_delta AS amt_points,
             sum(l.credit_cents_delta) OVER w AS cum_cents,
             sum(l.points_delta) OVER w AS cum_points,
             coalesce(s.total_spent_cents, 0) AS spent_cents,
             coalesce(s.total_spent_points, 0) AS spent_points
      FROM public.referral_ledger l
      LEFT JOIN spends s ON s.user_id = l.user_id
      WHERE l.credit_cents_delta > 0
        AND l.expires_at IS NOT NULL AND l.expires_at <= now()
      WINDOW w AS (PARTITION BY l.user_id ORDER BY l.created_at, l.id)
    )
    SELECT *,
           greatest(0, least(amt_cents, cum_cents - spent_cents))::integer AS remaining_cents,
           greatest(0, least(amt_points, cum_points - spent_points))::integer AS remaining_points
    FROM lots
  LOOP
    IF r.remaining_cents <= 0 THEN CONTINUE; END IF;
    INSERT INTO public.referral_ledger (
      user_id, referred_user_id, entry_type, points_delta, credit_cents_delta,
      idempotency_key, metadata
    ) VALUES (
      r.user_id, r.referred_user_id, 'credit_expired',
      -r.remaining_points, -r.remaining_cents,
      'credit_expire:' || r.id::text,
      jsonb_build_object('source_ledger_id', r.id, 'reason', 'expired_unspent')
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NOT NULL THEN v_written := v_written + 1; END IF;
  END LOOP;
  RETURN v_written;
END $$;
REVOKE ALL ON FUNCTION public.gsl_expire_referral_credits() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_expire_referral_credits() TO authenticated;

-- Refresh, Phase 2. The Phase 1 body is preserved; issuance is added at
-- the qualification step. One issuance per qualified attribution, ever,
-- enforced by the unique idempotency key on the ledger.
CREATE OR REPLACE FUNCTION public.gsl_refresh_referral_attribution(p_referred_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_attribution public.referral_attributions%ROWTYPE;
  v_spend integer;
  v_completed_count integer;
  v_source text;
  v_ledger_id uuid;
BEGIN
  SELECT * INTO v_attribution
  FROM public.referral_attributions
  WHERE referred_user_id = p_referred_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_attribution.status IN ('rejected', 'reversed', 'rewarded') THEN
    RETURN;
  END IF;

  v_spend := public.gsl_referral_qualifying_spend_cents(
    p_referred_user_id, v_attribution.created_at
  );
  v_completed_count := public.gsl_referral_completed_paid_count(
    p_referred_user_id, v_attribution.created_at
  );

  UPDATE public.referral_attributions
  SET qualifying_spend_cents = v_spend,
      status = CASE WHEN v_spend >= 10000 THEN 'qualified' ELSE 'pending' END,
      qualified_at = CASE
        WHEN v_spend >= 10000 THEN coalesce(qualified_at, now())
        ELSE NULL
      END,
      updated_at = now()
  WHERE referred_user_id = p_referred_user_id;

  UPDATE public.referral_offers
  SET status = CASE
        WHEN status IN ('redeemed', 'expired', 'reversed') THEN status
        WHEN v_completed_count >= 1 THEN 'eligible'
        ELSE 'locked'
      END,
      updated_at = now()
  WHERE referred_user_id = p_referred_user_id
    AND offer_type = 'second_service_3_off';

  IF v_spend >= 10000 THEN
    IF to_regclass('public.client_source_decisions') IS NOT NULL THEN
      SELECT source INTO v_source
      FROM public.client_source_decisions
      WHERE client_user_id = p_referred_user_id;
    END IF;

    IF coalesce(v_source, '') <> 'import' THEN
      INSERT INTO public.referral_ledger (
        user_id, referred_user_id, entry_type, points_delta,
        credit_cents_delta, expires_at, idempotency_key, metadata
      ) VALUES (
        v_attribution.referrer_user_id, p_referred_user_id,
        'referrer_credit_issued', 500, 500,
        now() + interval '12 months',
        'referrer_credit:' || p_referred_user_id::text,
        jsonb_build_object(
          'qualifying_spend_cents', v_spend,
          'threshold_cents', 10000,
          'phase', 2
        )
      )
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING id INTO v_ledger_id;

      UPDATE public.referral_attributions
      SET rewarded_at = coalesce(rewarded_at, now()), updated_at = now()
      WHERE referred_user_id = p_referred_user_id;

      UPDATE public.referral_offers
      SET issued_at = coalesce(issued_at, now()), updated_at = now()
      WHERE referred_user_id = p_referred_user_id
        AND offer_type = 'second_service_3_off';
    END IF;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.gsl_refresh_referral_attribution(uuid)
  FROM PUBLIC, anon, authenticated;

-- Redemption at checkout or admin pricing. Applies available, unexpired
-- credit up to 10 percent of the job price. The applied amount is a
-- visible line on the job pricing record and reduces what the client
-- pays. payout_amount is never written here, so the operator payout
-- base stays on the full price and the platform absorbs the credit.
CREATE OR REPLACE FUNCTION public.gsl_redeem_referral_credit(
  p_job_id uuid,
  p_requested_cents integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_job public.jobs%ROWTYPE;
  v_client uuid;
  v_price_cents integer;
  v_cap integer;
  v_available integer;
  v_requested integer;
  v_applied integer;
  v_ledger_id uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Job not found'; END IF;

  v_client := coalesce(v_job.client_user_id, v_job.user_id);
  IF v_client IS NULL THEN RAISE EXCEPTION 'Job has no client'; END IF;
  IF v_uid <> v_client AND NOT public.gsl_referral_is_admin() THEN
    RAISE EXCEPTION 'Only the job client or an admin can redeem credit on this job';
  END IF;

  IF coalesce(v_job.referral_credit_applied_cents, 0) > 0 THEN
    RETURN jsonb_build_object(
      'status', 'already_redeemed',
      'applied_cents', v_job.referral_credit_applied_cents,
      'ledger_id', v_job.referral_credit_ledger_id,
      'client_due_cents', v_job.referral_credit_client_due_cents
    );
  END IF;

  v_price_cents := round(coalesce(v_job.price, 0) * 100)::integer;
  IF v_price_cents <= 0 THEN
    RETURN jsonb_build_object('status', 'no_price', 'applied_cents', 0);
  END IF;
  IF p_requested_cents IS NOT NULL AND p_requested_cents < 0 THEN
    RAISE EXCEPTION 'Requested amount cannot be negative';
  END IF;

  v_cap := floor(v_price_cents * 10 / 100)::integer;
  v_available := public.gsl_referral_available_credit_cents(v_client);
  v_requested := coalesce(p_requested_cents, v_available);
  v_applied := least(v_requested, v_available, v_cap);

  IF v_applied <= 0 THEN
    RETURN jsonb_build_object(
      'status', 'no_available_credit',
      'applied_cents', 0,
      'cap_cents', v_cap,
      'available_cents', v_available,
      'client_due_cents', v_price_cents
    );
  END IF;

  INSERT INTO public.referral_ledger (
    user_id, entry_type, points_delta, credit_cents_delta,
    related_job_id, idempotency_key, metadata
  ) VALUES (
    v_client, 'credit_redeemed', -v_applied, -v_applied,
    p_job_id,
    'credit_redeem:' || p_job_id::text,
    jsonb_build_object(
      'job_price_cents', v_price_cents,
      'cap_cents', v_cap,
      'requested_cents', v_requested,
      'capped', v_requested > v_cap,
      'operator_payout_base_cents', round(coalesce(v_job.payout_amount, 0) * 100)::integer,
      'operator_payout_base_unchanged', true,
      'phase', 2
    )
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_ledger_id;

  IF v_ledger_id IS NULL THEN
    SELECT id INTO v_ledger_id FROM public.referral_ledger
    WHERE idempotency_key = 'credit_redeem:' || p_job_id::text;
    RETURN jsonb_build_object(
      'status', 'already_redeemed',
      'applied_cents', v_applied,
      'ledger_id', v_ledger_id
    );
  END IF;

  UPDATE public.jobs
  SET referral_credit_applied_cents = v_applied,
      referral_credit_applied_at = now(),
      referral_credit_ledger_id = v_ledger_id,
      referral_credit_client_due_cents = v_price_cents - v_applied
  WHERE id = p_job_id;

  RETURN jsonb_build_object(
    'status', 'redeemed',
    'applied_cents', v_applied,
    'cap_cents', v_cap,
    'available_cents', v_available,
    'client_due_cents', v_price_cents - v_applied,
    'payout_amount_cents', round(coalesce(v_job.payout_amount, 0) * 100)::integer,
    'ledger_id', v_ledger_id
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_redeem_referral_credit(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_redeem_referral_credit(uuid, integer) TO authenticated;
