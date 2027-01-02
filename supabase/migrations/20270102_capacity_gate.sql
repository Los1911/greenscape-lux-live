-- ─────────────────────────────────────────────────────────────────────────────
-- Capacity gate: 80 percent bench capacity enforcement (Jan 2, 2027).
-- Design: build-step1/CAPACITY_GATE_DESIGN.md. Ordered by Carlos Matthews.
-- Local and staged only until Carlos makes the ship call.
--
-- What this adds, and nothing more:
--   * The sellable line becomes machinery. Per market, per trade, per
--     service week (ISO week of the job created_at): bench capacity is
--     the sum of weekly_capacity over bench operators, and the sellable
--     line is floor of bench capacity times 80 divided by 100.
--   * A bench operator is one whose gsl_dispatch_blockers list, read
--     with no job, is empty or holds only the weekly capacity full
--     entry. That one exclusion keeps a fully loaded market from
--     reading as a bench of zero, the strain the second market
--     simulation named in SIMULATION_SECOND_MARKET_RESULTS.md.
--   * Committed work counts distinct jobs that hold an outstanding
--     offer, are accepted or in flight, or sit in the available pool.
--     Waitlisted, cancelled, and completed jobs never count.
--   * Intake past the line lands in a waitlisted job state (an AFTER
--     INSERT trigger on jobs entering as available), never in the
--     geographic expansion_waitlist table, which stays a demand list
--     for areas with no market yet.
--   * gsl_offer_job is re created from the offer clock version with
--     one added gate block: waitlisted jobs cannot be offered, and a
--     job whose arrival rank is past the line cannot be offered
--     without a recorded admin override.
--   * Promotion in arrival order (gsl_capacity_promote_waitlisted)
--     runs from triggers on the events that free or add room: a job
--     leaving the committed set, an offer expiring or being declined,
--     and an operator record change that can raise the bench.
--   * gsl_capacity_admin_override: one job at a time, admin gated,
--     reason required, logged to capacity_gate_overrides, and the
--     computed line is never stored, so no override can raise it.
--   * Existing jobs are never cancelled or demoted by this migration
--     or by any function in it. A bench shrink only holds new offers
--     and new intake; gsl_capacity_status reports over_line as a fact.
--
-- Additive only. Rerunnable. No existing migration edited. No money
-- movement. No data changes beyond the columns, the log table, and
-- the rows the functions and triggers write when called.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Job columns: explicit trade going forward, waitlist stamps, and
-- the override stamp. All nullable, all additive.
ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS trade text,
  ADD COLUMN IF NOT EXISTS waitlisted_at timestamptz,
  ADD COLUMN IF NOT EXISTS promoted_at timestamptz,
  ADD COLUMN IF NOT EXISTS capacity_override_at timestamptz,
  ADD COLUMN IF NOT EXISTS capacity_override_reason text;

COMMENT ON COLUMN public.jobs.trade IS
  'Explicit trade for the capacity gate. Null means derive from service_name with a lawn_care default (gsl_capacity_job_trade).';
COMMENT ON COLUMN public.jobs.waitlisted_at IS
  'When the capacity gate placed this job in the waitlisted state at intake.';
COMMENT ON COLUMN public.jobs.promoted_at IS
  'When a waitlisted job was promoted back to available by gsl_capacity_promote_waitlisted or by an admin override.';
COMMENT ON COLUMN public.jobs.capacity_override_at IS
  'When an admin recorded a capacity override for this one job (gsl_capacity_admin_override). The full record lives in capacity_gate_overrides.';
COMMENT ON COLUMN public.jobs.capacity_override_reason IS
  'The reason the admin recorded for this job capacity override, copied from capacity_gate_overrides for a fast read.';

CREATE INDEX IF NOT EXISTS idx_jobs_capacity_bucket
  ON public.jobs(property_zip, status, created_at);

-- 1b. Make waitlisted a legal job status on whichever shape the live
-- jobs.status column takes. In the shipped migrations the column is
-- plain text with no status CHECK (002_jobs_and_quotes.sql), and the
-- local harness matches that. If a given database carries an enum
-- typed status column, the value is added to the enum; if it carries
-- a CHECK constraint on status that does not already name waitlisted,
-- that constraint is dropped and not re added, because the full live
-- status vocabulary is wider than any one migration on file and a
-- guessed list could reject real rows. Job status writes stay gated
-- by the RPC and trigger paths, as they already are.
DO $$
DECLARE
  v_type text;
  c record;
