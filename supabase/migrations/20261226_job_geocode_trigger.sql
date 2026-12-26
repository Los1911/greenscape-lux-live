-- ── Geocode every new job at creation, on every path (Dec 26, 2026) ────
--
-- Problem: only the public quote path (create-quote-and-job-public)
-- remembered to call the deployed geocode-job-address Edge Function.
-- Jobs created by the partner convert-to-job RPC, the admin Create Job
-- modal, or recurring-series generation landed with NULL coordinates,
-- which silently broke route optimization and geofencing for them.
--
-- Fix: an AFTER INSERT trigger on public.jobs queues a fire-and-forget
-- pg_net call to geocode-job-address whenever a job is created without
-- coordinates. This covers every creation path regardless of client.
--
-- Safety: the trigger body is fully exception-guarded — a geocoding
-- failure can NEVER block or fail a job insert. The geocoder itself
-- refuses incomplete addresses (no city/state/ZIP), so those jobs keep
-- NULL coordinates (never 0,0) and surface as "needs coordinates" in
-- the admin route optimizer. The service key is read from Vault at call
-- time; no key value is stored in this migration or in any client.

CREATE OR REPLACE FUNCTION public.gsl_request_job_geocode()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'net', 'vault'
AS $$
DECLARE
  v_key text;
BEGIN
  BEGIN
    SELECT decrypted_secret INTO v_key
      FROM vault.decrypted_secrets
     WHERE name = 'service_role_key';
    IF v_key IS NULL THEN
      RETURN NEW;
    END IF;
    PERFORM net.http_post(
      url := 'https://mwvcbedvnimabfwubazz.supabase.co/functions/v1/geocode-job-address',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_key,
        'apikey', v_key
      ),
      body := jsonb_build_object('jobId', NEW.id, 'source', 'job-insert-trigger')
    );
  EXCEPTION WHEN OTHERS THEN
    -- Geocoding is best-effort. Never let it fail a job insert.
    RAISE WARNING 'gsl_request_job_geocode failed for job %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_jobs_request_geocode ON public.jobs;
CREATE TRIGGER trg_jobs_request_geocode
  AFTER INSERT ON public.jobs
  FOR EACH ROW
  WHEN (NEW.location_lat IS NULL)
  EXECUTE FUNCTION public.gsl_request_job_geocode();

-- One-shot backfill helper: queue a geocode request for every existing
-- job that still has no coordinates. Returns how many were queued.
-- Safe to re-run: the geocoder refuses incomplete addresses and
-- preserves coordinates that already exist.
CREATE OR REPLACE FUNCTION public.gsl_backfill_job_geocodes()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'net', 'vault'
AS $$
DECLARE
  v_key text;
  v_job record;
  v_count integer := 0;
BEGIN
  SELECT decrypted_secret INTO v_key
    FROM vault.decrypted_secrets
   WHERE name = 'service_role_key';
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'service_role_key not found in vault';
  END IF;
  FOR v_job IN
    SELECT id FROM public.jobs WHERE location_lat IS NULL ORDER BY created_at
  LOOP
    PERFORM net.http_post(
      url := 'https://mwvcbedvnimabfwubazz.supabase.co/functions/v1/geocode-job-address',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_key,
        'apikey', v_key
      ),
      body := jsonb_build_object('jobId', v_job.id, 'source', 'backfill-dec26')
    );
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION public.gsl_backfill_job_geocodes() FROM PUBLIC, anon, authenticated;
