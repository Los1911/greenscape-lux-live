-- GreenScape Rewards V1, Phase 1 (approved Dec 15, 2026).
-- Tracking and visibility only: stable codes, signup attribution,
-- qualifying-spend progress, ledger, client Rewards tab, admin overview.
-- Phase 2 will add credit issuance on cleared funds and checkout redemption.
--
-- Approved terms:
--   Referrer: 500 points = $5 service credit after referred client reaches
--             $100 in completed, paid, cleared net service charges.
--   New client: $3 off second completed service after first is paid.
--   Redemption cap: 10% of a service pre-tax charge, no stacking.
--   Expiry: 12 months after issue. No cash, transfer, or refund to card.
--   Excluded: tax, tips, materials, pass-through costs, vendor payout
--             amounts, canceled/refunded/test/fraudulent work.
--
-- Rerunnable. No deletes. No sends. No money movement.

-- Optional explicit charge split on jobs. Existing jobs use price as the
-- service charge; when these fields are populated they are excluded from
-- qualifying spend. referral_net_service_charge_cents, when set by admin or
-- a future pricing flow, is already net and is used as-is.
ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS referral_net_service_charge_cents integer,
  ADD COLUMN IF NOT EXISTS referral_tax_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS referral_tip_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS referral_materials_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS referral_pass_through_cents integer NOT NULL DEFAULT 0;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_referral_charge_split_nonnegative') THEN
    ALTER TABLE public.jobs ADD CONSTRAINT jobs_referral_charge_split_nonnegative CHECK (
      coalesce(referral_net_service_charge_cents, 0) >= 0
      AND referral_tax_cents >= 0
      AND referral_tip_cents >= 0
      AND referral_materials_cents >= 0
      AND referral_pass_through_cents >= 0
    ) NOT VALID;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.referral_codes (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT referral_codes_code_format CHECK (code ~ '^[A-Z0-9-]{4,32}$')
);

CREATE TABLE IF NOT EXISTS public.referral_attributions (
  referred_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  referrer_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  referral_code text NOT NULL,
  source text NOT NULL DEFAULT 'signup_link',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'qualified', 'rewarded', 'rejected', 'reversed')),
  qualifying_spend_cents integer NOT NULL DEFAULT 0 CHECK (qualifying_spend_cents >= 0),
  qualified_at timestamptz,
  rewarded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT referral_attributions_no_self CHECK (referrer_user_id <> referred_user_id)
);
CREATE INDEX IF NOT EXISTS referral_attributions_referrer_idx
  ON public.referral_attributions(referrer_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS referral_attributions_status_idx
  ON public.referral_attributions(status, qualifying_spend_cents DESC);

CREATE TABLE IF NOT EXISTS public.referral_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  referred_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  entry_type text NOT NULL CHECK (entry_type IN (
    'referrer_credit_issued',
    'credit_redeemed',
    'credit_expired',
    'credit_reversed',
    'manual_adjustment'
  )),
  points_delta integer NOT NULL DEFAULT 0,
  credit_cents_delta integer NOT NULL DEFAULT 0,
  expires_at timestamptz,
  related_job_id uuid REFERENCES public.jobs(id) ON DELETE SET NULL,
  idempotency_key text UNIQUE,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS referral_ledger_user_idx
  ON public.referral_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS referral_ledger_expiry_idx
  ON public.referral_ledger(expires_at)
  WHERE expires_at IS NOT NULL AND credit_cents_delta > 0;

CREATE TABLE IF NOT EXISTS public.referral_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  referred_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  offer_type text NOT NULL DEFAULT 'second_service_3_off'
    CHECK (offer_type = 'second_service_3_off'),
  amount_cents integer NOT NULL DEFAULT 300 CHECK (amount_cents = 300),
  status text NOT NULL DEFAULT 'locked'
    CHECK (status IN ('locked', 'eligible', 'unlocked', 'redeemed', 'expired', 'reversed')),
  unlocked_at timestamptz,
  redeemed_at timestamptz,
  redeemed_job_id uuid REFERENCES public.jobs(id) ON DELETE SET NULL,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (referred_user_id, offer_type)
);
CREATE INDEX IF NOT EXISTS referral_offers_user_idx
  ON public.referral_offers(user_id, status, created_at DESC);

-- Referral-specific admin check; do not replace the deployed gsl_is_admin.
CREATE OR REPLACE FUNCTION public.gsl_referral_is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.role = 'admin'
  )
  OR lower(coalesce(auth.jwt() ->> 'email', '')) IN (
    'cmatthews@greenscapelux.com',
    'admin.1@greenscapelux.com'
  );
