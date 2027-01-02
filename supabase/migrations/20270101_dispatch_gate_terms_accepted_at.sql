-- ─────────────────────────────────────────────────────────────────────────────
-- Queued build item 10: dispatch gate / onboarding checklist agreement parity.
-- Step 1 of the Marketplace Workflow Blueprint build (Jan 1, 2027).
--
-- Problem (QUEUED_BUILD_DECISIONS_AND_CLEANUP.md, Part 2, item 10):
-- public.gsl_dispatch_blockers counted the vendor agreement ONLY from a
-- public.vendor_terms_acceptances row for version '2026-12-15-v1', while the
-- onboarding checklist (src/lib/onboardingChecklist.ts,
-- supabase/functions/_shared/onboardingChecklist.ts) accepts EITHER that row
-- OR landscapers.terms_accepted_at. Brad Green's record had to be reconciled
-- by hand on Dec 26, 2026 so the two would agree.
--
-- Fix: the gate now accepts terms_accepted_at too, exactly like the
-- checklist: agreement is satisfied when
--   landscapers.terms_accepted_at IS NOT NULL
--   OR a current-version vendor_terms_acceptances row exists.
-- Nothing else in the gate changes. In particular the Brad-only payout
-- override clause from 20261226_brad_payout_override.sql is carried over
-- verbatim: the override still waives ONLY the Stripe-payouts blocker, only
-- on the record pinned by the landscapers_payout_override_brad_only CHECK
-- constraint, and only while payout_override_expires_at is in the future.
--
-- Additive only. Rerunnable. No money movement. No data changes except the
-- defensive column add below.
--
-- Note on the column add: no migration in this tree creates
-- landscapers.terms_accepted_at, yet live code reads it
-- (src/components/landscaper/OnboardingChecklistCard.tsx,
-- supabase/functions/onboarding-checklist-email/index.ts), so the column is
-- assumed to exist in production from an unmigrated change. ADD COLUMN IF
-- NOT EXISTS makes this migration safe either way and records the column
-- in migration history from here on.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.landscapers
  ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;

COMMENT ON COLUMN public.landscapers.terms_accepted_at IS
  'When the operator accepted the vendor agreement, as stamped on the landscaper record. The dispatch gate (gsl_dispatch_blockers) and the onboarding checklist both accept this timestamp OR a vendor_terms_acceptances row for the current agreement version; either one satisfies the agreement item (queued build item 10, Jan 1, 2027).';

-- Full definition of gsl_dispatch_blockers as of
-- 20261226_brad_payout_override.sql, with exactly one change: the
-- 'vendor agreement missing' blocker now also clears on terms_accepted_at.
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
  IF l.available = false THEN b:=array_append(b,'unavailable'); END IF;
  -- Service/area fit when job known and data present
  IF coalesce(v_job_zip,'') <> '' AND coalesce(trim(l.service_zip_codes),'') <> '' AND position(v_job_zip in l.service_zip_codes)=0 AND NOT EXISTS (SELECT 1 FROM public.landscaper_work_areas w WHERE w.landscaper_id=l.id AND w.zip_code=v_job_zip) THEN b:=array_append(b,'job area not covered'); END IF;
  RETURN b;
END $function$;

-- Grants are preserved by CREATE OR REPLACE; restated for rerun safety,
-- matching 20261216_dispatch_readiness.sql.
REVOKE ALL ON FUNCTION public.gsl_dispatch_blockers(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_dispatch_blockers(uuid,uuid) TO authenticated;
