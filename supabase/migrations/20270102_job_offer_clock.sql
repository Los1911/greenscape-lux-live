-- ─────────────────────────────────────────────────────────────────────────────
-- Job offer clock (Jan 2, 2027). Gear 2 of the workflow build.
-- Design: build-step1/OFFER_CLOCK_DESIGN.md.
--
-- What this adds, and nothing more:
--   * job_assignments.expires_at, set by gsl_offer_job at offer time to
--     now() plus the TTL from the one config function below.
--   * public.gsl_offer_ttl_hours(): the single place the 24 hour TTL
--     lives in SQL. Its TypeScript mirror is OFFER_TTL_HOURS in
--     src/lib/jobOffers.ts. The tree has no settings or config table,
--     so a named function is the config pattern used here.
--   * 'expired' added to the job_assignments status CHECK, additively,
--     with the same drop by definition loop the decline migration uses.
--   * gsl_offer_job re created: a fresh offer to an operator whose row
--     for the job is 'expired' reopens that row in place (the UNIQUE
--     (job_id, landscaper_id) row is reused), refreshing offered_at,
--     assigned_at and expires_at and clearing responded_at and
--     decline_reason. Declined, offered, assigned, accepted and
--     completed rows keep the existing refusal behavior. The operator
--     notification block from 20270101_job_offer_notification.sql is
--     carried over unchanged and runs for reopened offers too.
--   * gsl_accept_job_offer re created with one added check: an offer
--     whose expires_at has passed is refused with wording that says
--     plainly the offer expired, even if the sweep has not run yet.
--   * gsl_decline_job_offer re created with one added guard: an expired
--     row is terminal and cannot be rewritten as a decline.
--   * gsl_job_offer_history re created returning expires_at as well.
--   * public.gsl_expire_job_offers(): the hourly sweep. It expires
--     offered rows past deadline, sets responded_at, clears any stale
--     job pointer the way decline does, and writes one in app
--     notification per admin profile (profiles.role = 'admin', the
--     addressing pattern from 20261226_job_message_email_alerts.sql).
--     The notification block swallows every error, so a notification
--     problem can never fail the sweep. Expiry never offers the job
--     to anyone else.
--   * public.gsl_admin_offer_overview(): admin gated read of open
--     offers and recent expirations for the admin offers panel.
--   * pg_cron job 'offer-expiry-sweep' hourly at minute 15, offset
--     from the reminder engine (:10), monitoring scan (:25),
--     onboarding drip (:40) and comms scan (:45). Scheduling is
--     skipped with a warning when pg_cron is absent (local harness).
--
-- Additive only. Rerunnable. No existing migration edited. No money
-- movement. No data changes beyond the rows the functions write when
-- called and the cron registration.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. The one TTL config place.
CREATE OR REPLACE FUNCTION public.gsl_offer_ttl_hours()
RETURNS integer
LANGUAGE sql IMMUTABLE
AS $function$ SELECT 24 $function$;

COMMENT ON FUNCTION public.gsl_offer_ttl_hours() IS
  'The one config place for the job offer response deadline, in hours (24). Mirror: OFFER_TTL_HOURS in src/lib/jobOffers.ts.';

-- 2. Deadline column. Existing rows keep null, and a null deadline
-- never expires, so nothing live is surprised by this migration.
ALTER TABLE public.job_assignments
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

COMMENT ON COLUMN public.job_assignments.expires_at IS
  'When the offer stops being answerable: offered_at plus gsl_offer_ttl_hours(), set by gsl_offer_job. Null on rows written before the offer clock and on rows that were never formal offers.';

CREATE INDEX IF NOT EXISTS idx_job_assignments_open_expiry
  ON public.job_assignments(expires_at)
  WHERE status = 'offered';

-- 3. Status CHECK: add 'expired'.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'job_assignments'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.job_assignments DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.job_assignments
  ADD CONSTRAINT job_assignments_status_check
  CHECK (status IN ('offered', 'assigned', 'accepted', 'declined', 'completed', 'expired'));

