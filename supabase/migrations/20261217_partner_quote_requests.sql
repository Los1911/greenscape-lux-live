-- Realtor / property manager partner quote capture (Carlos approved Dec 17, 2026).
-- Landing page + capture only. No dashboard, slot, or insurance promises.
-- Anon can submit ONLY via validated RPC; admin read via gsl_is_admin().
CREATE TABLE IF NOT EXISTS public.partner_quote_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  company text CHECK (char_length(coalesce(company,'')) <= 160),
  role text CHECK (char_length(coalesce(role,'')) <= 80),
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 200),
  phone text CHECK (char_length(coalesce(phone,'')) <= 40),
  property text NOT NULL CHECK (char_length(property) BETWEEN 1 AND 300),
  service text CHECK (char_length(coalesce(service,'')) <= 120),
  timeline text CHECK (char_length(coalesce(timeline,'')) <= 160),
  properties text CHECK (char_length(coalesce(properties,'')) <= 160),
  details text CHECK (char_length(coalesce(details,'')) <= 2000),
  email_consent boolean NOT NULL DEFAULT false,
  sms_consent boolean NOT NULL DEFAULT false,
  consent_version text NOT NULL DEFAULT '2026-12-17-v1',
  consent_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT 'partners',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','reviewing','quoted','closed','removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_quote_requests_email_idx ON public.partner_quote_requests (lower(email));
CREATE INDEX IF NOT EXISTS partner_quote_requests_created_idx ON public.partner_quote_requests (created_at DESC);

ALTER TABLE public.partner_quote_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.partner_quote_requests FROM anon, authenticated;
GRANT SELECT ON public.partner_quote_requests TO authenticated;
DROP POLICY IF EXISTS partner_quote_admin_read ON public.partner_quote_requests;
CREATE POLICY partner_quote_admin_read ON public.partner_quote_requests
  FOR SELECT TO authenticated USING (public.gsl_is_admin());

CREATE OR REPLACE FUNCTION public.gsl_partner_quote_request(
  p_name text, p_company text, p_role text, p_email text, p_phone text,
  p_property text, p_service text, p_timeline text, p_properties text,
  p_details text, p_email_consent boolean, p_sms_consent boolean
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_email text := lower(trim(coalesce(p_email,'')));
BEGIN
  IF coalesce(p_email_consent,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Contact consent required';
  END IF;
  IF char_length(trim(coalesce(p_name,''))) < 1
     OR char_length(trim(coalesce(p_property,''))) < 1
     OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Valid name, property, and email required';
  END IF;
  INSERT INTO public.partner_quote_requests
    (name,company,role,email,phone,property,service,timeline,properties,details,
     email_consent,sms_consent,consent_at,updated_at)
  VALUES
    (left(trim(p_name),120), nullif(left(trim(coalesce(p_company,'')),160),''),
     nullif(left(trim(coalesce(p_role,'')),80),''), v_email,
     nullif(left(trim(coalesce(p_phone,'')),40),''),
     left(trim(p_property),300),
     nullif(left(trim(coalesce(p_service,'')),120),''),
     nullif(left(trim(coalesce(p_timeline,'')),160),''),
     nullif(left(trim(coalesce(p_properties,'')),160),''),
     nullif(left(trim(coalesce(p_details,'')),2000),''),
     true, coalesce(p_sms_consent,false), now(), now());
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.gsl_partner_quote_request(text,text,text,text,text,text,text,text,text,text,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_partner_quote_request(text,text,text,text,text,text,text,text,text,text,boolean,boolean) TO anon, authenticated;
