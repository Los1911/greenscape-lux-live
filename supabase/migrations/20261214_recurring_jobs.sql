-- Recurring jobs (Dec 14, 2026, Carlos approved)
-- Series -> generate next occurrence as a priced, unpaid job (100% prepay
-- model: client pays per visit, then auto-assign preferred landscaper).
-- No payment is taken by anything in this file.
-- Deploy: run this whole file in Supabase SQL editor, project
-- mwvcbedvnimabfwubazz, signed in as cmatthews@greenscapelux.com.
-- Safe to re-run, including against the pre-existing older-schema
-- recurring_series table live (columns added/backfilled, see below).

CREATE TABLE IF NOT EXISTS public.recurring_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_user_id uuid,
  client_name text,
  client_email text,
  service_address text,
  service_name text,
  service_type text,
  selected_services text[],
  frequency text,
  price numeric(10,2),
  landscaper_id uuid,
  assigned_to uuid,
  next_date date,
  status text,
  is_test_data boolean,
  notes text,
  last_generated_job_id uuid,
  last_generated_for date,
  created_by uuid,
  created_at timestamptz,
  updated_at timestamptz
);

-- ---------------------------------------------------------------------------
-- Pre-existing table compatibility (Dec 14, 2026 fix).
-- Live already had a recurring_series table with an older schema, so the
-- CREATE TABLE above no-ops there and every later index/policy/RPC that
-- references a new column fails. Add every new column if missing (nullable,
-- no default yet so legacy backfill below can tell "unset" from a real
-- value), backfill from legacy equivalents, then apply defaults.
-- Fully rerunnable: backfills only fill NULL/empty targets, so a re-run
-- never overwrites values the app has since set.
-- ---------------------------------------------------------------------------
ALTER TABLE public.recurring_series
  ADD COLUMN IF NOT EXISTS client_user_id uuid,
  ADD COLUMN IF NOT EXISTS client_name text,
  ADD COLUMN IF NOT EXISTS client_email text,
  ADD COLUMN IF NOT EXISTS service_address text,
  ADD COLUMN IF NOT EXISTS service_name text,
  ADD COLUMN IF NOT EXISTS service_type text,
  ADD COLUMN IF NOT EXISTS selected_services text[],
  ADD COLUMN IF NOT EXISTS frequency text,
  ADD COLUMN IF NOT EXISTS price numeric(10,2),
  ADD COLUMN IF NOT EXISTS landscaper_id uuid,
  ADD COLUMN IF NOT EXISTS assigned_to uuid,
  ADD COLUMN IF NOT EXISTS next_date date,
  ADD COLUMN IF NOT EXISTS status text,
  ADD COLUMN IF NOT EXISTS is_test_data boolean,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS last_generated_job_id uuid,
  ADD COLUMN IF NOT EXISTS last_generated_for date,
  ADD COLUMN IF NOT EXISTS created_by uuid,
  ADD COLUMN IF NOT EXISTS created_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;

-- Drop legacy CHECK constraints on frequency/status before backfill and
-- normalization below. The pre-existing live table can carry checks with
-- the old vocabulary (e.g. 'bi-weekly', 'canceled', 'on_hold'), which
-- would reject the normalized app values ('biweekly', 'cancelled',
-- 'paused') and abort the migration. Any check constraint referencing
-- either column is dropped whatever its name; the canonical frequency/
-- status checks are re-added after normalization further down. On a
-- re-run this also drops the canonical checks, which are then re-added,
-- so the file stays rerunnable.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_attribute a
        ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
     WHERE c.conrelid = 'public.recurring_series'::regclass
       AND c.contype = 'c'
       AND a.attname IN ('frequency', 'status')
     GROUP BY c.conname
  LOOP
    EXECUTE format(
      'ALTER TABLE public.recurring_series DROP CONSTRAINT IF EXISTS %I',
      r.conname);
  END LOOP;
END $$;