$$;

ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_offers ENABLE ROW LEVEL SECURITY;

DO $$ DECLARE r record; BEGIN
  FOR r IN
    SELECT policyname, tablename FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('referral_codes','referral_attributions','referral_ledger','referral_offers')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.policyname, r.tablename);
  END LOOP;
END $$;

CREATE POLICY referral_codes_select_own_or_admin ON public.referral_codes
  FOR SELECT USING (user_id = auth.uid() OR public.gsl_referral_is_admin());
CREATE POLICY referral_attributions_select_participant_or_admin ON public.referral_attributions
  FOR SELECT USING (
    referrer_user_id = auth.uid()
    OR referred_user_id = auth.uid()
    OR public.gsl_referral_is_admin()
  );
CREATE POLICY referral_ledger_select_own_or_admin ON public.referral_ledger
  FOR SELECT USING (user_id = auth.uid() OR public.gsl_referral_is_admin());
CREATE POLICY referral_offers_select_own_or_admin ON public.referral_offers
  FOR SELECT USING (user_id = auth.uid() OR public.gsl_referral_is_admin());

REVOKE ALL ON public.referral_codes, public.referral_attributions,
  public.referral_ledger, public.referral_offers FROM PUBLIC, anon;
GRANT SELECT ON public.referral_codes, public.referral_attributions,
  public.referral_ledger, public.referral_offers TO authenticated;

-- Qualifying spend: completed + paid + non-test jobs owned by the referred
-- client. Net service charge excludes tax/tips/materials/pass-through.
-- Vendor payout_amount is never counted.
CREATE OR REPLACE FUNCTION public.gsl_referral_qualifying_spend_cents(
  p_user_id uuid,
  p_since timestamptz DEFAULT NULL
)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(greatest(0,
    CASE
      WHEN j.referral_net_service_charge_cents IS NOT NULL
        THEN j.referral_net_service_charge_cents
      ELSE round(coalesce(j.price, 0) * 100)::integer
        - coalesce(j.referral_tax_cents, 0)
        - coalesce(j.referral_tip_cents, 0)
        - coalesce(j.referral_materials_cents, 0)
        - coalesce(j.referral_pass_through_cents, 0)
    END
  )), 0)::integer
  FROM public.jobs j
  LEFT JOIN auth.users u ON u.id = p_user_id
  WHERE j.status = 'completed'
    AND j.payment_status = 'paid'
    AND coalesce(j.is_test_data, false) = false
    AND (
      j.client_user_id = p_user_id
      OR j.user_id = p_user_id
      OR (
        u.email IS NOT NULL
        AND lower(coalesce(j.client_email, '')) = lower(u.email)
      )
    )
    AND (
      p_since IS NULL
      OR coalesce(j.completed_at, j.created_at) >= p_since
    );
$$;

CREATE OR REPLACE FUNCTION public.gsl_referral_completed_paid_count(
  p_user_id uuid,
  p_since timestamptz DEFAULT NULL
)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT count(*)::integer
  FROM public.jobs j
  LEFT JOIN auth.users u ON u.id = p_user_id
  WHERE j.status = 'completed'
    AND j.payment_status = 'paid'
    AND coalesce(j.is_test_data, false) = false
    AND (
      j.client_user_id = p_user_id
      OR j.user_id = p_user_id
      OR (
        u.email IS NOT NULL
        AND lower(coalesce(j.client_email, '')) = lower(u.email)
      )
    )
    AND (
      p_since IS NULL
      OR coalesce(j.completed_at, j.created_at) >= p_since
    );
$$;

