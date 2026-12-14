-- Recurring jobs (Dec 14, 2026, Carlos approved)
-- Series -> generate next occurrence as a priced, unpaid job (100% prepay
-- model: client pays per visit, then auto-assign preferred landscaper).
-- No payment is taken by anything in this file.
-- Deploy: run this whole file in Supabase SQL editor, project
-- mwvcbedvnimabfwubazz, signed in as cmatthews@greenscapelux.com.
-- Safe to re-run (IF NOT EXISTS / CREATE OR REPLACE throughout).

CREATE TABLE IF NOT EXISTS public.recurring_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_user_id uuid,
  client_name text NOT NULL,
  client_email text NOT NULL,
  service_address text NOT NULL,
  service_name text NOT NULL DEFAULT 'Lawn Maintenance',
  service_type text NOT NULL DEFAULT 'ongoing',
  selected_services text[] NOT NULL DEFAULT '{}',
  frequency text NOT NULL CHECK (frequency IN ('weekly','biweekly','monthly')),
  price numeric(10,2) NOT NULL CHECK (price > 0),
  landscaper_id uuid,
  assigned_to uuid,
  next_date date NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','cancelled')),
  is_test_data boolean NOT NULL DEFAULT false,
  notes text,
  last_generated_job_id uuid,
  last_generated_for date,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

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
     selected_services, frequency, price, landscaper_id, assigned_to, next_date,
     is_test_data, notes, created_by)
  VALUES (p_client_user_id, trim(p_client_name), lower(trim(p_client_email)),
     trim(p_service_address), coalesce(nullif(trim(p_service_name),''),'Lawn Maintenance'),
     coalesce(p_selected_services,'{}'), p_frequency, p_price, p_landscaper_id,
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
