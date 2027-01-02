-- GreenScape Lux tail fix batch (approved by Carlos Matthews, Jan 2, 2027).
-- Local and staged only. Nothing in this file moves money, and no secret
-- value is written anywhere in this file. Runs after
-- 20270102_referral_rewards_phase2.sql, 20270102_capacity_gate.sql, and
-- 20270103_gap_fixes.sql, in that order. Additive and rerunnable.
--
-- Six pieces:
--   1. gsl_capacity_job_state ambiguous column fix (gate helper).
--   2. Queue item 7: hourly-reminder-engine cron moves from a literal
--      bearer token in its job definition to the vault pattern its
--      sibling crons already use.
--   3. Queue item 11: notifications role check widened to include client.
--   4. Queue item 10: gsl_dispatch_blockers carried forward as the final
--      definition, accepting landscapers.terms_accepted_at as agreement
--      evidence alongside a vendor_terms_acceptances row.
--   5. Queue item 8: a small pg_cron failure watch that surfaces failed
--      cron runs into public.monitoring_alerts (the Smart Monitoring
--      store the admin checks already read) plus one admin in app
--      notification per failed run. No new push channel.
--   6. Queue item 16: admin percentage service credit at pricing.

-- ── 1. Gate helper fix ────────────────────────────────────────────────
-- Before: gsl_capacity_job_state raised "column reference
-- bench_capacity is ambiguous" on every call. Cause: the function
-- RETURNS TABLE includes an output column named bench_capacity, and
-- the body ran SELECT bench_capacity INTO v_bench FROM
-- gsl_capacity_bench(...), whose result column carries the same name,
-- so plpgsql could not tell the output variable from the column.
-- Fix: alias the bench result (b.bench_capacity). Nothing else in the
-- body changes, and gsl_capacity_bench, gsl_capacity_sellable_line,
-- and gsl_capacity_job_rank are not touched at all.
CREATE OR REPLACE FUNCTION public.gsl_capacity_job_state(p_job_id uuid)
RETURNS TABLE (
  job_id uuid,
  job_status text,
  market text,
  trade text,
  week_start date,
  bench_capacity integer,
  sellable_line integer,
  committed_count integer,
  waitlist_depth integer,
  job_rank integer,
  has_override boolean,
  offerable boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_market text;
  v_trade text;
  v_week date;
  v_bench integer;
  v_line integer;
BEGIN
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'job not found'; END IF;
  v_market := public.gsl_capacity_market_for_zip(v_job.property_zip);
  v_trade := public.gsl_capacity_job_trade(v_job.trade, v_job.service_name);
  v_week := public.gsl_capacity_week_start(v_job.created_at);
  SELECT b.bench_capacity INTO v_bench
    FROM public.gsl_capacity_bench(v_market, v_trade) b;
  v_line := public.gsl_capacity_sellable_line(v_bench);
  RETURN QUERY
  SELECT v_job.id,
         v_job.status,
         v_market,
         v_trade,
         v_week,
         v_bench,
         v_line,
         public.gsl_capacity_committed(v_market, v_trade, v_week),
         public.gsl_capacity_waitlist_depth(v_market, v_trade, v_week),
         public.gsl_capacity_job_rank(p_job_id),
         v_job.capacity_override_at IS NOT NULL,
         (v_job.status <> 'waitlisted'
          AND (v_job.capacity_override_at IS NOT NULL
               OR public.gsl_capacity_job_rank(p_job_id) <= v_line));
END $function$;

REVOKE ALL ON FUNCTION public.gsl_capacity_job_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_job_state(uuid) TO authenticated;

-- ── 2. Queue item 7: cron secret hygiene ─────────────────────────────
-- The hourly-reminder-engine pg_cron job definition embeds a literal
-- bearer token. This block replaces that job definition with the
-- vault.decrypted_secrets pattern its sibling crons already use
-- (20261226_onboarding_checklist_drip.sql is the in tree example).
-- The current command text is read only to test whether it already
-- uses the vault pattern; it is never printed, logged, or copied.
-- Rerunnable: a job already on the vault pattern is left alone, and a
-- database without pg_cron skips the block entirely.
DO $$
DECLARE
  v_cmd text;
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RETURN;
  END IF;
  SELECT command INTO v_cmd FROM cron.job
   WHERE jobname = 'hourly-reminder-engine';
  IF v_cmd IS NULL THEN
    RETURN;
  END IF;
  IF position('vault.decrypted_secrets' in v_cmd) > 0 THEN
    RETURN;
  END IF;
  PERFORM cron.unschedule('hourly-reminder-engine');
  PERFORM cron.schedule(
    'hourly-reminder-engine',
    '10 * * * *',
    $cron$
      select net.http_post(
        url := 'https://mwvcbedvnimabfwubazz.supabase.co/functions/v1/reminder-engine',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
        ),
        body := '{"source":"cron","run":"hourly-reminder-engine"}'::jsonb
      );
    $cron$);