-- 4. Offer: gate checked first, expired rows reopen, refusal names
-- the blockers. Notification block carried over from the offer
-- notification migration, unchanged in shape and behavior.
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

  v_blockers := public.gsl_dispatch_blockers(p_landscaper_id, p_job_id);
  IF coalesce(array_length(v_blockers, 1), 0) > 0 THEN
    RAISE EXCEPTION 'Operator not dispatch-ready: %', array_to_string(v_blockers, ', ');
  END IF;

  IF v_reopen THEN
    UPDATE public.job_assignments
       SET status = 'offered',
           assigned_at = now(),
           offered_at = now(),
           expires_at = now() + make_interval(hours => public.gsl_offer_ttl_hours()),
           responded_at = NULL,
           decline_reason = NULL
     WHERE id = v_existing.id
    RETURNING * INTO v_row;
  ELSE
    INSERT INTO public.job_assignments
      (job_id, landscaper_id, status, assigned_at, offered_at, expires_at)
    VALUES (p_job_id, p_landscaper_id, 'offered', now(), now(),
            now() + make_interval(hours => public.gsl_offer_ttl_hours()))
    RETURNING * INTO v_row;
  END IF;

  -- In app row for the offered operator. Best effort only: any failure
  -- here is swallowed so the offer itself can never be blocked by a
  -- notification problem or by notifications schema drift.
  BEGIN
    SELECT user_id INTO v_landscaper_user
      FROM public.landscapers WHERE id = p_landscaper_id;
    IF v_landscaper_user IS NOT NULL THEN
      BEGIN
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
          'job-offer:' || v_row.id::text || ':' || extract(epoch from v_row.offered_at)::bigint::text
        );
      EXCEPTION WHEN OTHERS THEN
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

