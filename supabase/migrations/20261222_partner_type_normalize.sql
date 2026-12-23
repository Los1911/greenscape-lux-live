-- Partner type normalization (Dec 22, 2026, SIM scenario fix).
-- gsl_ensure_partner_profile stored 'Other partner' for any non-canonical
-- partner_type value (for example lowercase 'realtor' from a direct RPC
-- call or a future signup form variant), and the ON CONFLICT update could
-- overwrite a correct stored type with 'Other partner'. This replaces the
-- function with identical logic except case-insensitive partner_type
-- mapping. Everything else is byte-identical to
-- 20261220_partner_p0_connectors_preview.sql section 7.
-- Rollback: re-apply section 7 of
-- 20261220_partner_p0_connectors_preview.sql.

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
  v_meta_role text;
  v_profile_role text;
  v_has_intent boolean;
  v_has_invite boolean;
  v_claimed integer := 0;
  v_profile public.partner_profiles%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT lower(email), email_confirmed_at, raw_user_meta_data ->> 'role'
    INTO v_email, v_confirmed, v_meta_role
  FROM auth.users WHERE id = v_uid;
  IF v_email IS NULL THEN RAISE EXCEPTION 'Verified email required'; END IF;

  SELECT * INTO v_profile FROM public.partner_profiles WHERE id = v_uid;
  IF FOUND THEN
    IF v_profile.status = 'suspended' THEN
      RAISE EXCEPTION 'Partner account suspended';
    END IF;
  ELSE
    v_has_intent := coalesce(v_meta_role,'') = 'partner';
    v_has_invite := v_confirmed IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.partner_quote_requests WHERE lower(email) = v_email);
    IF NOT v_has_intent AND NOT v_has_invite THEN
      RAISE EXCEPTION 'Partner signup or invite required';
    END IF;
    SELECT role INTO v_profile_role FROM public.profiles WHERE id = v_uid;
    IF coalesce(v_meta_role,'') = 'landscaper'
       OR coalesce(v_profile_role,'') = 'landscaper'
       OR EXISTS (SELECT 1 FROM public.landscapers WHERE user_id = v_uid) THEN
      RAISE EXCEPTION 'Landscaper account cannot also create a partner profile';
    END IF;
    IF coalesce(v_profile_role,'') = 'admin' THEN
      RAISE EXCEPTION 'Admin account cannot create a partner profile';
    END IF;
    -- profiles.role = 'client' with partner intent is the auto-created
    -- default from handle_new_user(); it is left exactly as-is.
  END IF;

  INSERT INTO public.partner_profiles (id, email, full_name, company, partner_type, phone, status, invite_status)
  VALUES (
    v_uid, v_email,
    nullif(left(trim(coalesce(p_full_name,'')),160),''),
    nullif(left(trim(coalesce(p_company,'')),160),''),
    CASE lower(trim(coalesce(p_partner_type,'')))
      WHEN 'realtor' THEN 'Realtor'
      WHEN 'property manager' THEN 'Property manager'
      WHEN 'hoa / community manager' THEN 'HOA / community manager'
      WHEN 'landlord / investor' THEN 'Landlord / investor'
      ELSE 'Other partner' END,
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
REVOKE ALL ON FUNCTION public.gsl_ensure_partner_profile(text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_ensure_partner_profile(text,text,text,text) TO authenticated;