END $$;

-- ── 3. Queue item 11: client notifications ───────────────────────────
-- public.notifications carried a role check allowing only admin and
-- landscaper, so every client in app row written by the notify paths
-- was silently rejected. Drop every role check on the table (whatever
-- its live name) and add the widened check under the recorded name.
DO $$
DECLARE c record;
BEGIN
  IF to_regclass('public.notifications') IS NULL THEN
    RETURN;
  END IF;
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'notifications'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I',
                   c.conname);
  END LOOP;
  ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_role_check
    CHECK (role IN ('admin', 'landscaper', 'client'));
END $$;

-- ── 4. Queue item 10: agreement gate agreement ───────────────────────
-- Carried forward verbatim from the final gap fixes definition, which
-- already accepts terms_accepted_at; restating it here as the last
-- definition in the shipped chain keeps the gate and the onboarding
-- checklist in agreement for the next operator: agreement is satisfied
-- by landscapers.terms_accepted_at OR by a current version
-- vendor_terms_acceptances row. No other blocker changes.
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

-- ── 5. Queue item 8: cron failure watch ──────────────────────────────
-- A pg_cron job failed for about ten nights in December 2026 before
-- anyone noticed. This watch keeps a watermark over
-- cron.job_run_details, and every failed run past the watermark is
-- surfaced into public.monitoring_alerts under the same fingerprint
-- the Smart Monitoring scan already uses (cron_failure:<jobname>),
-- plus one admin in app notification per failed run. The admin panel
-- and Smart Monitoring read those same stores, so no new push channel
-- is added. The watermark means a scan gap can never silently swallow
-- a failure the way a fixed lookback window can.
CREATE TABLE IF NOT EXISTS public.cron_failure_watch_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  last_runid bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.cron_failure_watch_state (id, last_runid)
VALUES (true, 0)
ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.cron_failure_watch_state ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.gsl_cron_failure_watch()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, cron, pg_temp AS $$
DECLARE
  v_watermark bigint;
  v_count integer := 0;
  v_max_runid bigint;
  r record;
BEGIN
  SELECT last_runid INTO v_watermark
  FROM public.cron_failure_watch_state WHERE id = true;
  v_watermark := coalesce(v_watermark, 0);

  FOR r IN
    SELECT d.runid, j.jobname, d.return_message, d.start_time
    FROM cron.job_run_details d
    JOIN cron.job j ON j.jobid = d.jobid
    WHERE d.status = 'failed' AND d.runid > v_watermark
    ORDER BY d.runid
  LOOP
    INSERT INTO public.monitoring_alerts
      (fingerprint, severity, service, title, evidence, owner, blocker, approval_needed)
    VALUES (
      'cron_failure:' || r.jobname,
      'high',
      'pg_cron:' || r.jobname,
      'Scheduled job ' || r.jobname || ' is failing',
      jsonb_build_object('latest_failure', r.start_time,
                         'sample_error', left(coalesce(r.return_message, ''), 300),
                         'runid', r.runid,
                         'source', 'cron.job_run_details via gsl_cron_failure_watch'),
      'Muse',
      'Job runs are failing; downstream effect depends on the job',
      'None to acknowledge. Remediation is separate work and needs Carlos approval if it changes production behavior.'
    )
    ON CONFLICT (fingerprint) WHERE status IN ('open', 'acknowledged')
    DO UPDATE SET occurrence_count = public.monitoring_alerts.occurrence_count + 1,
                  last_seen_at = now(),
                  evidence = EXCLUDED.evidence,
                  status = CASE
                    WHEN public.monitoring_alerts.status = 'acknowledged'
                     AND public.monitoring_alerts.acknowledged_at < now() - interval '24 hours'
                    THEN 'open' ELSE public.monitoring_alerts.status END;

    BEGIN
      INSERT INTO public.notifications
        (user_id, role, type, title, message, metadata, link, read, dedup_key)
      SELECT p.id, 'admin', 'cron_failure',
             'Scheduled job failing: ' || r.jobname,
             'A scheduled job run failed. Open Smart Monitoring for the alert detail.',
             jsonb_build_object('jobname', r.jobname, 'runid', r.runid,
                                'source', 'gsl_cron_failure_watch'),
             '/admin', false,
             'cron-failure:' || r.runid::text || ':' || p.id::text
      FROM public.profiles p WHERE p.role = 'admin';
    EXCEPTION WHEN OTHERS THEN NULL;
    END;

    v_count := v_count + 1;
  END LOOP;

  SELECT max(runid) INTO v_max_runid FROM cron.job_run_details;
  UPDATE public.cron_failure_watch_state
  SET last_runid = greatest(last_runid, coalesce(v_max_runid, last_runid)),
      updated_at = now()
  WHERE id = true;
  RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.gsl_cron_failure_watch() FROM PUBLIC, anon, authenticated;