-- 5. Accept: gate checked again, plus the deadline check. The wording
-- says plainly that the offer expired.
CREATE OR REPLACE FUNCTION public.gsl_accept_job_offer(p_job_id uuid, p_landscaper_id uuid)
RETURNS public.job_assignments
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_blockers text[];
  v_user_id uuid;
  v_row public.job_assignments%ROWTYPE;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin()
     AND NOT EXISTS (SELECT 1 FROM public.landscapers l
                      WHERE l.id = p_landscaper_id AND l.user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Only the offered operator or an admin can accept this offer';
  END IF;

  SELECT * INTO v_row FROM public.job_assignments
   WHERE job_id = p_job_id AND landscaper_id = p_landscaper_id;
  IF NOT FOUND OR v_row.status <> 'offered' THEN
    RAISE EXCEPTION 'no open offer for this operator and job';
  END IF;

  IF v_row.expires_at IS NOT NULL AND v_row.expires_at <= now() THEN
    RAISE EXCEPTION 'This offer has expired. Ask an admin to offer the job again if it is still available.';
  END IF;

  v_blockers := public.gsl_dispatch_blockers(p_landscaper_id, p_job_id);
  IF coalesce(array_length(v_blockers, 1), 0) > 0 THEN
    RAISE EXCEPTION 'Operator not dispatch-ready: %', array_to_string(v_blockers, ', ');
  END IF;

  SELECT user_id INTO v_user_id FROM public.landscapers WHERE id = p_landscaper_id;

  UPDATE public.jobs
     SET landscaper_id = p_landscaper_id,
         assigned_to = v_user_id,
         status = 'assigned'
   WHERE id = p_job_id;

  UPDATE public.job_assignments
     SET status = 'accepted', responded_at = now()
   WHERE id = v_row.id
  RETURNING * INTO v_row;
  RETURN v_row;
END $function$;

-- 6. Decline: identical to the decline build apart from one guard.
-- An expired row is terminal; it cannot be rewritten as a decline.
CREATE OR REPLACE FUNCTION public.gsl_decline_job_offer(
  p_job_id uuid, p_landscaper_id uuid, p_reason text DEFAULT NULL)
RETURNS public.job_assignments
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_row public.job_assignments%ROWTYPE;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin()
     AND NOT EXISTS (SELECT 1 FROM public.landscapers l
                      WHERE l.id = p_landscaper_id AND l.user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Only the offered operator or an admin can decline this offer';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.jobs WHERE id = p_job_id) THEN
    RAISE EXCEPTION 'job not found';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.landscapers WHERE id = p_landscaper_id) THEN
    RAISE EXCEPTION 'operator not found';
  END IF;

  SELECT * INTO v_row FROM public.job_assignments
   WHERE job_id = p_job_id AND landscaper_id = p_landscaper_id;

  IF FOUND AND v_row.status = 'declined' THEN
    RETURN v_row;
  END IF;
  IF FOUND AND v_row.status = 'expired' THEN
    RAISE EXCEPTION 'This offer has expired. It can no longer be declined.';
  END IF;
  IF FOUND AND v_row.status IN ('accepted', 'assigned', 'completed') THEN
    RAISE EXCEPTION 'job already %; use the reject or exception flow to give it back', v_row.status;
  END IF;

  IF FOUND THEN
    UPDATE public.job_assignments
       SET status = 'declined', responded_at = now(), decline_reason = p_reason
     WHERE id = v_row.id
    RETURNING * INTO v_row;
  ELSE
    INSERT INTO public.job_assignments
      (job_id, landscaper_id, status, assigned_at, responded_at, decline_reason)
    VALUES (p_job_id, p_landscaper_id, 'declined', now(), now(), p_reason)
    RETURNING * INTO v_row;
  END IF;

  UPDATE public.jobs
     SET landscaper_id = NULL, assigned_to = NULL, status = 'available'
   WHERE id = p_job_id AND landscaper_id = p_landscaper_id;

  RETURN v_row;
END $function$;

-- 7. Offer history, now with expires_at. The return shape changes, so
-- the old function is dropped first (rerunnable: drop if exists).
DROP FUNCTION IF EXISTS public.gsl_job_offer_history(uuid);
CREATE FUNCTION public.gsl_job_offer_history(p_job_id uuid)
RETURNS TABLE (
  assignment_id uuid,
  job_id uuid,
  landscaper_id uuid,
  status text,
  offered_at timestamptz,
  assigned_at timestamptz,
  responded_at timestamptz,
  expires_at timestamptz,
  decline_reason text,
  notes text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Only an admin can read offer history';
  END IF;
  RETURN QUERY
    SELECT ja.id, ja.job_id, ja.landscaper_id, ja.status,
           ja.offered_at, ja.assigned_at, ja.responded_at,
           ja.expires_at, ja.decline_reason, ja.notes
      FROM public.job_assignments ja
     WHERE ja.job_id = p_job_id
     ORDER BY ja.assigned_at ASC, ja.id ASC;
END $function$;

-- 8. The expiry sweep.
CREATE OR REPLACE FUNCTION public.gsl_expire_job_offers()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_candidate public.job_assignments%ROWTYPE;
  v_row public.job_assignments%ROWTYPE;
  v_count integer := 0;
BEGIN
  FOR v_candidate IN
    SELECT * FROM public.job_assignments
     WHERE status = 'offered'
       AND expires_at IS NOT NULL
       AND expires_at <= now()
     ORDER BY expires_at ASC
  LOOP
    UPDATE public.job_assignments
       SET status = 'expired', responded_at = now()
     WHERE id = v_candidate.id AND status = 'offered'
    RETURNING * INTO v_row;
    IF NOT FOUND THEN CONTINUE; END IF;
    v_count := v_count + 1;

    -- Return the job to the available pool if it still points at this
    -- operator. An offered job was never assigned, so this is a
    -- safety net, not the normal path (same shape as decline).
    UPDATE public.jobs
       SET landscaper_id = NULL, assigned_to = NULL, status = 'available'
     WHERE id = v_row.job_id AND landscaper_id = v_row.landscaper_id;

    -- Admin side notification, best effort only. One row per admin
    -- profile, the addressing pattern from the job message alerts
    -- migration. Any failure is swallowed so it can never fail the
    -- sweep or roll back an expiry.
    BEGIN
      BEGIN
        INSERT INTO public.notifications
          (user_id, role, type, title, message, metadata, link, read, dedup_key)
        SELECT p.id,
               'admin',
               'job_offer_expired',
               'Job Offer Expired',
               'A job offer expired with no response (job ' || v_row.job_id::text ||
                 '). The job is back in the available pool.',
               jsonb_build_object(
                 'job_id', v_row.job_id,
                 'landscaper_id', v_row.landscaper_id,
                 'assignment_id', v_row.id,
                 'link', '/admin'
               ),
               '/admin',
               false,
               'job-offer-expired:' || v_row.id::text || ':' || p.id::text
          FROM public.profiles p
         WHERE p.role = 'admin';
      EXCEPTION WHEN OTHERS THEN
        INSERT INTO public.notifications
          (user_id, type, title, message, data, read)
        SELECT p.id,
               'job_offer_expired',
               'Job Offer Expired',
               'A job offer expired with no response (job ' || v_row.job_id::text ||
                 '). The job is back in the available pool.',
               jsonb_build_object(
                 'job_id', v_row.job_id,
                 'landscaper_id', v_row.landscaper_id,
                 'assignment_id', v_row.id,
                 'link', '/admin'
               ),
               false
          FROM public.profiles p
         WHERE p.role = 'admin';
      END;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'gsl_expire_job_offers admin notification failed for assignment %: %', v_row.id, SQLERRM;
    END;
  END LOOP;
  RETURN v_count;
END $function$;

-- 9. Admin overview read for the offers panel: open offers and recent
-- expirations in one result, newest activity first.
CREATE OR REPLACE FUNCTION public.gsl_admin_offer_overview()
RETURNS TABLE (
  assignment_id uuid,
  job_id uuid,
  landscaper_id uuid,
  operator_email text,
  operator_business_name text,
  job_service_name text,
  job_customer_name text,
  job_status text,
  status text,
  offered_at timestamptz,
  assigned_at timestamptz,
  expires_at timestamptz,
  responded_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Only an admin can read the offer overview';
  END IF;
  RETURN QUERY
    SELECT ja.id, ja.job_id, ja.landscaper_id,
           l.email, l.business_name,
           j.service_name, j.customer_name, j.status,
           ja.status, ja.offered_at, ja.assigned_at,
           ja.expires_at, ja.responded_at
      FROM public.job_assignments ja
      LEFT JOIN public.landscapers l ON l.id = ja.landscaper_id
      LEFT JOIN public.jobs j ON j.id = ja.job_id
     WHERE ja.status IN ('offered', 'expired')
     ORDER BY CASE WHEN ja.status = 'offered' THEN 0 ELSE 1 END,
              ja.expires_at ASC NULLS LAST,
              ja.responded_at DESC NULLS LAST
     LIMIT 200;
END $function$;

REVOKE ALL ON FUNCTION public.gsl_offer_ttl_hours() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_offer_job(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_accept_job_offer(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_decline_job_offer(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_job_offer_history(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_expire_job_offers() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_admin_offer_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_offer_ttl_hours() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_offer_job(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_accept_job_offer(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_decline_job_offer(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_job_offer_history(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_expire_job_offers() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gsl_admin_offer_overview() TO authenticated;

-- 10. Cron: hourly at minute 15. Guarded so the migration applies in
-- the local drill harness, which has no pg_cron extension.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule('offer-expiry-sweep');
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    PERFORM cron.schedule('offer-expiry-sweep', '15 * * * *',
                          'select public.gsl_expire_job_offers();');
  ELSE
    RAISE WARNING 'pg_cron not installed; offer-expiry-sweep not scheduled';
  END IF;
END $$;

-- Rollback:
-- SELECT cron.unschedule('offer-expiry-sweep');
-- DROP FUNCTION IF EXISTS public.gsl_admin_offer_overview();
-- DROP FUNCTION IF EXISTS public.gsl_expire_job_offers();
-- DROP FUNCTION IF EXISTS public.gsl_offer_ttl_hours();
-- Then re apply 20270101_job_offer_decline.sql and
-- 20270101_job_offer_notification.sql to restore the prior RPCs, and
-- drop the expires_at column and the partial index by hand if needed.
