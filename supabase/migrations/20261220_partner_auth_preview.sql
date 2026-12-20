-- Partner auth preview (Carlos approved Dec 20, 2026). Preview/staging only until
-- Carlos explicitly approves production migration and partner promotion.
-- Partner profile is linked to auth.users; quote requests are claimed only by
-- a verified email match. Clients/landscapers/anon get no partner table access.

CREATE TABLE IF NOT EXISTS public.partner_profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 200),
  full_name text CHECK (char_length(coalesce(full_name,'')) <= 160),
  company text CHECK (char_length(coalesce(company,'')) <= 160),
  partner_type text NOT NULL DEFAULT 'Other partner'
    CHECK (partner_type IN ('Realtor','Property manager','HOA / community manager','Landlord / investor','Other partner')),
  phone text CHECK (char_length(coalesce(phone,'')) <= 40),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','suspended')),
  invite_status text NOT NULL DEFAULT 'not_invited'
    CHECK (invite_status IN ('not_invited','ready','invited','active')),
  first_approved_job_at timestamptz,
  approved_at timestamptz,
  invited_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_profiles_email_idx ON public.partner_profiles (lower(email));

ALTER TABLE public.partner_quote_requests
  ADD COLUMN IF NOT EXISTS partner_profile_id uuid REFERENCES public.partner_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS quoted_amount numeric(12,2) CHECK (quoted_amount IS NULL OR quoted_amount >= 0),
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS scheduled_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS proof_before_url text,
  ADD COLUMN IF NOT EXISTS proof_after_url text,
  ADD COLUMN IF NOT EXISTS is_recurring boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS next_service_at timestamptz;

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.partner_quote_requests'::regclass
      AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.partner_quote_requests DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.partner_quote_requests
  ADD CONSTRAINT partner_quote_requests_status_check
  CHECK (status IN ('new','reviewing','quoted','approved','scheduled','completed','closed','removed'));
CREATE INDEX IF NOT EXISTS partner_quote_requests_partner_idx
  ON public.partner_quote_requests (partner_profile_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.gsl_is_partner()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.partner_profiles
    WHERE id = auth.uid() AND status <> 'suspended'
  );
$$;
REVOKE ALL ON FUNCTION public.gsl_is_partner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_is_partner() TO authenticated;

ALTER TABLE public.partner_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.partner_profiles FROM anon, authenticated;
GRANT SELECT ON public.partner_profiles TO authenticated;
DROP POLICY IF EXISTS partner_profile_own_or_admin_read ON public.partner_profiles;
CREATE POLICY partner_profile_own_or_admin_read ON public.partner_profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.gsl_is_admin());
-- No direct insert/update/delete policies: writes go through validated RPCs.

REVOKE ALL ON public.partner_quote_requests FROM anon, authenticated;
GRANT SELECT ON public.partner_quote_requests TO authenticated;
DROP POLICY IF EXISTS partner_quote_admin_read ON public.partner_quote_requests;
DROP POLICY IF EXISTS partner_quote_own_or_admin_read ON public.partner_quote_requests;
CREATE POLICY partner_quote_own_or_admin_read ON public.partner_quote_requests
  FOR SELECT TO authenticated
  USING (partner_profile_id = auth.uid() OR public.gsl_is_admin());
-- No direct update policy for partners/clients/landscapers. Admin updates via RPC.

