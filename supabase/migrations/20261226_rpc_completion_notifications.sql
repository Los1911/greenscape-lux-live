-- ── RPC completion notifications (Dec 26, 2026) ─────────────────────
--
-- Problem (silent-failure audit, Dec 26, 2026): jobs complete through
-- TWO paths. The job-execution Edge Function's 'complete' action
-- notifies the client (notify-job-event 'job_completed') and logs an
-- admin activity. The landscaper_complete_job RPC — the path the app
-- actually uses (src/lib/completeJob.ts, adopted because job-execution
-- "failed silently" for test-override jobs) — did NEITHER: no
-- completion email/SMS, no admin signal. And the review request
-- (send-review-request) was wired only into job-execution's
-- admin_approve action, so any job that reached 'completed' by
-- another route never produced one.
--
-- Fix, keeping ONE notification implementation (the deployed
-- notify-job-event / notify-admin-activity / send-review-request
-- functions) with the RPC + a status trigger as additional callers:
--
--   1. landscaper_complete_job now fires, after its UPDATE, the exact
--      notify-job-event 'job_completed' payload and the
--      notify-admin-activity 'job_completed_pending_review' payload
--      that job-execution's 'complete' action sends — via pg_net with
--      the Vault service key (the geocoding / job-message pattern),
--      exception-guarded so a notification failure can NEVER block or
--      fail a completion. Base definition below is the LIVE function
--      (fetched from production Dec 26, 2026) with only the
--      notification block and its DECLARE variables added.
--
--   2. A new AFTER UPDATE OF status trigger on jobs fires
--      send-review-request when a job transitions INTO 'completed'.
--      send-review-request itself refuses any job whose status is not
--      'completed', so completion-time (completed_pending_review) is
--      too early to call it — the 'completed' transition is the only
--      honest place. Guards:
--        - approved_by IS NOT NULL → job-execution's admin_approve
--          already calls send-review-request itself for that UPDATE;
--          stay silent to avoid a duplicate (its call regenerates the
--          review token, which would invalidate the first email's
--          link).
--        - test jobs and already-reviewed jobs never fire.
--        - a claim row in gsl_review_request_claims makes the fire
--          exactly-once per job, even if status bounces.
--
-- Safety: both blocks are exception-guarded; nothing here can fail a
-- job update or a completion.

-- ── 1. landscaper_complete_job + completion notifications ───────────

