-- ─────────────────────────────────────────────────────────────────────────────
-- Job offer and decline mechanic (Jan 1, 2027).
-- Step 4 follow up of the Marketplace Workflow Blueprint build: the two
-- operator drill (STEP4_DRILL_RESULTS.md) proved assignment and
-- reassignment through the dispatch guard, and found the headline gap:
-- THERE WAS NO DECLINE MECHANIC. The two UI decline handlers
-- (AvailableJobs.tsx, JobsPanel.tsx handleDeclineJob) only filtered local
-- React state and toasted; job_assignments had a 'declined' status value
-- that no code ever wrote; no database function mentioned decline.
--
-- Design (smallest safe V1, built on what exists):
--   * The offer IS a job_assignments row. The table already keys one row
--     per (job_id, landscaper_id) via UNIQUE(job_id, landscaper_id), which
--     is exactly the exclusion record the mechanic needs: a declined row
--     for a pair can never be silently replaced by a fresh offer.
--   * The status CHECK gains one value, 'offered', additively. The other
--     values ('assigned', 'accepted', 'declined', 'completed') are the
--     002_jobs_and_quotes.sql list, unchanged.
--   * Three new columns record the offer lifecycle: offered_at,
--     responded_at (set on accept and on decline), decline_reason
--     (optional, free text from the operator).
--   * Three Postgres RPCs are the only writers, mirroring the tree's
--     one writer per edge pattern (landscaper_start_job,
--     landscaper_complete_job, gsl_request_job_exception):
--       gsl_offer_job(p_job_id, p_landscaper_id)
--       gsl_accept_job_offer(p_job_id, p_landscaper_id)
--       gsl_decline_job_offer(p_job_id, p_landscaper_id, p_reason)
--     plus gsl_job_offer_history(p_job_id) so an admin can see who was
--     offered, who declined and when.
--   * The dispatch gate stays the single source of readiness. Offer checks
--     gsl_dispatch_blockers BEFORE inserting, and accept checks it again
--     BEFORE assigning; the assignment inside accept also passes through
--     the existing jobs_dispatch_ready_gate trigger, which checks the
--     receiving operator a third time. A refusal names the blocker list,
--     in the same 'Operator not dispatch-ready: ...' wording the guard
--     trigger uses. Offering or accepting can never bypass the gate.
--   * Decline of a job the operator was never formally offered still
--     records: the available jobs lists are the operator's view of the
--     pool, so declining from that list inserts the 'declined' row
--     directly. That row is what excludes the operator from being offered
--     that same job again, and it survives reloads (the old local state
--     filter did not).
--   * Decline returns the job to the available pool: an offered job was
--     never assigned, so normally nothing moves; if the job somehow still
--     points at the declining operator, the assignment is cleared and the
--     status returns to 'available'. Declining an ACCEPTED or ASSIGNED
--     job is refused: giving back an accepted job is the reject and
--     exception flow (gsl_request_job_exception), not an offer decline.
--
-- Out of V1 on purpose: offer timeouts or leases, and automatic
-- advancement to the next operator after a decline. The decline leaves
-- the job in the pool and the history visible; choosing the next operator
-- stays an admin or system decision for the next increment.
--
-- Identity: the RPCs take the landscaper record id explicitly (the drill
-- harness and admin tooling call them that way). When a caller IS signed
-- in (auth.uid() present), offer requires an admin, and accept and
-- decline require the operator himself or an admin, so a signed in user
-- cannot act on another operator's offers.
--
-- Additive only. Rerunnable. No existing migration edited. No money
-- movement. No data changes beyond the rows the RPCs write when called.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Offer lifecycle columns on job_assignments.
ALTER TABLE public.job_assignments
  ADD COLUMN IF NOT EXISTS offered_at timestamptz,
  ADD COLUMN IF NOT EXISTS responded_at timestamptz,
  ADD COLUMN IF NOT EXISTS decline_reason text;

