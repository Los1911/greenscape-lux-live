-- GSL P0 cancel/reschedule/blocked exceptions. Rerunnable. No money movement.
-- Landscaper requests persist; admin decides; refund/credit gated to Carlos.
ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS payout_frozen boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payout_freeze_reason text,
  ADD COLUMN IF NOT EXISTS payout_frozen_at timestamptz;

CREATE TABLE IF NOT EXISTS public.job_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  landscaper_id uuid REFERENCES public.landscapers(id) ON DELETE SET NULL,
  request_type text NOT NULL CHECK (request_type IN ('cancel','reschedule','blocked')),
  reason_code text NOT NULL,
  explanation text NOT NULL CHECK (char_length(trim(explanation)) >= 3),
  photo_url text,
  proposed_windows jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved_reschedule','reassigned','cancelled_refund','cancelled_credit','denied')),
  admin_decision text,
  decision_note text,
  refund_status text NOT NULL DEFAULT 'none' CHECK (refund_status IN ('none','pending_carlos','approved','credit_recorded','denied')),
  credit_amount numeric,
  partial_work_amount numeric,
  client_message text,
  client_message_sent_at timestamptz,
  admin_alerted_at timestamptz,
  resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_exceptions_open_idx ON public.job_exceptions(status, created_at DESC);
CREATE INDEX IF NOT EXISTS job_exceptions_job_idx ON public.job_exceptions(job_id, created_at DESC);

-- Admin helper (canonical, matches messaging/vendor terms)
CREATE OR REPLACE FUNCTION public.gsl_is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.role='admin')
 OR lower(coalesce(auth.jwt()->>'email','')) IN ('cmatthews@greenscapelux.com','admin.1@greenscapelux.com');
$$;
-- Carlos gate: only Carlos email may approve refund/credit.
CREATE OR REPLACE FUNCTION public.gsl_is_carlos() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT lower(coalesce(auth.jwt()->>'email','')) = 'cmatthews@greenscapelux.com';
$$;

ALTER TABLE public.job_exceptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS job_exceptions_select ON public.job_exceptions;
CREATE POLICY job_exceptions_select ON public.job_exceptions FOR SELECT
USING (public.gsl_is_admin() OR requested_by = auth.uid()
  OR EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = job_id AND j.client_id = auth.uid()));
REVOKE ALL ON public.job_exceptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.job_exceptions TO authenticated;

-- Landscaper request: persist + block job + freeze payout + alert admin + neutral client message.
CREATE OR REPLACE FUNCTION public.gsl_request_job_exception(
  p_job_id uuid, p_request_type text, p_reason_code text, p_explanation text,
  p_photo_url text DEFAULT NULL, p_proposed_windows jsonb DEFAULT '[]'::jsonb)