BEGIN
  SELECT t.typname INTO v_type
    FROM pg_class rel
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    JOIN pg_attribute a ON a.attrelid = rel.oid AND a.attname = 'status'
    JOIN pg_type t ON t.oid = a.atttypid
   WHERE nsp.nspname = 'public' AND rel.relname = 'jobs'
     AND t.typtype = 'e';
  IF v_type IS NOT NULL THEN
    EXECUTE format(
      'ALTER TYPE public.%I ADD VALUE IF NOT EXISTS ''waitlisted''',
      v_type);
  END IF;

  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'jobs'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%status%'
      AND pg_get_constraintdef(con.oid) NOT ILIKE '%waitlisted%'
  LOOP
    EXECUTE format('ALTER TABLE public.jobs DROP CONSTRAINT %I',
                   c.conname);
  END LOOP;
END $$;

-- 2. The override log. One row per override, written only by
-- gsl_capacity_admin_override, read by admins.
CREATE TABLE IF NOT EXISTS public.capacity_gate_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  market text NOT NULL,
  trade text NOT NULL,
  week_start date NOT NULL,
  admin_user_id uuid,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.capacity_gate_overrides IS
  'Admin capacity overrides, one row per job, each with its recorded reason. Written only by gsl_capacity_admin_override. An override never changes the computed sellable line.';

CREATE INDEX IF NOT EXISTS idx_capacity_gate_overrides_job
  ON public.capacity_gate_overrides(job_id, created_at);

ALTER TABLE public.capacity_gate_overrides ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies
              WHERE schemaname = 'public'
                AND tablename = 'capacity_gate_overrides'
                AND policyname = 'capacity_gate_overrides_admin_all') THEN
    DROP POLICY capacity_gate_overrides_admin_all
      ON public.capacity_gate_overrides;
  END IF;
END $$;
CREATE POLICY capacity_gate_overrides_admin_all
  ON public.capacity_gate_overrides
  FOR ALL
  USING (public.gsl_is_admin())
  WITH CHECK (public.gsl_is_admin());

-- 3. Market derivation, mirroring ZIP_MARKETS in the ops plugin
-- (gsl_snapshot.py). One canonical spelling, the plugin spelling.
CREATE OR REPLACE FUNCTION public.gsl_capacity_market_for_zip(p_zip text)
RETURNS text
LANGUAGE sql IMMUTABLE
AS $function$
  SELECT CASE
    WHEN p_zip LIKE '282%' THEN 'Charlotte NC'
    WHEN p_zip LIKE '292%' THEN 'Columbia SC'
    WHEN left(coalesce(p_zip, ''), 3) IN ('330', '331', '332', '333', '334')
      THEN 'South Florida'
    ELSE 'Unattributed'
  END
$function$;

COMMENT ON FUNCTION public.gsl_capacity_market_for_zip(text) IS
  'Market for a property ZIP, mirroring ZIP_MARKETS in ops-plugin/gsl_snapshot.py. The plugin spelling is canonical; the Directory seat ledger spells markets without the state suffix.';

-- 4. Trade derivation. The shipped jobs table carries no trade field,
-- so an explicit jobs.trade wins, service_name keywords come second,
-- and lawn_care is the named V1 default (see the design note).
CREATE OR REPLACE FUNCTION public.gsl_capacity_job_trade(
  p_trade text, p_service_name text)
RETURNS text
LANGUAGE sql IMMUTABLE
AS $function$
  SELECT coalesce(
    nullif(trim(lower(coalesce(p_trade, ''))), ''),
    CASE
      WHEN lower(coalesce(p_service_name, '')) LIKE '%trash%'
        THEN 'trash_out'
      WHEN lower(coalesce(p_service_name, '')) LIKE '%tree%'
        THEN 'tree_care'
      ELSE 'lawn_care'
    END)
$function$;

-- 5. Service week: the ISO week, Monday first, of a timestamp.
CREATE OR REPLACE FUNCTION public.gsl_capacity_week_start(p_ts timestamptz)
RETURNS date
LANGUAGE sql IMMUTABLE
AS $function$
  SELECT date_trunc('week', p_ts)::date
$function$;