REVOKE ALL ON FUNCTION public.gsl_referral_qualifying_spend_cents(uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gsl_referral_completed_paid_count(uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;

-- Refresh progress without issuing credit. Issuance waits for Phase 2
-- cleared-funds verification; a refund below $100 before issue therefore
-- naturally returns a qualified referral to pending.
CREATE OR REPLACE FUNCTION public.gsl_refresh_referral_attribution(p_referred_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_attribution public.referral_attributions%ROWTYPE;
  v_spend integer;
  v_completed_count integer;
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
END $$;
REVOKE ALL ON FUNCTION public.gsl_refresh_referral_attribution(uuid)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.gsl_ensure_referral_code()
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_code text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_i integer;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT code INTO v_code FROM public.referral_codes WHERE user_id = v_user_id;
  IF v_code IS NOT NULL THEN RETURN v_code; END IF;

  LOOP
    v_code := 'GSL-';
    FOR v_i IN 1..8 LOOP
      v_code := v_code || substr(
        v_alphabet,
        1 + floor(random() * length(v_alphabet))::integer,
        1
      );
    END LOOP;
    BEGIN
      INSERT INTO public.referral_codes (user_id, code) VALUES (v_user_id, v_code);
      RETURN v_code;
    EXCEPTION WHEN unique_violation THEN
      SELECT code INTO v_code FROM public.referral_codes WHERE user_id = v_user_id;
      IF v_code IS NOT NULL THEN RETURN v_code; END IF;
      -- Code collision for another user; generate another.
    END;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.gsl_ensure_referral_code() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_ensure_referral_code() TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_claim_referral_attribution(p_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_code text := upper(trim(coalesce(p_code, '')));
  v_referrer uuid;
  v_existing public.referral_attributions%ROWTYPE;
  v_user_email text;
  v_referrer_email text;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF v_code !~ '^[A-Z0-9-]{4,32}$' THEN
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;

  SELECT * INTO v_existing
  FROM public.referral_attributions
  WHERE referred_user_id = v_user_id;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'already_attributed',
      'referral_status', v_existing.status,
      'qualifying_spend_cents', v_existing.qualifying_spend_cents
    );
  END IF;

  SELECT user_id INTO v_referrer
  FROM public.referral_codes
  WHERE code = v_code AND is_active = true;
  IF v_referrer IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;

  SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id;
  SELECT email INTO v_referrer_email FROM auth.users WHERE id = v_referrer;
  IF v_referrer = v_user_id
     OR lower(coalesce(v_user_email, '')) = lower(coalesce(v_referrer_email, '')) THEN
    RETURN jsonb_build_object('status', 'self_referral_blocked');
  END IF;

  -- One reward per genuinely new client: a client who already completed and
  -- paid for service before attribution cannot be claimed retroactively.
  IF public.gsl_referral_completed_paid_count(v_user_id, NULL) > 0 THEN
    RETURN jsonb_build_object('status', 'existing_client_blocked');
  END IF;

  INSERT INTO public.referral_attributions (
    referred_user_id, referrer_user_id, referral_code, source
  ) VALUES (
    v_user_id, v_referrer, v_code, 'signup_link'
  )
  ON CONFLICT (referred_user_id) DO NOTHING;

  INSERT INTO public.referral_offers (user_id, referred_user_id)
  VALUES (v_user_id, v_user_id)
  ON CONFLICT (referred_user_id, offer_type) DO NOTHING;

  RETURN jsonb_build_object('status', 'attributed', 'referral_status', 'pending');
END $$;
REVOKE ALL ON FUNCTION public.gsl_claim_referral_attribution(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_claim_referral_attribution(text) TO authenticated;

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

  SELECT count(*)::integer,
         count(*) FILTER (WHERE status = 'qualified')::integer,
         count(*) FILTER (WHERE status = 'rewarded')::integer
  INTO v_total, v_qualified, v_rewarded
  FROM public.referral_attributions;

  RETURN jsonb_build_object(
    'total_referrals', v_total,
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
      'newClientSecondServiceCents', 300,
      'redemptionCapPercent', 10,
      'creditExpiryMonths', 12
    )
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_referral_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_referral_overview() TO authenticated;

-- Admin manual adjustment with audit metadata. Positive credit expires in
-- 12 months unless an explicit expiry is supplied. No cash value.
CREATE OR REPLACE FUNCTION public.gsl_admin_adjust_referral_ledger(
  p_user_id uuid,
  p_points_delta integer,
  p_credit_cents_delta integer,
  p_reason text,
  p_expires_at timestamptz DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_referral_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF coalesce(trim(p_reason), '') = '' THEN RAISE EXCEPTION 'Reason required'; END IF;

  INSERT INTO public.referral_ledger (
    user_id, entry_type, points_delta, credit_cents_delta, expires_at,
    idempotency_key, metadata, created_by
  ) VALUES (
    p_user_id, 'manual_adjustment', coalesce(p_points_delta,0),
    coalesce(p_credit_cents_delta,0),
    CASE WHEN coalesce(p_credit_cents_delta,0) > 0
      THEN coalesce(p_expires_at, now() + interval '12 months')
      ELSE p_expires_at END,
    p_idempotency_key,
    jsonb_build_object('reason', p_reason, 'cash_value', false, 'transferable', false),
    auth.uid()
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('id', v_id, 'created', v_id IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_adjust_referral_ledger(uuid, integer, integer, text, timestamptz, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_adjust_referral_ledger(uuid, integer, integer, text, timestamptz, text)
  TO authenticated;
