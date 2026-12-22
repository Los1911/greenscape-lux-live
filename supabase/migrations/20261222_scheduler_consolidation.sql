-- ═══════════════════════════════════════════════════════════════════════════
-- GreenScape Lux — Scheduler consolidation + cron root-cause fixes
-- Fix-all workstream B, 2026-12-22. PREPARED ONLY — DO NOT APPLY without
-- Carlos / main-agent production approval.
--
-- Verified production state before this migration (read-only, 2026-12-22):
--   * cron job `daily-insurance-compliance` (0 12 * * *) POSTs to the
--     notification-scheduler edge function. pg_cron marks it "succeeded"
--     14/14 runs in 14 days, but that only means the pg_net request was
--     QUEUED. net._http_response for 2026-12-22 12:00 UTC shows
--     status_code NULL, error "Timeout of 5000 ms reached". The function
--     itself is broken (invalid profiles!jobs_*_fkey embeds, nonexistent
--     jobs.address column) and duplicates reminder-engine.
--   * cron job `hourly-reminder-engine` (10 * * * *) is healthy and honest:
--     net._http_response shows HTTP 200 with a structured payload
--     (scanned/sent/errors per phase). It is the canonical reminder path.
--   * cron job `auto-30-day-stale-job-cleanup` FAILED 14/14 runs in 14 days:
--     "ERROR: Admin role required" — cleanup_stale_marketplace_jobs() rejects
--     any caller that is not service_role / glx_is_admin(), but pg_cron runs
--     as role `postgres` with auth.role() NULL, so the guard always fires.
--   * cron job `weekly_vacuum` FAILED every run since at least 2026-11-22:
--     "ERROR: VACUUM cannot run inside a transaction block" — pg_cron wraps
--     each job command in a transaction; VACUUM can never succeed there.
--
-- Changes in this file:
--   1. Retire the `daily-insurance-compliance` cron job (its target function
--      is retired in code; reminder-engine remains the only reminder sender,
--      so no double reminders). NOTE: despite its name, this job never did
--      any insurance-compliance checking — it sent appointment reminders.
--      No replacement insurance-compliance job is created here; that is a
--      separate product decision, not something to invent in a cron fix.
--   2. Fix cleanup_stale_marketplace_jobs() so the trusted local `postgres`
--      role (pg_cron / direct DBA SQL) passes the guard, while PostgREST
--      roles (anon / authenticated / service_role) keep the existing rules.
--      PostgREST never connects as `postgres`, so the API surface is
--      unchanged.
--   3. Replace `weekly_vacuum` with `weekly_analyze`: ANALYZE is legal inside
--      a transaction and refreshes planner statistics; actual vacuuming is
--      handled by Supabase autovacuum, which a cron VACUUM was never needed
--      for (and could never do from pg_cron anyway).
--   `hourly-reminder-engine` and `daily_login_cleanup` are NOT touched.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 0. BEFORE APPLYING: save the current daily-insurance-compliance command
--       (it contains a bearer token) if you want a byte-exact rollback:
--       SELECT command FROM cron.job WHERE jobname = 'daily-insurance-compliance';

-- ── 1. Retire the misnamed duplicate-reminder cron job ─────────────────────
SELECT cron.unschedule(jobname) FROM cron.job WHERE jobname = 'daily-insurance-compliance';

-- ── 2. Stale-job cleanup: allow the pg_cron (postgres) caller ──────────────
-- Identical to the live definition except the guard line, marked with ★.
CREATE OR REPLACE FUNCTION public.cleanup_stale_marketplace_jobs(p_age_days integer DEFAULT 30)
 RETURNS TABLE(affected_count integer, sample_ids uuid[])
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_cutoff date := (CURRENT_DATE - (p_age_days || ' days')::interval)::date;
  v_ids uuid[];
