-- Partner P0 connectors preview (Dec 20, 2026). PREVIEW / STAGING ONLY.
-- Apply AFTER 20261217_partner_quote_requests.sql and
-- 20261220_partner_auth_preview.sql, in a preview Supabase project first.
-- No production migration, merge, send, or money movement without Carlos
-- explicit approval. Rerunnable where Postgres allows; no deletes of data.
--
-- Adds: request-to-job bridge, partner photo paths (private quote-photos
-- bucket), partner agreement acceptance, referral/introduction tracking,
-- status notification outbox, Stripe prepay link/status recording, and
-- security fixes (suspended-partner RLS deny, partner profile creation
-- gated on signup intent/invite without overriding client/landscaper
-- records, proof URL domain restriction).

-- ---------------------------------------------------------------------------
-- 1. Bridge + photo + prepay columns on partner_quote_requests
-- ---------------------------------------------------------------------------
ALTER TABLE public.partner_quote_requests
  ADD COLUMN IF NOT EXISTS job_id uuid REFERENCES public.jobs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS client_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS converted_at timestamptz,
  ADD COLUMN IF NOT EXISTS converted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS photo_paths text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS status_version integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_link text,
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'not_requested',
  ADD COLUMN IF NOT EXISTS payment_amount numeric(12,2),
  ADD COLUMN IF NOT EXISTS payment_recorded_at timestamptz,
  ADD COLUMN IF NOT EXISTS stripe_payment_link_id text,
  ADD COLUMN IF NOT EXISTS stripe_checkout_session_id text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'partner_quote_requests_payment_status_check'
                   AND conrelid = 'public.partner_quote_requests'::regclass) THEN
    ALTER TABLE public.partner_quote_requests
      ADD CONSTRAINT partner_quote_requests_payment_status_check
      CHECK (payment_status IN ('not_requested','link_sent','paid','failed','refunded','waived'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'partner_quote_requests_payment_amount_check'
                   AND conrelid = 'public.partner_quote_requests'::regclass) THEN
    ALTER TABLE public.partner_quote_requests
      ADD CONSTRAINT partner_quote_requests_payment_amount_check
      CHECK (payment_amount IS NULL OR payment_amount >= 0);
  END IF;
  -- Stripe links only: no arbitrary payment URLs, no embedded credentials.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'partner_quote_requests_payment_link_check'
                   AND conrelid = 'public.partner_quote_requests'::regclass) THEN
    ALTER TABLE public.partner_quote_requests
      ADD CONSTRAINT partner_quote_requests_payment_link_check
      CHECK (payment_link IS NULL
             OR payment_link ~ '^https://(buy\.stripe\.com|checkout\.stripe\.com)/[A-Za-z0-9._~:/?#\[\]@!$&''()*+,;=%-]+$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'partner_quote_requests_photo_paths_check'
                   AND conrelid = 'public.partner_quote_requests'::regclass) THEN
    ALTER TABLE public.partner_quote_requests
      ADD CONSTRAINT partner_quote_requests_photo_paths_check
      CHECK (coalesce(array_length(photo_paths, 1), 0) <= 12);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS partner_quote_requests_job_idx
  ON public.partner_quote_requests (job_id) WHERE job_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS partner_quote_requests_client_idx
  ON public.partner_quote_requests (client_id, created_at DESC) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS partner_quote_requests_payment_idx
  ON public.partner_quote_requests (payment_status, created_at DESC);

-- Agreement denormalized onto the profile for cheap dashboard reads; the
-- acceptance table below is the record of truth.
ALTER TABLE public.partner_profiles
  ADD COLUMN IF NOT EXISTS agreement_version text,
  ADD COLUMN IF NOT EXISTS agreement_accepted_at timestamptz;

