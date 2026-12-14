-- Admin test-job payment override (Dec 14, 2026, Carlos approved)
-- Purpose: let an admin make a marked TEST job assignable without a real
-- payment, so the full job flow can be tested without test charges.
-- Security design:
--   * payment_status is NEVER set to 'paid' by this override, so revenue
--     queries (payment_status='paid') and payout release stay blocked.
--   * Only jobs that are already is_test_data=true, or carry clear TEST
--     markers in name/email/address/service, can be flagged + overridden.
--   * Caller must be an admin (profiles.role='admin' or the admin email
--     allowlist mirrored from the frontend AuthContext).
--   * payout_amount is zeroed and payout_status set to 'not_ready' at override time (live jobs_payout_status_check allows unpaid/not_ready/pending_review/ready/ready_for_release/processing/paid/released/failed/disputed; 'held' is NOT allowed live despite 9999_v1_payout_readiness_schema.sql; 'not_ready' also keeps earnings queries, which exclude not_ready, from counting the test job).
-- Deploy: run this file in the Supabase SQL editor (project owner
-- cmatthews@greenscapelux.com). Frontend deploys via Vercel from main.

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS is_test_data boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS test_payment_override_at timestamptz,
  ADD COLUMN IF NOT EXISTS test_payment_override_by uuid;

COMMENT ON COLUMN public.jobs.test_payment_override_at IS
  'Set only by admin_mark_test_job_assignable() for is_test_data jobs. Does not mean the client paid; payment_status stays unpaid so revenue/payout remain excluded.';

CREATE OR REPLACE FUNCTION public.admin_mark_test_job_assignable(p_job_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_is_admin boolean := false;
  v_job public.jobs%ROWTYPE;
  v_test_evidence boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_uid AND p.role = 'admin'
  ) INTO v_is_admin;

  IF NOT v_is_admin AND v_email IN ('admin.1@greenscapelux.com', 'bgreen@greenscapelux.com') THEN
    v_is_admin := true;
  END IF;

  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Job not found';
  END IF;

  IF v_job.payment_status = 'paid' THEN
    RAISE EXCEPTION 'Job is already paid; override not needed';
  END IF;

  IF v_job.status NOT IN ('priced', 'available', 'scheduled') THEN
    RAISE EXCEPTION 'Job must be priced before test override (current: %)', coalesce(v_job.status, 'none');
  END IF;

  v_test_evidence :=
    v_job.is_test_data = true
    OR coalesce(v_job.customer_name, '') ILIKE '%test%'
    OR coalesce(v_job.client_email, '') ILIKE '%test%'
    OR coalesce(v_job.service_address, '') ILIKE '%test%'
    OR coalesce(v_job.service_name, '') ILIKE '%test%';

  IF NOT v_test_evidence THEN
    RAISE EXCEPTION 'Override is only for marked test jobs (is_test_data or TEST in name/email/address/service)';
  END IF;

  UPDATE public.jobs
  SET is_test_data = true,
      test_payment_override_at = now(),
      test_payment_override_by = v_uid,
      payout_amount = 0,
      payout_status = 'not_ready',
      updated_at = now()
  WHERE id = p_job_id
  RETURNING * INTO v_job;

  RETURN jsonb_build_object(
    'id', v_job.id,
    'is_test_data', v_job.is_test_data,
    'test_payment_override_at', v_job.test_payment_override_at,
    'payment_status', v_job.payment_status,
    'status', v_job.status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_mark_test_job_assignable(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_mark_test_job_assignable(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_mark_test_job_assignable(uuid) TO authenticated;