RETURNS TABLE(exception_id uuid, job_status text, payout_frozen boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
#variable_conflict use_column
DECLARE v_job record; v_land uuid; v_id uuid; v_client_msg text;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
 IF p_request_type NOT IN ('cancel','reschedule','blocked') THEN RAISE EXCEPTION 'Invalid request type'; END IF;
 IF char_length(trim(coalesce(p_explanation,''))) < 3 THEN RAISE EXCEPTION 'Explanation required'; END IF;
 SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Job not found'; END IF;
 SELECT id INTO v_land FROM public.landscapers WHERE user_id = auth.uid() LIMIT 1;
 IF NOT (v_job.assigned_to = auth.uid() OR v_job.landscaper_id = auth.uid()
         OR (v_land IS NOT NULL AND v_job.landscaper_id = v_land) OR public.gsl_is_admin()) THEN
   RAISE EXCEPTION 'Only the assigned operator can request an exception for this job';
 END IF;
 IF v_job.status NOT IN ('scheduled','assigned','active','in_progress') THEN
   RAISE EXCEPTION 'Job status % cannot request cancel/reschedule', v_job.status;
 END IF;
 INSERT INTO public.job_exceptions(job_id,requested_by,landscaper_id,request_type,reason_code,explanation,photo_url,proposed_windows,admin_alerted_at)
 VALUES(p_job_id,auth.uid(),v_land,p_request_type,p_reason_code,trim(p_explanation),p_photo_url,coalesce(p_proposed_windows,'[]'::jsonb),now())
 RETURNING id INTO v_id;
 UPDATE public.jobs SET status='blocked', payout_frozen=true,
   payout_freeze_reason='exception:'||p_request_type||':'||p_reason_code, payout_frozen_at=now()
 WHERE id=p_job_id;
 v_client_msg := 'GreenScape Lux update: your service needs a new window. We are reviewing options now and will confirm the next step here. Questions? Call or text (980) 746-3836. Which window works best for you?';
 -- Neutral client system message (no operator blame). Never block on messaging drift.
 BEGIN
   INSERT INTO public.job_messages(job_id,sender_id,sender_role,message_type,message,is_blocked)
   VALUES(p_job_id,auth.uid(),'admin','general',v_client_msg,false);
   UPDATE public.job_exceptions SET client_message=v_client_msg, client_message_sent_at=now() WHERE id=v_id;
 EXCEPTION WHEN others THEN NULL; END;
 -- Admin in-app alert (best effort; TEST jobs suppressed from external sends by edge layer, in-app row is harmless)
 BEGIN
   INSERT INTO public.notifications(user_id,type,title,message,data)
   SELECT p.id,'job_exception','Job exception needs admin decision',
          p_request_type||' / '||p_reason_code, jsonb_build_object('job_id',p_job_id,'exception_id',v_id)
   FROM public.profiles p WHERE p.role='admin';
 EXCEPTION WHEN others THEN NULL; END;
 RETURN QUERY SELECT v_id, 'blocked'::text, true;
END $$;

-- Admin decision: reassign / approve reschedule / cancel refund-credit (Carlos gate) / deny.
CREATE OR REPLACE FUNCTION public.gsl_resolve_job_exception(
  p_exception_id uuid, p_action text,
  p_new_landscaper_id uuid DEFAULT NULL, p_new_date timestamptz DEFAULT NULL,
  p_note text DEFAULT NULL, p_credit_amount numeric DEFAULT NULL,
  p_partial_work_amount numeric DEFAULT NULL, p_client_message text DEFAULT NULL)
RETURNS TABLE(exception_id uuid, status text, refund_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
#variable_conflict use_column
DECLARE v_ex record; v_job record; v_status text; v_refund text := 'none'; v_land_user uuid;
BEGIN
 IF NOT public.gsl_is_admin() THEN RAISE EXCEPTION 'Admin only'; END IF;
 SELECT * INTO v_ex FROM public.job_exceptions WHERE id=p_exception_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Exception not found'; END IF;
 IF v_ex.status <> 'open' THEN RAISE EXCEPTION 'Exception already resolved: %', v_ex.status; END IF;
 SELECT * INTO v_job FROM public.jobs WHERE id=v_ex.job_id;
 IF p_action = 'reassign' THEN
   IF p_new_landscaper_id IS NULL THEN RAISE EXCEPTION 'New operator required'; END IF;
   SELECT user_id INTO v_land_user FROM public.landscapers WHERE id=p_new_landscaper_id AND approved=true;
   IF v_land_user IS NULL THEN RAISE EXCEPTION 'New operator must be approved'; END IF;
   UPDATE public.jobs SET assigned_to=v_land_user, landscaper_id=p_new_landscaper_id,
     status='assigned', payout_frozen=false, payout_freeze_reason=NULL, payout_frozen_at=NULL
   WHERE id=v_ex.job_id;
   v_status := 'reassigned';
 ELSIF p_action = 'approve_reschedule' THEN
   IF p_new_date IS NULL THEN RAISE EXCEPTION 'New date required'; END IF;
   UPDATE public.jobs SET status='scheduled', scheduled_date=p_new_date,
     arrival_window_start=p_new_date, payout_frozen=false, payout_freeze_reason=NULL, payout_frozen_at=NULL
   WHERE id=v_ex.job_id;
   v_status := 'approved_reschedule';
 ELSIF p_action IN ('cancel_refund','cancel_credit') THEN
   -- Carlos gate: refund/credit decisions are Carlos only. No Stripe call here.
   IF NOT public.gsl_is_carlos() THEN
     UPDATE public.job_exceptions SET refund_status='pending_carlos', decision_note=coalesce(p_note,decision_note), updated_at=now()
     WHERE id=p_exception_id;
     RETURN QUERY SELECT p_exception_id, 'open'::text, 'pending_carlos'::text; RETURN;
   END IF;
   UPDATE public.jobs SET status='cancelled', payout_frozen=true,
     payout_freeze_reason='cancelled:'||p_action, payout_frozen_at=now()
   WHERE id=v_ex.job_id;
   v_status := CASE WHEN p_action='cancel_refund' THEN 'cancelled_refund' ELSE 'cancelled_credit' END;
   v_refund := CASE WHEN p_action='cancel_refund' THEN 'approved' ELSE 'credit_recorded' END;
 ELSIF p_action = 'deny' THEN
   UPDATE public.jobs SET status='assigned', payout_frozen=false, payout_freeze_reason=NULL, payout_frozen_at=NULL
   WHERE id=v_ex.job_id;
   v_status := 'denied';
 ELSE RAISE EXCEPTION 'Invalid action %', p_action; END IF;
 UPDATE public.job_exceptions SET status=v_status, admin_decision=p_action, decision_note=p_note,
   refund_status=v_refund, credit_amount=p_credit_amount, partial_work_amount=p_partial_work_amount,
   client_message=coalesce(p_client_message,client_message),
   client_message_sent_at=CASE WHEN p_client_message IS NOT NULL THEN now() ELSE client_message_sent_at END,
   resolved_by=auth.uid(), resolved_at=now(), updated_at=now()
 WHERE id=p_exception_id;
 IF p_client_message IS NOT NULL THEN
   BEGIN
     INSERT INTO public.job_messages(job_id,sender_id,sender_role,message_type,message,is_blocked)
     VALUES(v_ex.job_id,auth.uid(),'admin','general',p_client_message,false);
   EXCEPTION WHEN others THEN NULL; END;
 END IF;
 RETURN QUERY SELECT p_exception_id, v_status, v_refund;
END $$;

REVOKE ALL ON FUNCTION public.gsl_request_job_exception(uuid,text,text,text,text,jsonb) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.gsl_resolve_job_exception(uuid,text,uuid,timestamptz,text,numeric,numeric,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.gsl_request_job_exception(uuid,text,text,text,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_resolve_job_exception(uuid,text,uuid,timestamptz,text,numeric,numeric,text) TO authenticated;