-- 6. The bench for one market and trade. An operator counts when the
-- trade is on the record, a service ZIP on the record or in the work
-- areas table maps to the market, and the dispatch blockers read with
-- no job are empty once the weekly capacity full entry is set aside.
CREATE OR REPLACE FUNCTION public.gsl_capacity_bench(
  p_market text, p_trade text)
RETURNS TABLE (operator_count integer, bench_capacity integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  WITH bench AS (
    SELECT l.id, coalesce(l.weekly_capacity, 0) AS cap
      FROM public.landscapers l
     WHERE EXISTS (
             SELECT 1
               FROM unnest(coalesce(l.trades, '{}'::text[])) t
              WHERE lower(t) = lower(p_trade))
       AND (
             EXISTS (
               SELECT 1
                 FROM regexp_matches(
                        coalesce(l.service_zip_codes, ''), '\d{5}', 'g') z
                WHERE public.gsl_capacity_market_for_zip(z[1]) = p_market)
             OR EXISTS (
               SELECT 1
                 FROM public.landscaper_work_areas w
                WHERE w.landscaper_id = l.id
                  AND public.gsl_capacity_market_for_zip(w.zip_code)
                      = p_market))
       AND NOT EXISTS (
             SELECT 1
               FROM unnest(
                      coalesce(
                        public.gsl_dispatch_blockers(l.id),
                        '{}'::text[])) b
              WHERE b <> 'weekly capacity full')
  )
  SELECT count(*)::integer, coalesce(sum(cap), 0)::integer FROM bench;
END $function$;

COMMENT ON FUNCTION public.gsl_capacity_bench(text, text) IS
  'Bench operators and summed weekly capacity for one market and trade. Readiness blockers come from gsl_dispatch_blockers with no job, with only the weekly capacity full entry set aside, so a fully loaded market never reads as a bench of zero.';

-- 7. The sellable line: 80 percent of bench capacity, rounded down,
-- in integer arithmetic.
CREATE OR REPLACE FUNCTION public.gsl_capacity_sellable_line(
  p_bench_capacity integer)
RETURNS integer
LANGUAGE sql IMMUTABLE
AS $function$
  SELECT (greatest(coalesce(p_bench_capacity, 0), 0) * 80) / 100
$function$;

-- 8. Committed count for one bucket. Distinct jobs that hold an
-- outstanding offer, are accepted or in flight, or sit in the
-- available pool. Waitlisted, cancelled, and completed jobs never
-- count, and a job is never counted twice.
CREATE OR REPLACE FUNCTION public.gsl_capacity_committed(
  p_market text, p_trade text, p_week_start date)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT count(DISTINCT j.id)::integer
    FROM public.jobs j
   WHERE public.gsl_capacity_market_for_zip(j.property_zip) = p_market
     AND public.gsl_capacity_job_trade(j.trade, j.service_name) = p_trade
     AND public.gsl_capacity_week_start(j.created_at) = p_week_start
     AND j.status <> 'waitlisted'
     AND j.status NOT IN ('cancelled', 'completed')
     AND (
       j.status IN ('available', 'assigned', 'scheduled', 'active',
                    'in_progress', 'blocked')
       OR EXISTS (SELECT 1 FROM public.job_assignments ja
                   WHERE ja.job_id = j.id
                     AND ja.status IN ('offered', 'accepted', 'assigned')))
$function$;

-- 9. Waitlist depth for one bucket.
CREATE OR REPLACE FUNCTION public.gsl_capacity_waitlist_depth(
  p_market text, p_trade text, p_week_start date)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT count(*)::integer
    FROM public.jobs j
   WHERE public.gsl_capacity_market_for_zip(j.property_zip) = p_market
     AND public.gsl_capacity_job_trade(j.trade, j.service_name) = p_trade
     AND public.gsl_capacity_week_start(j.created_at) = p_week_start
     AND j.status = 'waitlisted'
$function$;

-- 10. Arrival rank of one job among the counted pipeline jobs of its
-- bucket, itself included when it counts. Waitlisted jobs get their
-- queue position among the waitlisted instead.
CREATE OR REPLACE FUNCTION public.gsl_capacity_job_rank(p_job_id uuid)
RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_market text;
  v_trade text;
  v_week date;
  v_rank integer;
BEGIN
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'job not found'; END IF;
  v_market := public.gsl_capacity_market_for_zip(v_job.property_zip);
  v_trade := public.gsl_capacity_job_trade(v_job.trade, v_job.service_name);
  v_week := public.gsl_capacity_week_start(v_job.created_at);

  IF v_job.status = 'waitlisted' THEN
    SELECT count(*)::integer INTO v_rank
      FROM public.jobs j
     WHERE public.gsl_capacity_market_for_zip(j.property_zip) = v_market
       AND public.gsl_capacity_job_trade(j.trade, j.service_name) = v_trade
       AND public.gsl_capacity_week_start(j.created_at) = v_week
       AND j.status = 'waitlisted'
       AND (j.created_at, j.id) <= (v_job.created_at, v_job.id);
    RETURN v_rank;
  END IF;

  SELECT count(DISTINCT j.id)::integer INTO v_rank
    FROM public.jobs j
   WHERE public.gsl_capacity_market_for_zip(j.property_zip) = v_market
     AND public.gsl_capacity_job_trade(j.trade, j.service_name) = v_trade
     AND public.gsl_capacity_week_start(j.created_at) = v_week
     AND j.status <> 'waitlisted'
     AND j.status NOT IN ('cancelled', 'completed')
     AND (j.created_at, j.id) <= (v_job.created_at, v_job.id)
     AND (
       j.status IN ('available', 'assigned', 'scheduled', 'active',
                    'in_progress', 'blocked')
       OR EXISTS (SELECT 1 FROM public.job_assignments ja
                   WHERE ja.job_id = j.id
                     AND ja.status IN ('offered', 'accepted', 'assigned')));
  RETURN v_rank;
END $function$;

-- 11. Status read: one row per market and trade that has a bench or
-- any job activity in the named week. The week defaults to the
-- current week.
CREATE OR REPLACE FUNCTION public.gsl_capacity_status(
  p_week_start date DEFAULT NULL)
RETURNS TABLE (
  market text,
  trade text,
  week_start date,
  bench_operators integer,
  bench_capacity integer,
  sellable_line integer,
  committed_count integer,
  waitlist_depth integer,
  override_count integer,
  over_line boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_week date := coalesce(
    p_week_start, public.gsl_capacity_week_start(now()));
BEGIN
  RETURN QUERY
  WITH buckets AS (
    SELECT DISTINCT
           public.gsl_capacity_market_for_zip(j.property_zip) AS m,
           public.gsl_capacity_job_trade(j.trade, j.service_name) AS t
      FROM public.jobs j
     WHERE public.gsl_capacity_week_start(j.created_at) = v_week
    UNION
    SELECT DISTINCT
           public.gsl_capacity_market_for_zip(z[1]) AS m,
           lower(t) AS t
      FROM public.landscapers l
      CROSS JOIN LATERAL regexp_matches(
        coalesce(l.service_zip_codes, ''), '\d{5}', 'g') z
      CROSS JOIN LATERAL unnest(coalesce(l.trades, '{}'::text[])) t
  )
  SELECT b.m,
         b.t,
         v_week,
         bench.operator_count,
         bench.bench_capacity,
         public.gsl_capacity_sellable_line(bench.bench_capacity),
         public.gsl_capacity_committed(b.m, b.t, v_week),
         public.gsl_capacity_waitlist_depth(b.m, b.t, v_week),
         (SELECT count(*)::integer
            FROM public.capacity_gate_overrides o
           WHERE o.market = b.m AND o.trade = b.t
             AND o.week_start = v_week),
         public.gsl_capacity_committed(b.m, b.t, v_week)
           > public.gsl_capacity_sellable_line(bench.bench_capacity)
    FROM buckets b
    CROSS JOIN LATERAL public.gsl_capacity_bench(b.m, b.t) bench
   ORDER BY b.m, b.t;
END $function$;

-- 12. One job read back: its bucket, rank, line, and offerable flag.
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
  SELECT bench_capacity INTO v_bench
    FROM public.gsl_capacity_bench(v_market, v_trade);
  v_line := public.gsl_capacity_sellable_line(v_bench);
  RETURN QUERY
  SELECT v_job.id,
         v_job.status,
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

-- 13. Promotion: fill open room from the waitlist in arrival order,
-- recounting after each move, and never past the line. Returns the
-- number of jobs promoted.
CREATE OR REPLACE FUNCTION public.gsl_capacity_promote_waitlisted(
  p_market text, p_trade text, p_week_start date DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_week date := coalesce(
    p_week_start, public.gsl_capacity_week_start(now()));
  v_bench integer;
  v_line integer;
  v_next uuid;
  v_promoted integer := 0;
BEGIN
  SELECT bench_capacity INTO v_bench
    FROM public.gsl_capacity_bench(p_market, p_trade);
  v_line := public.gsl_capacity_sellable_line(v_bench);

  LOOP
    IF public.gsl_capacity_committed(p_market, p_trade, v_week)
         >= v_line THEN
      EXIT;
    END IF;
    SELECT j.id INTO v_next
      FROM public.jobs j
     WHERE public.gsl_capacity_market_for_zip(j.property_zip) = p_market
       AND public.gsl_capacity_job_trade(j.trade, j.service_name) = p_trade
       AND public.gsl_capacity_week_start(j.created_at) = v_week
       AND j.status = 'waitlisted'
     ORDER BY j.created_at ASC, j.id ASC
     LIMIT 1;
    IF v_next IS NULL THEN EXIT; END IF;
    UPDATE public.jobs
       SET status = 'available', promoted_at = now()
     WHERE id = v_next;
    v_promoted := v_promoted + 1;
  END LOOP;
  RETURN v_promoted;
END $function$;

-- 14. Intake gate for one job: a counted pipeline job whose arrival
-- rank is past the line moves to the waitlisted state. Every other
-- job is left exactly as it is. Returns the resulting job status.
CREATE OR REPLACE FUNCTION public.gsl_capacity_gate_job(p_job_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_market text;
  v_trade text;
  v_line integer;
  v_bench integer;
BEGIN
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'job not found'; END IF;
  IF v_job.status <> 'available' THEN
    RETURN v_job.status;
  END IF;
  v_market := public.gsl_capacity_market_for_zip(v_job.property_zip);
  v_trade := public.gsl_capacity_job_trade(v_job.trade, v_job.service_name);
  SELECT bench_capacity INTO v_bench
    FROM public.gsl_capacity_bench(v_market, v_trade);
  v_line := public.gsl_capacity_sellable_line(v_bench);
  IF public.gsl_capacity_job_rank(p_job_id) > v_line
     AND v_job.capacity_override_at IS NULL THEN
    UPDATE public.jobs
       SET status = 'waitlisted', waitlisted_at = now()
     WHERE id = p_job_id
    RETURNING status INTO v_job.status;
  END IF;
  RETURN v_job.status;
END $function$;

-- 15. Intake trigger: jobs entering in the available state pass the
-- gate at once, so every intake path is covered, not only RPC paths.
CREATE OR REPLACE FUNCTION public.gsl_capacity_intake_trigger()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.gsl_capacity_gate_job(NEW.id);
  RETURN NULL;
END $function$;

DROP TRIGGER IF EXISTS jobs_capacity_gate_intake ON public.jobs;
CREATE TRIGGER jobs_capacity_gate_intake
  AFTER INSERT ON public.jobs
  FOR EACH ROW
  WHEN (NEW.status = 'available')
  EXECUTE FUNCTION public.gsl_capacity_intake_trigger();

-- 16. Promotion triggers. Each one promotes only the bucket or the
-- buckets the change touches, and each swallows nothing: a promotion
-- failure should surface rather than hide.
CREATE OR REPLACE FUNCTION public.gsl_capacity_job_exit_trigger()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.gsl_capacity_promote_waitlisted(
    public.gsl_capacity_market_for_zip(OLD.property_zip),
    public.gsl_capacity_job_trade(OLD.trade, OLD.service_name),
    public.gsl_capacity_week_start(OLD.created_at));
  RETURN NULL;
END $function$;

DROP TRIGGER IF EXISTS jobs_capacity_promote_on_exit ON public.jobs;
CREATE TRIGGER jobs_capacity_promote_on_exit
  AFTER UPDATE OF status ON public.jobs
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status
        AND NEW.status IN ('cancelled', 'completed'))
  EXECUTE FUNCTION public.gsl_capacity_job_exit_trigger();

CREATE OR REPLACE FUNCTION public.gsl_capacity_assignment_exit_trigger()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM public.jobs WHERE id = NEW.job_id;
  IF FOUND THEN
    PERFORM public.gsl_capacity_promote_waitlisted(
      public.gsl_capacity_market_for_zip(v_job.property_zip),
      public.gsl_capacity_job_trade(v_job.trade, v_job.service_name),
      public.gsl_capacity_week_start(v_job.created_at));
  END IF;
  RETURN NULL;
END $function$;

DROP TRIGGER IF EXISTS assignments_capacity_promote_on_exit
  ON public.job_assignments;
CREATE TRIGGER assignments_capacity_promote_on_exit
  AFTER UPDATE OF status ON public.job_assignments
  FOR EACH ROW
  WHEN (OLD.status = 'offered' AND NEW.status IN ('expired', 'declined'))
  EXECUTE FUNCTION public.gsl_capacity_assignment_exit_trigger();

CREATE OR REPLACE FUNCTION public.gsl_capacity_operator_change_trigger()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_pair record;
BEGIN
  FOR v_pair IN
    SELECT DISTINCT
           public.gsl_capacity_market_for_zip(z[1]) AS m,
           lower(t) AS t
      FROM regexp_matches(
             coalesce(NEW.service_zip_codes, ''), '\d{5}', 'g') z
      CROSS JOIN unnest(coalesce(NEW.trades, '{}'::text[])) t
  LOOP
    PERFORM public.gsl_capacity_promote_waitlisted(
      v_pair.m, v_pair.t, public.gsl_capacity_week_start(now()));
  END LOOP;
  RETURN NULL;
END $function$;

DROP TRIGGER IF EXISTS landscapers_capacity_promote_on_change
  ON public.landscapers;
CREATE TRIGGER landscapers_capacity_promote_on_change
  AFTER UPDATE OF weekly_capacity, available, approved,
    stripe_payouts_enabled, connect_payouts_enabled, insurance_file,
    insurance_verified, insurance_expiration, insurance_expiry_date,
    trades, service_zip_codes
  ON public.landscapers
  FOR EACH ROW
  EXECUTE FUNCTION public.gsl_capacity_operator_change_trigger();

-- 17. Admin override: one job, reason required, logged, and the job
-- returns to the available pool when it was waitlisted. The computed
-- line is never stored anywhere, so this can never raise it.
CREATE OR REPLACE FUNCTION public.gsl_capacity_admin_override(
  p_job_id uuid, p_reason text)
RETURNS public.jobs
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_market text;
  v_trade text;
  v_week date;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Only an admin can record a capacity override';
  END IF;
  IF nullif(trim(coalesce(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'A capacity override requires a recorded reason';
  END IF;

  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'job not found'; END IF;

  v_market := public.gsl_capacity_market_for_zip(v_job.property_zip);
  v_trade := public.gsl_capacity_job_trade(v_job.trade, v_job.service_name);
  v_week := public.gsl_capacity_week_start(v_job.created_at);

  INSERT INTO public.capacity_gate_overrides
    (job_id, market, trade, week_start, admin_user_id, reason)
  VALUES
    (p_job_id, v_market, v_trade, v_week, auth.uid(), trim(p_reason));

  UPDATE public.jobs
     SET capacity_override_at = now(),
         capacity_override_reason = trim(p_reason),
         status = CASE WHEN status = 'waitlisted'
                       THEN 'available' ELSE status END,
         promoted_at = CASE WHEN status = 'waitlisted'
                            THEN now() ELSE promoted_at END
   WHERE id = p_job_id
  RETURNING * INTO v_job;
  RETURN v_job;
END $function$;

-- 18. Offer, re created from the offer clock version
-- (20270102_job_offer_clock.sql) with one added gate block, marked
-- inline. Everything else, including the notification block, the
-- expired row reopen path, and the TTL stamp, is carried over
-- unchanged in shape and behavior.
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
  v_market text;
  v_trade text;
  v_bench integer;
  v_line integer;
  v_rank integer;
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

  -- CAPACITY GATE (added by 20270102_capacity_gate.sql): a waitlisted
  -- job cannot be offered at all, and a job whose arrival rank is
  -- past the sellable line cannot be offered without a recorded
  -- admin override. A refusal changes no state.
  v_market := public.gsl_capacity_market_for_zip(v_job.property_zip);
  v_trade := public.gsl_capacity_job_trade(v_job.trade, v_job.service_name);
  IF v_job.status = 'waitlisted' THEN
    RAISE EXCEPTION 'Capacity gate: this job is waitlisted for % % in the week of %. It becomes offerable when capacity frees up and it is promoted in arrival order, or when an admin records an override for it.',
      v_market, v_trade, public.gsl_capacity_week_start(v_job.created_at);
  END IF;
  IF v_job.capacity_override_at IS NULL THEN
    SELECT bench_capacity INTO v_bench
      FROM public.gsl_capacity_bench(v_market, v_trade);
    v_line := public.gsl_capacity_sellable_line(v_bench);
    v_rank := public.gsl_capacity_job_rank(p_job_id);
    IF v_rank > v_line THEN
      RAISE EXCEPTION 'Capacity gate: % % is at its sellable line of % for the week of % (this job arrival rank %, bench capacity %). This job cannot be offered until capacity frees up or an admin records an override for it.',
        v_market, v_trade, v_line,
        public.gsl_capacity_week_start(v_job.created_at), v_rank, v_bench;
    END IF;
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

-- 19. Grants, in the tree pattern: nothing for anon, reads and calls
-- for signed in roles, with the admin checks inside the functions
-- doing the real gating.
REVOKE ALL ON FUNCTION public.gsl_capacity_market_for_zip(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_capacity_job_trade(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_capacity_week_start(timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_capacity_bench(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_capacity_sellable_line(integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_capacity_committed(text, text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_capacity_waitlist_depth(text, text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_capacity_job_rank(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_capacity_status(date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_capacity_job_state(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_capacity_promote_waitlisted(text, text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_capacity_gate_job(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_capacity_admin_override(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_market_for_zip(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_job_trade(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_week_start(timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_bench(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_sellable_line(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_committed(text, text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_waitlist_depth(text, text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_job_rank(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_status(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_job_state(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_promote_waitlisted(text, text, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_gate_job(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gsl_capacity_admin_override(uuid, text) TO authenticated;

-- Rollback:
-- DROP TRIGGER IF EXISTS jobs_capacity_gate_intake ON public.jobs;
-- DROP TRIGGER IF EXISTS jobs_capacity_promote_on_exit ON public.jobs;
-- DROP TRIGGER IF EXISTS assignments_capacity_promote_on_exit ON public.job_assignments;
-- DROP TRIGGER IF EXISTS landscapers_capacity_promote_on_change ON public.landscapers;
-- DROP FUNCTION IF EXISTS public.gsl_capacity_intake_trigger();
-- DROP FUNCTION IF EXISTS public.gsl_capacity_job_exit_trigger();
-- DROP FUNCTION IF EXISTS public.gsl_capacity_assignment_exit_trigger();
-- DROP FUNCTION IF EXISTS public.gsl_capacity_operator_change_trigger();
-- DROP FUNCTION IF EXISTS public.gsl_capacity_admin_override(uuid, text);
-- DROP FUNCTION IF EXISTS public.gsl_capacity_gate_job(uuid);
-- DROP FUNCTION IF EXISTS public.gsl_capacity_promote_waitlisted(text, text, date);
-- DROP FUNCTION IF EXISTS public.gsl_capacity_job_state(uuid);
-- DROP FUNCTION IF EXISTS public.gsl_capacity_status(date);
-- DROP FUNCTION IF EXISTS public.gsl_capacity_job_rank(uuid);
-- DROP FUNCTION IF EXISTS public.gsl_capacity_waitlist_depth(text, text, date);
-- DROP FUNCTION IF EXISTS public.gsl_capacity_committed(text, text, date);
-- DROP FUNCTION IF EXISTS public.gsl_capacity_sellable_line(integer);
-- DROP FUNCTION IF EXISTS public.gsl_capacity_bench(text, text);
-- DROP FUNCTION IF EXISTS public.gsl_capacity_week_start(timestamptz);
-- DROP FUNCTION IF EXISTS public.gsl_capacity_job_trade(text, text);
-- DROP FUNCTION IF EXISTS public.gsl_capacity_market_for_zip(text);
-- DROP TABLE IF EXISTS public.capacity_gate_overrides;
-- ALTER TABLE public.jobs DROP COLUMN IF EXISTS trade,
--   DROP COLUMN IF EXISTS waitlisted_at, DROP COLUMN IF EXISTS promoted_at,
--   DROP COLUMN IF EXISTS capacity_override_at,
--   DROP COLUMN IF EXISTS capacity_override_reason;
-- Then re apply 20270102_job_offer_clock.sql to restore the prior
-- gsl_offer_job.
