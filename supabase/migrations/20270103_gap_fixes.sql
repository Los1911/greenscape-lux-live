-- GreenScape Lux gap fixes for the Jan 2, 2027 disruption simulation.
-- Local and staged only. Nothing in this file moves money. Every money
-- outcome is recorded as pending_carlos for a human decision in Stripe.
-- Additive and rerunnable. Runs after Phase 2 and after the capacity gate
-- migration when that gate lands, because it replaces gsl_offer_job and
-- gsl_dispatch_blockers with versions that carry their checks forward
-- and add the daily capacity check. It does not edit either earlier file.

-- 1. Schema additions.
ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS locked_price_cents integer,
  ADD COLUMN IF NOT EXISTS price_locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS paid_amount_cents integer,
  ADD COLUMN IF NOT EXISTS refunded_amount_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payout_ratio numeric,
  ADD COLUMN IF NOT EXISTS referral_credit_restored_at timestamptz,
  ADD COLUMN IF NOT EXISTS referral_credit_restored_ledger_id uuid,
  ADD COLUMN IF NOT EXISTS weather_event_id uuid,
  ADD COLUMN IF NOT EXISTS cancellation_timing text;

ALTER TABLE public.landscapers
  ADD COLUMN IF NOT EXISTS daily_capacity integer;

DO $$ BEGIN
  IF to_regclass('public.job_exceptions') IS NOT NULL THEN
    ALTER TABLE public.job_exceptions
      ADD COLUMN IF NOT EXISTS weather_event_id uuid;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.job_price_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('supplemental_charge', 'credit_adjustment')),
  amount_cents integer NOT NULL,
  old_price_cents integer NOT NULL,
  new_price_cents integer NOT NULL,
  reason text NOT NULL CHECK (char_length(trim(reason)) >= 3),
  payment_status text NOT NULL DEFAULT 'pending_carlos'
    CHECK (payment_status IN ('pending_carlos', 'paid', 'recorded')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.job_cancellation_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL UNIQUE REFERENCES public.jobs(id) ON DELETE CASCADE,
  client_user_id uuid,
  timing_bucket text NOT NULL CHECK (timing_bucket IN ('over_48h', 'inside_48h')),
  paid_amount_cents integer NOT NULL DEFAULT 0,
  refund_due_cents integer NOT NULL DEFAULT 0,
  retention_cents integer NOT NULL DEFAULT 0,
  materials_cents integer NOT NULL DEFAULT 0,
  outcome_status text NOT NULL DEFAULT 'pending_carlos',
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.referral_credit_debts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id uuid NOT NULL,
  referred_user_id uuid NOT NULL UNIQUE,
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  settled_cents integer NOT NULL DEFAULT 0 CHECK (settled_cents >= 0),
  status text NOT NULL DEFAULT 'owed',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.weather_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  market text NOT NULL,
  event_date date NOT NULL,
  reason text NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.weather_event_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  weather_event_id uuid NOT NULL REFERENCES public.weather_events(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  old_date timestamptz,
  new_date timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (weather_event_id, job_id)
);

CREATE TABLE IF NOT EXISTS public.repeat_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL CHECK (event_type IN ('client_cancel', 'operator_cancel', 'operator_reschedule')),
  actor_type text NOT NULL CHECK (actor_type IN ('client', 'operator')),
  actor_id uuid NOT NULL,
  job_id uuid REFERENCES public.jobs(id) ON DELETE SET NULL,
  weather_event_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS repeat_events_job_type_uidx
  ON public.repeat_events (job_id, event_type) WHERE job_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.pattern_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type text NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL,
  event_count integer NOT NULL,
  flagged_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_type, actor_id, event_type)
);

CREATE TABLE IF NOT EXISTS public.admin_assignment_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  landscaper_id uuid NOT NULL,
  reason text NOT NULL CHECK (char_length(trim(reason)) >= 3),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Ledger vocabulary: add the restore entry type.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public' AND rel.relname = 'referral_ledger'
      AND con.contype = 'c' AND pg_get_constraintdef(con.oid) ILIKE '%entry_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.referral_ledger DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.referral_ledger
  ADD CONSTRAINT referral_ledger_entry_type_check CHECK (entry_type IN (
    'referrer_credit_issued', 'credit_redeemed', 'credit_expired',
    'credit_reversed', 'credit_restored', 'manual_adjustment'
  ));

