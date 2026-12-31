-- GreenScape Lux admin landscaper invites (queued build item 15, approved
-- by Carlos Dec 31, 2026). One Send Invite tool at the top level of the
-- admin dashboard: an admin invites a landscaper by name plus email and/or
-- phone. Email sends through the landscaper invite edge function (Resend,
-- from support.team@). Phone invites never send from the platform; the
-- dashboard builds a ready written message plus a tap to text link so the
-- inviter sends it from their own phone.
--
-- The invite carries the sender referral code from Referral Phase 1, so a
-- signup through the link attributes to the sender in referral_attributions.
-- This migration adds invite tracking only: no rewards economics, no money
-- movement, no changes to the existing referral terms.
--
-- Rerunnable. No deletes.

CREATE TABLE IF NOT EXISTS public.landscaper_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sender_name text NOT NULL,
  referral_code text NOT NULL,
  invitee_name text NOT NULL,
  invitee_email text,
  invitee_phone text,
  email_sent_at timestamptz,
  status text NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sent', 'signed_up', 'onboarded')),
  matched_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  signed_up_at timestamptz,
  onboarded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT landscaper_invites_contact_required
    CHECK (invitee_email IS NOT NULL OR invitee_phone IS NOT NULL),
  CONSTRAINT landscaper_invites_name_required
    CHECK (length(trim(invitee_name)) > 0)
);
CREATE INDEX IF NOT EXISTS landscaper_invites_created_idx
  ON public.landscaper_invites(created_at DESC);
CREATE INDEX IF NOT EXISTS landscaper_invites_sender_idx
  ON public.landscaper_invites(sender_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS landscaper_invites_email_idx
  ON public.landscaper_invites(lower(invitee_email));

ALTER TABLE public.landscaper_invites ENABLE ROW LEVEL SECURITY;

DO $$ DECLARE r record; BEGIN
  FOR r IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'landscaper_invites'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.landscaper_invites', r.policyname);
  END LOOP;
END $$;

-- Admin read only from the client. Creation runs through the security
-- definer function below so the sender is always the signed in admin, and
-- status advancement runs through the refresh function. The edge function
-- writes email_sent_at with the service role.
CREATE POLICY landscaper_invites_admin_select ON public.landscaper_invites
  FOR SELECT TO authenticated USING (public.gsl_is_admin());

REVOKE ALL ON public.landscaper_invites FROM PUBLIC, anon;
GRANT SELECT ON public.landscaper_invites TO authenticated;

-- Create an invite for the signed in admin. The sender name and referral
-- code are stamped here from the caller identity and the Phase 1 code
-- table, never taken from client input.
CREATE OR REPLACE FUNCTION public.gsl_create_landscaper_invite(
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
  IF v_sender IS NULL OR NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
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
    'invite_link_path', '/portal-login?mode=signup&ref=' || v_code
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_create_landscaper_invite(text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_create_landscaper_invite(text, text, text)
  TO authenticated;

-- Advance invite statuses by matching the invite contact to real accounts.
-- A match counts as a signup when the account arrived at or after the
-- invite, or when the Phase 1 attribution ties that user to this sender.
-- Onboarded means the matched user has an approved landscaper record.
CREATE OR REPLACE FUNCTION public.gsl_refresh_landscaper_invites()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_invite public.landscaper_invites%ROWTYPE;
  v_user_id uuid;
  v_user_created timestamptz;
  v_attributed boolean;
BEGIN
  FOR v_invite IN
    SELECT * FROM public.landscaper_invites WHERE status <> 'onboarded'
  LOOP
    v_user_id := v_invite.matched_user_id;
    v_user_created := NULL;

    IF v_user_id IS NULL AND v_invite.invitee_email IS NOT NULL THEN
      SELECT u.id, u.created_at INTO v_user_id, v_user_created
      FROM auth.users u
      WHERE lower(u.email) = v_invite.invitee_email
      ORDER BY u.created_at ASC
      LIMIT 1;
    END IF;

    IF v_user_id IS NULL AND v_invite.invitee_phone IS NOT NULL
       AND length(regexp_replace(v_invite.invitee_phone, '\D', '', 'g')) >= 10 THEN
      SELECT u.id, u.created_at INTO v_user_id, v_user_created
      FROM auth.users u
      JOIN public.profiles p ON p.id = u.id
      WHERE p.phone IS NOT NULL
        AND right(regexp_replace(p.phone, '\D', '', 'g'), 10)
            = right(regexp_replace(v_invite.invitee_phone, '\D', '', 'g'), 10)
      ORDER BY u.created_at ASC
      LIMIT 1;
    END IF;

    IF v_user_id IS NULL THEN CONTINUE; END IF;

    IF v_user_created IS NULL THEN
      SELECT created_at INTO v_user_created FROM auth.users WHERE id = v_user_id;
    END IF;

    v_attributed := EXISTS (
      SELECT 1 FROM public.referral_attributions a
      WHERE a.referrer_user_id = v_invite.sender_user_id
        AND a.referred_user_id = v_user_id
    );

    IF NOT (v_attributed OR v_user_created >= v_invite.created_at) THEN
      CONTINUE;
    END IF;

    UPDATE public.landscaper_invites
    SET matched_user_id = v_user_id,
        status = CASE WHEN status = 'sent' THEN 'signed_up' ELSE status END,
        signed_up_at = coalesce(signed_up_at, v_user_created),
        updated_at = now()
    WHERE id = v_invite.id;

    IF EXISTS (
      SELECT 1 FROM public.landscapers l
      WHERE l.user_id = v_user_id AND l.is_approved = true
    ) THEN
      UPDATE public.landscaper_invites
      SET status = 'onboarded',
          onboarded_at = coalesce(onboarded_at, now()),
          updated_at = now()
      WHERE id = v_invite.id;
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.gsl_refresh_landscaper_invites()
  FROM PUBLIC, anon, authenticated;

-- Admin list for the Referral Overview surface. Refreshes statuses first,
-- the same pattern as gsl_admin_referral_overview.
CREATE OR REPLACE FUNCTION public.gsl_admin_landscaper_invites()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  PERFORM public.gsl_refresh_landscaper_invites();

  RETURN jsonb_build_object(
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
        ORDER BY created_at DESC
        LIMIT 100
      ) i
    ), '[]'::jsonb),
    'total', (SELECT count(*)::integer FROM public.landscaper_invites),
    'signed_up', (SELECT count(*)::integer FROM public.landscaper_invites
      WHERE status IN ('signed_up', 'onboarded')),
    'onboarded', (SELECT count(*)::integer FROM public.landscaper_invites
      WHERE status = 'onboarded')
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_landscaper_invites()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_landscaper_invites()
  TO authenticated;
