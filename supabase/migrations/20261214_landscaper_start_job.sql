-- Landscaper manual Start Job fix (Dec 14, 2026)
-- Root cause of silent failure: frontend did a direct jobs UPDATE with an
-- .or() filter (assigned_to=uid+assigned OR landscaper_id=uid+scheduled).
-- landscaper_id is the landscapers table PK, not the auth uid, and repo RLS
-- has no landscaper UPDATE policy on jobs, so the update matched 0 rows.
-- PostgREST returns no error for 0-row updates and the handler never checked
-- row count, so it toasted success, then background refresh reverted the UI.
-- Fix: SECURITY DEFINER RPC that validates the caller is the assigned
-- landscaper (either assignment column) or an admin, and the job is in a
-- startable status. Errors raise with a clear message the UI toasts.
-- Deploy: run in Supabase SQL editor (owner cmatthews@greenscapelux.com).

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS start_method text;

CREATE OR REPLACE FUNCTION public.landscaper_start_job(p_job_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_job public.jobs%ROWTYPE;
  v_is_assigned boolean := false;
  v_is_admin boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Job not found';
  END IF;

  v_is_assigned :=
    v_job.assigned_to = v_uid
    OR EXISTS (
      SELECT 1 FROM public.landscapers l
      WHERE l.id = v_job.landscaper_id AND l.user_id = v_uid
    );

  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_uid AND p.role = 'admin'
  ) INTO v_is_admin;
  IF NOT v_is_admin AND v_email IN ('admin.1@greenscapelux.com', 'bgreen@greenscapelux.com') THEN
    v_is_admin := true;
  END IF;

  IF NOT v_is_assigned AND NOT v_is_admin THEN
    RAISE EXCEPTION 'You are not the assigned landscaper for this job';
  END IF;

  IF v_job.status NOT IN ('assigned', 'scheduled') THEN
    RAISE EXCEPTION 'Job cannot be started from status "%". Only assigned or scheduled jobs can be started.', coalesce(v_job.status, 'none');
  END IF;

  UPDATE public.jobs
  SET status = 'active',
      started_at = now(),
      start_method = 'manual_override',
      updated_at = now()
  WHERE id = p_job_id
  RETURNING * INTO v_job;

  RETURN jsonb_build_object(
    'id', v_job.id,
    'status', v_job.status,
    'started_at', v_job.started_at,
    'start_method', v_job.start_method
  );
END;
$$;

REVOKE ALL ON FUNCTION public.landscaper_start_job(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.landscaper_start_job(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.landscaper_start_job(uuid) TO authenticated;
