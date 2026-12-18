-- Landscaper Weekly founding list capture (Carlos approved Dec 17, 2026).
-- Free list only. No paid tier. Anon can submit ONLY via validated RPC;
-- no anon/authenticated direct table access. Admin read via gsl_is_admin().
CREATE TABLE IF NOT EXISTS public.landscaper_weekly_signups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  business_name text CHECK (char_length(coalesce(business_name,'')) <= 160),
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 200),
  phone text CHECK (char_length(coalesce(phone,'')) <= 40),
  trade text CHECK (char_length(coalesce(trade,'')) <= 80),
  service_zips text CHECK (char_length(coalesce(service_zips,'')) <= 300),
  weekly_capacity text CHECK (char_length(coalesce(weekly_capacity,'')) <= 120),
  has_insurance text CHECK (has_insurance IS NULL OR has_insurance IN ('yes','no','in_progress')),
  stripe_ready text CHECK (stripe_ready IS NULL OR stripe_ready IN ('yes','no','not_sure')),
  equipment text CHECK (char_length(coalesce(equipment,'')) <= 500),
  email_consent boolean NOT NULL DEFAULT false,
  sms_consent boolean NOT NULL DEFAULT false,
  consent_version text NOT NULL DEFAULT '2026-12-17-v1',
  consent_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT 'landscaper-weekly',
  status text NOT NULL DEFAULT 'founding' CHECK (status IN ('founding','unsubscribed','dispatch_ready','removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS landscaper_weekly_signups_email_lower_idx
  ON public.landscaper_weekly_signups (lower(email));

ALTER TABLE public.landscaper_weekly_signups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.landscaper_weekly_signups FROM anon, authenticated;
GRANT SELECT ON public.landscaper_weekly_signups TO authenticated;
DROP POLICY IF EXISTS landscaper_weekly_admin_read ON public.landscaper_weekly_signups;
CREATE POLICY landscaper_weekly_admin_read ON public.landscaper_weekly_signups
  FOR SELECT TO authenticated USING (public.gsl_is_admin());

CREATE OR REPLACE FUNCTION public.gsl_landscaper_weekly_signup(
  p_name text, p_business_name text, p_email text, p_phone text,
  p_trade text, p_service_zips text, p_weekly_capacity text,
  p_has_insurance text, p_stripe_ready text, p_equipment text,
  p_email_consent boolean, p_sms_consent boolean
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_email text := lower(trim(coalesce(p_email,'')));
BEGIN
  IF coalesce(p_email_consent,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Email consent required';
  END IF;
  IF char_length(trim(coalesce(p_name,''))) < 1 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Valid name and email required';
  END IF;
  INSERT INTO public.landscaper_weekly_signups
    (name,business_name,email,phone,trade,service_zips,weekly_capacity,
     has_insurance,stripe_ready,equipment,email_consent,sms_consent,consent_at,updated_at)
  VALUES
    (left(trim(p_name),120), nullif(left(trim(coalesce(p_business_name,'')),160),''),
     v_email, nullif(left(trim(coalesce(p_phone,'')),40),''),
     nullif(left(trim(coalesce(p_trade,'')),80),''),
     nullif(left(trim(coalesce(p_service_zips,'')),300),''),
     nullif(left(trim(coalesce(p_weekly_capacity,'')),120),''),
     CASE WHEN p_has_insurance IN ('yes','no','in_progress') THEN p_has_insurance END,
     CASE WHEN p_stripe_ready IN ('yes','no','not_sure') THEN p_stripe_ready END,
     nullif(left(trim(coalesce(p_equipment,'')),500),''),
     true, coalesce(p_sms_consent,false), now(), now())
  ON CONFLICT (lower(email)) DO UPDATE SET
    name=EXCLUDED.name, business_name=EXCLUDED.business_name, phone=EXCLUDED.phone,
    trade=EXCLUDED.trade, service_zips=EXCLUDED.service_zips,
    weekly_capacity=EXCLUDED.weekly_capacity, has_insurance=EXCLUDED.has_insurance,
    stripe_ready=EXCLUDED.stripe_ready, equipment=EXCLUDED.equipment,
    email_consent=true, sms_consent=EXCLUDED.sms_consent,
    consent_at=now(), updated_at=now(),
    status=CASE WHEN public.landscaper_weekly_signups.status='unsubscribed'
                THEN 'founding' ELSE public.landscaper_weekly_signups.status END;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.gsl_landscaper_weekly_signup(text,text,text,text,text,text,text,text,text,text,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_landscaper_weekly_signup(text,text,text,text,text,text,text,text,text,text,boolean,boolean) TO anon, authenticated;