CREATE OR REPLACE FUNCTION public.landscaper_complete_job(p_job_id uuid, p_method text DEFAULT 'manual_override'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email',''));
  v_job public.jobs%ROWTYPE;
  v_is_assigned boolean := false;
  v_is_admin boolean := false;
  v_before int := 0; v_after int := 0;
  -- Added Dec 26, 2026 (notification parity block):
  v_key text;
  v_client_user uuid;
  v_phone text;
  v_landscaper_name text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_job FROM public.jobs WHERE id=p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Job not found'; END IF;
  v_is_assigned := v_job.assigned_to=v_uid OR EXISTS (
    SELECT 1 FROM public.landscapers l WHERE l.id=v_job.landscaper_id AND l.user_id=v_uid);
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=v_uid AND p.role='admin') INTO v_is_admin;
  IF NOT v_is_admin AND v_email IN ('admin.1@greenscapelux.com','bgreen@greenscapelux.com') THEN v_is_admin:=true; END IF;
  IF NOT v_is_assigned AND NOT v_is_admin THEN RAISE EXCEPTION 'You are not the assigned landscaper for this job'; END IF;
  IF v_job.status NOT IN ('active','in_progress') THEN
    RAISE EXCEPTION 'Job cannot be completed from status "%". Start the job first.', coalesce(v_job.status,'none');
  END IF;
  IF NOT coalesce(v_job.is_test_data,false) THEN
    SELECT count(*) FILTER (WHERE coalesce(to_jsonb(jp)->>'photo_type', to_jsonb(jp)->>'type')='before'),
           count(*) FILTER (WHERE coalesce(to_jsonb(jp)->>'photo_type', to_jsonb(jp)->>'type')='after')
      INTO v_before, v_after FROM public.job_photos jp WHERE jp.job_id=p_job_id;
    IF v_before=0 THEN RAISE EXCEPTION 'Please upload at least 1 before photo to complete this job.'; END IF;
    IF v_after=0 THEN RAISE EXCEPTION 'Please upload at least 1 after photo to complete this job.'; END IF;
    IF coalesce(v_job.payment_status,'') <> 'paid' THEN RAISE EXCEPTION 'Client payment is not confirmed for this job.'; END IF;
  END IF;
  UPDATE public.jobs SET
    status='completed_pending_review', completed_at=now(),
    completion_method=coalesce(nullif(p_method,''),'manual_override'),
    payout_amount=CASE WHEN coalesce(is_test_data,false) THEN 0 ELSE payout_amount END,
    payout_status=CASE WHEN coalesce(is_test_data,false) THEN 'not_ready' ELSE payout_status END,
    updated_at=now()
  WHERE id=p_job_id RETURNING * INTO v_job;

  -- ── NOTIFICATION PARITY (added Dec 26, 2026) ──────────────────────
  -- Mirror job-execution 'complete': notify-job-event 'job_completed'
  -- for the client + notify-admin-activity
  -- 'job_completed_pending_review'. Fire-and-forget via pg_net; any
  -- failure is swallowed so completion can never be blocked by it.
  BEGIN
    SELECT decrypted_secret INTO v_key
      FROM vault.decrypted_secrets
     WHERE name = 'service_role_key';
    IF v_key IS NOT NULL THEN
      v_client_user := coalesce(v_job.client_id, v_job.client_user_id, v_job.user_id);
      -- Client phone resolution mirrors job-execution's gp():
      -- job.customer_phone → users.phone → clients.phone.
      v_phone := nullif(trim(coalesce(v_job.customer_phone, '')), '');
      IF (v_phone IS NULL OR length(v_phone) < 7) AND v_client_user IS NOT NULL THEN
        SELECT nullif(trim(coalesce(u.phone, '')), '') INTO v_phone
          FROM public.users u WHERE u.id = v_client_user;
      END IF;
      IF (v_phone IS NULL OR length(v_phone) < 7) AND v_client_user IS NOT NULL THEN
        SELECT nullif(trim(coalesce(c.phone, '')), '') INTO v_phone
          FROM public.clients c WHERE c.user_id = v_client_user;
      END IF;
      IF v_phone IS NOT NULL AND length(v_phone) < 7 THEN v_phone := NULL; END IF;

      IF v_client_user IS NOT NULL THEN
        PERFORM net.http_post(
          url := 'https://mwvcbedvnimabfwubazz.supabase.co/functions/v1/notify-job-event',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || v_key,
            'apikey', v_key
          ),
          body := jsonb_build_object(
            'event', 'job_completed',
            'job_id', p_job_id,
            'user_id', v_client_user,
            'role', 'client',
            'title', 'Job Completed',
            'message', 'Pending review.',
            'metadata', jsonb_build_object('job_id', p_job_id),
            'link', '/client-dashboard/jobs',
            'phone', v_phone,
            'sms_message', 'GreenScape Lux: Service completed.'
          )
        );
      END IF;

      SELECT coalesce(l.business_name,
                      nullif(trim(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')), ''),
                      'Landscaper')
        INTO v_landscaper_name
        FROM public.landscapers l WHERE l.id = v_job.landscaper_id;

      PERFORM net.http_post(
        url := 'https://mwvcbedvnimabfwubazz.supabase.co/functions/v1/notify-admin-activity',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || v_key,
          'apikey', v_key
        ),
        body := jsonb_build_object(
          'event_type', 'job_completed_pending_review',
          'job_id', p_job_id,
          'related_user_id', v_uid,
          'payload', jsonb_build_object(
            'job_id', p_job_id,
            'customer_name', v_job.customer_name,
            'landscaper_name', v_landscaper_name,
            'service_type', coalesce(v_job.service_name, v_job.service_type),
            'completed_at', v_job.completed_at,
            'before_photos', v_before,
            'after_photos', v_after
          )
        )
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'landscaper_complete_job notifications failed for job %: %', p_job_id, SQLERRM;
  END;

  RETURN jsonb_build_object('id',v_job.id,'status',v_job.status,'completed_at',v_job.completed_at,
    'is_test_data',v_job.is_test_data,'payout_status',v_job.payout_status,'payout_amount',v_job.payout_amount);
END; $function$;

-- ── 2. Review request on the 'completed' transition ───────────────

CREATE TABLE IF NOT EXISTS public.gsl_review_request_claims (
  job_id uuid PRIMARY KEY,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT 'status_trigger'
);

ALTER TABLE public.gsl_review_request_claims ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.gsl_request_review_on_completed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'net', 'vault'
AS $$
DECLARE
  v_key text;
  v_claimed uuid;
BEGIN
  -- job-execution admin_approve sets approved_by in the same UPDATE
  -- and fires send-review-request itself — stay silent there.
  IF NEW.approved_by IS NOT NULL THEN RETURN NEW; END IF;
  -- Test jobs and already-reviewed jobs never fire.
  IF coalesce(NEW.is_test_data, false) THEN RETURN NEW; END IF;
  IF coalesce(NEW.review_submitted, false) THEN RETURN NEW; END IF;
  -- A previous send (by any path) stamps review_requested_at.
  IF NEW.review_requested_at IS NOT NULL THEN RETURN NEW; END IF;

  -- Exactly-once claim.
  INSERT INTO public.gsl_review_request_claims (job_id)
  VALUES (NEW.id)
  ON CONFLICT (job_id) DO NOTHING
  RETURNING job_id INTO v_claimed;
  IF v_claimed IS NULL THEN RETURN NEW; END IF;

  BEGIN
    SELECT decrypted_secret INTO v_key
      FROM vault.decrypted_secrets
     WHERE name = 'service_role_key';
    IF v_key IS NOT NULL THEN
      PERFORM net.http_post(
        url := 'https://mwvcbedvnimabfwubazz.supabase.co/functions/v1/send-review-request',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || v_key,
          'apikey', v_key
        ),
        body := jsonb_build_object('job_id', NEW.id)
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'gsl_request_review_on_completed failed for job %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_gsl_review_request_on_completed ON public.jobs;
CREATE TRIGGER trg_gsl_review_request_on_completed
  AFTER UPDATE OF status ON public.jobs
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM 'completed' AND NEW.status = 'completed')
  EXECUTE FUNCTION public.gsl_request_review_on_completed();
