-- GSL workflow improvements Dec 15 2026. Rerunnable. No deletes, no sends, no money.
ALTER TABLE public.jobs
 ADD COLUMN IF NOT EXISTS priced_at timestamptz,
 ADD COLUMN IF NOT EXISTS quote_expires_at timestamptz,
 ADD COLUMN IF NOT EXISTS quote_expired_at timestamptz,
 ADD COLUMN IF NOT EXISTS quote_reminder_72h_sent_at timestamptz,
 ADD COLUMN IF NOT EXISTS client_contacted_at timestamptz,
 ADD COLUMN IF NOT EXISTS arrival_window_start timestamptz,
 ADD COLUMN IF NOT EXISTS arrival_window_end timestamptz,
 ADD COLUMN IF NOT EXISTS review_due_at timestamptz,
 ADD COLUMN IF NOT EXISTS admin_reviewed_at timestamptz,
 ADD COLUMN IF NOT EXISTS review_requested_at timestamptz;
UPDATE public.jobs SET quote_expires_at=priced_at+interval '14 days'
 WHERE priced_at IS NOT NULL AND quote_expires_at IS NULL;
UPDATE public.jobs SET review_due_at=completed_at+interval '24 hours'
 WHERE status IN ('completed_pending_review','pending_review','flagged_review')
   AND completed_at IS NOT NULL AND review_due_at IS NULL;
CREATE INDEX IF NOT EXISTS jobs_workflow_exceptions_idx ON public.jobs(status,payment_status,scheduled_date);
CREATE INDEX IF NOT EXISTS jobs_quote_expiry_idx ON public.jobs(quote_expires_at) WHERE quote_expired_at IS NULL;

-- Stamp review SLA and keep payout not releasable before admin approval.
CREATE OR REPLACE FUNCTION public.gsl_workflow_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status IN ('completed_pending_review','pending_review','flagged_review')
    AND (OLD.status IS DISTINCT FROM NEW.status) THEN
   NEW.completed_at:=coalesce(NEW.completed_at,now());
   NEW.review_due_at:=coalesce(NEW.review_due_at,NEW.completed_at+interval '24 hours');
   IF NOT coalesce(NEW.is_test_data,false) THEN NEW.payout_status:='not_ready'; END IF;
 END IF;
 IF NEW.status='completed' AND OLD.status IS DISTINCT FROM NEW.status THEN
   NEW.admin_reviewed_at:=coalesce(NEW.admin_reviewed_at,now());
 END IF;
 IF coalesce(NEW.is_test_data,false) THEN
   NEW.payout_amount:=0; NEW.payout_status:='not_ready';
 ELSIF NEW.payout_status IN ('pending','ready','ready_for_release') AND NEW.status<>'completed' THEN
   NEW.payout_status:='not_ready';
 END IF;
 IF NEW.priced_at IS NOT NULL AND NEW.quote_expires_at IS NULL THEN
   NEW.quote_expires_at:=NEW.priced_at+interval '14 days';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS gsl_workflow_guard ON public.jobs;
CREATE TRIGGER gsl_workflow_guard BEFORE INSERT OR UPDATE ON public.jobs
 FOR EACH ROW EXECUTE FUNCTION public.gsl_workflow_guard();

-- Dry run by default. Admin must explicitly pass false to stamp expiry.
-- Never deletes and never contacts clients.
CREATE OR REPLACE FUNCTION public.admin_expire_stale_quotes(p_dry_run boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_count int;
BEGIN
 IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;
 SELECT count(*) INTO v_count FROM public.jobs
  WHERE status IN ('priced','quoted') AND coalesce(payment_status,'')<>'paid'
    AND quote_expired_at IS NULL AND coalesce(quote_expires_at,priced_at+interval '14 days')<=now();
 IF NOT coalesce(p_dry_run,true) THEN
  UPDATE public.jobs SET quote_expired_at=now(),updated_at=now()
   WHERE status IN ('priced','quoted') AND coalesce(payment_status,'')<>'paid'
     AND quote_expired_at IS NULL AND coalesce(quote_expires_at,priced_at+interval '14 days')<=now();
 END IF;
 RETURN jsonb_build_object('dry_run',coalesce(p_dry_run,true),'stale_quotes',v_count);
END $$;
REVOKE ALL ON FUNCTION public.admin_expire_stale_quotes(boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_expire_stale_quotes(boolean) TO authenticated;

-- Record same-day contact + schedule/arrival window after payment.
CREATE OR REPLACE FUNCTION public.admin_mark_client_contacted(
 p_job_id uuid,p_scheduled_date timestamptz DEFAULT NULL,
 p_window_start timestamptz DEFAULT NULL,p_window_end timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v public.jobs%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;
 UPDATE public.jobs SET client_contacted_at=now(),
  scheduled_date=coalesce(p_scheduled_date,scheduled_date),
  arrival_window_start=coalesce(p_window_start,arrival_window_start),
  arrival_window_end=coalesce(p_window_end,arrival_window_end),updated_at=now()
 WHERE id=p_job_id RETURNING * INTO v;
 IF NOT FOUND THEN RAISE EXCEPTION 'Job not found'; END IF;
 RETURN jsonb_build_object('id',v.id,'client_contacted_at',v.client_contacted_at,
  'scheduled_date',v.scheduled_date,'arrival_window_start',v.arrival_window_start,
  'arrival_window_end',v.arrival_window_end);
END $$;
REVOKE ALL ON FUNCTION public.admin_mark_client_contacted(uuid,timestamptz,timestamptz,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_mark_client_contacted(uuid,timestamptz,timestamptz,timestamptz) TO authenticated;

-- Recurring pay-link timing: generate priced unpaid occurrence 3 days before
-- service (was 7), so admin Generate due surfaces the payment request then.
CREATE OR REPLACE FUNCTION public.generate_due_recurring_jobs()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_id uuid; v_out jsonb:='[]'::jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;
 FOR v_id IN SELECT id FROM public.recurring_series
  WHERE status='active' AND next_date<=current_date+3 ORDER BY next_date LOOP
  v_out:=v_out||public.generate_recurring_job(v_id);
 END LOOP;
 RETURN jsonb_build_object('generated',jsonb_array_length(v_out),'jobs',v_out,'generate_days_before',3);
END $$;
REVOKE ALL ON FUNCTION public.generate_due_recurring_jobs() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.generate_due_recurring_jobs() TO authenticated;
