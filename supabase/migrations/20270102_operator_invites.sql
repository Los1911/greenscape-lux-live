-- GreenScape Lux operator invite tools (Carlos, Jan 1, 2027 spec;
-- confirmed Jan 2, 2027). STATUS: written locally Jan 2, 2027. Needs
-- Carlos ship approval before it is applied anywhere, like any migration.
--
-- Why this exists: Phase 1 referral attribution is client only by design.
--   - A client who joins through any member code, operator included, is
--     attributed in referral_attributions. Client import links for
--     operators therefore need no schema change at all.
--   - A fellow operator who joins is tracked through landscaper_invites,
--     matched by email or phone in gsl_refresh_landscaper_invites, but
--     creating those invites was admin only
--     (gsl_create_landscaper_invite checks gsl_is_admin).
-- This migration adds operator scoped create and list functions over the
-- existing landscaper_invites table, plus a sender read policy. Nothing
-- else changes: no new tables, no new economics, no rate logic, no money
-- movement, no changes to the admin invite functions.
--
-- Additive and rerunnable. No deletes.

-- Operators may read their own invite rows. The admin read policy from
-- 20261231_landscaper_invites.sql stays in place untouched.
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'landscaper_invites'
      AND policyname = 'landscaper_invites_sender_select'
  ) THEN
    CREATE POLICY landscaper_invites_sender_select ON public.landscaper_invites
      FOR SELECT TO authenticated USING (sender_user_id = auth.uid());
  END IF;
END $$;

-- Create an invite for the signed in operator. Mirrors the admin create
-- function, with the admin check replaced by an operator check: the
-- caller must hold a landscaper record or a landscaper profile role.
-- Sender name and referral code are stamped from the caller identity,
-- never taken from client input.
CREATE OR REPLACE FUNCTION public.gsl_create_my_operator_invite(
  p_invitee_name text,
  p_invitee_email text DEFAULT NULL,
  p_invitee_phone text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_sender uuid := auth.uid();
  v_name text := nullif(trim(coalesce(p_invitee_name, '')), '');
  v_email text := nullif(lower(trim(coalesce(p_invitee_email, ''))), '');
  v_phone text := nullif(trim(coalesce(p_invitee_phone, '')), '');
  v_code text;
  v_sender_name text;
  v_invite public.landscaper_invites%ROWTYPE;
BEGIN
  IF v_sender IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF NOT (
    EXISTS (SELECT 1 FROM public.landscapers l WHERE l.user_id = v_sender)
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = v_sender AND p.role = 'landscaper'
    )
  ) THEN
    RAISE EXCEPTION 'Operator access required';
  END IF;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Invitee name required';
  END IF;
  IF v_email IS NULL AND v_phone IS NULL THEN
    RAISE EXCEPTION 'An email address or a phone number is required';
  END IF;
  IF v_email IS NOT NULL AND v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Email address looks incomplete';
  END IF;

  v_code := public.gsl_ensure_referral_code();

  SELECT coalesce(
    nullif(p.full_name, ''),
    nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'GreenScape Lux'
  ) INTO v_sender_name
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  WHERE u.id = v_sender;

  INSERT INTO public.landscaper_invites (
    sender_user_id, sender_name, referral_code,
    invitee_name, invitee_email, invitee_phone
  ) VALUES (
    v_sender, v_sender_name, v_code, v_name, v_email, v_phone
  )
  RETURNING * INTO v_invite;

  RETURN jsonb_build_object(
    'invite', row_to_json(v_invite)::jsonb,
    'referral_code', v_code,
    'sender_name', v_sender_name,
    'invite_link_path', '/portal-login?mode=signup&role=landscaper&ref=' || v_code
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_create_my_operator_invite(text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_create_my_operator_invite(text, text, text)
  TO authenticated;

-- Everything the operator invite tools surface needs in one call: the
-- operator code, both link paths, and the operator own invite list with
-- counts. Refreshes invite statuses first, the same pattern as
-- gsl_admin_landscaper_invites.
CREATE OR REPLACE FUNCTION public.gsl_my_operator_invites()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_sender uuid := auth.uid();
  v_code text;
  v_sender_name text;
BEGIN
  IF v_sender IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF NOT (
    EXISTS (SELECT 1 FROM public.landscapers l WHERE l.user_id = v_sender)
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = v_sender AND p.role = 'landscaper'
    )
  ) THEN
    RAISE EXCEPTION 'Operator access required';
  END IF;

  v_code := public.gsl_ensure_referral_code();

  SELECT coalesce(
    nullif(p.full_name, ''),
    nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'GreenScape Lux'
  ) INTO v_sender_name
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  WHERE u.id = v_sender;

  PERFORM public.gsl_refresh_landscaper_invites();

  RETURN jsonb_build_object(
    'referral_code', v_code,
    'sender_name', v_sender_name,
    'client_import_link_path', '/portal-login?mode=signup&ref=' || v_code,
    'operator_invite_link_path',
      '/portal-login?mode=signup&role=landscaper&ref=' || v_code,
    'invites', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id,
        'sender_user_id', i.sender_user_id,
        'sender_name', i.sender_name,
        'referral_code', i.referral_code,
        'invitee_name', i.invitee_name,
        'invitee_email', i.invitee_email,
        'invitee_phone', i.invitee_phone,
        'email_sent_at', i.email_sent_at,
        'status', i.status,
        'signed_up_at', i.signed_up_at,
        'onboarded_at', i.onboarded_at,
        'created_at', i.created_at
      ) ORDER BY i.created_at DESC)
      FROM (
        SELECT * FROM public.landscaper_invites
        WHERE sender_user_id = v_sender
        ORDER BY created_at DESC
        LIMIT 100
      ) i
    ), '[]'::jsonb),
    'total', (SELECT count(*)::integer FROM public.landscaper_invites
      WHERE sender_user_id = v_sender),
    'signed_up', (SELECT count(*)::integer FROM public.landscaper_invites
      WHERE sender_user_id = v_sender AND status IN ('signed_up', 'onboarded')),
    'onboarded', (SELECT count(*)::integer FROM public.landscaper_invites
      WHERE sender_user_id = v_sender AND status = 'onboarded')
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_my_operator_invites()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_my_operator_invites()
  TO authenticated;
