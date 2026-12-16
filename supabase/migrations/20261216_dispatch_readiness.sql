-- Dispatch readiness gate. No money movement. Rerunnable.
ALTER TABLE public.landscapers ADD COLUMN IF NOT EXISTS weekly_capacity integer;

CREATE OR REPLACE FUNCTION public.gsl_dispatch_blockers(p_landscaper_id uuid, p_job_id uuid DEFAULT NULL)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l record; v_job_zip text; b text[] := '{}'; regulated boolean; open_jobs int;
BEGIN
  SELECT * INTO l FROM public.landscapers WHERE id=p_landscaper_id;
  IF NOT FOUND THEN RETURN ARRAY['operator not found']; END IF;
  IF p_job_id IS NOT NULL THEN SELECT property_zip INTO v_job_zip FROM public.jobs WHERE id=p_job_id; END IF;
  IF NOT coalesce(l.approved,false) THEN b:=array_append(b,'not approved'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vendor_terms_acceptances v WHERE v.agreement_version='2026-12-15-v1' AND (v.landscaper_id=l.id OR v.user_id=l.user_id)) THEN b:=array_append(b,'vendor agreement missing'); END IF;
  IF NOT (coalesce(l.stripe_payouts_enabled,false) OR coalesce(l.connect_payouts_enabled,false)) THEN b:=array_append(b,'Stripe payouts not ready'); END IF;
  IF NOT ((l.insurance_file IS NOT NULL OR coalesce(l.insurance_verified,false)) AND coalesce(l.insurance_expiration,l.insurance_expiry_date,CURRENT_DATE) >= CURRENT_DATE) THEN b:=array_append(b,'insurance not on file'); END IF;
  regulated := EXISTS (SELECT 1 FROM unnest(coalesce(l.trades,'{}')) t WHERE lower(t) IN ('tree_care','tree','irrigation','hardscape','hardscaping','sod','commercial_hoa'));
  IF regulated AND NOT ((l.license_file IS NOT NULL OR l.license_number IS NOT NULL) AND coalesce(l.license_expiration,CURRENT_DATE) >= CURRENT_DATE) THEN b:=array_append(b,'license not on file'); END IF;
  IF NOT (coalesce(trim(l.service_zip_codes),'') <> '' OR EXISTS (SELECT 1 FROM public.landscaper_work_areas w WHERE w.landscaper_id=l.id) OR EXISTS (SELECT 1 FROM public.landscapers_service_areas a WHERE a.landscaper_id=l.id AND a.is_active)) THEN b:=array_append(b,'areas missing'); END IF;
  IF coalesce(l.weekly_capacity,0) <= 0 THEN b:=array_append(b,'capacity missing');
  ELSE
    SELECT count(*) INTO open_jobs FROM public.jobs oj WHERE oj.landscaper_id=l.id AND oj.status::text IN ('assigned','scheduled','active','in_progress','blocked') AND (p_job_id IS NULL OR oj.id<>p_job_id);
    IF open_jobs >= l.weekly_capacity THEN b:=array_append(b,'weekly capacity full'); END IF;
  END IF;
  IF l.available = false THEN b:=array_append(b,'unavailable'); END IF;
  -- Service/area fit when job known and data present
  IF coalesce(v_job_zip,'') <> '' AND coalesce(trim(l.service_zip_codes),'') <> '' AND position(v_job_zip in l.service_zip_codes)=0 AND NOT EXISTS (SELECT 1 FROM public.landscaper_work_areas w WHERE w.landscaper_id=l.id AND w.zip_code=v_job_zip) THEN b:=array_append(b,'job area not covered'); END IF;
  RETURN b;
END $$;

CREATE OR REPLACE FUNCTION public.gsl_enforce_dispatch_ready() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE b text[];
BEGIN
  IF NEW.landscaper_id IS NOT NULL AND NEW.landscaper_id IS DISTINCT FROM OLD.landscaper_id
     AND coalesce(NEW.is_test_data,false)=false THEN
    b := public.gsl_dispatch_blockers(NEW.landscaper_id, NEW.id);
    IF array_length(b,1) IS NOT NULL THEN RAISE EXCEPTION 'Operator not dispatch-ready: %', array_to_string(b,', '); END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS jobs_dispatch_ready_gate ON public.jobs;
CREATE TRIGGER jobs_dispatch_ready_gate BEFORE UPDATE OF landscaper_id, assigned_to ON public.jobs
FOR EACH ROW EXECUTE FUNCTION public.gsl_enforce_dispatch_ready();
REVOKE ALL ON FUNCTION public.gsl_dispatch_blockers(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_dispatch_blockers(uuid,uuid) TO authenticated;