BEGIN
  -- ★ 2026-12-22: pg_cron runs as `postgres` with no JWT, so auth.role() is
  -- NULL and glx_is_admin() is false — the old guard rejected every cron run
  -- ("Admin role required", 14/14 failures). `postgres` is a trusted local
  -- role that PostgREST roles can never assume, so allowing it does not
  -- widen the API surface.
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.glx_is_admin() AND current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
  END IF;
  WITH targets AS (
    SELECT id
    FROM public.jobs
    WHERE
      assigned_to IS NULL
      AND landscaper_id IS NULL
      AND status::text NOT IN ('in_progress','active','completed','cancelled')
      AND COALESCE(is_stale, false) = false
      AND COALESCE(hidden_from_dashboard, false) = false
      AND COALESCE(is_archived, false) = false
      AND completed_at IS NULL
      AND cancelled_at IS NULL
      AND (
        (scheduled_date IS NOT NULL AND scheduled_date::date < v_cutoff)
        OR (scheduled_date IS NULL AND preferred_date IS NOT NULL AND preferred_date < v_cutoff)
        OR (scheduled_date IS NULL AND preferred_date IS NULL AND created_at::date < v_cutoff)
      )
  ),
  updated AS (
    UPDATE public.jobs j
    SET
      is_stale = true,
      hidden_from_dashboard = true,
      is_available = false,
      staled_at = NOW(),
      stale_reason = 'auto_30_day_cleanup'
    FROM targets
    WHERE j.id = targets.id
    RETURNING j.id
  )
  SELECT array_agg(id) INTO v_ids FROM updated;

  RETURN QUERY SELECT
    COALESCE(array_length(v_ids, 1), 0)::integer,
    COALESCE(v_ids, ARRAY[]::uuid[]);
END;
$function$;

-- ── 3. Replace the impossible weekly VACUUM with a weekly ANALYZE ────────
SELECT cron.unschedule(jobname) FROM cron.job WHERE jobname = 'weekly_vacuum';

SELECT cron.schedule('weekly_analyze', '0 3 * * 0',
  'ANALYZE public.users; ANALYZE public.clients; ANALYZE public.landscapers; ANALYZE public.profiles;')
WHERE NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'weekly_analyze');

-- ── 4. Post-apply verification (read-only; expect: no daily-insurance row,
--       weekly_analyze present, cleanup callable by cron) ──────────────────
-- SELECT jobname, schedule, active FROM cron.job ORDER BY jobname;
-- SELECT * FROM public.cleanup_stale_marketplace_jobs(30);  -- run once, manually, to prove the guard fix (it performs the real cleanup)
-- SELECT j.jobname, d.status, d.return_message, d.start_time
--   FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
--  ORDER BY d.start_time DESC LIMIT 20;
-- -- After the next noon UTC slot, confirm no new timed-out pg_net response:
-- SELECT status_code, error_msg, created FROM net._http_response ORDER BY created DESC LIMIT 5;

-- ═══════════════════════════════════════════════════════════════════════════
-- ROLLBACK (run instead of / after the above to restore the 2026-12-22 state)
-- ═══════════════════════════════════════════════════════════════════════════
-- -- 3R. Restore weekly_vacuum (it will resume failing with
-- --     "VACUUM cannot run inside a transaction block" — that is the
-- --     pre-existing state being restored, not a new breakage):
-- SELECT cron.unschedule(jobname) FROM cron.job WHERE jobname = 'weekly_analyze';
-- SELECT cron.schedule('weekly_vacuum', '0 3 * * 0',
--   'VACUUM (ANALYZE) public.users; VACUUM (ANALYZE) public.clients; VACUUM (ANALYZE) public.landscapers; VACUUM (ANALYZE) public.profiles;')
-- WHERE NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'weekly_vacuum');
--
-- -- 2R. Restore the original cleanup guard: re-run the live definition with
-- --     the guard line reverted to:
-- --       IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.glx_is_admin() THEN
-- --     (full original body was captured in FIXALL_SCHEDULER_MONITORING_2026-12-22.md)
--
-- -- 1R. Restore daily-insurance-compliance: paste the command saved in
-- --     step 0 above (it carries the bearer token, so it is deliberately
-- --     NOT reproduced in this file):
-- -- SELECT cron.schedule('daily-insurance-compliance', '0 12 * * *', '<command saved from cron.job before applying>');
