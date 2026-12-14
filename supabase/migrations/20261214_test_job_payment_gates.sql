-- Record deployed test-job payment-gate exceptions (Dec 14, 2026)
-- These changes were deployed live in Supabase during the admin TEST
-- override flow test; this migration records them in the repo so the
-- database state is reproducible. Safe to re-run.
--
-- Problem: unpaid TEST jobs (is_test_data = true, marked assignable via
-- admin_mark_test_job_assignable with no payment taken) were blocked
-- from starting/completing by two payment gates:
--   1. CHECK constraint chk_work_requires_payment on public.jobs
--   2. Trigger function enforce_payment_before_work()
-- Fix: both gates now exempt is_test_data = true jobs. Real jobs still
-- require payment_status = 'paid' before work statuses. Test jobs stay
-- unpaid, so revenue (payment_status = 'paid') and payout remain excluded.

-- Ensure the flag column exists (also added by
-- 20261214_admin_test_override.sql).
ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS is_test_data boolean NOT NULL DEFAULT false;

-- 1. CHECK constraint with is_test_data exception.
ALTER TABLE public.jobs
  DROP CONSTRAINT IF EXISTS chk_work_requires_payment;

ALTER TABLE public.jobs
  ADD CONSTRAINT chk_work_requires_payment
  CHECK (
    is_test_data = true
    OR status NOT IN ('active', 'in_progress', 'completed_pending_review', 'completed')
    OR payment_status = 'paid'
  );

-- 2. Trigger function with is_test_data bypass (work start + completion).
CREATE OR REPLACE FUNCTION public.enforce_payment_before_work()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Marked TEST jobs may start and complete without payment.
  IF NEW.is_test_data = true THEN
    RETURN NEW;
  END IF;

  IF NEW.status IN ('active', 'in_progress', 'completed_pending_review', 'completed')
     AND coalesce(NEW.payment_status, '') <> 'paid' THEN
    RAISE EXCEPTION 'Payment required before work can start or complete (job %, status %, payment_status %)',
      NEW.id, NEW.status, coalesce(NEW.payment_status, 'none');
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_payment_before_work ON public.jobs;
CREATE TRIGGER enforce_payment_before_work
  BEFORE INSERT OR UPDATE OF status, payment_status, is_test_data
  ON public.jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_payment_before_work();