-- Hourly at :35, offset from reminder-engine (:10) and the monitoring
-- scan (:25). Guarded so a database without pg_cron skips scheduling.
DO $$
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cron-failure-watch') THEN
    PERFORM cron.schedule('cron-failure-watch', '35 * * * *',
                          'select public.gsl_cron_failure_watch();');
  END IF;
END $$;

-- ── 6. Queue item 16: admin percentage service credit ───────────────
-- One admin side field set at pricing, before payment. The credit
-- lives and dies on this one job: no stored balance, no wallet, no
-- carry forward. Composition with the gap fixes price integrity,
-- settled here and documented in TAIL_FIXES_RESULTS.md:
--   * jobs.price always stays the FULL priced amount. The credit is
--     stored beside it, never netted into it, so the operator payout
--     base and the gap fixes payout recompute keep reading the full
--     amount.
--   * gsl_set_job_service_credit refuses a paid job outright, so a
--     credit can never be attached after the price lock has stamped.
--   * At payment, the price lock guard below stamps paid_amount_cents
--     with what the client actually pays (the client due figure),
--     while locked_price_cents stamps the full priced amount.
--   * Referral qualifying spend reads paid_amount_cents (gap fixes),
--     so it counts what the client paid and cleared, never the full
--     price, with no change needed in that function.
ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS service_credit_percent integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS service_credit_reason text,
  ADD COLUMN IF NOT EXISTS service_credit_approved_by text,
  ADD COLUMN IF NOT EXISTS service_credit_set_by uuid,
  ADD COLUMN IF NOT EXISTS service_credit_set_at timestamptz,
  ADD COLUMN IF NOT EXISTS service_credit_amount_cents integer,
  ADD COLUMN IF NOT EXISTS service_credit_client_due_cents integer;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_service_credit_percent_range') THEN
    ALTER TABLE public.jobs ADD CONSTRAINT jobs_service_credit_percent_range
      CHECK (service_credit_percent >= 0 AND service_credit_percent <= 100);
  END IF;
END $$;

COMMENT ON COLUMN public.jobs.service_credit_percent IS
  'Admin percentage service credit set at pricing (queue item 16). 0 means no credit and the job renders and pays exactly as before. The client pays price reduced by this percentage; the operator payout is always computed on the full price.';
COMMENT ON COLUMN public.jobs.service_credit_client_due_cents IS
  'What the client actually pays for this job after the percentage service credit, in cents. Stamped into paid_amount_cents at payment by the price lock guard.';

DO $$ BEGIN
  IF to_regclass('public.quotes') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.quotes
      ADD COLUMN IF NOT EXISTS service_credit_percent integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS service_credit_reason text,
      ADD COLUMN IF NOT EXISTS service_credit_approved_by text,
      ADD COLUMN IF NOT EXISTS service_credit_amount_cents integer,
      ADD COLUMN IF NOT EXISTS service_credit_client_due_cents integer';
  END IF;
END $$;

-- The math in one place. Credit rounds to the nearest cent on the
-- full priced amount; the client due is the remainder, so the two
-- always sum back to the full price.
CREATE OR REPLACE FUNCTION public.gsl_service_credit_amounts(
  p_full_price_cents integer, p_percent integer)