COMMENT ON COLUMN public.job_assignments.offered_at IS
  'When this operator was offered the job (gsl_offer_job). For rows created by gsl_decline_job_offer straight from the available pool, offered_at stays null and responded_at carries the decline time.';
COMMENT ON COLUMN public.job_assignments.responded_at IS
  'When the operator answered the offer: set by gsl_accept_job_offer and by gsl_decline_job_offer.';
COMMENT ON COLUMN public.job_assignments.decline_reason IS
  'Optional free text reason the operator gave when declining (gsl_decline_job_offer).';

-- 2. Status CHECK: add 'offered'. The 002 constraint is unnamed in the
-- migration, so Postgres calls it job_assignments_status_check; drop
-- whatever CHECK constrains status (found by definition, so a renamed
-- constraint in production is still handled) and re add under a stable
-- name. Rerunnable: on a second run the loop finds and drops the named
-- constraint and re adds the identical definition.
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
  CHECK (status IN ('offered', 'assigned', 'accepted', 'declined', 'completed'));

CREATE INDEX IF NOT EXISTS idx_job_assignments_job_status
  ON public.job_assignments(job_id, status);

-- 3. Offer: gate checked first, refusal names the blockers.
CREATE OR REPLACE FUNCTION public.gsl_offer_job(p_job_id uuid, p_landscaper_id uuid)
RETURNS public.job_assignments
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_blockers text[];
  v_existing public.job_assignments%ROWTYPE;
  v_row public.job_assignments%ROWTYPE;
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
  RETURN v_row;
END $function$;

-- 4. Accept: gate checked again, then assignment through the guard.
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

  v_blockers := public.gsl_dispatch_blockers(p_landscaper_id, p_job_id);
  IF coalesce(array_length(v_blockers, 1), 0) > 0 THEN
    RAISE EXCEPTION 'Operator not dispatch-ready: %', array_to_string(v_blockers, ', ');
  END IF;

  SELECT user_id INTO v_user_id FROM public.landscapers WHERE id = p_landscaper_id;

  -- This UPDATE fires jobs_dispatch_ready_gate, which re checks the
  -- receiving operator's blockers at assignment time.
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

-- 5. Decline: recorded with a timestamp, job back in the pool, and the
-- row itself is the never offer again record for this operator and job.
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
    RETURN v_row; -- already recorded; decline is idempotent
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
    -- Declined straight from the available pool (no formal offer yet):
    -- the inserted row is the durable decline and exclusion record.
    INSERT INTO public.job_assignments
      (job_id, landscaper_id, status, assigned_at, responded_at, decline_reason)
    VALUES (p_job_id, p_landscaper_id, 'declined', now(), now(), p_reason)
    RETURNING * INTO v_row;
  END IF;

  -- Return the job to the available pool if it still points at the
  -- declining operator. An offered job was never assigned, so this is a
  -- safety net, not the normal path.
  UPDATE public.jobs
     SET landscaper_id = NULL, assigned_to = NULL, status = 'available'
   WHERE id = p_job_id AND landscaper_id = p_landscaper_id;

  RETURN v_row;
END $function$;

-- 6. Admin offer history for one job: every offer, accept and decline,
-- oldest first, including who declined and when.
CREATE OR REPLACE FUNCTION public.gsl_job_offer_history(p_job_id uuid)
RETURNS TABLE (
  assignment_id uuid,
  job_id uuid,
  landscaper_id uuid,
  status text,
  offered_at timestamptz,
  assigned_at timestamptz,
  responded_at timestamptz,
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
           ja.decline_reason, ja.notes
      FROM public.job_assignments ja
     WHERE ja.job_id = p_job_id
     ORDER BY ja.assigned_at ASC, ja.id ASC;
END $function$;

REVOKE ALL ON FUNCTION public.gsl_offer_job(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_accept_job_offer(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_decline_job_offer(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_job_offer_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_offer_job(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_accept_job_offer(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_decline_job_offer(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_job_offer_history(uuid) TO authenticated;
