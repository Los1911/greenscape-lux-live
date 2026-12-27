-- ─────────────────────────────────────────────────────────────────────────────
-- Brad-only payout override — manual-settlement bridge (Dec 26, 2026).
-- Approved by Carlos Matthews, Dec 26, 2026.
--
-- Problem: Brad Green (50% owner, operator #1) has a Stripe Connect account
-- but payouts are not enabled, so the dispatch gate blocks assigning him any
-- job. Client prepay settles to the PLATFORM Stripe account by default
-- (verified Dec 26, 2026: create-checkout-session / create-payment-intent
-- use no transfer_data / destination / application_fee — the money lands in
-- the GSL business account, exactly as it did for GLX-J2243). The override
-- lets Brad work while his share is settled manually, for a fixed window.
--
-- Scope guards, by construction:
--   * A CHECK constraint pins payout_override to Brad's landscaper record
--     id — the flag cannot be set on any other operator without a future
--     migration (i.e. a future code change).
--   * The flag only counts while payout_override_expires_at is in the
--     future; readiness reverts automatically at expiry. No cron.
--   * ONLY the Stripe-payouts item is waived. Weekly capacity, insurance,
--     agreement, areas, trades and approval are untouched, in both the
--     shared checklist computation and the DB dispatch gate.
--   * Jobs Brad completes under an active override write a row to
--     payout_override_ledger (the amount OWED) and are never released
--     through Stripe Connect; admins settle the ledger manually.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Override fields on landscapers ──────────────────────────────────────────
ALTER TABLE public.landscapers
  ADD COLUMN IF NOT EXISTS payout_override boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payout_override_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS payout_override_note text;

-- Brad Green, begreenlawnmaintenance@gmail.com — the ONLY record that may
-- ever carry the flag (see header). Changing this requires a new migration.
ALTER TABLE public.landscapers
  DROP CONSTRAINT IF EXISTS landscapers_payout_override_brad_only;
ALTER TABLE public.landscapers
  ADD CONSTRAINT landscapers_payout_override_brad_only
  CHECK (payout_override IS NOT TRUE
         OR id = '91890b1f-e6ec-4124-85fd-10ce7509ab04'::uuid);

-- An active override always carries its expiry.
ALTER TABLE public.landscapers
  DROP CONSTRAINT IF EXISTS landscapers_payout_override_needs_expiry;
ALTER TABLE public.landscapers
  ADD CONSTRAINT landscapers_payout_override_needs_expiry
  CHECK (payout_override IS NOT TRUE OR payout_override_expires_at IS NOT NULL);

COMMENT ON COLUMN public.landscapers.payout_override IS
  'Brad-only manual-settlement override (Dec 26, 2026). When true and unexpired, the Stripe-payouts readiness item is satisfied and completed jobs are recorded in payout_override_ledger instead of being released via Stripe Connect. Pinned to Brad Green''s record by the landscapers_payout_override_brad_only CHECK constraint.';
COMMENT ON COLUMN public.landscapers.payout_override_expires_at IS
  'Override expiry. Set at activation to activation + 30 days. Readiness reverts automatically once this passes.';
COMMENT ON COLUMN public.landscapers.payout_override_note IS
  'Admin note recorded when the override is activated or changed.';

-- 2. Dispatch gate: honor the override for the Stripe blocker ONLY ───────────
-- Full original definition of gsl_dispatch_blockers with exactly one change:
-- the 'Stripe payouts not ready' blocker is skipped while an unexpired
-- override is on the record. The CHECK constraint above guarantees that can
-- only ever be Brad's record. Capacity and every other blocker are unchanged.
CREATE OR REPLACE FUNCTION public.gsl_dispatch_blockers(p_landscaper_id uuid, p_job_id uuid DEFAULT NULL::uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE l record; v_job_zip text; b text[] := '{}'; regulated boolean; open_jobs int;
BEGIN
  SELECT * INTO l FROM public.landscapers WHERE id=p_landscaper_id;
  IF NOT FOUND THEN RETURN ARRAY['operator not found']; END IF;
  IF p_job_id IS NOT NULL THEN SELECT property_zip INTO v_job_zip FROM public.jobs WHERE id=p_job_id; END IF;
  IF NOT coalesce(l.approved,false) THEN b:=array_append(b,'not approved'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vendor_terms_acceptances v WHERE v.agreement_version='2026-12-15-v1' AND (v.landscaper_id=l.id OR v.user_id=l.user_id)) THEN b:=array_append(b,'vendor agreement missing'); END IF;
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
  IF l.available = false THEN b:=array_append(b,'unavailable'); END IF;
  -- Service/area fit when job known and data present
  IF coalesce(v_job_zip,'') <> '' AND coalesce(trim(l.service_zip_codes),'') <> '' AND position(v_job_zip in l.service_zip_codes)=0 AND NOT EXISTS (SELECT 1 FROM public.landscaper_work_areas w WHERE w.landscaper_id=l.id AND w.zip_code=v_job_zip) THEN b:=array_append(b,'job area not covered'); END IF;
  RETURN b;
END $function$;

-- 3. Manual-settlement ledger ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.payout_override_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL UNIQUE REFERENCES public.jobs(id),
  landscaper_id uuid NOT NULL REFERENCES public.landscapers(id),
  job_display_id text,
  gross_amount numeric NOT NULL,
  operator_share numeric NOT NULL,
  platform_commission numeric NOT NULL,
  completed_at timestamptz,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  settled boolean NOT NULL DEFAULT false,
  settled_at timestamptz,
  settled_amount numeric,
  settled_method text,
  settled_by uuid,
  settled_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.payout_override_ledger IS
  'Manual-settlement ledger for the Brad-only payout override (Dec 26, 2026). One row per job completed under an active override: what GSL owes the operator outside Stripe Connect, and whether/how it was settled manually. Split math matches src/lib/payoutCalculation.ts (15% platform fee) and the GLX-J2243 reconciliation.';

ALTER TABLE public.payout_override_ledger ENABLE ROW LEVEL SECURITY;

-- Admins (gsl_is_admin: admin profile or Carlos/admin.1 mailboxes) can read
-- and update (settlement marking). Inserts happen only through the
-- SECURITY DEFINER trigger below — there is deliberately no INSERT policy.
DROP POLICY IF EXISTS payout_override_ledger_admin_all ON public.payout_override_ledger;
CREATE POLICY payout_override_ledger_admin_all ON public.payout_override_ledger
  FOR ALL TO authenticated
  USING (public.gsl_is_admin())
  WITH CHECK (public.gsl_is_admin());

-- The operator can read his own ledger rows (what he is owed / was paid).
DROP POLICY IF EXISTS payout_override_ledger_landscaper_read ON public.payout_override_ledger;
CREATE POLICY payout_override_ledger_landscaper_read ON public.payout_override_ledger
  FOR SELECT TO authenticated
  USING (landscaper_id IN (SELECT id FROM public.landscapers WHERE user_id = auth.uid()));

-- 4. Ledger write on completion under an active override ─────────────────────
-- Fires at the same moment the normal path would make the job payable:
-- the job lands in status 'completed' with payout_status 'pending' (set by
-- job-execution admin_approve). Share resolution mirrors
-- src/lib/payoutCalculation.ts resolvePayoutAmount: an authoritative
-- jobs.payout_amount wins, else 85% of (admin_price ?? price); the platform
-- commission is the remainder, matching GLX-J2243 ($45 → $38.25 / $6.75).
CREATE OR REPLACE FUNCTION public.gsl_record_payout_override_ledger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  l record;
  v_gross numeric;
  v_share numeric;
BEGIN
  IF NEW.status = 'completed'
     AND NEW.payout_status = 'pending'
     AND OLD.status IS DISTINCT FROM 'completed'
     AND coalesce(NEW.is_test_data, false) = false
     AND NEW.landscaper_id IS NOT NULL THEN
    SELECT * INTO l FROM public.landscapers WHERE id = NEW.landscaper_id;
    IF FOUND AND coalesce(l.payout_override, false) AND l.payout_override_expires_at > now() THEN
      v_gross := coalesce(NEW.admin_price, NEW.price, 0);
      v_share := CASE WHEN coalesce(NEW.payout_amount, 0) > 0
                      THEN NEW.payout_amount
                      ELSE round(v_gross * 0.85, 2) END;
      INSERT INTO public.payout_override_ledger
        (job_id, landscaper_id, job_display_id, gross_amount, operator_share,
         platform_commission, completed_at)
      VALUES
        (NEW.id, NEW.landscaper_id, NEW.display_id, v_gross, v_share,
         round(v_gross - v_share, 2), coalesce(NEW.completed_at, now()))
      ON CONFLICT (job_id) DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trg_gsl_payout_override_ledger ON public.jobs;
CREATE TRIGGER trg_gsl_payout_override_ledger
  AFTER UPDATE OF status, payout_status ON public.jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.gsl_record_payout_override_ledger();
