-- GSL in-app messaging end-to-end fix, Dec 15 2026. Rerunnable.
-- Live probe Dec 15: job_messages, message_read_status, notifications exist;
-- admin_message_audit view does not. Policies/realtime unverified live, so
-- this aligns everything to canonical statuses and current admin model.

-- Admin = profiles.role admin OR allowlisted admin emails (matches app routing).
CREATE OR REPLACE FUNCTION public.gsl_is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
      OR lower(coalesce(auth.jwt() ->> 'email','')) IN ('cmatthews@greenscapelux.com','admin.1@greenscapelux.com');
$$;

-- Participant = client, assigned landscaper auth uid, or landscapers row owner.
CREATE OR REPLACE FUNCTION public.gsl_job_participant(p_job_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.jobs j WHERE j.id = p_job_id AND (
      j.client_id = auth.uid() OR j.assigned_to = auth.uid() OR j.landscaper_id = auth.uid()
      OR j.landscaper_id IN (SELECT l.id FROM public.landscapers l WHERE l.user_id = auth.uid())
    ));
$$;

-- job_messages columns (no-op if present)
ALTER TABLE public.job_messages
  ADD COLUMN IF NOT EXISTS message_type text NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS photo_url text,
  ADD COLUMN IF NOT EXISTS is_blocked boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS blocked_reason text;
ALTER TABLE public.job_messages ENABLE ROW LEVEL SECURITY;

-- Replace every existing job_messages policy with canonical set.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='job_messages' LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.job_messages', r.policyname);
  END LOOP;
END $$;
CREATE POLICY job_messages_select ON public.job_messages FOR SELECT
  USING (public.gsl_job_participant(job_id) OR public.gsl_is_admin());
CREATE POLICY job_messages_insert ON public.job_messages FOR INSERT WITH CHECK (
  sender_id = auth.uid()
  AND (public.gsl_is_admin() OR (
    public.gsl_job_participant(job_id)
    AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = job_id
      AND j.status IN ('assigned','scheduled','active','in_progress','flagged_review')))));
CREATE POLICY job_messages_admin_update ON public.job_messages FOR UPDATE
  USING (public.gsl_is_admin()) WITH CHECK (public.gsl_is_admin());
CREATE POLICY job_messages_admin_delete ON public.job_messages FOR DELETE
  USING (public.gsl_is_admin());

-- Read receipts
CREATE TABLE IF NOT EXISTS public.message_read_status (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  last_read_message_id uuid,
  PRIMARY KEY (user_id, job_id)
);
ALTER TABLE public.message_read_status
  ADD COLUMN IF NOT EXISTS last_read_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS last_read_message_id uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='message_read_status_user_job_key') THEN
    BEGIN
      ALTER TABLE public.message_read_status ADD CONSTRAINT message_read_status_user_job_key UNIQUE (user_id, job_id);
    EXCEPTION WHEN others THEN NULL; -- PK may already enforce it
    END;
  END IF;
END $$;
ALTER TABLE public.message_read_status ENABLE ROW LEVEL SECURITY;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='message_read_status' LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.message_read_status', r.policyname);
  END LOOP;
END $$;
CREATE POLICY message_read_status_own ON public.message_read_status FOR ALL
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Realtime for thread + notification hook
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
    WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='job_messages') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.job_messages;
  END IF;
END $$;

-- In-app notification to the other participant on every message.
-- Wrapped so a notifications schema drift can never block sending.
CREATE OR REPLACE FUNCTION public.gsl_notify_job_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_client uuid; v_land uuid; v_recipient uuid;
BEGIN
  SELECT j.client_id,
         COALESCE(j.assigned_to, (SELECT l.user_id FROM public.landscapers l WHERE l.id = j.landscaper_id))
    INTO v_client, v_land FROM public.jobs j WHERE j.id = NEW.job_id;
  v_recipient := CASE WHEN NEW.sender_id = v_client THEN v_land ELSE v_client END;
  IF v_recipient IS NOT NULL AND v_recipient <> NEW.sender_id THEN
    BEGIN
      INSERT INTO public.notifications (user_id, type, title, message, data)
      VALUES (v_recipient, 'job_message', 'New job message',
              left(NEW.message, 140),
              jsonb_build_object('job_id', NEW.job_id, 'message_id', NEW.id));
    EXCEPTION WHEN others THEN NULL;
    END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_gsl_notify_job_message ON public.job_messages;
CREATE TRIGGER trg_gsl_notify_job_message AFTER INSERT ON public.job_messages
  FOR EACH ROW EXECUTE FUNCTION public.gsl_notify_job_message();

-- Private message photos: path is <job_id>/<file>, participants + admin only.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('message-photos','message-photos', false, 10485760, ARRAY['image/jpeg','image/png','image/webp','image/heic'])
ON CONFLICT (id) DO UPDATE SET public=false, file_size_limit=10485760;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
           AND policyname LIKE 'message_photos_%' LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', r.policyname);
  END LOOP;
END $$;
CREATE POLICY message_photos_select ON storage.objects FOR SELECT USING (
  bucket_id='message-photos' AND (public.gsl_is_admin()
    OR public.gsl_job_participant(((storage.foldername(name))[1])::uuid)));
CREATE POLICY message_photos_insert ON storage.objects FOR INSERT WITH CHECK (
  bucket_id='message-photos' AND (public.gsl_is_admin()
    OR public.gsl_job_participant(((storage.foldername(name))[1])::uuid)));

-- Admin audit view: admin-only via security_invoker + RLS on job_messages.
-- No sender email join; revoke broad grants from the old design.
DROP VIEW IF EXISTS public.admin_message_audit;
CREATE VIEW public.admin_message_audit WITH (security_invoker = true) AS
SELECT jm.id, jm.job_id, j.status AS job_status, jm.sender_id, jm.sender_role,
       jm.message_type, jm.message, jm.photo_url, jm.is_blocked, jm.created_at
FROM public.job_messages jm JOIN public.jobs j ON j.id = jm.job_id;
REVOKE ALL ON public.admin_message_audit FROM anon, authenticated;
GRANT SELECT ON public.admin_message_audit TO authenticated; -- RLS still gates rows to admin/participants

-- rebuild trigger Dec 15
