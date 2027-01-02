-- GreenScape Lux frozen operator import list and client source rules
-- (Carlos, Jan 2, 2027). STATUS: written locally Jan 2, 2027. Needs
-- Carlos ship approval before it is applied anywhere, like any migration.
--
-- The loophole this plugs: an operator claims clients as imports after
-- they arrived through another member referral link, converting platform
-- sourced work into import work while referral rewards also pay on the
-- same people. Carlos's rule: you cannot have both, plus a closed list.
--
--   1. Frozen import list. A founding operator files the book of
--      business once, at seating, before first dispatch: client name,
--      phone, and service address per client. Timestamped and locked.
--      Only people on that filed list can ever carry the import rate for
--      that operator. Later additions are admin only and logged here.
--   2. First touch wins. Source is decided by the system first record,
--      by timestamp, never by a later claim, and is written once into
--      client_source_decisions. Anyone who joins through any referral
--      link, or arrives by any channel, before appearing on a filed
--      import list is platform sourced permanently.
--   3. No double dip. An import signup writes no referral_attribution,
--      no referral_offers row, and no referral_ledger entries, for
--      anyone. Imported clients can still refer brand new people and
--      earn on those referrals like any member; those people are
--      platform sourced and flow through the ordinary Phase 1 claim.
--
-- This migration carries no rate logic. Which split a job pays is
-- pricing policy owned elsewhere; this decides only the client source.
--
-- Additive and rerunnable, with two guarded function replacements:
-- gsl_claim_referral_attribution and gsl_claim_first_timer_offer are
-- recreated with their current bodies plus an import guard at the top,
-- so an import decision blocks every rewards entry point.
-- No deletes. No sends. No money movement.

CREATE TABLE IF NOT EXISTS public.operator_import_lists (
  operator_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  filed_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.operator_import_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_name text NOT NULL,
  client_phone text NOT NULL,
  phone_digits text NOT NULL,
  service_address text NOT NULL,
  addition_kind text NOT NULL DEFAULT 'filing'
    CHECK (addition_kind IN ('filing', 'admin')),
  added_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  matched_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  matched_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operator_import_entries_name_required
    CHECK (length(trim(client_name)) > 0),
  CONSTRAINT operator_import_entries_address_required
    CHECK (length(trim(service_address)) > 0),
  CONSTRAINT operator_import_entries_phone_digits
    CHECK (length(phone_digits) = 10)
);
CREATE UNIQUE INDEX IF NOT EXISTS operator_import_entries_operator_phone_uidx
  ON public.operator_import_entries(operator_user_id, phone_digits);
CREATE INDEX IF NOT EXISTS operator_import_entries_phone_idx
  ON public.operator_import_entries(phone_digits);

CREATE TABLE IF NOT EXISTS public.client_source_decisions (
  client_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('import', 'platform')),
  operator_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  basis text NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.operator_import_list_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'filed', 'admin_addition', 'import_claimed', 'platform_decided'
  )),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS operator_import_list_events_operator_idx
  ON public.operator_import_list_events(operator_user_id, created_at DESC);

ALTER TABLE public.operator_import_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operator_import_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_source_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operator_import_list_events ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
    AND tablename = 'operator_import_lists' AND policyname = 'operator_import_lists_select_own_or_admin') THEN
    CREATE POLICY operator_import_lists_select_own_or_admin ON public.operator_import_lists
      FOR SELECT TO authenticated
      USING (operator_user_id = auth.uid() OR public.gsl_referral_is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
    AND tablename = 'operator_import_entries' AND policyname = 'operator_import_entries_select_own_or_admin') THEN
    CREATE POLICY operator_import_entries_select_own_or_admin ON public.operator_import_entries
      FOR SELECT TO authenticated
      USING (operator_user_id = auth.uid() OR public.gsl_referral_is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
    AND tablename = 'client_source_decisions' AND policyname = 'client_source_decisions_select_participant_or_admin') THEN
    CREATE POLICY client_source_decisions_select_participant_or_admin ON public.client_source_decisions
      FOR SELECT TO authenticated
      USING (client_user_id = auth.uid() OR operator_user_id = auth.uid()
        OR public.gsl_referral_is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
    AND tablename = 'operator_import_list_events' AND policyname = 'operator_import_list_events_admin_select') THEN
    CREATE POLICY operator_import_list_events_admin_select ON public.operator_import_list_events
      FOR SELECT TO authenticated USING (public.gsl_referral_is_admin());
  END IF;
