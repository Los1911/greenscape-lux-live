-- ── Job message alerts outside the app (Dec 26, 2026) ────────────────
--
-- Problem (verified by live audit, Dec 26, 2026): a job message only
-- ever produced an in-app notifications row for the other participant.
-- No email, SMS, or push left the system, and the admin was never a
-- recipient — so a client or landscaper who did not sign in never
-- learned a message existed. A paying client's August 2026 messages
-- sat unanswered for months this way (the Whitney case).
--
-- Live-state note: production's in-app path is the trigger
-- trg_notify_job_message → notify_job_message(). The Dec 15 repo
-- migration (20261215_messaging_fix.sql, gsl_notify_job_message) was
-- never applied live. This migration is ADDITIVE: it does not touch
-- the live in-app trigger; it adds the missing out-of-app alerts.
--
-- What this installs, AFTER INSERT on public.job_messages:
--   1. In-app: a notifications row for every admin profile (the live
--      trigger only notifies job participants). Same column shape and
--      'new_message' type as notify_job_message(); dedup_key-guarded
--      so a re-run can never double-insert.
--   2. Email: a fire-and-forget pg_net POST to the job-message-notify
--      Edge Function (service key read from Vault at call time — the
--      geocoding pattern, 20261226_job_geocode_trigger.sql). The
--      function emails the other participant and alerts the admin.
--
-- Human gate (both layers): only sender_role IN ('client','landscaper',
-- 'admin') can alert. The cancel/reschedule RPCs insert canned rows
-- labeled sender_role='admin' with the REQUESTING user as sender_id;
-- an 'admin' row therefore only alerts when the sender is a genuine
-- admin (admin profile, or an allowlisted admin email — mirroring
-- public.gsl_is_admin()). Any other role ('system' or future) never
-- alerts. The Edge Function re-applies the same rules via the shared
-- planner before sending, and suppresses email entirely on test jobs.
--
-- Safety: everything is exception-guarded — an alert failure can NEVER
-- block or fail a message insert.

CREATE OR REPLACE FUNCTION public.gsl_request_job_message_alerts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'net', 'vault'
AS $$
DECLARE
  v_key text;
  v_sender_name text;
  v_display_id text;
BEGIN
  -- Non-human roles never alert.
  IF NEW.sender_role NOT IN ('client', 'landscaper', 'admin') THEN
    RETURN NEW;
  END IF;

  -- Canned cancel/reschedule rows wear sender_role='admin' but their
  -- sender is the requesting client/landscaper. Only a genuine admin
  -- post may alert.
  IF NEW.sender_role = 'admin' AND NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = NEW.sender_id AND p.role = 'admin'
  ) AND NOT EXISTS (
    SELECT 1 FROM auth.users u WHERE u.id = NEW.sender_id
      AND lower(u.email) IN ('cmatthews@greenscapelux.com', 'admin.1@greenscapelux.com')
  ) THEN
    RETURN NEW;
  END IF;

  -- 1. In-app admin rows (best effort; matches the live trigger's shape).
  BEGIN
    SELECT coalesce(p.full_name, p.email, 'Someone') INTO v_sender_name
      FROM public.profiles p WHERE p.id = NEW.sender_id;
    SELECT j.display_id INTO v_display_id FROM public.jobs j WHERE j.id = NEW.job_id;
    INSERT INTO public.notifications (user_id, role, type, title, message, metadata, read, dedup_key)
    SELECT a.id, 'admin', 'new_message', 'New job message',
           coalesce(v_sender_name, 'Someone') || ' sent a message on job ' || coalesce(v_display_id, ''),
           jsonb_build_object('job_id', NEW.job_id, 'message_id', NEW.id),
           false,
           'jobmsg-admin:' || NEW.id::text || ':' || a.id::text
      FROM public.profiles a
     WHERE a.role = 'admin' AND a.id <> NEW.sender_id
    ON CONFLICT (dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  -- 2. Email alerts via the Edge Function (fire-and-forget).
  BEGIN
    SELECT decrypted_secret INTO v_key
      FROM vault.decrypted_secrets
     WHERE name = 'service_role_key';
    IF v_key IS NOT NULL THEN
      PERFORM net.http_post(
        url := 'https://mwvcbedvnimabfwubazz.supabase.co/functions/v1/job-message-notify',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || v_key,
          'apikey', v_key
        ),
        body := jsonb_build_object('messageId', NEW.id, 'jobId', NEW.job_id, 'source', 'job-message-trigger')
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'gsl_request_job_message_alerts failed for message %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_gsl_job_message_alerts ON public.job_messages;
CREATE TRIGGER trg_gsl_job_message_alerts
  AFTER INSERT ON public.job_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.gsl_request_job_message_alerts();
