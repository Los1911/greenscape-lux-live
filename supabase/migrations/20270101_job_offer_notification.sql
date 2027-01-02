-- ─────────────────────────────────────────────────────────────────────────────
-- Offer notification for gsl_offer_job (Jan 1, 2027).
--
-- Gap closed: PR #104's offer mechanic (20270101_job_offer_decline.sql)
-- wrote the job_assignments 'offered' row and notified NOBODY. The
-- operator only learned about an offer by opening the app.
--
-- What this does: gsl_offer_job is re created with ONE added block,
-- after the offer row is inserted and before it returns. The block
-- inserts an in app notification row for the offered landscaper into
-- public.notifications, type 'job_assigned' (already in the type list
-- documented by 9999_enhanced_notification_system.sql), addressed to
-- the landscaper record's auth user (landscapers.user_id).
--
-- Notifications table shape, verified against PRODUCTION on Jan 1,
-- 2027 through the ops plugin read only route (information_schema):
--   id uuid default gen_random_uuid(), user_id uuid NOT NULL,
--   role text NOT NULL default 'client', message text NOT NULL,
--   link text, read boolean default false, created_at timestamptz
--   default now(), type text default 'general', metadata jsonb
--   default '{}', title text default '', dedup_key text.
-- That is the shape 20261226_job_message_email_alerts.sql also writes
-- (user_id, role, type, title, message, metadata, read, dedup_key).
-- The older repo definition (9999_create_notifications_system.sql)
-- differs: it has a `data` jsonb column and no role, metadata, link
-- or dedup_key. Because the two shapes disagree, the insert below
-- tries the production shape first and, on ANY error, falls back to
-- the repo shape; a failure of both is swallowed with a WARNING, in
-- the tree's established pattern (20261215_messaging_fix.sql wraps
-- notification inserts so schema drift can never block the real
-- write). A notification problem can therefore NEVER fail an offer.
-- The function stays SECURITY DEFINER, so the insert is not subject
-- to the caller's RLS insert policy, exactly like the other RPC
-- notification writes in this tree.
--
-- The client side half (src/lib/jobOffers.ts) additionally invokes the
-- deployed notify-job-event edge function after a successful offer,
-- mirroring NewRequests.tsx, so email and SMS can follow the in app
-- row. The two halves are not duplicates: this block is the durable
-- in app row; the edge invocation is the out of app fan out, and the
-- dedup_key ('job-offer:' || assignment id) keeps this row single
-- per offer even if the RPC were somehow replayed.
--
-- Additive only. Rerunnable (CREATE OR REPLACE, identical offer logic
-- apart from the notification block). No existing migration edited.
-- No data changes beyond the notification row the RPC writes when
-- called.
-- ─────────────────────────────────────────────────────────────────────────────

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
    RAISE EXCEPTION 'job already % to this operator', v_existing.status;
  END IF;

  IF EXISTS (SELECT 1 FROM public.job_assignments
              WHERE job_id = p_job_id AND status IN ('offered', 'assigned', 'accepted')) THEN
    RAISE EXCEPTION 'job already has an open offer or assignment';
  END IF;
  IF v_job.landscaper_id IS NOT NULL THEN
    RAISE EXCEPTION 'job already assigned';
  END IF;

  v_blockers := public.gsl_dispatch_blockers(p_landscaper_id, p_job_id);
  IF coalesce(array_length(v_blockers, 1), 0) > 0 THEN
    RAISE EXCEPTION 'Operator not dispatch-ready: %', array_to_string(v_blockers, ', ');
  END IF;

  INSERT INTO public.job_assignments (job_id, landscaper_id, status, assigned_at, offered_at)
  VALUES (p_job_id, p_landscaper_id, 'offered', now(), now())
  RETURNING * INTO v_row;

  -- ── OFFER NOTIFICATION (added Jan 1, 2027) ────────────────────────
  -- In app row for the offered operator. Best effort only: any failure
  -- here is swallowed so the offer itself can never be blocked by a
  -- notification problem or by notifications schema drift.
  BEGIN
    SELECT user_id INTO v_landscaper_user
      FROM public.landscapers WHERE id = p_landscaper_id;
    IF v_landscaper_user IS NOT NULL THEN
      BEGIN
        -- Production shape (verified Jan 1, 2027; see header).
        INSERT INTO public.notifications
          (user_id, role, type, title, message, metadata, link, read, dedup_key)
        VALUES (
          v_landscaper_user,
          'landscaper',
          'job_assigned',
          'New Job Offer',
          'You have been offered a new job (job ' || p_job_id::text ||
            '). Open your jobs page to review it and respond.',
          jsonb_build_object(
            'job_id', p_job_id,
            'landscaper_id', p_landscaper_id,
            'assignment_id', v_row.id,
            'link', '/landscaper-dashboard/jobs'
          ),
          '/landscaper-dashboard/jobs',
          false,
          'job-offer:' || v_row.id::text
        );
      EXCEPTION WHEN OTHERS THEN
        -- Repo shape fallback (9999_create_notifications_system.sql:
        -- a `data` column, no role / metadata / link / dedup_key).
        INSERT INTO public.notifications
          (user_id, type, title, message, data, read)
        VALUES (
          v_landscaper_user,
          'job_assigned',
          'New Job Offer',
          'You have been offered a new job (job ' || p_job_id::text ||
            '). Open your jobs page to review it and respond.',
          jsonb_build_object(
            'job_id', p_job_id,
            'landscaper_id', p_landscaper_id,
            'assignment_id', v_row.id,
            'link', '/landscaper-dashboard/jobs'
          ),
          false
        );
      END;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'gsl_offer_job notification failed for job %: %', p_job_id, SQLERRM;
  END;

  RETURN v_row;
END $function$;

REVOKE ALL ON FUNCTION public.gsl_offer_job(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_offer_job(uuid, uuid) TO authenticated;