CREATE OR REPLACE FUNCTION public.gsl_ensure_partner_profile(
  p_full_name text DEFAULT NULL,
  p_company text DEFAULT NULL,
  p_partner_type text DEFAULT 'Other partner',
  p_phone text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_confirmed timestamptz;
  v_claimed integer := 0;
  v_profile public.partner_profiles%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT lower(email), email_confirmed_at INTO v_email, v_confirmed
  FROM auth.users WHERE id = v_uid;
  IF v_email IS NULL THEN RAISE EXCEPTION 'Verified email required'; END IF;

  INSERT INTO public.partner_profiles (id, email, full_name, company, partner_type, phone, status, invite_status)
  VALUES (
    v_uid, v_email,
    nullif(left(trim(coalesce(p_full_name,'')),160),''),
    nullif(left(trim(coalesce(p_company,'')),160),''),
    CASE WHEN p_partner_type IN ('Realtor','Property manager','HOA / community manager','Landlord / investor','Other partner')
      THEN p_partner_type ELSE 'Other partner' END,
    nullif(left(trim(coalesce(p_phone,'')),40),''),
    'pending', 'not_invited'
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = coalesce(EXCLUDED.full_name, public.partner_profiles.full_name),
    company = coalesce(EXCLUDED.company, public.partner_profiles.company),
    partner_type = EXCLUDED.partner_type,
    phone = coalesce(EXCLUDED.phone, public.partner_profiles.phone),
    updated_at = now()
  RETURNING * INTO v_profile;

  -- Claim only after email confirmation proves ownership of the request email.
  IF v_confirmed IS NOT NULL THEN
    UPDATE public.partner_quote_requests
    SET partner_profile_id = v_uid, claimed_at = now(), updated_at = now()
    WHERE partner_profile_id IS NULL AND lower(email) = v_email;
    GET DIAGNOSTICS v_claimed = ROW_COUNT;
    IF v_profile.invite_status = 'invited' THEN
      UPDATE public.partner_profiles SET invite_status = 'active', updated_at = now()
      WHERE id = v_uid RETURNING * INTO v_profile;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'profile', to_jsonb(v_profile),
    'claimed_requests', v_claimed,
    'email_verified', v_confirmed IS NOT NULL
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_ensure_partner_profile(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_ensure_partner_profile(text,text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_admin_update_partner_request(
  p_request_id uuid,
  p_status text,
  p_quoted_amount numeric DEFAULT NULL,
  p_proof_before_url text DEFAULT NULL,
  p_proof_after_url text DEFAULT NULL,
  p_is_recurring boolean DEFAULT false,
  p_next_service_at timestamptz DEFAULT NULL,
  p_scheduled_at timestamptz DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_row public.partner_quote_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF p_status NOT IN ('new','reviewing','quoted','approved','scheduled','completed','closed','removed') THEN
    RAISE EXCEPTION 'Invalid partner request status';
  END IF;
  UPDATE public.partner_quote_requests SET
    status = p_status,
    quoted_amount = coalesce(p_quoted_amount, quoted_amount),
    proof_before_url = coalesce(nullif(trim(coalesce(p_proof_before_url,'')),''), proof_before_url),
    proof_after_url = coalesce(nullif(trim(coalesce(p_proof_after_url,'')),''), proof_after_url),
    is_recurring = coalesce(p_is_recurring, is_recurring),
    next_service_at = coalesce(p_next_service_at, next_service_at),
    scheduled_at = CASE WHEN p_status = 'scheduled' THEN coalesce(p_scheduled_at, scheduled_at, now()) ELSE scheduled_at END,
    approved_at = CASE WHEN p_status IN ('approved','scheduled','completed') THEN coalesce(approved_at, now()) ELSE approved_at END,
    completed_at = CASE WHEN p_status = 'completed' THEN coalesce(completed_at, now()) ELSE completed_at END,
    updated_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'Partner request not found'; END IF;

  -- First approved job unlocks partner invite. Invite sending is a separate
  -- admin-triggered Edge Function; this RPC never emails anyone by itself.
  IF p_status IN ('approved','scheduled','completed') AND v_row.partner_profile_id IS NOT NULL THEN
    UPDATE public.partner_profiles SET
      status = 'approved',
      approved_at = coalesce(approved_at, now()),
      first_approved_job_at = coalesce(first_approved_job_at, now()),
      invite_status = CASE WHEN invite_status IN ('not_invited','ready') THEN 'ready' ELSE invite_status END,
      updated_at = now()
    WHERE id = v_row.partner_profile_id;
  END IF;
  RETURN to_jsonb(v_row);
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_update_partner_request(uuid,text,numeric,text,text,boolean,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_admin_update_partner_request(uuid,text,numeric,text,text,boolean,timestamptz,timestamptz) TO authenticated;