END $$;

REVOKE ALL ON public.operator_import_lists, public.operator_import_entries,
  public.client_source_decisions, public.operator_import_list_events
  FROM PUBLIC, anon;
GRANT SELECT ON public.operator_import_lists, public.operator_import_entries,
  public.client_source_decisions, public.operator_import_list_events
  TO authenticated;

-- Operator gate, shared with 20270102_operator_invites.sql.
CREATE OR REPLACE FUNCTION public.gsl_is_operator()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.landscapers l WHERE l.user_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'landscaper');
$$;
REVOKE ALL ON FUNCTION public.gsl_is_operator() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_is_operator() TO authenticated;

-- Match a signed in client against every filed list by phone number.
-- Phone is the filing key Carlos set (name, phone, service address);
-- names and addresses are display and audit data, not match keys.
CREATE OR REPLACE FUNCTION public.gsl_filed_import_match(p_user_id uuid)
RETURNS TABLE (operator_user_id uuid, entry_id uuid, filed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT e.operator_user_id, e.id, l.filed_at
  FROM public.operator_import_entries e
  JOIN public.operator_import_lists l ON l.operator_user_id = e.operator_user_id
  JOIN public.profiles p ON p.id = p_user_id
  WHERE p.phone IS NOT NULL
    AND length(regexp_replace(p.phone, '\D', '', 'g')) >= 10
    AND e.phone_digits = right(regexp_replace(p.phone, '\D', '', 'g'), 10)
  ORDER BY l.filed_at ASC
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.gsl_filed_import_match(uuid)
  FROM PUBLIC, anon, authenticated;

-- File the one time frozen list. A second filing attempt changes
-- nothing and reports the original filing timestamp.
CREATE OR REPLACE FUNCTION public.gsl_file_my_import_list(p_entries jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_operator uuid := auth.uid();
  v_existing public.operator_import_lists%ROWTYPE;
  v_entry jsonb;
  v_count integer := 0;
BEGIN
  IF v_operator IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT public.gsl_is_operator() THEN RAISE EXCEPTION 'Operator access required'; END IF;

  SELECT * INTO v_existing FROM public.operator_import_lists
  WHERE operator_user_id = v_operator;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'already_filed',
      'filed_at', v_existing.filed_at,
      'locked_at', v_existing.locked_at
    );
  END IF;

  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array'
     OR jsonb_array_length(p_entries) = 0 THEN
    RAISE EXCEPTION 'Add at least one client to file your list';
  END IF;

  INSERT INTO public.operator_import_lists (operator_user_id, filed_at, locked_at)
  VALUES (v_operator, now(), now());

  FOR v_entry IN SELECT * FROM jsonb_array_elements(p_entries) LOOP
    IF nullif(trim(coalesce(v_entry ->> 'client_name', '')), '') IS NULL
       OR nullif(trim(coalesce(v_entry ->> 'service_address', '')), '') IS NULL
       OR length(regexp_replace(coalesce(v_entry ->> 'client_phone', ''), '\D', '', 'g')) < 10 THEN
      RAISE EXCEPTION 'Every client needs a name, a full phone number, and a service address';
    END IF;
    INSERT INTO public.operator_import_entries (
      operator_user_id, client_name, client_phone, phone_digits,
      service_address, addition_kind, added_by
    ) VALUES (
      v_operator,
      trim(v_entry ->> 'client_name'),
      trim(v_entry ->> 'client_phone'),
      right(regexp_replace(v_entry ->> 'client_phone', '\D', '', 'g'), 10),
      trim(v_entry ->> 'service_address'),
      'filing',
      v_operator
    )
    ON CONFLICT (operator_user_id, phone_digits) DO NOTHING;
    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.operator_import_list_events (
    operator_user_id, actor_user_id, event_type, detail
  ) VALUES (
    v_operator, v_operator, 'filed',
    jsonb_build_object('entries_submitted', v_count)
  );

  RETURN jsonb_build_object(
    'status', 'filed',
    'filed_at', now(),
    'entries_submitted', v_count
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_file_my_import_list(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_file_my_import_list(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_my_import_list()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_operator uuid := auth.uid();
  v_list public.operator_import_lists%ROWTYPE;
BEGIN
  IF v_operator IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT public.gsl_is_operator() THEN RAISE EXCEPTION 'Operator access required'; END IF;

  SELECT * INTO v_list FROM public.operator_import_lists
  WHERE operator_user_id = v_operator;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'status', 'not_filed', 'filed_at', NULL, 'locked_at', NULL,
      'entries', '[]'::jsonb, 'total', 0, 'matched', 0
    );
  END IF;

  RETURN jsonb_build_object(
    'status', 'locked',
    'filed_at', v_list.filed_at,
    'locked_at', v_list.locked_at,
    'entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', e.id,
        'client_name', e.client_name,
        'client_phone', e.client_phone,
        'service_address', e.service_address,
        'addition_kind', e.addition_kind,
        'matched_user_id', e.matched_user_id,
        'matched_at', e.matched_at,
        'created_at', e.created_at
      ) ORDER BY e.created_at ASC)
      FROM public.operator_import_entries e
      WHERE e.operator_user_id = v_operator
    ), '[]'::jsonb),
    'total', (SELECT count(*)::integer FROM public.operator_import_entries
      WHERE operator_user_id = v_operator),
    'matched', (SELECT count(*)::integer FROM public.operator_import_entries
      WHERE operator_user_id = v_operator AND matched_user_id IS NOT NULL)
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_my_import_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_my_import_list() TO authenticated;