RETURNS TABLE (credit_cents integer, client_due_cents integer)
LANGUAGE sql IMMUTABLE
AS $function$
  SELECT round(greatest(coalesce(p_full_price_cents, 0), 0)
               * greatest(least(coalesce(p_percent, 0), 100), 0) / 100.0)::integer,
         greatest(coalesce(p_full_price_cents, 0), 0)
           - round(greatest(coalesce(p_full_price_cents, 0), 0)
                   * greatest(least(coalesce(p_percent, 0), 100), 0) / 100.0)::integer
$function$;
REVOKE ALL ON FUNCTION public.gsl_service_credit_amounts(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_service_credit_amounts(integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_set_job_service_credit(
  p_job_id uuid,
  p_percent integer,
  p_reason text DEFAULT NULL,
  p_approved_by text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_full integer;
  v_credit integer;
  v_due integer;
  v_payout numeric;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  IF p_percent IS NULL OR p_percent < 0 OR p_percent > 100 THEN
    RAISE EXCEPTION 'Service credit percentage must be between 0 and 100';
  END IF;
  IF p_percent > 0 THEN
    IF char_length(trim(coalesce(p_reason, ''))) < 3 THEN
      RAISE EXCEPTION 'A service credit requires a short reason';
    END IF;
    IF char_length(trim(coalesce(p_approved_by, ''))) < 1 THEN
      RAISE EXCEPTION 'A service credit requires who approved it';
    END IF;
  END IF;

  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Job not found'; END IF;
  IF v_job.payment_status IN ('paid', 'partially_refunded')
     OR v_job.locked_price_cents IS NOT NULL THEN
    RAISE EXCEPTION 'Service credit is set at pricing, before payment. This job is already paid, so its price is locked.';
  END IF;
  v_full := round(coalesce(v_job.price, 0) * 100)::integer;
  IF v_full <= 0 THEN
    RAISE EXCEPTION 'Price the job before setting a service credit';
  END IF;

  SELECT credit_cents, client_due_cents INTO v_credit, v_due
  FROM public.gsl_service_credit_amounts(v_full, p_percent);

  -- The operator payout is always computed on the FULL priced amount.
  -- An existing payout (already computed on the full price at pricing)
  -- is left exactly as it stands; a missing one is derived from the
  -- stamped payout ratio, or the standard 85 percent operator share,
  -- on the full amount. The credit never reduces it.
  v_payout := v_job.payout_amount;
  IF v_payout IS NULL THEN
    v_payout := round((v_full / 100.0) * coalesce(v_job.payout_ratio, 0.85), 2);
  END IF;

  UPDATE public.jobs
  SET service_credit_percent = p_percent,
      service_credit_reason = CASE WHEN p_percent > 0 THEN trim(p_reason) ELSE NULL END,
      service_credit_approved_by = CASE WHEN p_percent > 0 THEN trim(p_approved_by) ELSE NULL END,
      service_credit_set_by = auth.uid(),
      service_credit_set_at = now(),
      service_credit_amount_cents = v_credit,
      service_credit_client_due_cents = v_due,
      payout_amount = v_payout
  WHERE id = p_job_id;

  IF to_regclass('public.quotes') IS NOT NULL THEN
    EXECUTE 'UPDATE public.quotes
             SET service_credit_percent = $1,
                 service_credit_reason = $2,
                 service_credit_approved_by = $3,
                 service_credit_amount_cents = $4,
                 service_credit_client_due_cents = $5
             WHERE job_id = $6'
    USING p_percent,
          CASE WHEN p_percent > 0 THEN trim(p_reason) ELSE NULL END,
          CASE WHEN p_percent > 0 THEN trim(p_approved_by) ELSE NULL END,
          v_credit, v_due, p_job_id;
  END IF;

  RETURN jsonb_build_object(
    'status', 'set',
    'job_id', p_job_id,
    'percent', p_percent,
    'full_price_cents', v_full,
    'credit_cents', v_credit,
    'client_due_cents', v_due,
    'payout_amount_cents', round(v_payout * 100)::integer,
    'payout_base_cents', v_full
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_set_job_service_credit(uuid, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_set_job_service_credit(uuid, integer, text, text) TO authenticated;

-- Price lock guard, carried forward from the gap fixes version with
-- one change, marked inline: when a percentage service credit is set,
-- the amount stamped at payment is the client due figure, because
-- that is what the client actually pays. locked_price_cents still
-- stamps the FULL priced amount, and the payout ratio still derives
-- from payout over the full price.
CREATE OR REPLACE FUNCTION public.gsl_guard_paid_job_price()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.payment_status = 'paid' AND NEW.price IS NOT NULL THEN
      NEW.locked_price_cents := coalesce(NEW.locked_price_cents, round(NEW.price * 100)::integer);
      -- TAIL FIX (item 16): paid stamp is the client due when a credit is set.
      NEW.paid_amount_cents := coalesce(NEW.paid_amount_cents,
        CASE WHEN coalesce(NEW.service_credit_percent, 0) > 0
             THEN coalesce(NEW.service_credit_client_due_cents, NEW.locked_price_cents)
             ELSE NEW.locked_price_cents END);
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
    -- TAIL FIX (item 16): paid stamp is the client due when a credit is set.
    NEW.paid_amount_cents := coalesce(NEW.paid_amount_cents,
      CASE WHEN coalesce(NEW.service_credit_percent, 0) > 0
           THEN coalesce(NEW.service_credit_client_due_cents, NEW.locked_price_cents)
           ELSE NEW.locked_price_cents END);
    NEW.price_locked_at := coalesce(NEW.price_locked_at, now());
    IF NEW.payout_amount IS NOT NULL AND NEW.price > 0 THEN
      NEW.payout_ratio := coalesce(NEW.payout_ratio, NEW.payout_amount / NEW.price);
    END IF;
  END IF;
  IF OLD.payment_status IS DISTINCT FROM 'paid' AND NEW.payment_status = 'paid'
     AND NEW.price IS NOT NULL THEN
    -- The payment transition itself: stamp the lock at the full price
    -- and the paid amount at what the client actually pays (the
    -- client due figure when a credit is set, else the full price).
    NEW.locked_price_cents := coalesce(NEW.locked_price_cents, round(NEW.price * 100)::integer);
    NEW.paid_amount_cents := coalesce(NEW.paid_amount_cents,
      CASE WHEN coalesce(NEW.service_credit_percent, 0) > 0
           THEN coalesce(NEW.service_credit_client_due_cents, NEW.locked_price_cents)
           ELSE NEW.locked_price_cents END);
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

-- Rollback:
-- Re apply 20270102_capacity_gate.sql section 12 for the prior
-- gsl_capacity_job_state, 20270103_gap_fixes.sql section 2 for the
-- prior gsl_guard_paid_job_price, and section 3 for the prior
-- gsl_dispatch_blockers (identical agreement rule).
-- SELECT cron.unschedule('cron-failure-watch');
-- SELECT cron.unschedule('hourly-reminder-engine'); then re schedule it
--   from the job definition saved before shipping (its prior command
--   carried a secret value, so it is deliberately not reproduced here).
-- DROP FUNCTION IF EXISTS public.gsl_cron_failure_watch();
-- DROP TABLE IF EXISTS public.cron_failure_watch_state;
-- DROP FUNCTION IF EXISTS public.gsl_set_job_service_credit(uuid, integer, text, text);
-- DROP FUNCTION IF EXISTS public.gsl_service_credit_amounts(integer, integer);
-- ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_service_credit_percent_range,
--   DROP COLUMN IF EXISTS service_credit_percent,
--   DROP COLUMN IF EXISTS service_credit_reason,
--   DROP COLUMN IF EXISTS service_credit_approved_by,
--   DROP COLUMN IF EXISTS service_credit_set_by,
--   DROP COLUMN IF EXISTS service_credit_set_at,
--   DROP COLUMN IF EXISTS service_credit_amount_cents,
--   DROP COLUMN IF EXISTS service_credit_client_due_cents;
-- ALTER TABLE public.quotes DROP COLUMN IF EXISTS service_credit_percent,
--   DROP COLUMN IF EXISTS service_credit_reason,
--   DROP COLUMN IF EXISTS service_credit_approved_by,
--   DROP COLUMN IF EXISTS service_credit_amount_cents,
--   DROP COLUMN IF EXISTS service_credit_client_due_cents;
-- ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_role_check;
-- Then re add the prior notifications role check allowing admin and
-- landscaper only, if rolling item 11 back is really intended.
