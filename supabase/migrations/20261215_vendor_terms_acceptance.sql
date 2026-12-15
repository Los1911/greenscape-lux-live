-- Vendor agreement acceptance gate. Rerunnable. No sends. No money movement.
CREATE TABLE IF NOT EXISTS public.vendor_terms_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  landscaper_id uuid REFERENCES public.landscapers(id) ON DELETE SET NULL,
  agreement_version text NOT NULL,
  signer_name text NOT NULL CHECK (char_length(trim(signer_name)) >= 2),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  user_agent text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE(user_id, agreement_version)
);
CREATE INDEX IF NOT EXISTS vendor_terms_acceptances_user_idx ON public.vendor_terms_acceptances(user_id, accepted_at DESC);
CREATE OR REPLACE FUNCTION public.gsl_vendor_is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.role='admin')
 OR lower(coalesce(auth.jwt()->>'email','')) IN ('cmatthews@greenscapelux.com','admin.1@greenscapelux.com');
$$;
ALTER TABLE public.vendor_terms_acceptances ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vendor_terms_select_own_or_admin ON public.vendor_terms_acceptances;
CREATE POLICY vendor_terms_select_own_or_admin ON public.vendor_terms_acceptances FOR SELECT USING(user_id=auth.uid() OR public.gsl_vendor_is_admin());
REVOKE ALL ON public.vendor_terms_acceptances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vendor_terms_acceptances TO authenticated;
CREATE OR REPLACE FUNCTION public.gsl_my_vendor_terms_status() RETURNS TABLE(agreement_version text, signer_name text, accepted_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT a.agreement_version,a.signer_name,a.accepted_at FROM public.vendor_terms_acceptances a
 WHERE a.user_id=auth.uid() AND a.agreement_version='2026-12-15-v1' LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.gsl_accept_vendor_terms(p_signer_name text,p_agreement_version text,p_user_agent text DEFAULT NULL)
RETURNS TABLE(agreement_version text, signer_name text, accepted_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
#variable_conflict use_column
DECLARE v_landscaper uuid;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
 IF p_agreement_version <> '2026-12-15-v1' THEN RAISE EXCEPTION 'Unsupported vendor agreement version'; END IF;
 IF char_length(trim(coalesce(p_signer_name,''))) < 2 THEN RAISE EXCEPTION 'Full legal name required'; END IF;
 SELECT id INTO v_landscaper FROM public.landscapers WHERE user_id=auth.uid() LIMIT 1;
 INSERT INTO public.vendor_terms_acceptances(user_id,landscaper_id,agreement_version,signer_name,user_agent,metadata)
 VALUES(auth.uid(),v_landscaper,p_agreement_version,trim(p_signer_name),left(coalesce(p_user_agent,''),500),jsonb_build_object('source','vendor_onboarding','summary_shown',true))
 ON CONFLICT(user_id,agreement_version) DO NOTHING;
 RETURN QUERY SELECT a.agreement_version,a.signer_name,a.accepted_at FROM public.vendor_terms_acceptances a WHERE a.user_id=auth.uid() AND a.agreement_version=p_agreement_version;
END $$;
REVOKE ALL ON FUNCTION public.gsl_my_vendor_terms_status() FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.gsl_accept_vendor_terms(text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.gsl_my_vendor_terms_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_accept_vendor_terms(text,text,text) TO authenticated;
CREATE OR REPLACE FUNCTION public.gsl_block_vendor_approval_without_terms() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.approved IS TRUE AND coalesce(OLD.approved,false) IS FALSE THEN
  IF NOT EXISTS(SELECT 1 FROM public.vendor_terms_acceptances a WHERE a.user_id=NEW.user_id AND a.agreement_version='2026-12-15-v1') THEN
   RAISE EXCEPTION 'Vendor agreement acceptance required before approval';
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_block_vendor_approval_without_terms ON public.landscapers;
CREATE TRIGGER trg_block_vendor_approval_without_terms BEFORE UPDATE OF approved ON public.landscapers
FOR EACH ROW EXECUTE FUNCTION public.gsl_block_vendor_approval_without_terms();

-- Owner scoreboard source tracking: widen prospect lead sources.
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT conname FROM pg_constraint WHERE conrelid='public.client_prospects'::regclass AND contype='c' AND pg_get_constraintdef(oid) ILIKE '%lead_source%' LOOP
  EXECUTE format('ALTER TABLE public.client_prospects DROP CONSTRAINT %I',r.conname);
 END LOOP;
EXCEPTION WHEN undefined_table THEN NULL; END $$;
DO $$ BEGIN
 IF to_regclass('public.client_prospects') IS NOT NULL THEN
  ALTER TABLE public.client_prospects ADD CONSTRAINT client_prospects_lead_source_check CHECK (lead_source IN ('website','google','nextdoor','yelp','instagram','facebook','referral','hoa','property_manager','neighborhood','partner','greenpal','thumbtack','outbound','other'));
 END IF;
END $$;
