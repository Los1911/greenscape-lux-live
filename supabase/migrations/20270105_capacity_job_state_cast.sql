-- Hotfix, Jan 2, 2027, found during the live ship of the Phase 2,
-- capacity gate, gap fixes, and tail fixes stack.
--
-- On production, public.jobs.status is the enum type job_status, while
-- the local proof harness carries it as plain text. The tail fixes
-- version of gsl_capacity_job_state declares job_status as text in its
-- RETURNS TABLE, so on production every call failed with: structure of
-- query does not match function result type, returned type job_status
-- does not match expected type text in column 2.
--
-- This file restates the tail fixes definition with exactly one change:
-- the status value is cast to text in the RETURN QUERY select. Nothing
-- else changes. Rerunnable.

CREATE OR REPLACE FUNCTION public.gsl_capacity_job_state(p_job_id uuid)
RETURNS TABLE (
  job_id uuid,
  job_status text,
  market text,
  trade text,
  week_start date,
  bench_capacity integer,
  sellable_line integer,
  committed_count integer,
  waitlist_depth integer,
  job_rank integer,
  has_override boolean,
  offerable boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_market text;
  v_trade text;
  v_week date;
  v_bench integer;
  v_line integer;
BEGIN
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'job not found'; END IF;
  v_market := public.gsl_capacity_market_for_zip(v_job.property_zip);
  v_trade := public.gsl_capacity_job_trade(v_job.trade, v_job.service_name);
  v_week := public.gsl_capacity_week_start(v_job.created_at);
  SELECT b.bench_capacity INTO v_bench
    FROM public.gsl_capacity_bench(v_market, v_trade) b;
  v_line := public.gsl_capacity_sellable_line(v_bench);
  RETURN QUERY
  SELECT v_job.id,
         v_job.status::text,
         v_market,
         v_trade,
         v_week,
         v_bench,
         v_line,
         public.gsl_capacity_committed(v_market, v_trade, v_week),
         public.gsl_capacity_waitlist_depth(v_market, v_trade, v_week),
         public.gsl_capacity_job_rank(p_job_id),
         v_job.capacity_override_at IS NOT NULL,
         (v_job.status <> 'waitlisted'
          AND (v_job.capacity_override_at IS NOT NULL
               OR public.gsl_capacity_job_rank(p_job_id) <= v_line));
END $function$;

REVOKE ALL ON FUNCTION public.gsl_capacity_job_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_job_state(uuid) TO authenticated;