-- ---------------------------------------------------------------------------
-- 2. Proof URL domain restriction
-- Proof images render in the partner dashboard <img src>, so only GreenScape
-- Lux and Supabase Storage HTTPS URLs are accepted. No http, data:, blob:,
-- javascript:, credential-bearing, or third-party URLs.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gsl_partner_proof_url_ok(p_url text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT p_url IS NULL OR (
    char_length(p_url) BETWEEN 12 AND 1000
    AND p_url !~ '\s'
    AND p_url !~ '^https://[^/]*@'
    AND (
      p_url ~ '^https://([a-z0-9-]+\.)*greenscapelux\.com/'
      OR p_url ~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/'
    )
  );
$$;
REVOKE ALL ON FUNCTION public.gsl_partner_proof_url_ok(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_partner_proof_url_ok(text) TO authenticated;

-- NOT VALID: existing preview rows with legacy proof URLs do not block the
-- migration, but every new/updated row is checked. Validate in staging
-- after cleaning any legacy rows:
--   ALTER TABLE public.partner_quote_requests
--     VALIDATE CONSTRAINT partner_quote_requests_proof_url_check;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'partner_quote_requests_proof_url_check'
                   AND conrelid = 'public.partner_quote_requests'::regclass) THEN
    ALTER TABLE public.partner_quote_requests
      ADD CONSTRAINT partner_quote_requests_proof_url_check
      CHECK (public.gsl_partner_proof_url_ok(proof_before_url)
             AND public.gsl_partner_proof_url_ok(proof_after_url)) NOT VALID;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Suspended partner RLS deny (replaces auth-preview read policies)
-- A suspended partner reads nothing of their own; admins keep full read.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS partner_profile_own_or_admin_read ON public.partner_profiles;
CREATE POLICY partner_profile_own_or_admin_read ON public.partner_profiles
  FOR SELECT TO authenticated
  USING ((id = auth.uid() AND status <> 'suspended') OR public.gsl_is_admin());

DROP POLICY IF EXISTS partner_quote_admin_read ON public.partner_quote_requests;
DROP POLICY IF EXISTS partner_quote_own_or_admin_read ON public.partner_quote_requests;
CREATE POLICY partner_quote_own_or_admin_read ON public.partner_quote_requests
  FOR SELECT TO authenticated
  USING (
    public.gsl_is_admin()
    OR (
      partner_profile_id = auth.uid()
      AND EXISTS (SELECT 1 FROM public.partner_profiles pp
                  WHERE pp.id = auth.uid() AND pp.status <> 'suspended')
    )
  );
-- Still no direct insert/update/delete policies for partners/clients/
-- landscapers/anon on either table: writes go through validated RPCs.

-- Helper used by the new tables below.
CREATE OR REPLACE FUNCTION public.gsl_partner_active(p_partner_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.partner_profiles
    WHERE id = p_partner_id AND status <> 'suspended'
  );
$$;
REVOKE ALL ON FUNCTION public.gsl_partner_active(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_partner_active(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Notification outbox (admin alert + partner status email/SMS)
-- RPCs enqueue rows; the partner-notify Edge Function (service role) drains
-- them via Resend (email) and the existing send-sms function (SMS, consent
-- re-checked at send time). Partners get no direct table access.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.partner_notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_profile_id uuid REFERENCES public.partner_profiles(id) ON DELETE SET NULL,
  partner_quote_request_id uuid REFERENCES public.partner_quote_requests(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN (
    'partner_request_new','partner_status_changed','partner_job_converted',
    'partner_payment_link_sent','partner_payment_recorded',
    'partner_agreement_accepted','partner_introduction_new')),
  channel text NOT NULL CHECK (channel IN ('admin_email','email','sms')),
  recipient text CHECK (char_length(coalesce(recipient,'')) <= 200),
  subject text CHECK (char_length(coalesce(subject,'')) <= 200),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','sending','sent','failed','skipped')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  dedup_key text NOT NULL UNIQUE CHECK (char_length(dedup_key) BETWEEN 3 AND 200),
  last_error text,
  scheduled_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_notification_outbox_pending_idx
  ON public.partner_notification_outbox (status, scheduled_at, created_at)
  WHERE status IN ('pending','failed');
CREATE INDEX IF NOT EXISTS partner_notification_outbox_request_idx
  ON public.partner_notification_outbox (partner_quote_request_id, created_at DESC);

ALTER TABLE public.partner_notification_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.partner_notification_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.partner_notification_outbox TO authenticated;
DROP POLICY IF EXISTS partner_outbox_admin_read ON public.partner_notification_outbox;
CREATE POLICY partner_outbox_admin_read ON public.partner_notification_outbox
  FOR SELECT TO authenticated USING (public.gsl_is_admin());

-- Internal enqueue helper. Not executable by anon/authenticated; SECURITY
-- DEFINER RPCs below call it as the function owner. Returns true when a
-- new row was inserted, false when the dedup_key already existed.
CREATE OR REPLACE FUNCTION public.gsl_partner_enqueue_notification(
  p_event_type text, p_channel text, p_recipient text, p_subject text,
  p_body text, p_dedup_key text,
  p_partner_profile_id uuid DEFAULT NULL,
  p_request_id uuid DEFAULT NULL,
  p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.partner_notification_outbox
    (partner_profile_id, partner_quote_request_id, event_type, channel,
     recipient, subject, body, payload, dedup_key)
  VALUES
    (p_partner_profile_id, p_request_id, p_event_type, p_channel,
     nullif(left(trim(coalesce(p_recipient,'')),200),''),
     nullif(left(trim(coalesce(p_subject,'')),200),''),
     left(p_body, 4000), coalesce(p_payload,'{}'::jsonb), p_dedup_key)
  ON CONFLICT (dedup_key) DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION public.gsl_partner_enqueue_notification(text,text,text,text,text,text,uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated;

-- Enqueue the standard admin + partner pair for a request event. Partner
-- email goes to the request email (email_consent was required at capture);
-- SMS is enqueued only when sms_consent is true and a phone is on file,
-- and partner-notify re-checks consent before calling send-sms.
CREATE OR REPLACE FUNCTION public.gsl_partner_enqueue_request_event(
  p_request public.partner_quote_requests,
  p_event_type text, p_dedup_suffix text, p_subject text, p_body text,
  p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.gsl_partner_enqueue_notification(
    p_event_type, 'admin_email', NULL,
    '[Partner] ' || p_subject, p_body,
    'partner:' || p_request.id::text || ':' || p_event_type || ':admin:' || p_dedup_suffix,
    p_request.partner_profile_id, p_request.id, coalesce(p_payload,'{}'::jsonb));
  IF p_request.email_consent IS TRUE AND p_request.email IS NOT NULL THEN
    PERFORM public.gsl_partner_enqueue_notification(
      p_event_type, 'email', p_request.email, p_subject, p_body,
      'partner:' || p_request.id::text || ':' || p_event_type || ':email:' || p_dedup_suffix,
      p_request.partner_profile_id, p_request.id, coalesce(p_payload,'{}'::jsonb));
  END IF;
  IF p_request.sms_consent IS TRUE AND nullif(trim(coalesce(p_request.phone,'')),'') IS NOT NULL THEN
    PERFORM public.gsl_partner_enqueue_notification(
      p_event_type, 'sms', p_request.phone, NULL,
      left('GreenScape Lux: ' || p_body, 480),
      'partner:' || p_request.id::text || ':' || p_event_type || ':sms:' || p_dedup_suffix,
      p_request.partner_profile_id, p_request.id, coalesce(p_payload,'{}'::jsonb));
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.gsl_partner_enqueue_request_event(public.partner_quote_requests,text,text,text,text,jsonb)
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Partner agreement acceptance (version + timestamp, vendor-terms pattern)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.partner_agreement_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_profile_id uuid NOT NULL REFERENCES public.partner_profiles(id) ON DELETE CASCADE,
  agreement_version text NOT NULL CHECK (agreement_version ~ '^[A-Za-z0-9._-]{3,64}$'),
  signer_name text NOT NULL CHECK (char_length(trim(signer_name)) >= 2),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  user_agent text CHECK (char_length(coalesce(user_agent,'')) <= 500),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (partner_profile_id, agreement_version)
);
CREATE INDEX IF NOT EXISTS partner_agreement_acceptances_partner_idx
  ON public.partner_agreement_acceptances (partner_profile_id, accepted_at DESC);

ALTER TABLE public.partner_agreement_acceptances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.partner_agreement_acceptances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.partner_agreement_acceptances TO authenticated;
DROP POLICY IF EXISTS partner_agreement_own_or_admin_read ON public.partner_agreement_acceptances;
CREATE POLICY partner_agreement_own_or_admin_read ON public.partner_agreement_acceptances
  FOR SELECT TO authenticated
  USING (
    public.gsl_is_admin()
    OR (partner_profile_id = auth.uid() AND public.gsl_partner_active(auth.uid()))
  );

-- Current partner agreement version. Bump here (and in docs) when legal
-- publishes a new version; old acceptances stay on record.
CREATE OR REPLACE FUNCTION public.gsl_partner_agreement_current_version()
RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT '2026-12-20-v1'::text $$;
REVOKE ALL ON FUNCTION public.gsl_partner_agreement_current_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_partner_agreement_current_version() TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_my_partner_agreement_status()
RETURNS TABLE(agreement_version text, signer_name text, accepted_at timestamptz, current_version text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.agreement_version, a.signer_name, a.accepted_at,
         public.gsl_partner_agreement_current_version()
  FROM public.partner_agreement_acceptances a
  WHERE a.partner_profile_id = auth.uid()
    AND a.agreement_version = public.gsl_partner_agreement_current_version()
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.gsl_my_partner_agreement_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_my_partner_agreement_status() TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_accept_partner_agreement(
  p_signer_name text,
  p_agreement_version text DEFAULT '2026-12-20-v1',
  p_user_agent text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_profile public.partner_profiles%ROWTYPE;
  v_row public.partner_agreement_acceptances%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_agreement_version <> public.gsl_partner_agreement_current_version() THEN
    RAISE EXCEPTION 'Unsupported partner agreement version';
  END IF;
  IF char_length(trim(coalesce(p_signer_name,''))) < 2 THEN
    RAISE EXCEPTION 'Full legal name required';
  END IF;
  SELECT * INTO v_profile FROM public.partner_profiles WHERE id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Partner profile required before agreement acceptance'; END IF;
  IF v_profile.status = 'suspended' THEN RAISE EXCEPTION 'Partner account suspended'; END IF;

  INSERT INTO public.partner_agreement_acceptances
    (partner_profile_id, agreement_version, signer_name, user_agent, metadata)
  VALUES
    (auth.uid(), p_agreement_version, trim(p_signer_name),
     nullif(left(coalesce(p_user_agent,''),500),''),
     jsonb_build_object('source','partner_dashboard'))
  ON CONFLICT (partner_profile_id, agreement_version) DO NOTHING
  RETURNING * INTO v_row;
  IF v_row.id IS NULL THEN
    SELECT * INTO v_row FROM public.partner_agreement_acceptances
    WHERE partner_profile_id = auth.uid() AND agreement_version = p_agreement_version;
  ELSE
    UPDATE public.partner_profiles
    SET agreement_version = p_agreement_version,
        agreement_accepted_at = v_row.accepted_at, updated_at = now()
    WHERE id = auth.uid();
    PERFORM public.gsl_partner_enqueue_notification(
      'partner_agreement_accepted', 'admin_email', NULL,
      '[Partner] Agreement accepted',
      coalesce(v_profile.company, v_profile.full_name, v_profile.email)
        || ' accepted partner agreement ' || p_agreement_version || '.',
      'partner:' || auth.uid()::text || ':agreement:' || p_agreement_version,
      auth.uid(), NULL, jsonb_build_object('agreement_version', p_agreement_version));
  END IF;
  RETURN jsonb_build_object(
    'agreement_version', v_row.agreement_version,
    'signer_name', v_row.signer_name,
    'accepted_at', v_row.accepted_at);
END $$;
REVOKE ALL ON FUNCTION public.gsl_accept_partner_agreement(text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_accept_partner_agreement(text,text,text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Referral / introduction tracking (tracking only: no points, credit,
--    commission, or payout is promised or issued by this table)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.partner_introductions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_profile_id uuid NOT NULL REFERENCES public.partner_profiles(id) ON DELETE CASCADE,
  partner_quote_request_id uuid REFERENCES public.partner_quote_requests(id) ON DELETE SET NULL,
  introduced_name text NOT NULL CHECK (char_length(trim(introduced_name)) BETWEEN 1 AND 160),
  introduced_email text CHECK (introduced_email IS NULL
    OR introduced_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  introduced_company text CHECK (char_length(coalesce(introduced_company,'')) <= 160),
  introduction_type text NOT NULL DEFAULT 'client'
    CHECK (introduction_type IN ('client','partner','property','other')),
  status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new','contacted','quoted','converted','closed','removed')),
  referral_code text CHECK (referral_code IS NULL OR referral_code ~ '^[A-Z0-9-]{4,32}$'),
  converted_job_id uuid REFERENCES public.jobs(id) ON DELETE SET NULL,
  notes text CHECK (char_length(coalesce(notes,'')) <= 2000),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_introductions_partner_idx
  ON public.partner_introductions (partner_profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS partner_introductions_status_idx
  ON public.partner_introductions (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS partner_introductions_dedup_idx
  ON public.partner_introductions (partner_profile_id, lower(introduced_email), introduction_type)
  WHERE introduced_email IS NOT NULL AND status <> 'removed';

ALTER TABLE public.partner_introductions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.partner_introductions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.partner_introductions TO authenticated;
DROP POLICY IF EXISTS partner_introduction_own_or_admin_read ON public.partner_introductions;
CREATE POLICY partner_introduction_own_or_admin_read ON public.partner_introductions
  FOR SELECT TO authenticated
  USING (
    public.gsl_is_admin()
    OR (partner_profile_id = auth.uid() AND public.gsl_partner_active(auth.uid()))
  );

CREATE OR REPLACE FUNCTION public.gsl_partner_create_introduction(
  p_introduced_name text,
  p_introduced_email text DEFAULT NULL,
  p_introduced_company text DEFAULT NULL,
  p_introduction_type text DEFAULT 'client',
  p_notes text DEFAULT NULL,
  p_partner_quote_request_id uuid DEFAULT NULL,
  p_partner_profile_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_partner uuid;
  v_row public.partner_introductions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF public.gsl_is_admin() AND p_partner_profile_id IS NOT NULL THEN
    v_partner := p_partner_profile_id;
  ELSE
    v_partner := auth.uid();
  END IF;
  IF NOT public.gsl_partner_active(v_partner) THEN
    RAISE EXCEPTION 'Active partner profile required';
  END IF;
  IF char_length(trim(coalesce(p_introduced_name,''))) < 1 THEN
    RAISE EXCEPTION 'Introduced name required';
  END IF;
  IF coalesce(p_introduction_type,'client') NOT IN ('client','partner','property','other') THEN
    RAISE EXCEPTION 'Invalid introduction type';
  END IF;
  IF p_partner_quote_request_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.partner_quote_requests
    WHERE id = p_partner_quote_request_id
      AND (partner_profile_id = v_partner OR public.gsl_is_admin())) THEN
    RAISE EXCEPTION 'Partner request not found for this partner';
  END IF;

  INSERT INTO public.partner_introductions
    (partner_profile_id, partner_quote_request_id, introduced_name,
     introduced_email, introduced_company, introduction_type, notes, created_by)
  VALUES
    (v_partner, p_partner_quote_request_id, left(trim(p_introduced_name),160),
     nullif(lower(trim(coalesce(p_introduced_email,''))),''),
     nullif(left(trim(coalesce(p_introduced_company,'')),160),''),
     coalesce(p_introduction_type,'client'),
     nullif(left(trim(coalesce(p_notes,'')),2000),''), auth.uid())
  RETURNING * INTO v_row;

  PERFORM public.gsl_partner_enqueue_notification(
    'partner_introduction_new', 'admin_email', NULL,
    '[Partner] New introduction',
    'A partner introduced ' || v_row.introduced_name
      || coalesce(' (' || v_row.introduced_company || ')','')
      || ' as a ' || v_row.introduction_type || ' introduction.',
    'partner-introduction:' || v_row.id::text || ':admin',
    v_partner, p_partner_quote_request_id,
    jsonb_build_object('introduction_id', v_row.id));
  RETURN to_jsonb(v_row);
END $$;
REVOKE ALL ON FUNCTION public.gsl_partner_create_introduction(text,text,text,text,text,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_partner_create_introduction(text,text,text,text,text,uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_admin_update_partner_introduction(
  p_introduction_id uuid, p_status text,
  p_converted_job_id uuid DEFAULT NULL, p_referral_code text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_row public.partner_introductions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF p_status NOT IN ('new','contacted','quoted','converted','closed','removed') THEN
    RAISE EXCEPTION 'Invalid introduction status';
  END IF;
  UPDATE public.partner_introductions SET
    status = p_status,
    converted_job_id = coalesce(p_converted_job_id, converted_job_id),
    referral_code = coalesce(nullif(upper(trim(coalesce(p_referral_code,''))),''), referral_code),
    updated_at = now()
  WHERE id = p_introduction_id
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'Partner introduction not found'; END IF;
  RETURN to_jsonb(v_row);
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_update_partner_introduction(uuid,text,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_update_partner_introduction(uuid,text,uuid,text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. Security fix: partner profile creation gated on signup intent/invite.
-- Replaces the auth-preview gsl_ensure_partner_profile (same signature).
--   * Existing partner profile: update own fields + claim (suspended: deny).
--   * New profile requires partner signup intent
--     (auth metadata role = 'partner', set by /portal-login?role=partner)
--     OR an invite trail: a verified email matching an existing partner
--     quote request.
--   * Never writes profiles/clients/landscapers: an existing client or
--     landscaper record is never overridden or re-roled. A landscaper
--     identity (metadata role, profiles.role, or a landscapers row) blocks
--     partner profile creation outright; a plain client identity without
--     partner intent/invite is told to use the partner signup instead.
--     Note: handle_new_user() defaults partner signups to profiles.role
--     'client', so metadata intent is what distinguishes them; that row is
--     left untouched and partner access comes from partner_profiles.
-- ---------------------------------------------------------------------------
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
REVOKE ALL ON FUNCTION public.gsl_ensure_partner_profile(text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_ensure_partner_profile(text,text,text,text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. New partner request: same capture validation, plus admin alert outbox.
-- Replaces the Dec 17 gsl_partner_quote_request (same signature/return).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gsl_partner_quote_request(
  p_name text, p_company text, p_role text, p_email text, p_phone text,
  p_property text, p_service text, p_timeline text, p_properties text,
  p_details text, p_email_consent boolean, p_sms_consent boolean
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_email text := lower(trim(coalesce(p_email,'')));
  v_row public.partner_quote_requests%ROWTYPE;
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
     true, coalesce(p_sms_consent,false), now(), now())
  RETURNING * INTO v_row;

  -- Admin alert only for a brand-new request; partner confirmation email
  -- is enqueued too (email consent was required above), SMS only with
  -- sms_consent. partner-notify drains the outbox.
  PERFORM public.gsl_partner_enqueue_request_event(
    v_row, 'partner_request_new', 'v0',
    'Partner quote request received',
    'We received your partner quote request for ' || v_row.property
      || coalesce(' (' || v_row.service || ')','')
      || '. We review scope, operator capacity, and insurance requirements before anything is scheduled; no slot is promised from this form.',
    jsonb_build_object('status', v_row.status));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.gsl_partner_quote_request(text,text,text,text,text,text,text,text,text,text,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_partner_quote_request(text,text,text,text,text,text,text,text,text,text,boolean,boolean) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 9. Admin request update: proof URL validation, suspended partners are
--    never auto-approved, status changes enqueue notifications.
-- Replaces the auth-preview gsl_admin_update_partner_request (same
-- signature). Invite sending stays a separate admin-triggered function.
-- ---------------------------------------------------------------------------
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
DECLARE
  v_old public.partner_quote_requests%ROWTYPE;
  v_row public.partner_quote_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF p_status NOT IN ('new','reviewing','quoted','approved','scheduled','completed','closed','removed') THEN
    RAISE EXCEPTION 'Invalid partner request status';
  END IF;
  IF NOT public.gsl_partner_proof_url_ok(nullif(trim(coalesce(p_proof_before_url,'')),''))
     OR NOT public.gsl_partner_proof_url_ok(nullif(trim(coalesce(p_proof_after_url,'')),'')) THEN
    RAISE EXCEPTION 'Proof URLs must be GreenScape Lux or Supabase Storage HTTPS URLs';
  END IF;
  SELECT * INTO v_old FROM public.partner_quote_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Partner request not found'; END IF;

  UPDATE public.partner_quote_requests SET
    status = p_status,
    status_version = status_version + CASE WHEN status <> p_status THEN 1 ELSE 0 END,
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

  -- First approved job unlocks partner invite. A suspended partner is
  -- never flipped back to approved by a request update.
  IF p_status IN ('approved','scheduled','completed') AND v_row.partner_profile_id IS NOT NULL THEN
    UPDATE public.partner_profiles SET
      status = 'approved',
      approved_at = coalesce(approved_at, now()),
      first_approved_job_at = coalesce(first_approved_job_at, now()),
      invite_status = CASE WHEN invite_status IN ('not_invited','ready') THEN 'ready' ELSE invite_status END,
      updated_at = now()
    WHERE id = v_row.partner_profile_id AND status <> 'suspended';
  END IF;

  IF v_old.status <> p_status THEN
    PERFORM public.gsl_partner_enqueue_request_event(
      v_row, 'partner_status_changed', 'v' || v_row.status_version::text,
      'Partner request update: ' || p_status,
      'Your partner request for ' || v_row.property || ' is now ' || p_status || '.'
        || CASE WHEN v_row.quoted_amount IS NOT NULL AND p_status = 'quoted'
             THEN ' Quoted amount: $' || trim(to_char(v_row.quoted_amount, 'FM999999990.00')) || '.'
             ELSE '' END
        || CASE WHEN p_status = 'scheduled' AND v_row.scheduled_at IS NOT NULL
             THEN ' Scheduled for ' || to_char(v_row.scheduled_at, 'Mon DD, YYYY') || '.'
             ELSE '' END,
      jsonb_build_object('from_status', v_old.status, 'to_status', p_status,
                         'status_version', v_row.status_version));
  END IF;
  RETURN to_jsonb(v_row);
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_update_partner_request(uuid,text,numeric,text,text,boolean,timestamptz,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_update_partner_request(uuid,text,numeric,text,text,boolean,timestamptz,timestamptz) TO authenticated;

-- ---------------------------------------------------------------------------
-- 10. Request-to-job bridge (admin convert RPC, idempotent)
-- The partner is the client of record unless admin passes p_client_id.
-- Jobs columns have drifted across migrations, so the insert is built
-- from only the columns that exist (same pattern as generate_recurring_job
-- in 20261214_recurring_jobs.sql). Unknown keys are dropped, never faked.
-- A converted job starts unpaid unless partner prepay was already recorded
-- as paid; the existing payment-before-work gates apply unchanged.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gsl_partner_convert_to_job(
  p_request_id uuid,
  p_client_id uuid DEFAULT NULL,
  p_price numeric DEFAULT NULL,
  p_job_status text DEFAULT NULL,
  p_preferred_date timestamptz DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_req public.partner_quote_requests%ROWTYPE;
  v_client uuid;
  v_price numeric;
  v_status text;
  v_job_id uuid := gen_random_uuid();
  v_payload jsonb;
  v_cols text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  SELECT * INTO v_req FROM public.partner_quote_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Partner request not found'; END IF;

  IF v_req.job_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'request_id', v_req.id, 'job_id', v_req.job_id,
      'client_id', v_req.client_id, 'already_converted', true);
  END IF;
  IF v_req.status IN ('closed','removed','completed') THEN
    RAISE EXCEPTION 'Partner request is %; it cannot be converted to a job', v_req.status;
  END IF;

  v_client := coalesce(p_client_id, v_req.partner_profile_id);
  IF v_client IS NULL THEN
    RAISE EXCEPTION 'Claimed partner profile or p_client_id required to convert; no client is invented';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_client) THEN
    RAISE EXCEPTION 'Client user not found';
  END IF;
  IF v_req.partner_profile_id IS NOT NULL
     AND NOT public.gsl_partner_active(v_req.partner_profile_id) THEN
    RAISE EXCEPTION 'Partner account suspended';
  END IF;

  v_price := coalesce(p_price, v_req.quoted_amount);
  v_status := coalesce(nullif(trim(coalesce(p_job_status,'')),''),
                       CASE WHEN coalesce(v_price,0) > 0 THEN 'priced' ELSE 'pending' END);
  IF v_status NOT IN ('pending','priced','quoted') THEN
    RAISE EXCEPTION 'Job status must be pending, priced, or quoted at conversion';
  END IF;
  IF v_status IN ('priced','quoted') AND coalesce(v_price,0) <= 0 THEN
    RAISE EXCEPTION 'Price required for a priced/quoted job';
  END IF;

  v_payload := jsonb_build_object(
    'id', v_job_id,
    'title', coalesce(nullif(v_req.service,''), 'Partner service request'),
    'description', coalesce(nullif(v_req.details,''), 'Partner request for ' || v_req.property),
    'service_type', coalesce(nullif(v_req.service,''), 'partner_request'),
    'service_name', coalesce(nullif(v_req.service,''), 'Partner service request'),
    'selected_services', CASE WHEN nullif(v_req.service,'') IS NULL
                              THEN '[]'::jsonb ELSE jsonb_build_array(v_req.service) END,
    'service_address', v_req.property,
    'property_address', v_req.property,
    'status', v_status,
    'price', v_price,
    'admin_price', v_price,
    'payment_status', CASE WHEN v_req.payment_status = 'paid' THEN 'paid' ELSE 'unpaid' END,
    'payout_status', 'not_ready',
    'customer_name', v_req.name,
    'client_email', lower(v_req.email),
    'customer_phone', v_req.phone,
    'client_id', v_client,
    'client_user_id', v_client,
    'user_id', v_client,
    'photos', to_jsonb(coalesce(v_req.photo_paths, '{}'::text[])),
    'is_recurring', v_req.is_recurring,
    'preferred_date', coalesce(p_preferred_date, v_req.scheduled_at),
    'scheduled_date', v_req.scheduled_at,
    'sms_consent', v_req.sms_consent,
    'sms_consent_at', CASE WHEN v_req.sms_consent THEN v_req.consent_at ELSE NULL END,
    'sms_consent_version', v_req.consent_version,
    'notes', 'Partner request ' || v_req.id::text
             || coalesce(' | Company: ' || v_req.company, '')
             || coalesce(' | Timeline: ' || v_req.timeline, '')
             || coalesce(' | Details: ' || v_req.details, ''),
    'admin_notes', 'Converted from partner request ' || v_req.id::text
  );
  SELECT string_agg(quote_ident(column_name), ',') INTO v_cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'jobs'
     AND v_payload ? column_name;
  IF v_cols IS NULL OR v_cols NOT LIKE '%id%' THEN
    RAISE EXCEPTION 'Jobs table shape not recognized; conversion aborted';
  END IF;
  EXECUTE format(
    'INSERT INTO public.jobs (%s) SELECT %s FROM jsonb_populate_record(NULL::public.jobs, $1)',
    v_cols, v_cols) USING v_payload;

  UPDATE public.partner_quote_requests SET
    job_id = v_job_id, client_id = v_client,
    converted_at = now(), converted_by = auth.uid(), updated_at = now()
  WHERE id = v_req.id
  RETURNING * INTO v_req;

  PERFORM public.gsl_partner_enqueue_request_event(
    v_req, 'partner_job_converted', v_job_id::text,
    'Partner request converted to a job',
    'Your partner request for ' || v_req.property
      || ' has been converted to a GreenScape Lux job for scheduling review.'
      || CASE WHEN v_req.payment_status <> 'paid'
           THEN ' Prepay is required before scheduling is confirmed.'
           ELSE '' END,
    jsonb_build_object('job_id', v_job_id, 'job_status', v_status));

  RETURN jsonb_build_object(
    'request_id', v_req.id, 'job_id', v_job_id, 'client_id', v_client,
    'job_status', v_status, 'price', v_price,
    'payment_status', CASE WHEN v_req.payment_status = 'paid' THEN 'paid' ELSE 'unpaid' END,
    'already_converted', false);
END $$;
REVOKE ALL ON FUNCTION public.gsl_partner_convert_to_job(uuid,uuid,numeric,text,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_partner_convert_to_job(uuid,uuid,numeric,text,timestamptz) TO authenticated;

-- ---------------------------------------------------------------------------
-- 11. Stripe prepay recording (admin RPC; no live Stripe call)
-- There is no Payment Link creation function in this repo and
-- create-payment-intent is an unauthenticated client-session flow, so this
-- preview records a link created in Stripe (dashboard or a future
-- admin-only function) instead of inventing a charge path. Recording
-- 'paid' also marks the bridged job paid when that column exists; it
-- never marks anything paid on 'link_sent'.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gsl_admin_record_partner_payment(
  p_request_id uuid,
  p_payment_status text,
  p_payment_link text DEFAULT NULL,
  p_payment_amount numeric DEFAULT NULL,
  p_stripe_payment_link_id text DEFAULT NULL,
  p_stripe_checkout_session_id text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_req public.partner_quote_requests%ROWTYPE;
  v_link text := nullif(trim(coalesce(p_payment_link,'')),'');
  v_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF p_payment_status NOT IN ('not_requested','link_sent','paid','failed','refunded','waived') THEN
    RAISE EXCEPTION 'Invalid partner payment status';
  END IF;
  IF v_link IS NOT NULL
     AND v_link !~ '^https://(buy\.stripe\.com|checkout\.stripe\.com)/' THEN
    RAISE EXCEPTION 'Payment link must be a Stripe HTTPS link';
  END IF;
  SELECT * INTO v_req FROM public.partner_quote_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Partner request not found'; END IF;

  v_amount := coalesce(p_payment_amount, v_req.payment_amount, v_req.quoted_amount);
  IF p_payment_status = 'link_sent' AND coalesce(v_link, v_req.payment_link) IS NULL THEN
    RAISE EXCEPTION 'Payment link required when status is link_sent';
  END IF;
  IF p_payment_status = 'paid' AND coalesce(v_amount,0) <= 0 THEN
    RAISE EXCEPTION 'Payment amount required when recording paid prepay';
  END IF;

  UPDATE public.partner_quote_requests SET
    payment_status = p_payment_status,
    payment_link = coalesce(v_link, payment_link),
    payment_amount = v_amount,
    stripe_payment_link_id = coalesce(nullif(trim(coalesce(p_stripe_payment_link_id,'')),''), stripe_payment_link_id),
    stripe_checkout_session_id = coalesce(nullif(trim(coalesce(p_stripe_checkout_session_id,'')),''), stripe_checkout_session_id),
    payment_recorded_at = CASE WHEN p_payment_status IN ('paid','refunded','waived')
                               THEN now() ELSE payment_recorded_at END,
    updated_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_req;

  IF p_payment_status = 'paid' AND v_req.job_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'jobs'
                   AND column_name = 'payment_status') THEN
    EXECUTE 'UPDATE public.jobs SET payment_status = ''paid'' WHERE id = $1'
      USING v_req.job_id;
  END IF;

  IF p_payment_status = 'link_sent' THEN
    PERFORM public.gsl_partner_enqueue_request_event(
      v_req, 'partner_payment_link_sent',
      coalesce(v_req.stripe_payment_link_id, md5(coalesce(v_req.payment_link,''))),
      'Prepay link for your partner request',
      'Prepay is required before scheduling is confirmed for ' || v_req.property
        || '. Use the secure Stripe payment link in this email.',
      jsonb_build_object('payment_link', v_req.payment_link,
                         'payment_amount', v_req.payment_amount));
  ELSIF p_payment_status = 'paid' THEN
    PERFORM public.gsl_partner_enqueue_request_event(
      v_req, 'partner_payment_recorded', coalesce(v_req.stripe_checkout_session_id, 'paid'),
      'Partner prepay recorded',
      'We recorded your prepay for ' || v_req.property
        || '. Scheduling still depends on operator capacity and insurance requirements.',
      jsonb_build_object('payment_amount', v_req.payment_amount, 'job_id', v_req.job_id));
  END IF;
  RETURN to_jsonb(v_req);
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_record_partner_payment(uuid,text,text,numeric,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_record_partner_payment(uuid,text,text,numeric,text,text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 12. Partner photos: private quote-photos bucket, partner/<request-id>/
-- prefix. Authenticated, non-suspended partners may upload/read only their
-- own claimed request prefix; admins read all; anon gets nothing. Guests
-- on the public partner form still cannot upload (no request claim yet) --
-- that needs a service-role upload function like upload-quote-photos,
-- which today validates jobs, not partner requests (see docs gap list).
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('quote-photos','quote-photos', false, 10485760,
        ARRAY['image/jpeg','image/png','image/webp','image/heic','image/heif'])
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS partner_quote_photos_admin_read ON storage.objects;
CREATE POLICY partner_quote_photos_admin_read ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'quote-photos' AND public.gsl_is_admin());

DROP POLICY IF EXISTS partner_quote_photos_own_read ON storage.objects;
CREATE POLICY partner_quote_photos_own_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'quote-photos'
    AND name ~ '^partner/[0-9a-fA-F-]{36}/[A-Za-z0-9._-]+$'
    AND EXISTS (
      SELECT 1 FROM public.partner_quote_requests r
      JOIN public.partner_profiles pp ON pp.id = r.partner_profile_id
      WHERE r.id::text = split_part(name, '/', 2)
        AND r.partner_profile_id = auth.uid()
        AND pp.status <> 'suspended')
  );

DROP POLICY IF EXISTS partner_quote_photos_own_insert ON storage.objects;
CREATE POLICY partner_quote_photos_own_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'quote-photos'
    AND name ~ '^partner/[0-9a-fA-F-]{36}/[A-Za-z0-9._-]+$'
    AND EXISTS (
      SELECT 1 FROM public.partner_quote_requests r
      JOIN public.partner_profiles pp ON pp.id = r.partner_profile_id
      WHERE r.id::text = split_part(name, '/', 2)
        AND r.partner_profile_id = auth.uid()
        AND pp.status <> 'suspended')
  );
-- No partner update/delete on storage objects.

-- Attach uploaded storage paths to a request (partner own or admin).
-- Paths must live under partner/<request-id>/; max 12 per request.
CREATE OR REPLACE FUNCTION public.gsl_partner_attach_photos(
  p_request_id uuid, p_photo_paths text[]
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_req public.partner_quote_requests%ROWTYPE;
  v_paths text[];
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT * INTO v_req FROM public.partner_quote_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Partner request not found'; END IF;
  IF NOT public.gsl_is_admin() THEN
    IF v_req.partner_profile_id IS DISTINCT FROM auth.uid()
       OR NOT public.gsl_partner_active(auth.uid()) THEN
      RAISE EXCEPTION 'Partner request not found for this partner';
    END IF;
  END IF;
  IF p_photo_paths IS NULL OR coalesce(array_length(p_photo_paths,1),0) = 0 THEN
    RAISE EXCEPTION 'At least one photo path required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(p_photo_paths) AS p
    WHERE p !~ ('^partner/' || p_request_id::text || '/[A-Za-z0-9._-]+$')) THEN
    RAISE EXCEPTION 'Photo paths must be under partner/<request-id>/';
  END IF;
  SELECT array_agg(DISTINCT p) INTO v_paths
  FROM unnest(coalesce(v_req.photo_paths,'{}'::text[]) || p_photo_paths) AS p;
  IF coalesce(array_length(v_paths,1),0) > 12 THEN
    RAISE EXCEPTION 'Max 12 photos per partner request';
  END IF;
  UPDATE public.partner_quote_requests
  SET photo_paths = v_paths, updated_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_req;
  RETURN jsonb_build_object('request_id', v_req.id, 'photo_paths', to_jsonb(v_req.photo_paths));
END $$;
REVOKE ALL ON FUNCTION public.gsl_partner_attach_photos(uuid,text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_partner_attach_photos(uuid,text[]) TO authenticated;