DO $$
DECLARE
  r record;
  v_src text;
  -- target column -> legacy source columns, first present wins
  v_map jsonb := '{
    "client_user_id": ["client_id","customer_id","user_id"],
    "client_name":    ["customer_name","name","client_full_name"],
    "client_email":   ["email","customer_email"],
    "service_address":["address","property_address","service_location","location"],
    "service_name":   ["service","service_title","title"],
    "frequency":      ["recurrence","cadence","frequency_type"],
    "price":          ["amount","price_per_visit","recurring_price","service_price","rate"],
    "assigned_to":    ["landscaper_user_id","assigned_landscaper_id"],
    "next_date":      ["next_occurrence_date","anchor_date","next_service_date","start_date","first_date","scheduled_date"],
    "notes":          ["description","admin_notes","note"],
    "status":         ["series_status","state"],
    "created_by":     ["created_by_user_id"]
  }'::jsonb;
  v_cast jsonb := '{
    "client_user_id":"uuid","assigned_to":"uuid","created_by":"uuid",
    "price":"numeric","next_date":"date"
  }'::jsonb;
BEGIN
  -- Legacy NOT NULL columns the new RPCs do not supply would break every
  -- insert. Relax everything except the primary key; the app/RPC layer
  -- validates what it writes.
  FOR r IN
    SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'recurring_series'
       AND is_nullable = 'NO' AND column_name <> 'id'
  LOOP
    EXECUTE format('ALTER TABLE public.recurring_series ALTER COLUMN %I DROP NOT NULL',
                   r.column_name);
  END LOOP;

  -- id default in case the legacy table lacked one.
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema='public' AND table_name='recurring_series'
                AND column_name='id' AND data_type='uuid') THEN
    ALTER TABLE public.recurring_series ALTER COLUMN id SET DEFAULT gen_random_uuid();
  END IF;

  -- Backfill new columns from legacy equivalents where present.
  FOR r IN SELECT key AS target, value AS sources FROM jsonb_each(v_map) LOOP
    SELECT s INTO v_src
      FROM jsonb_array_elements_text(r.sources) AS s
     WHERE EXISTS (SELECT 1 FROM information_schema.columns c
                    WHERE c.table_schema='public'
                      AND c.table_name='recurring_series'
                      AND c.column_name = s)
     LIMIT 1;
    IF v_src IS NOT NULL THEN
      -- Guard casts so one malformed legacy value cannot abort the whole
      -- migration; unparseable rows stay NULL and get defaults below.
      EXECUTE format(
        'UPDATE public.recurring_series SET %I = %I::%s
          WHERE %I IS NULL AND %I IS NOT NULL %s',
        r.target, v_src, coalesce(v_cast ->> r.target, 'text'),
        r.target, v_src,
        CASE coalesce(v_cast ->> r.target, 'text')
          WHEN 'uuid' THEN format(
            'AND %I::text ~ ''^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$''', v_src)
          WHEN 'numeric' THEN format(
            'AND %I::text ~ ''^-?[0-9]+([.][0-9]+)?$''', v_src)
          WHEN 'date' THEN format(
            'AND %I::text ~ ''^[0-9]{4}-[0-9]{2}-[0-9]{2}''', v_src)
          ELSE '' END);
    END IF;
  END LOOP;

  -- Reverse-sync the legacy date column so anything still reading it
  -- agrees with next_date after this migration.
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema='public' AND table_name='recurring_series'
                AND column_name='next_occurrence_date') THEN
    UPDATE public.recurring_series
       SET next_occurrence_date = next_date
     WHERE next_occurrence_date IS NULL AND next_date IS NOT NULL;
  END IF;
END $$;

-- Normalize legacy frequency/status spellings to the app vocabulary.
UPDATE public.recurring_series SET frequency = CASE
    WHEN lower(replace(replace(trim(frequency),'-','_'),' ','_'))
         IN ('weekly','week','every_week') THEN 'weekly'
    WHEN lower(replace(replace(trim(frequency),'-','_'),' ','_'))
         IN ('biweekly','bi_weekly','every_2_weeks','every_two_weeks','fortnightly')
         THEN 'biweekly'
    WHEN lower(replace(replace(trim(frequency),'-','_'),' ','_'))
         IN ('monthly','month','every_month') THEN 'monthly'
    ELSE 'biweekly' END
 WHERE frequency IS NULL
    OR lower(replace(replace(trim(frequency),'-','_'),' ','_'))
       NOT IN ('weekly','biweekly','monthly');