-- Assignment vocabulary: add cancelled so a client cancellation can close
-- an assignment row instead of leaving it accepted forever.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public' AND rel.relname = 'job_assignments'
      AND con.contype = 'c' AND pg_get_constraintdef(con.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.job_assignments DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.job_assignments
  ADD CONSTRAINT job_assignments_status_check CHECK (status IN (
    'offered', 'assigned', 'accepted', 'declined', 'completed', 'expired', 'cancelled'
  ));

-- 2. Price lock. At payment the price, the paid amount, and the payout
-- ratio are stamped. After that a bare price or payout write raises, and
-- a payout write that would exceed the price raises. The priced change
-- path below sets a transaction local flag for its own writes only.
CREATE OR REPLACE FUNCTION public.gsl_guard_paid_job_price()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.payment_status = 'paid' AND NEW.price IS NOT NULL THEN
      NEW.locked_price_cents := coalesce(NEW.locked_price_cents, round(NEW.price * 100)::integer);
      NEW.paid_amount_cents := coalesce(NEW.paid_amount_cents, NEW.locked_price_cents);
      NEW.price_locked_at := coalesce(NEW.price_locked_at, now());
      IF NEW.payout_amount IS NOT NULL AND NEW.price > 0 THEN
        NEW.payout_ratio := coalesce(NEW.payout_ratio, NEW.payout_amount / NEW.price);
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.payment_status = 'paid' AND NEW.payment_status = 'paid'
     AND NEW.locked_price_cents IS NULL AND NEW.price IS NOT NULL THEN
    NEW.locked_price_cents := round(NEW.price * 100)::integer;
    NEW.paid_amount_cents := coalesce(NEW.paid_amount_cents, NEW.locked_price_cents);
    NEW.price_locked_at := coalesce(NEW.price_locked_at, now());
    IF NEW.payout_amount IS NOT NULL AND NEW.price > 0 THEN
      NEW.payout_ratio := coalesce(NEW.payout_ratio, NEW.payout_amount / NEW.price);
    END IF;
  END IF;
  IF (OLD.payment_status IN ('paid', 'partially_refunded') OR OLD.locked_price_cents IS NOT NULL)
     AND coalesce(current_setting('gsl.price_change_path', true), '') <> 'on' THEN
    IF NEW.price IS DISTINCT FROM OLD.price THEN
      RAISE EXCEPTION 'Price is locked after payment. Use gsl_apply_price_change with a reason.';
    END IF;
    IF NEW.payout_amount IS DISTINCT FROM OLD.payout_amount THEN
      RAISE EXCEPTION 'Payout amount is locked after payment. Use gsl_apply_price_change with a reason.';
    END IF;
  END IF;
  IF NEW.payout_amount IS NOT NULL AND NEW.price IS NOT NULL
     AND (NEW.price IS DISTINCT FROM OLD.price OR NEW.payout_amount IS DISTINCT FROM OLD.payout_amount)
     AND NEW.payout_amount > NEW.price THEN
    RAISE EXCEPTION 'Payout amount cannot exceed the job price.';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS jobs_price_lock_guard ON public.jobs;
CREATE TRIGGER jobs_price_lock_guard
  BEFORE INSERT OR UPDATE ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.gsl_guard_paid_job_price();

-- Backfill the lock for rows that are already paid when this runs.
UPDATE public.jobs
SET locked_price_cents = round(price * 100)::integer,
    paid_amount_cents = round(price * 100)::integer,
    price_locked_at = coalesce(price_locked_at, now()),
    payout_ratio = CASE WHEN payout_amount IS NOT NULL AND price > 0
                        THEN payout_amount / price ELSE payout_ratio END
WHERE payment_status = 'paid' AND locked_price_cents IS NULL AND price IS NOT NULL;

-- 3. Daily capacity helpers. The limit reads the operator record first.
-- Default where the record carries no daily value: one fifth of the
-- weekly capacity rounded up, and 8 where weekly capacity is also unset.
CREATE OR REPLACE FUNCTION public.gsl_operator_daily_limit(p_landscaper_id uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(l.daily_capacity,
                  CASE WHEN coalesce(l.weekly_capacity, 0) > 0
                       THEN greatest(1, ceil(l.weekly_capacity / 5.0)::integer)
                       ELSE 8 END)
  FROM public.landscapers l WHERE l.id = p_landscaper_id;
$$;

CREATE OR REPLACE FUNCTION public.gsl_operator_daily_load(p_landscaper_id uuid, p_day date)
RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_count integer;
BEGIN
  SELECT count(*)::integer INTO v_count FROM public.jobs j
  WHERE j.landscaper_id = p_landscaper_id
    AND j.status IN ('assigned', 'scheduled', 'active', 'in_progress', 'blocked')
    AND j.scheduled_date IS NOT NULL
    AND j.scheduled_date::date = p_day;
  RETURN v_count;
END $$;

-- Dispatch blockers carried forward from the Jan 1, 2027 gate version,
-- with one addition: a daily capacity blocker when the job day is full.
CREATE OR REPLACE FUNCTION public.gsl_dispatch_blockers(p_landscaper_id uuid, p_job_id uuid DEFAULT NULL::uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE l record; v_job_zip text; v_job_date date; b text[] := '{}'; regulated boolean; open_jobs int;
BEGIN
  SELECT * INTO l FROM public.landscapers WHERE id=p_landscaper_id;
  IF NOT FOUND THEN RETURN ARRAY['operator not found']; END IF;
  IF p_job_id IS NOT NULL THEN
    SELECT property_zip INTO v_job_zip FROM public.jobs WHERE id=p_job_id;
    BEGIN
      EXECUTE 'SELECT scheduled_date::date FROM public.jobs WHERE id = $1'
        INTO v_job_date USING p_job_id;
    EXCEPTION WHEN undefined_column THEN
      v_job_date := NULL;
    END;
  END IF;
  IF NOT coalesce(l.approved,false) THEN b:=array_append(b,'not approved'); END IF;
  IF NOT (l.terms_accepted_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.vendor_terms_acceptances v WHERE v.agreement_version='2026-12-15-v1' AND (v.landscaper_id=l.id OR v.user_id=l.user_id))) THEN b:=array_append(b,'vendor agreement missing'); END IF;
  IF NOT (coalesce(l.stripe_payouts_enabled,false) OR coalesce(l.connect_payouts_enabled,false))
     AND NOT (coalesce(l.payout_override,false) AND l.payout_override_expires_at > now()) THEN b:=array_append(b,'Stripe payouts not ready'); END IF;
  IF NOT ((l.insurance_file IS NOT NULL OR coalesce(l.insurance_verified,false)) AND coalesce(l.insurance_expiration,l.insurance_expiry_date,CURRENT_DATE) >= CURRENT_DATE) THEN b:=array_append(b,'insurance not on file'); END IF;
  regulated := EXISTS (SELECT 1 FROM unnest(coalesce(l.trades,'{}')) t WHERE lower(t) IN ('tree_care','tree','irrigation','hardscape','hardscaping','sod','commercial_hoa'));
  IF regulated AND NOT ((l.license_file IS NOT NULL OR l.license_number IS NOT NULL) AND coalesce(l.license_expiration,CURRENT_DATE) >= CURRENT_DATE) THEN b:=array_append(b,'license not on file'); END IF;
  IF NOT (coalesce(trim(l.service_zip_codes),'') <> '' OR EXISTS (SELECT 1 FROM public.landscaper_work_areas w WHERE w.landscaper_id=l.id) OR EXISTS (SELECT 1 FROM public.landscapers_service_areas a WHERE a.landscaper_id=l.id AND a.is_active)) THEN b:=array_append(b,'areas missing'); END IF;
  IF coalesce(l.weekly_capacity,0) <= 0 THEN b:=array_append(b,'capacity missing');
  ELSE
    SELECT count(*) INTO open_jobs FROM public.jobs oj WHERE oj.landscaper_id=l.id AND oj.status::text IN ('assigned','scheduled','active','in_progress','blocked') AND (p_job_id IS NULL OR oj.id<>p_job_id);
    IF open_jobs >= l.weekly_capacity THEN b:=array_append(b,'weekly capacity full'); END IF;
  END IF;
  IF v_job_date IS NOT NULL THEN
    IF public.gsl_operator_daily_load(p_landscaper_id, v_job_date)
       >= public.gsl_operator_daily_limit(p_landscaper_id) THEN
      b:=array_append(b,'daily capacity full');
    END IF;
  END IF;
  IF l.available = false THEN b:=array_append(b,'unavailable'); END IF;
  IF coalesce(v_job_zip,'') <> '' AND coalesce(trim(l.service_zip_codes),'') <> '' AND position(v_job_zip in l.service_zip_codes)=0 AND NOT EXISTS (SELECT 1 FROM public.landscaper_work_areas w WHERE w.landscaper_id=l.id AND w.zip_code=v_job_zip) THEN b:=array_append(b,'job area not covered'); END IF;
  RETURN b;
END $function$;
REVOKE ALL ON FUNCTION public.gsl_dispatch_blockers(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_dispatch_blockers(uuid,uuid) TO authenticated;

-- 4. Priced change path. A rise records a supplemental charge as
-- pending_carlos and does not count toward paid amounts until settled.
-- A drop records a credit adjustment, counts as a refunded amount at
-- once for qualification, and also sits as pending_carlos for the money
-- itself. Either way the payout recomputes from the locked ratio and
-- can never exceed the new price.
CREATE OR REPLACE FUNCTION public.gsl_apply_price_change(
  p_job_id uuid, p_new_price_cents integer, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_old integer; v_delta integer; v_kind text; v_change uuid;
  v_ratio numeric; v_new_payout numeric;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  IF p_new_price_cents IS NULL OR p_new_price_cents < 0 THEN
    RAISE EXCEPTION 'New price must be zero or more';
  END IF;
  IF char_length(trim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'A reason is required for a price change after payment';
  END IF;
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Job not found'; END IF;
  IF v_job.payment_status NOT IN ('paid', 'partially_refunded')
     AND v_job.locked_price_cents IS NULL THEN
    RAISE EXCEPTION 'Job is not paid, so its price is not locked. Price it through the normal pricing flow.';
  END IF;
  v_old := coalesce(v_job.locked_price_cents, round(coalesce(v_job.price, 0) * 100)::integer);
  v_delta := p_new_price_cents - v_old;
  IF v_delta = 0 THEN
    RETURN jsonb_build_object('status', 'no_change', 'price_cents', v_old);
  END IF;
  v_kind := CASE WHEN v_delta > 0 THEN 'supplemental_charge' ELSE 'credit_adjustment' END;
  v_ratio := coalesce(v_job.payout_ratio,
    CASE WHEN coalesce(v_job.price, 0) > 0 AND v_job.payout_amount IS NOT NULL
         THEN v_job.payout_amount / v_job.price END);
  v_new_payout := CASE WHEN v_ratio IS NULL THEN v_job.payout_amount
                       ELSE round((p_new_price_cents / 100.0) * v_ratio, 2) END;
  IF v_new_payout IS NOT NULL THEN
    v_new_payout := least(v_new_payout, p_new_price_cents / 100.0);
  END IF;
  INSERT INTO public.job_price_changes (job_id, kind, amount_cents, old_price_cents, new_price_cents, reason, created_by)
  VALUES (p_job_id, v_kind, abs(v_delta), v_old, p_new_price_cents, trim(p_reason), auth.uid())
  RETURNING id INTO v_change;
  PERFORM set_config('gsl.price_change_path', 'on', true);
  UPDATE public.jobs
  SET price = p_new_price_cents / 100.0,
      locked_price_cents = p_new_price_cents,
      payout_amount = v_new_payout,
      refunded_amount_cents = CASE WHEN v_delta < 0
        THEN coalesce(refunded_amount_cents, 0) + abs(v_delta)
        ELSE refunded_amount_cents END
  WHERE id = p_job_id;
  PERFORM set_config('gsl.price_change_path', 'off', true);
  RETURN jsonb_build_object('status', 'recorded', 'change_id', v_change,
    'kind', v_kind, 'amount_cents', abs(v_delta),
    'payment_status', 'pending_carlos',
    'new_price_cents', p_new_price_cents,
    'new_payout_cents', CASE WHEN v_new_payout IS NULL THEN NULL
                             ELSE round(v_new_payout * 100)::integer END);
END $$;
REVOKE ALL ON FUNCTION public.gsl_apply_price_change(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_apply_price_change(uuid, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_settle_price_change(p_change_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_change public.job_price_changes%ROWTYPE;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  SELECT * INTO v_change FROM public.job_price_changes WHERE id = p_change_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Price change not found'; END IF;
  IF v_change.payment_status = 'paid' THEN
    RETURN jsonb_build_object('status', 'already_paid', 'change_id', p_change_id);
  END IF;
  IF v_change.kind = 'supplemental_charge' THEN
    UPDATE public.jobs
    SET paid_amount_cents = coalesce(paid_amount_cents, 0) + v_change.amount_cents
    WHERE id = v_change.job_id;
  END IF;
  UPDATE public.job_price_changes
  SET payment_status = CASE WHEN kind = 'supplemental_charge' THEN 'paid' ELSE 'recorded' END,
      settled_at = now()
  WHERE id = p_change_id;
  RETURN jsonb_build_object('status', 'settled', 'change_id', p_change_id, 'kind', v_change.kind);
END $$;
REVOKE ALL ON FUNCTION public.gsl_settle_price_change(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_settle_price_change(uuid) TO authenticated;

-- 5. Qualifying spend reads paid and cleared amounts only. The editable
-- price field is never the source again: the base is the paid amount
-- stamped at payment, minus refunded amounts, minus the excluded split.
CREATE OR REPLACE FUNCTION public.gsl_referral_qualifying_spend_cents(
  p_user_id uuid, p_since timestamptz DEFAULT NULL)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(greatest(0,
    CASE
      WHEN j.referral_net_service_charge_cents IS NOT NULL
        THEN j.referral_net_service_charge_cents
      ELSE coalesce(j.paid_amount_cents, round(coalesce(j.price, 0) * 100)::integer)
        - coalesce(j.referral_tax_cents, 0)
        - coalesce(j.referral_tip_cents, 0)
        - coalesce(j.referral_materials_cents, 0)
        - coalesce(j.referral_pass_through_cents, 0)
        - coalesce(j.refunded_amount_cents, 0)
    END
  )), 0)::integer
  FROM public.jobs j
  LEFT JOIN auth.users u ON u.id = p_user_id
  WHERE j.status = 'completed'
    AND j.payment_status IN ('paid', 'partially_refunded')
    AND coalesce(j.is_test_data, false) = false
    AND (
      j.client_user_id = p_user_id
      OR j.user_id = p_user_id
      OR (u.email IS NOT NULL AND lower(coalesce(j.client_email, '')) = lower(u.email))
    )
    AND (p_since IS NULL OR coalesce(j.completed_at, j.created_at) >= p_since);
$$;
REVOKE ALL ON FUNCTION public.gsl_referral_qualifying_spend_cents(uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;

-- Availability with credit debts subtracted, so a spent and later
-- reversed credit offsets the referrer next credits before new credit
-- becomes spendable.
CREATE OR REPLACE FUNCTION public.gsl_referral_available_credit_cents(p_user_id uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH spends AS (
    SELECT coalesce(sum(-credit_cents_delta), 0)::bigint AS total_spent
    FROM public.referral_ledger
    WHERE user_id = p_user_id AND credit_cents_delta < 0
  ),
  lots AS (
    SELECT credit_cents_delta AS amt, expires_at,
           sum(credit_cents_delta) OVER (ORDER BY created_at, id) AS cum
    FROM public.referral_ledger
    WHERE user_id = p_user_id AND credit_cents_delta > 0
  ),
  gross AS (
    SELECT coalesce(sum(
      CASE WHEN expires_at IS NULL OR expires_at > now()
        THEN greatest(0, least(amt, cum - (SELECT total_spent FROM spends)))
        ELSE 0 END
    ), 0)::bigint AS amt FROM lots
  ),
  debt AS (
    SELECT coalesce(sum(greatest(0, amount_cents - settled_cents)), 0)::bigint AS amt
    FROM public.referral_credit_debts WHERE referrer_user_id = p_user_id
  )
  SELECT greatest(0, (SELECT amt FROM gross) - (SELECT amt FROM debt))::integer;
$$;
REVOKE ALL ON FUNCTION public.gsl_referral_available_credit_cents(uuid)
  FROM PUBLIC, anon, authenticated;

-- 6. Refresh with reversal. The Phase 2 body is preserved. When spend
-- falls under the threshold after issuance, the unspent portion reverses
-- at once with a credit_reversed ledger row, and any spent portion is
-- recorded as a debt owed against the referrer future credits. The
-- attribution status already follows the spend in the main update.
CREATE OR REPLACE FUNCTION public.gsl_refresh_referral_attribution(p_referred_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_attribution public.referral_attributions%ROWTYPE;
  v_spend integer;
  v_completed_count integer;
  v_source text;
  v_ledger_id uuid;
  v_issued integer;
  v_available integer;
  v_prior_reversed integer;
  v_unspent integer;
  v_spent_portion integer;
BEGIN
  SELECT * INTO v_attribution
  FROM public.referral_attributions
  WHERE referred_user_id = p_referred_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_attribution.status IN ('rejected', 'reversed', 'rewarded') THEN
    RETURN;
  END IF;

  v_spend := public.gsl_referral_qualifying_spend_cents(
    p_referred_user_id, v_attribution.created_at);
  v_completed_count := public.gsl_referral_completed_paid_count(
    p_referred_user_id, v_attribution.created_at);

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

  IF v_attribution.rewarded_at IS NOT NULL AND v_spend < 10000 THEN
    SELECT coalesce(sum(credit_cents_delta), 0)::integer INTO v_issued
    FROM public.referral_ledger
    WHERE referred_user_id = p_referred_user_id
      AND entry_type = 'referrer_credit_issued';
    SELECT coalesce(sum(-credit_cents_delta), 0)::integer INTO v_prior_reversed
    FROM public.referral_ledger
    WHERE referred_user_id = p_referred_user_id
      AND entry_type = 'credit_reversed'
      AND idempotency_key LIKE 'credit_reversal:%';
    IF v_issued > 0 AND v_prior_reversed < v_issued THEN
      v_available := public.gsl_referral_available_credit_cents(v_attribution.referrer_user_id);
      v_unspent := least(v_available, v_issued - v_prior_reversed);
      IF v_unspent > 0 THEN
        INSERT INTO public.referral_ledger (
          user_id, referred_user_id, entry_type, points_delta,
          credit_cents_delta, idempotency_key, metadata
        ) VALUES (
          v_attribution.referrer_user_id, p_referred_user_id,
          'credit_reversed', -v_unspent, -v_unspent,
          'credit_reversal:' || p_referred_user_id::text || ':' || v_spend::text,
          jsonb_build_object('reason', 'qualifying_spend_dropped',
            'qualifying_spend_cents', v_spend, 'issued_cents', v_issued)
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
      END IF;
      v_spent_portion := v_issued - v_prior_reversed - v_unspent;
      IF v_spent_portion > 0 THEN
        INSERT INTO public.referral_credit_debts (
          referrer_user_id, referred_user_id, amount_cents, status)
        VALUES (v_attribution.referrer_user_id, p_referred_user_id,
                v_spent_portion, 'owed')
        ON CONFLICT (referred_user_id) DO UPDATE
          SET amount_cents = greatest(public.referral_credit_debts.amount_cents, EXCLUDED.amount_cents),
              updated_at = now();
      END IF;
    END IF;
  END IF;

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
        jsonb_build_object('qualifying_spend_cents', v_spend,
          'threshold_cents', 10000, 'phase', 2)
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

-- Record a refund against a job. No Stripe call. The refresh that
-- follows is what reverses any referral credit the refund undoes.
CREATE OR REPLACE FUNCTION public.gsl_record_job_refund(
  p_job_id uuid, p_amount_cents integer, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_paid integer; v_new_refunded integer; v_client uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  IF p_amount_cents IS NULL OR p_amount_cents <= 0 THEN
    RAISE EXCEPTION 'Refund amount must be positive';
  END IF;
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Job not found'; END IF;
  v_paid := coalesce(v_job.paid_amount_cents,
              round(coalesce(v_job.price, 0) * 100)::integer);
  v_new_refunded := least(v_paid, coalesce(v_job.refunded_amount_cents, 0) + p_amount_cents);
  UPDATE public.jobs
  SET refunded_amount_cents = v_new_refunded,
      payment_status = CASE WHEN v_new_refunded >= v_paid AND v_paid > 0
                            THEN 'refunded' ELSE 'partially_refunded' END
  WHERE id = p_job_id;
  v_client := coalesce(v_job.client_user_id, v_job.user_id);
  IF v_client IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.referral_attributions WHERE referred_user_id = v_client) THEN
    PERFORM public.gsl_refresh_referral_attribution(v_client);
  END IF;
  RETURN jsonb_build_object('status', 'recorded', 'job_id', p_job_id,
    'refunded_amount_cents', v_new_refunded, 'paid_amount_cents', v_paid,
    'payment_status', CASE WHEN v_new_refunded >= v_paid AND v_paid > 0
                           THEN 'refunded' ELSE 'partially_refunded' END,
    'stripe_movement', 'none_recorded_only');
END $$;
REVOKE ALL ON FUNCTION public.gsl_record_job_refund(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_record_job_refund(uuid, integer, text) TO authenticated;

-- 7. Credit restore for a cancelled job. The restored lot keeps the
-- expiry of the earliest issuance lot it came from. A lot already past
-- expiry restores as a row the availability function reads as expired,
-- so the balance does not come back spendable.
CREATE OR REPLACE FUNCTION public.gsl_restore_referral_credit_for_job(p_job_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_client uuid; v_applied integer; v_expiry timestamptz; v_ledger uuid;
BEGIN
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Job not found'; END IF;
  v_applied := coalesce(v_job.referral_credit_applied_cents, 0);
  IF v_applied <= 0 THEN
    RETURN jsonb_build_object('status', 'nothing_to_restore', 'applied_cents', 0);
  END IF;
  IF v_job.referral_credit_restored_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'already_restored',
      'applied_cents', v_applied,
      'ledger_id', v_job.referral_credit_restored_ledger_id);
  END IF;
  v_client := coalesce(v_job.client_user_id, v_job.user_id);
  SELECT expires_at INTO v_expiry
  FROM public.referral_ledger
  WHERE user_id = v_client AND credit_cents_delta > 0
    AND entry_type = 'referrer_credit_issued'
  ORDER BY created_at, id LIMIT 1;
  INSERT INTO public.referral_ledger (
    user_id, entry_type, points_delta, credit_cents_delta, expires_at,
    related_job_id, idempotency_key, metadata
  ) VALUES (
    v_client, 'credit_restored', v_applied, v_applied, v_expiry,
    p_job_id, 'credit_restore:' || p_job_id::text,
    jsonb_build_object('reason', 'job_cancelled', 'original_expiry', v_expiry,
      'restored_expired', v_expiry IS NOT NULL AND v_expiry <= now())
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_ledger;
  IF v_ledger IS NULL THEN
    SELECT id INTO v_ledger FROM public.referral_ledger
    WHERE idempotency_key = 'credit_restore:' || p_job_id::text;
  END IF;
  UPDATE public.jobs
  SET referral_credit_restored_at = now(),
      referral_credit_restored_ledger_id = v_ledger
  WHERE id = p_job_id;
  RETURN jsonb_build_object('status', 'restored', 'applied_cents', v_applied,
    'ledger_id', v_ledger, 'expires_at', v_expiry,
    'spendable', v_expiry IS NULL OR v_expiry > now());
END $$;
REVOKE ALL ON FUNCTION public.gsl_restore_referral_credit_for_job(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_restore_referral_credit_for_job(uuid) TO authenticated;

-- 8. Repeat pattern counting and flagging. Counting and flagging only.
CREATE OR REPLACE FUNCTION public.gsl_refresh_pattern_flags()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_written integer := 0; r record; v_flag uuid;
BEGIN
  FOR r IN
    SELECT actor_type, actor_id, event_type, count(*)::integer AS n
    FROM public.repeat_events
    WHERE weather_event_id IS NULL
    GROUP BY actor_type, actor_id, event_type
    HAVING count(*) >= 3
  LOOP
    INSERT INTO public.pattern_flags (actor_type, actor_id, event_type, event_count)
    VALUES (r.actor_type, r.actor_id, r.event_type, r.n)
    ON CONFLICT (actor_type, actor_id, event_type)
    DO UPDATE SET event_count = EXCLUDED.event_count
    RETURNING id INTO v_flag;
    BEGIN
      INSERT INTO public.notifications (user_id, role, type, title, message, metadata, link, read, dedup_key)
      SELECT p.id, 'admin', 'pattern_flag', 'Repeat pattern flag',
             r.event_type || ' reached ' || r.n::text || ' for ' || r.actor_type || ' ' || r.actor_id::text,
             jsonb_build_object('actor_type', r.actor_type, 'actor_id', r.actor_id,
                                'event_type', r.event_type, 'event_count', r.n),
             '/admin', false,
             'pattern-flag:' || r.actor_type || ':' || r.actor_id::text || ':' || r.event_type
      FROM public.profiles p WHERE p.role = 'admin';
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    v_written := v_written + 1;
  END LOOP;
  RETURN v_written;
END $$;

CREATE OR REPLACE FUNCTION public.gsl_log_job_cancel_repeat()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_client uuid;
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    v_client := coalesce(NEW.client_user_id, NEW.user_id);
    IF v_client IS NOT NULL THEN
      INSERT INTO public.repeat_events (event_type, actor_type, actor_id, job_id, weather_event_id)
      VALUES ('client_cancel', 'client', v_client, NEW.id, NEW.weather_event_id)
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS jobs_cancel_repeat_log ON public.jobs;
CREATE TRIGGER jobs_cancel_repeat_log
  AFTER UPDATE OF status ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.gsl_log_job_cancel_repeat();

CREATE OR REPLACE FUNCTION public.gsl_log_exception_repeat()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.weather_event_id IS NULL AND NEW.landscaper_id IS NOT NULL THEN
    IF NEW.request_type = 'cancel' THEN
      INSERT INTO public.repeat_events (event_type, actor_type, actor_id, job_id)
      VALUES ('operator_cancel', 'operator', NEW.landscaper_id, NEW.job_id)
      ON CONFLICT DO NOTHING;
    ELSIF NEW.request_type = 'reschedule' THEN
      INSERT INTO public.repeat_events (event_type, actor_type, actor_id, job_id)
      VALUES ('operator_reschedule', 'operator', NEW.landscaper_id, NEW.job_id)
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  PERFORM public.gsl_refresh_pattern_flags();
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.job_exceptions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS job_exceptions_repeat_log ON public.job_exceptions;
    CREATE TRIGGER job_exceptions_repeat_log
      AFTER INSERT ON public.job_exceptions
      FOR EACH ROW EXECUTE FUNCTION public.gsl_log_exception_repeat();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.gsl_pattern_counts()
RETURNS TABLE (actor_type text, actor_id uuid, event_type text, event_count bigint, flagged boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT e.actor_type, e.actor_id, e.event_type, count(*) AS event_count,
         EXISTS (SELECT 1 FROM public.pattern_flags f
                 WHERE f.actor_type = e.actor_type AND f.actor_id = e.actor_id
                   AND f.event_type = e.event_type)
  FROM public.repeat_events e
  WHERE e.weather_event_id IS NULL
  GROUP BY e.actor_type, e.actor_id, e.event_type
  ORDER BY event_count DESC;
$$;

CREATE OR REPLACE FUNCTION public.gsl_admin_pattern_overview()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_counts jsonb; v_flags jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  PERFORM public.gsl_refresh_pattern_flags();
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'actor_type', actor_type, 'actor_id', actor_id, 'event_type', event_type,
    'event_count', event_count, 'flagged', flagged)), '[]'::jsonb)
  INTO v_counts FROM public.gsl_pattern_counts();
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'actor_type', actor_type, 'actor_id', actor_id, 'event_type', event_type,
    'event_count', event_count, 'flagged_at', flagged_at)), '[]'::jsonb)
  INTO v_flags FROM public.pattern_flags;
  RETURN jsonb_build_object('counts', v_counts, 'flags', v_flags, 'threshold', 3);
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_pattern_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_pattern_overview() TO authenticated;

-- 9. Client cancellation path. Policy timing from Dec 15, 2026: over
-- 48 hours out a full refund minus approved non recoverable materials,
-- inside 48 hours up to 25 percent retained. The inside figure built
-- here is the policy ceiling of 25 percent. Every outcome is recorded
-- as pending_carlos. No Stripe call is made anywhere in this function.
CREATE OR REPLACE FUNCTION public.gsl_client_cancel_job(
  p_job_id uuid,
  p_materials_cents integer DEFAULT 0,
  p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_uid uuid := auth.uid();
  v_client uuid; v_paid integer; v_timing text;
  v_retention integer := 0; v_refund integer := 0; v_restore jsonb;
BEGIN
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Job not found'; END IF;
  v_client := coalesce(v_job.client_user_id, v_job.user_id);
  IF v_uid IS NOT NULL AND v_uid <> v_client AND NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Only the job client or an admin can cancel this job';
  END IF;
  IF v_job.status = 'cancelled' THEN
    RETURN jsonb_build_object('status', 'already_cancelled', 'job_id', p_job_id);
  END IF;
  IF v_job.status IN ('completed') THEN
    RAISE EXCEPTION 'A completed job cannot be cancelled';
  END IF;
  v_paid := coalesce(v_job.paid_amount_cents,
              round(coalesce(v_job.price, 0) * 100)::integer);
  IF v_job.payment_status IN ('paid', 'partially_refunded') THEN
    IF v_job.scheduled_date IS NOT NULL AND v_job.scheduled_date <= now() + interval '48 hours' THEN
      v_timing := 'inside_48h';
      v_retention := floor(v_paid * 25 / 100)::integer;
    ELSE
      v_timing := 'over_48h';
      v_retention := 0;
    END IF;
    v_refund := greatest(0, v_paid - v_retention - coalesce(p_materials_cents, 0));
  ELSE
    v_timing := CASE WHEN v_job.scheduled_date IS NOT NULL
                      AND v_job.scheduled_date <= now() + interval '48 hours'
                     THEN 'inside_48h' ELSE 'over_48h' END;
    v_paid := 0;
  END IF;
  v_restore := public.gsl_restore_referral_credit_for_job(p_job_id);
  INSERT INTO public.job_cancellation_records (
    job_id, client_user_id, timing_bucket, paid_amount_cents,
    refund_due_cents, retention_cents, materials_cents, outcome_status, reason)
  VALUES (p_job_id, v_client, v_timing, v_paid, v_refund, v_retention,
          coalesce(p_materials_cents, 0), 'pending_carlos', p_reason)
  ON CONFLICT (job_id) DO NOTHING;
  UPDATE public.job_assignments
  SET status = 'cancelled'
  WHERE job_id = p_job_id AND status IN ('offered', 'assigned', 'accepted');
  UPDATE public.jobs
  SET status = 'cancelled',
      landscaper_id = NULL,
      assigned_to = NULL,
      payout_status = 'voided',
      payout_frozen = false,
      payout_freeze_reason = NULL,
      payout_frozen_at = NULL,
      payment_status = CASE WHEN v_job.payment_status IN ('paid', 'partially_refunded')
                            THEN 'refund_pending_carlos' ELSE payment_status END,
      cancellation_timing = v_timing
  WHERE id = p_job_id;
  PERFORM public.gsl_refresh_pattern_flags();
  RETURN jsonb_build_object('status', 'cancelled', 'job_id', p_job_id,
    'timing_bucket', v_timing, 'paid_amount_cents', v_paid,
    'refund_due_cents', v_refund, 'retention_cents', v_retention,
    'materials_cents', coalesce(p_materials_cents, 0),
    'outcome_status', 'pending_carlos', 'stripe_movement', 'none_recorded_only',
    'credit_restore', v_restore);
END $$;
REVOKE ALL ON FUNCTION public.gsl_client_cancel_job(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_client_cancel_job(uuid, integer, text) TO authenticated;

-- Capacity gate bridge. When the capacity gate migration has landed,
-- its offer checks run here through one dynamic call, so this later
-- migration never removes the market gate when it replaces
-- gsl_offer_job. When the gate is absent, the call is a no-op and the
-- absence is named in the results file.
CREATE OR REPLACE FUNCTION public.gsl_gap_capacity_offer_check(p_job_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_status text; v_override timestamptz;
  v_market text; v_trade text; v_bench integer; v_line integer; v_rank integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public' AND p.proname = 'gsl_capacity_bench') THEN
    RETURN;
  END IF;
  EXECUTE 'SELECT status, capacity_override_at FROM public.jobs WHERE id = $1'
    INTO v_status, v_override USING p_job_id;
  IF v_status = 'waitlisted' THEN
    RAISE EXCEPTION 'Capacity gate: this job is waitlisted. It becomes offerable when capacity frees up and it is promoted in arrival order, or when an admin records an override for it.';
  END IF;
  IF v_override IS NOT NULL THEN RETURN; END IF;
  EXECUTE 'SELECT m, t FROM (SELECT public.gsl_capacity_market_for_zip(j.property_zip) AS m, public.gsl_capacity_job_trade(j.trade, j.service_name) AS t FROM public.jobs j WHERE j.id = $1) s'
    INTO v_market, v_trade USING p_job_id;
  EXECUTE 'SELECT bench_capacity FROM public.gsl_capacity_bench($1, $2)'
    INTO v_bench USING v_market, v_trade;
  EXECUTE 'SELECT public.gsl_capacity_sellable_line($1)' INTO v_line USING v_bench;
  EXECUTE 'SELECT public.gsl_capacity_job_rank($1)' INTO v_rank USING p_job_id;
  IF v_rank IS NOT NULL AND v_line IS NOT NULL AND v_rank > v_line THEN
    RAISE EXCEPTION 'Capacity gate: this job is past the sellable line of % (arrival rank %). It cannot be offered until capacity frees up or an admin records an override for it.', v_line, v_rank;
  END IF;
END $$;

-- 10. Offer flow reassignment. The exception resolve function is
-- carried forward with two changes: a reassign now clears the job back
-- to the available pool and offers it through gsl_offer_job with the
-- 24 hour clock, and a direct assignment survives only through the
-- separate override function below with a recorded reason.
CREATE OR REPLACE FUNCTION public.gsl_offer_job(p_job_id uuid, p_landscaper_id uuid)
RETURNS public.job_assignments
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_blockers text[];
  v_existing public.job_assignments%ROWTYPE;
  v_row public.job_assignments%ROWTYPE;
  v_landscaper_user uuid;
  v_reopen boolean := false;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Only an admin can offer a job';
  END IF;
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'job not found'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.landscapers WHERE id = p_landscaper_id) THEN
    RAISE EXCEPTION 'operator not found';
  END IF;
  SELECT * INTO v_existing FROM public.job_assignments
   WHERE job_id = p_job_id AND landscaper_id = p_landscaper_id;
  IF FOUND THEN
    IF v_existing.status = 'declined' THEN
      RAISE EXCEPTION 'operator already declined this job';
    END IF;
    IF v_existing.status = 'expired' THEN
      v_reopen := true;
    ELSE
      RAISE EXCEPTION 'job already % to this operator', v_existing.status;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.job_assignments
              WHERE job_id = p_job_id AND status IN ('offered', 'assigned', 'accepted')) THEN
    RAISE EXCEPTION 'job already has an open offer or assignment';
  END IF;
  IF v_job.landscaper_id IS NOT NULL THEN
    RAISE EXCEPTION 'job already assigned';
  END IF;
  PERFORM public.gsl_gap_capacity_offer_check(p_job_id);
  v_blockers := public.gsl_dispatch_blockers(p_landscaper_id, p_job_id);
  IF coalesce(array_length(v_blockers, 1), 0) > 0 THEN
    RAISE EXCEPTION 'Operator not dispatch-ready: %', array_to_string(v_blockers, ', ');
  END IF;
  IF v_reopen THEN
    UPDATE public.job_assignments
       SET status = 'offered', assigned_at = now(), offered_at = now(),
           expires_at = now() + make_interval(hours => public.gsl_offer_ttl_hours()),
           responded_at = NULL, decline_reason = NULL
     WHERE id = v_existing.id
    RETURNING * INTO v_row;
  ELSE
    INSERT INTO public.job_assignments
      (job_id, landscaper_id, status, assigned_at, offered_at, expires_at)
    VALUES (p_job_id, p_landscaper_id, 'offered', now(), now(),
            now() + make_interval(hours => public.gsl_offer_ttl_hours()))
    RETURNING * INTO v_row;
  END IF;
  BEGIN
    SELECT user_id INTO v_landscaper_user FROM public.landscapers WHERE id = p_landscaper_id;
    IF v_landscaper_user IS NOT NULL THEN
      BEGIN
        INSERT INTO public.notifications
          (user_id, role, type, title, message, metadata, link, read, dedup_key)
        VALUES (v_landscaper_user, 'landscaper', 'job_assigned', 'New Job Offer',
          'You have been offered a new job (job ' || p_job_id::text ||
            '). Open your jobs page to review it and respond.',
          jsonb_build_object('job_id', p_job_id, 'landscaper_id', p_landscaper_id,
            'assignment_id', v_row.id, 'link', '/landscaper-dashboard/jobs'),
          '/landscaper-dashboard/jobs', false,
          'job-offer:' || v_row.id::text || ':' || extract(epoch from v_row.offered_at)::bigint::text);
      EXCEPTION WHEN OTHERS THEN
        INSERT INTO public.notifications (user_id, type, title, message, data, read)
        VALUES (v_landscaper_user, 'job_assigned', 'New Job Offer',
          'You have been offered a new job (job ' || p_job_id::text ||
            '). Open your jobs page to review it and respond.',
          jsonb_build_object('job_id', p_job_id, 'landscaper_id', p_landscaper_id,
            'assignment_id', v_row.id, 'link', '/landscaper-dashboard/jobs'), false);
      END;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'gsl_offer_job notification failed for job %: %', p_job_id, SQLERRM;
  END;
  RETURN v_row;
END $function$;

CREATE OR REPLACE FUNCTION public.gsl_admin_direct_assign_job(
  p_job_id uuid, p_landscaper_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_user uuid; v_id uuid;
BEGIN
  IF NOT public.gsl_is_admin() THEN RAISE EXCEPTION 'Admin only'; END IF;
  IF char_length(trim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Direct assignment is an override and requires a recorded reason. Use the offer flow instead.';
  END IF;
  SELECT user_id INTO v_user FROM public.landscapers WHERE id = p_landscaper_id AND approved = true;
  IF v_user IS NULL THEN RAISE EXCEPTION 'New operator must be approved'; END IF;
  INSERT INTO public.admin_assignment_overrides (job_id, landscaper_id, reason, created_by)
  VALUES (p_job_id, p_landscaper_id, trim(p_reason), auth.uid())
  RETURNING id INTO v_id;
  UPDATE public.jobs
  SET assigned_to = v_user, landscaper_id = p_landscaper_id, status = 'assigned',
      payout_frozen = false, payout_freeze_reason = NULL, payout_frozen_at = NULL
  WHERE id = p_job_id;
  RETURN jsonb_build_object('status', 'direct_assigned', 'override_id', v_id,
    'job_id', p_job_id, 'landscaper_id', p_landscaper_id, 'reason', trim(p_reason));
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_direct_assign_job(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_direct_assign_job(uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_resolve_job_exception(
  p_exception_id uuid, p_action text,
  p_new_landscaper_id uuid DEFAULT NULL, p_new_date timestamptz DEFAULT NULL,
  p_note text DEFAULT NULL, p_credit_amount numeric DEFAULT NULL,
  p_partial_work_amount numeric DEFAULT NULL, p_client_message text DEFAULT NULL)
RETURNS TABLE(exception_id uuid, status text, refund_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
#variable_conflict use_column
DECLARE v_ex record; v_job record; v_status text; v_refund text := 'none'; v_land_user uuid;
BEGIN
 IF NOT public.gsl_is_admin() THEN RAISE EXCEPTION 'Admin only'; END IF;
 SELECT * INTO v_ex FROM public.job_exceptions WHERE id=p_exception_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Exception not found'; END IF;
 IF v_ex.status <> 'open' THEN RAISE EXCEPTION 'Exception already resolved: %', v_ex.status; END IF;
 SELECT * INTO v_job FROM public.jobs WHERE id=v_ex.job_id;
 IF p_action = 'reassign' THEN
   IF p_new_landscaper_id IS NULL THEN RAISE EXCEPTION 'New operator required'; END IF;
   UPDATE public.job_assignments SET status = 'cancelled'
   WHERE job_id = v_ex.job_id AND status IN ('offered', 'assigned', 'accepted');
   UPDATE public.jobs SET assigned_to = NULL, landscaper_id = NULL,
     status = 'available', payout_frozen = false, payout_freeze_reason = NULL, payout_frozen_at = NULL
   WHERE id = v_ex.job_id;
   PERFORM public.gsl_offer_job(v_ex.job_id, p_new_landscaper_id);
   v_status := 'reassigned';
 ELSIF p_action = 'approve_reschedule' THEN
   IF p_new_date IS NULL THEN RAISE EXCEPTION 'New date required'; END IF;
   UPDATE public.jobs SET status='scheduled', scheduled_date=p_new_date,
     payout_frozen=false, payout_freeze_reason=NULL, payout_frozen_at=NULL
   WHERE id=v_ex.job_id;
   v_status := 'approved_reschedule';
 ELSIF p_action IN ('cancel_refund','cancel_credit') THEN
   IF NOT public.gsl_is_carlos() THEN
     UPDATE public.job_exceptions SET refund_status='pending_carlos', decision_note=coalesce(p_note,decision_note), updated_at=now()
     WHERE id=p_exception_id;
     RETURN QUERY SELECT p_exception_id, 'open'::text, 'pending_carlos'::text; RETURN;
   END IF;
   UPDATE public.jobs SET status='cancelled', payout_frozen=true,
     payout_freeze_reason='cancelled:'||p_action, payout_frozen_at=now()
   WHERE id=v_ex.job_id;
   v_status := CASE WHEN p_action='cancel_refund' THEN 'cancelled_refund' ELSE 'cancelled_credit' END;
   v_refund := CASE WHEN p_action='cancel_refund' THEN 'approved' ELSE 'credit_recorded' END;
 ELSIF p_action = 'deny' THEN
   UPDATE public.jobs SET status='assigned', payout_frozen=false, payout_freeze_reason=NULL, payout_frozen_at=NULL
   WHERE id=v_ex.job_id;
   v_status := 'denied';
 ELSE RAISE EXCEPTION 'Invalid action %', p_action; END IF;
 UPDATE public.job_exceptions SET status=v_status, admin_decision=p_action, decision_note=p_note,
   refund_status=v_refund, credit_amount=p_credit_amount, partial_work_amount=p_partial_work_amount,
   client_message=coalesce(p_client_message,client_message),
   client_message_sent_at=CASE WHEN p_client_message IS NOT NULL THEN now() ELSE client_message_sent_at END,
   resolved_by=auth.uid(), resolved_at=now(), updated_at=now()
 WHERE id=p_exception_id;
 IF p_client_message IS NOT NULL THEN
   BEGIN
     INSERT INTO public.job_messages(job_id,sender_id,sender_role,message_type,message,is_blocked)
     VALUES(v_ex.job_id,auth.uid(),'admin','general',p_client_message,false);
   EXCEPTION WHEN others THEN NULL; END;
 END IF;
 RETURN QUERY SELECT p_exception_id, v_status, v_refund;
END $$;
REVOKE ALL ON FUNCTION public.gsl_resolve_job_exception(uuid,text,uuid,timestamptz,text,numeric,numeric,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.gsl_resolve_job_exception(uuid,text,uuid,timestamptz,text,numeric,numeric,text) TO authenticated;

-- Operator cancellation reassignment helper: after an operator cancel
-- exception is recorded, an admin can send the job back out through the
-- offer flow in one call. The job returns to the pool and the receiving
-- operator gets a timed offer, never a silent assignment.
CREATE OR REPLACE FUNCTION public.gsl_reassign_job_via_offer(
  p_job_id uuid, p_new_landscaper_id uuid)
RETURNS public.job_assignments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.gsl_is_admin() THEN RAISE EXCEPTION 'Admin only'; END IF;
  UPDATE public.job_assignments SET status = 'cancelled'
  WHERE job_id = p_job_id AND status IN ('offered', 'assigned', 'accepted');
  UPDATE public.jobs SET assigned_to = NULL, landscaper_id = NULL,
    status = 'available', payout_frozen = false, payout_freeze_reason = NULL, payout_frozen_at = NULL
  WHERE id = p_job_id;
  RETURN public.gsl_offer_job(p_job_id, p_new_landscaper_id);
END $$;
REVOKE ALL ON FUNCTION public.gsl_reassign_job_via_offer(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_reassign_job_via_offer(uuid, uuid) TO authenticated;

-- 11. Weather events. One declaration covers a market and a day. Jobs
-- moved under it carry the shared event reference and create no
-- exception, so they count against nobody repeat tallies.
CREATE OR REPLACE FUNCTION public.gsl_declare_weather_event(
  p_market text, p_event_date date, p_reason text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  INSERT INTO public.weather_events (market, event_date, reason, created_by)
  VALUES (trim(p_market), p_event_date, trim(p_reason), auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.gsl_declare_weather_event(text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_declare_weather_event(text, date, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_weather_move_job(
  p_event_id uuid, p_job_id uuid, p_new_date timestamptz)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_job public.jobs%ROWTYPE;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.weather_events WHERE id = p_event_id) THEN
    RAISE EXCEPTION 'Weather event not found';
  END IF;
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Job not found'; END IF;
  INSERT INTO public.weather_event_jobs (weather_event_id, job_id, old_date, new_date)
  VALUES (p_event_id, p_job_id, v_job.scheduled_date, p_new_date)
  ON CONFLICT (weather_event_id, job_id) DO UPDATE SET new_date = EXCLUDED.new_date;
  UPDATE public.jobs
  SET scheduled_date = p_new_date, status = 'scheduled',
      weather_event_id = p_event_id,
      payout_frozen = false, payout_freeze_reason = NULL, payout_frozen_at = NULL
  WHERE id = p_job_id;
  RETURN jsonb_build_object('status', 'moved', 'job_id', p_job_id,
    'weather_event_id', p_event_id, 'new_date', p_new_date,
    'counts_against_repeat_tallies', false);
END $$;
REVOKE ALL ON FUNCTION public.gsl_weather_move_job(uuid, uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_weather_move_job(uuid, uuid, timestamptz) TO authenticated;
