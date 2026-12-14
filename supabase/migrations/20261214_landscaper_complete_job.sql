-- Landscaper Complete Job fix (Dec 14, 2026)
-- Root cause: JobsPanel complete called deployed-only job-execution edge
-- function (not in repo); for unpaid TEST override jobs it failed silently
-- in UI (no status change). Fix like Start: SECURITY DEFINER RPC validating
-- assigned landscaper/admin + active status, photo gate for real jobs,
-- bypass for is_test_data, test payout zero/not_ready. Errors raise -> toast.
-- Deploy: run in Supabase SQL editor (owner cmatthews@greenscapelux.com).

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS completion_method text,
  ADD COLUMN IF NOT EXISTS is_test_data boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.landscaper_complete_job(p_job_id uuid, p_method text DEFAULT 'manual_override')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email',''));
  v_job public.jobs%ROWTYPE;
  v_is_assigned boolean := false;
  v_is_admin boolean := false;
  v_before int := 0; v_after int := 0;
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
  RETURN jsonb_build_object('id',v_job.id,'status',v_job.status,'completed_at',v_job.completed_at,
    'is_test_data',v_job.is_test_data,'payout_status',v_job.payout_status,'payout_amount',v_job.payout_amount);
END; $$;
REVOKE ALL ON FUNCTION public.landscaper_complete_job(uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.landscaper_complete_job(uuid,text) FROM anon;
GRANT EXECUTE ON FUNCTION public.landscaper_complete_job(uuid,text) TO authenticated;