UPDATE public.recurring_series SET status = CASE
    WHEN lower(trim(status)) IN ('paused','pause','on_hold') THEN 'paused'
    WHEN lower(trim(status)) IN ('cancelled','canceled','inactive','completed','ended')
         THEN 'cancelled'
    ELSE 'active' END
 WHERE status IS NULL
    OR lower(trim(status)) NOT IN ('active','paused','cancelled');

-- Fill remaining NULLs with defaults, then set column defaults for new rows.
-- next_date is deliberately left NULL when no legacy date exists: the
-- generate RPC raises a clear error and generate-due skips it, rather than
-- inventing a visit date for a legacy series.
UPDATE public.recurring_series SET
  client_name       = coalesce(nullif(trim(client_name),''), 'Unknown client'),
  client_email      = coalesce(client_email, ''),
  service_address   = coalesce(service_address, ''),
  service_name      = coalesce(nullif(trim(service_name),''), 'Lawn Maintenance'),
  service_type      = coalesce(nullif(trim(service_type),''), 'ongoing'),
  selected_services = coalesce(selected_services, '{}'),
  price             = coalesce(price, 0),
  is_test_data      = coalesce(is_test_data, false),
  created_at        = coalesce(created_at, now()),
  updated_at        = coalesce(updated_at, now())
 WHERE client_name IS NULL OR trim(client_name) = ''
    OR client_email IS NULL OR service_address IS NULL
    OR service_name IS NULL OR trim(service_name) = ''
    OR service_type IS NULL OR trim(service_type) = ''
    OR selected_services IS NULL OR price IS NULL
    OR is_test_data IS NULL OR created_at IS NULL OR updated_at IS NULL;

ALTER TABLE public.recurring_series
  ALTER COLUMN client_name       SET DEFAULT 'Unknown client',
  ALTER COLUMN client_email      SET DEFAULT '',
  ALTER COLUMN service_address   SET DEFAULT '',
  ALTER COLUMN service_name      SET DEFAULT 'Lawn Maintenance',
  ALTER COLUMN service_type      SET DEFAULT 'ongoing',
  ALTER COLUMN selected_services SET DEFAULT '{}',
  ALTER COLUMN frequency         SET DEFAULT 'biweekly',
  ALTER COLUMN price             SET DEFAULT 0,
  ALTER COLUMN status            SET DEFAULT 'active',
  ALTER COLUMN is_test_data      SET DEFAULT false,
  ALTER COLUMN created_at        SET DEFAULT now(),
  ALTER COLUMN updated_at        SET DEFAULT now();