-- Later additions: admin only, always logged with the reason given.
CREATE OR REPLACE FUNCTION public.gsl_admin_add_import_entry(
  p_operator_user_id uuid,
  p_client_name text,
  p_client_phone text,
  p_service_address text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_entry public.operator_import_entries%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_referral_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.operator_import_lists WHERE operator_user_id = p_operator_user_id
  ) THEN
    RAISE EXCEPTION 'That operator has not filed an import list';
  END IF;
  IF nullif(trim(coalesce(p_client_name, '')), '') IS NULL
     OR nullif(trim(coalesce(p_service_address, '')), '') IS NULL
     OR length(regexp_replace(coalesce(p_client_phone, ''), '\D', '', 'g')) < 10 THEN
    RAISE EXCEPTION 'Every client needs a name, a full phone number, and a service address';
  END IF;

  INSERT INTO public.operator_import_entries (
    operator_user_id, client_name, client_phone, phone_digits,
    service_address, addition_kind, added_by
  ) VALUES (
    p_operator_user_id, trim(p_client_name), trim(p_client_phone),
    right(regexp_replace(p_client_phone, '\D', '', 'g'), 10),
    trim(p_service_address), 'admin', auth.uid()
  )
  ON CONFLICT (operator_user_id, phone_digits) DO NOTHING
  RETURNING * INTO v_entry;

  IF v_entry.id IS NULL THEN
    RETURN jsonb_build_object('status', 'already_on_list');
  END IF;

  INSERT INTO public.operator_import_list_events (
    operator_user_id, actor_user_id, event_type, detail
  ) VALUES (
    p_operator_user_id, auth.uid(), 'admin_addition',
    jsonb_build_object('entry_id', v_entry.id, 'reason', p_reason)
  );

  RETURN jsonb_build_object('status', 'added', 'entry_id', v_entry.id);
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_add_import_entry(uuid, text, text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_add_import_entry(uuid, text, text, text, text)
  TO authenticated;

-- Claim an import signup. First touch decides:
--   - A referral attribution already on record means the client arrived
--     through a referral first: platform sourced, written once.
--   - A filed list entry that predates the account means import: the
--     decision is written, the entry is marked matched, and NO referral
--     attribution, offer, or ledger row is created for anyone.
--   - No match yet writes no decision, so a later profile phone update
--     can still match the frozen list on a later sign in.
CREATE OR REPLACE FUNCTION public.gsl_claim_import_attribution(p_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_code text := upper(trim(coalesce(p_code, '')));
  v_operator uuid;
  v_decision public.client_source_decisions%ROWTYPE;
  v_attribution public.referral_attributions%ROWTYPE;
  v_match record;
  v_user_created timestamptz;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF v_code !~ '^[A-Z0-9-]{4,32}$' THEN
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;

  SELECT * INTO v_decision FROM public.client_source_decisions
  WHERE client_user_id = v_user_id;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'already_decided', 'source', v_decision.source,
      'basis', v_decision.basis
    );
  END IF;

  SELECT user_id INTO v_operator FROM public.referral_codes
  WHERE code = v_code AND is_active = true;
  IF v_operator IS NULL OR v_operator = v_user_id THEN
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;

  SELECT * INTO v_attribution FROM public.referral_attributions
  WHERE referred_user_id = v_user_id;
  IF FOUND THEN
    INSERT INTO public.client_source_decisions (
      client_user_id, source, operator_user_id, basis
    ) VALUES (v_user_id, 'platform', v_attribution.referrer_user_id, 'referral_first_touch')
    ON CONFLICT (client_user_id) DO NOTHING;
    INSERT INTO public.operator_import_list_events (
      operator_user_id, actor_user_id, event_type, detail
    ) VALUES (
      v_attribution.referrer_user_id, v_user_id, 'platform_decided',
      jsonb_build_object('client_user_id', v_user_id, 'basis', 'referral_first_touch')
    );
    RETURN jsonb_build_object('status', 'platform_sourced', 'source', 'platform');
  END IF;

  SELECT created_at INTO v_user_created FROM auth.users WHERE id = v_user_id;

  SELECT * INTO v_match FROM public.gsl_filed_import_match(v_user_id)
  WHERE operator_user_id = v_operator;

  IF FOUND AND v_match.filed_at < v_user_created THEN
    INSERT INTO public.client_source_decisions (
      client_user_id, source, operator_user_id, basis
    ) VALUES (v_user_id, 'import', v_operator, 'filed_list_first_touch')
    ON CONFLICT (client_user_id) DO NOTHING;

    UPDATE public.operator_import_entries
    SET matched_user_id = v_user_id, matched_at = now()
    WHERE id = v_match.entry_id AND matched_user_id IS NULL;

    INSERT INTO public.operator_import_list_events (
      operator_user_id, actor_user_id, event_type, detail
    ) VALUES (
      v_operator, v_user_id, 'import_claimed',
      jsonb_build_object('client_user_id', v_user_id, 'entry_id', v_match.entry_id)
    );

    -- Rule 3: no referral_attributions row, no referral_offers row, and
    -- no referral_ledger entries are written here, for anyone.
    RETURN jsonb_build_object('status', 'imported', 'source', 'import');
  END IF;

  RETURN jsonb_build_object('status', 'no_matching_import_entry', 'source', NULL);
END $$;
REVOKE ALL ON FUNCTION public.gsl_claim_import_attribution(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_claim_import_attribution(text) TO authenticated;

-- Guarded replacement: Phase 1 referral claim (body from
-- 20261215_referral_rewards_v1_phase1.sql) plus the Jan 2, 2027 source
-- guards. An import decision, or a filed list entry that predates the
-- account, blocks the referral claim so the same person can never pay
-- out on both sides.
CREATE OR REPLACE FUNCTION public.gsl_claim_referral_attribution(p_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_code text := upper(trim(coalesce(p_code, '')));
  v_referrer uuid;
  v_existing public.referral_attributions%ROWTYPE;
  v_decision public.client_source_decisions%ROWTYPE;
  v_match record;
  v_user_created timestamptz;
  v_user_email text;
  v_referrer_email text;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF v_code !~ '^[A-Z0-9-]{4,32}$' THEN
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;

  -- Jan 2, 2027 guard 1: a settled import decision ends the claim.
  SELECT * INTO v_decision FROM public.client_source_decisions
  WHERE client_user_id = v_user_id;
  IF FOUND AND v_decision.source = 'import' THEN
    RETURN jsonb_build_object('status', 'import_client_no_referral', 'source', 'import');
  END IF;

  SELECT * INTO v_existing
  FROM public.referral_attributions
  WHERE referred_user_id = v_user_id;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'already_attributed',
      'referral_status', v_existing.status,
      'qualifying_spend_cents', v_existing.qualifying_spend_cents
    );
  END IF;

  -- Jan 2, 2027 guard 2: the client sits on a frozen list filed before
  -- the account existed. First touch was the filing, so the source is
  -- import and no referral attribution is written.
  SELECT created_at INTO v_user_created FROM auth.users WHERE id = v_user_id;
  SELECT * INTO v_match FROM public.gsl_filed_import_match(v_user_id);
  IF FOUND AND v_match.filed_at < v_user_created THEN
    INSERT INTO public.client_source_decisions (
      client_user_id, source, operator_user_id, basis
    ) VALUES (v_user_id, 'import', v_match.operator_user_id, 'filed_list_first_touch')
    ON CONFLICT (client_user_id) DO NOTHING;
    UPDATE public.operator_import_entries
    SET matched_user_id = v_user_id, matched_at = now()
    WHERE id = v_match.entry_id AND matched_user_id IS NULL;
    RETURN jsonb_build_object('status', 'import_client_no_referral', 'source', 'import');
  END IF;

  SELECT user_id INTO v_referrer
  FROM public.referral_codes
  WHERE code = v_code AND is_active = true;
  IF v_referrer IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;

  SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id;
  SELECT email INTO v_referrer_email FROM auth.users WHERE id = v_referrer;
  IF v_referrer = v_user_id
     OR lower(coalesce(v_user_email, '')) = lower(coalesce(v_referrer_email, '')) THEN
    RETURN jsonb_build_object('status', 'self_referral_blocked');
  END IF;

  IF public.gsl_referral_completed_paid_count(v_user_id, NULL) > 0 THEN
    RETURN jsonb_build_object('status', 'existing_client_blocked');
  END IF;

  INSERT INTO public.referral_attributions (
    referred_user_id, referrer_user_id, referral_code, source
  ) VALUES (
    v_user_id, v_referrer, v_code, 'signup_link'
  )
  ON CONFLICT (referred_user_id) DO NOTHING;

  INSERT INTO public.client_source_decisions (
    client_user_id, source, operator_user_id, basis
  ) VALUES (v_user_id, 'platform', v_referrer, 'referral_first_touch')
  ON CONFLICT (client_user_id) DO NOTHING;

  INSERT INTO public.referral_offers (user_id, referred_user_id)
  VALUES (v_user_id, v_user_id)
  ON CONFLICT (referred_user_id, offer_type) DO NOTHING;

  RETURN jsonb_build_object('status', 'attributed', 'referral_status', 'pending');
END $$;
REVOKE ALL ON FUNCTION public.gsl_claim_referral_attribution(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_claim_referral_attribution(text) TO authenticated;

-- Guarded replacement: first timer offer claim (body from
-- 20261218_first_timer_300_points.sql) plus the import guard, so an
-- import signup cannot pick up the offer through the automatic claim
-- that runs at sign in either.
CREATE OR REPLACE FUNCTION public.gsl_claim_first_timer_offer()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing public.referral_offers%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  -- Jan 2, 2027 guard: an import signup generates no referral rewards.
  IF EXISTS (
    SELECT 1 FROM public.client_source_decisions
    WHERE client_user_id = v_user_id AND source = 'import'
  ) THEN
    RETURN jsonb_build_object('status', 'import_client_no_referral', 'points', 0, 'amount_cents', 0);
  END IF;

  SELECT * INTO v_existing
  FROM public.referral_offers
  WHERE user_id = v_user_id
    AND offer_type = 'second_service_3_off';
  IF FOUND THEN
    PERFORM public.gsl_refresh_first_timer_offer(v_user_id);
    SELECT * INTO v_existing
    FROM public.referral_offers
    WHERE user_id = v_user_id
      AND offer_type = 'second_service_3_off';
    RETURN jsonb_build_object(
      'status', 'already_claimed',
      'offer_status', v_existing.status,
      'points', 300,
      'amount_cents', v_existing.amount_cents
    );
  END IF;

  IF public.gsl_referral_is_admin() THEN
    RETURN jsonb_build_object('status', 'not_eligible_admin');
  END IF;

  IF public.gsl_referral_completed_paid_count(v_user_id, NULL) > 0 THEN
    RETURN jsonb_build_object('status', 'existing_client_blocked');
  END IF;

  INSERT INTO public.referral_offers (user_id, referred_user_id)
  VALUES (v_user_id, v_user_id)
  ON CONFLICT (referred_user_id, offer_type) DO NOTHING;

  RETURN jsonb_build_object(
    'status', 'claimed',
    'offer_status', 'locked',
    'points', 300,
    'amount_cents', 300
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_claim_first_timer_offer() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_claim_first_timer_offer() TO authenticated;