-- Canonical check constraints, (re-)added after normalization: the
-- frequency/status checks dropped above come back here in app
-- vocabulary. Added only when absent and existing rows comply
-- (normalization guarantees frequency/status rows comply).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'recurring_series_frequency_check'
                    AND conrelid = 'public.recurring_series'::regclass)
     AND NOT EXISTS (SELECT 1 FROM public.recurring_series
                      WHERE frequency NOT IN ('weekly','biweekly','monthly')) THEN
    ALTER TABLE public.recurring_series
      ADD CONSTRAINT recurring_series_frequency_check
      CHECK (frequency IN ('weekly','biweekly','monthly'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'recurring_series_status_check'
                    AND conrelid = 'public.recurring_series'::regclass)
     AND NOT EXISTS (SELECT 1 FROM public.recurring_series
                      WHERE status NOT IN ('active','paused','cancelled')) THEN
    ALTER TABLE public.recurring_series
      ADD CONSTRAINT recurring_series_status_check
      CHECK (status IN ('active','paused','cancelled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'recurring_series_price_check'
                    AND conrelid = 'public.recurring_series'::regclass)
     AND NOT EXISTS (SELECT 1 FROM public.recurring_series WHERE price < 0) THEN
    ALTER TABLE public.recurring_series
      ADD CONSTRAINT recurring_series_price_check CHECK (price >= 0);
  END IF;
END $$;

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS recurring_series_id uuid REFERENCES public.recurring_series(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS recurring_occurrence_date date,
  ADD COLUMN IF NOT EXISTS is_test_data boolean NOT NULL DEFAULT false;

-- One generated job per series per occurrence date (idempotent generation).
CREATE UNIQUE INDEX IF NOT EXISTS jobs_recurring_occurrence_uniq
  ON public.jobs (recurring_series_id, recurring_occurrence_date)
  WHERE recurring_series_id IS NOT NULL AND recurring_occurrence_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS recurring_series_status_next_idx
  ON public.recurring_series (status, next_date);

ALTER TABLE public.recurring_series ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.gsl_is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
      OR lower(coalesce(auth.jwt() ->> 'email','')) IN
         ('cmatthews@greenscapelux.com','admin.1@greenscapelux.com','bgreen@greenscapelux.com');
$$;
REVOKE ALL ON FUNCTION public.gsl_is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_is_admin() TO authenticated;

DROP POLICY IF EXISTS recurring_series_admin_all ON public.recurring_series;
CREATE POLICY recurring_series_admin_all ON public.recurring_series
  FOR ALL TO authenticated USING (public.gsl_is_admin()) WITH CHECK (public.gsl_is_admin());

DROP POLICY IF EXISTS recurring_series_client_select ON public.recurring_series;
CREATE POLICY recurring_series_client_select ON public.recurring_series
  FOR SELECT TO authenticated
  USING (client_user_id = auth.uid()
         OR lower(client_email) = lower(coalesce(auth.jwt() ->> 'email','')));
-- No direct client INSERT/UPDATE/DELETE: pause/skip/cancel go through the
-- RPC below so clients cannot change price, landscaper, or ownership.

CREATE OR REPLACE FUNCTION public.recurring_interval(p_frequency text)
RETURNS interval LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_frequency WHEN 'weekly' THEN interval '7 days'
                          WHEN 'biweekly' THEN interval '14 days'
                          ELSE interval '1 month' END;
$$;

CREATE OR REPLACE FUNCTION public.admin_create_recurring_series(
  p_client_name text, p_client_email text, p_service_address text,
  p_service_name text, p_frequency text, p_price numeric, p_next_date date,
  p_client_user_id uuid DEFAULT NULL, p_landscaper_id uuid DEFAULT NULL,
  p_assigned_to uuid DEFAULT NULL, p_selected_services text[] DEFAULT '{}',
  p_notes text DEFAULT NULL, p_is_test_data boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v public.recurring_series%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;
  IF p_frequency NOT IN ('weekly','biweekly','monthly') THEN RAISE EXCEPTION 'Frequency must be weekly, biweekly, or monthly'; END IF;
  IF p_price IS NULL OR p_price <= 0 THEN RAISE EXCEPTION 'Price must be greater than 0'; END IF;
  INSERT INTO public.recurring_series
    (client_user_id, client_name, client_email, service_address, service_name,
     service_type, selected_services, frequency, price, landscaper_id, assigned_to, next_date,
     is_test_data, notes, created_by)
  VALUES (p_client_user_id, trim(p_client_name), lower(trim(p_client_email)),
     trim(p_service_address), coalesce(nullif(trim(p_service_name),''),'Lawn Maintenance'),
     'ongoing', coalesce(p_selected_services,'{}'), p_frequency, p_price, p_landscaper_id,
     p_assigned_to, p_next_date, coalesce(p_is_test_data,false), p_notes, auth.uid())
  RETURNING * INTO v;
  RETURN to_jsonb(v);
END; $$;
REVOKE ALL ON FUNCTION public.admin_create_recurring_series(text,text,text,text,text,numeric,date,uuid,uuid,uuid,text[],text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_create_recurring_series(text,text,text,text,text,numeric,date,uuid,uuid,uuid,text[],text,boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_create_recurring_series(text,text,text,text,text,numeric,date,uuid,uuid,uuid,text[],text,boolean) TO authenticated;

-- Generate the next occurrence. Admin only. Priced + unpaid; the client
-- pays through the normal single-job payment flow. Idempotent per date.
CREATE OR REPLACE FUNCTION public.generate_recurring_job(p_series_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v public.recurring_series%ROWTYPE;
  v_existing uuid;
  v_job_id uuid := gen_random_uuid();
  v_payload jsonb;
  v_cols text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;
  SELECT * INTO v FROM public.recurring_series WHERE id = p_series_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recurring series not found'; END IF;
  IF v.status <> 'active' THEN RAISE EXCEPTION 'Series is %; resume it before generating', v.status; END IF;
  IF v.next_date IS NULL THEN RAISE EXCEPTION 'Series has no next_date; set one before generating'; END IF;
  IF coalesce(v.price,0) <= 0 THEN RAISE EXCEPTION 'Series price is not set; price it before generating'; END IF;

  SELECT id INTO v_existing FROM public.jobs
   WHERE recurring_series_id = v.id AND recurring_occurrence_date = v.next_date;
  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object('job_id', v_existing, 'occurrence_date', v.next_date,
                              'already_generated', true, 'next_date', v.next_date);
  END IF;

  -- Build the job from only the columns that exist live (schema evolved;
  -- title/property_* may or may not be present). Unknown keys are dropped.
  v_payload := jsonb_build_object(
    'id', v_job_id,
    'title', v.service_name,
    'description', 'Recurring ' || v.frequency || ' service' || CASE WHEN v.is_test_data THEN ' (TEST)' ELSE '' END,
    'service_type', v.service_type,
    'service_name', v.service_name,
    'service_address', v.service_address,
    'property_address', v.service_address,
    'status', 'priced',
    'price', v.price,
    'admin_price', v.price,
    'payment_status', 'unpaid',
    'payout_status', 'not_ready',
    'customer_name', v.client_name,
    'client_email', v.client_email,
    'client_user_id', v.client_user_id,
    'user_id', v.client_user_id,
    'selected_services', to_jsonb(v.selected_services),
    'scheduled_date', v.next_date::timestamptz,
    'preferred_date', v.next_date::timestamptz,
    'admin_notes', 'Recurring ' || v.frequency || ' occurrence for ' || v.next_date::text,
    'is_test_data', v.is_test_data,
    'recurring_series_id', v.id,
    'recurring_occurrence_date', v.next_date
  );
  SELECT string_agg(quote_ident(column_name), ',') INTO v_cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'jobs'
     AND v_payload ? column_name;
  EXECUTE format(
    'INSERT INTO public.jobs (%s) SELECT %s FROM jsonb_populate_record(NULL::public.jobs, $1)',
    v_cols, v_cols) USING v_payload;

  UPDATE public.recurring_series SET
    last_generated_job_id = v_job_id,
    last_generated_for = v.next_date,
    next_date = (v.next_date + public.recurring_interval(v.frequency))::date,
    updated_at = now()
  WHERE id = v.id RETURNING * INTO v;

  RETURN jsonb_build_object('job_id', v_job_id, 'occurrence_date', v.last_generated_for,
                            'already_generated', false, 'next_date', v.next_date,
                            'payment_status', 'unpaid', 'price', v.price);
END; $$;
REVOKE ALL ON FUNCTION public.generate_recurring_job(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.generate_recurring_job(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.generate_recurring_job(uuid) TO authenticated;

-- Generate every active series due within the next 7 days (admin button;
-- can later be called by a scheduler with service role).
CREATE OR REPLACE FUNCTION public.generate_due_recurring_jobs()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid; v_out jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;
  FOR v_id IN SELECT id FROM public.recurring_series
               WHERE status = 'active' AND next_date <= current_date + 7
               ORDER BY next_date LOOP
    v_out := v_out || public.generate_recurring_job(v_id);
  END LOOP;
  RETURN jsonb_build_object('generated', jsonb_array_length(v_out), 'jobs', v_out);
END; $$;
REVOKE ALL ON FUNCTION public.generate_due_recurring_jobs() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.generate_due_recurring_jobs() FROM anon;
GRANT EXECUTE ON FUNCTION public.generate_due_recurring_jobs() TO authenticated;

-- Pause / resume / cancel / skip. Admin, or the owning client.
-- Skip advances next_date one interval and cancels a generated unpaid
-- occurrence for the skipped date (never touches a paid job).
CREATE OR REPLACE FUNCTION public.set_recurring_series_status(p_series_id uuid, p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v public.recurring_series%ROWTYPE; v_owns boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v FROM public.recurring_series WHERE id = p_series_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recurring series not found'; END IF;
  v_owns := v.client_user_id = auth.uid()
         OR lower(v.client_email) = lower(coalesce(auth.jwt() ->> 'email',''));
  IF NOT public.gsl_is_admin() AND NOT v_owns THEN RAISE EXCEPTION 'Not your recurring service'; END IF;

  IF p_action = 'pause' THEN
    UPDATE public.recurring_series SET status='paused', updated_at=now() WHERE id=v.id RETURNING * INTO v;
  ELSIF p_action = 'resume' THEN
    IF v.status = 'cancelled' THEN RAISE EXCEPTION 'Cancelled series cannot resume; create a new one'; END IF;
    UPDATE public.recurring_series SET status='active', updated_at=now() WHERE id=v.id RETURNING * INTO v;
  ELSIF p_action = 'cancel' THEN
    UPDATE public.recurring_series SET status='cancelled', updated_at=now() WHERE id=v.id RETURNING * INTO v;
  ELSIF p_action = 'skip' THEN
    IF v.status = 'cancelled' THEN RAISE EXCEPTION 'Series is cancelled'; END IF;
    IF v.next_date IS NULL THEN RAISE EXCEPTION 'Series has no next_date to skip'; END IF;
    UPDATE public.jobs SET status='cancelled', updated_at=now()
     WHERE recurring_series_id = v.id
       AND recurring_occurrence_date = v.next_date
       AND coalesce(payment_status,'unpaid') <> 'paid'
       AND status IN ('priced','available','scheduled','pending');
    UPDATE public.recurring_series
       SET next_date = (v.next_date + public.recurring_interval(v.frequency))::date,
           updated_at = now()
     WHERE id = v.id RETURNING * INTO v;
  ELSE
    RAISE EXCEPTION 'Action must be pause, resume, cancel, or skip';
  END IF;
  RETURN to_jsonb(v);
END; $$;
REVOKE ALL ON FUNCTION public.set_recurring_series_status(uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_recurring_series_status(uuid,text) FROM anon;
GRANT EXECUTE ON FUNCTION public.set_recurring_series_status(uuid,text) TO authenticated;

-- Auto-assign the preferred landscaper only AFTER the client pays.
CREATE OR REPLACE FUNCTION public.recurring_assign_after_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v public.recurring_series%ROWTYPE;
BEGIN
  IF NEW.recurring_series_id IS NOT NULL
     AND NEW.payment_status = 'paid'
     AND coalesce(OLD.payment_status,'') <> 'paid' THEN
    SELECT * INTO v FROM public.recurring_series WHERE id = NEW.recurring_series_id;
    IF FOUND AND (v.landscaper_id IS NOT NULL OR v.assigned_to IS NOT NULL) THEN
      NEW.landscaper_id := coalesce(NEW.landscaper_id, v.landscaper_id);
      NEW.assigned_to := coalesce(NEW.assigned_to, v.assigned_to);
      IF NEW.status IN ('priced','available','scheduled','pending') THEN
        NEW.status := 'assigned';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_recurring_assign_after_payment ON public.jobs;
CREATE TRIGGER trg_recurring_assign_after_payment
  BEFORE UPDATE OF payment_status ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.recurring_assign_after_payment();
