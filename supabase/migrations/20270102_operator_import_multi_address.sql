-- GreenScape Lux import list entries keyed by person and address
-- (Carlos, Jan 2, 2027).
--
-- Decision being implemented: the frozen import list is a list of
-- PEOPLE, with every one of their service addresses recorded. Until
-- now operator_import_entries carried a unique index on
-- (operator_user_id, phone_digits), so a second address under the
-- same phone was silently dropped at filing by the ON CONFLICT DO
-- NOTHING in gsl_file_my_import_list, while the returned
-- entries_submitted count still counted the dropped row.
--
-- This migration, additive and reversible:
--   1. Replaces the unique index with a unique index on
--      (operator_user_id, phone_digits, lower(trim(service_address))),
--      so one phone can carry many distinct addresses while the same
--      phone with the same address cannot duplicate. Reversing this
--      migration means recreating the old index and dropping this
--      one, and restoring the three function bodies below from
--      20270102_operator_import_list.sql and
--      20270102_operator_import_exceptions.sql.
--   2. gsl_file_my_import_list counts rows actually inserted with
--      GET DIAGNOSTICS ROW_COUNT, returns entries_stored alongside
--      entries_submitted, and records entries_stored in the filed
--      event detail.
--   3. gsl_admin_add_import_entry and gsl_admin_decide_import_addition
--      point their ON CONFLICT at the new index, which the widened
--      index requires for the inference to resolve at all. An
--      approved addition with the same phone and a new address
--      inserts cleanly. The same phone with the same address now
--      resolves as already on the list in the decision function
--      instead of approving a request against a missing entry.
--
-- gsl_filed_import_match is NOT changed. Matching stays phone based
-- and the earliest filed list still wins. No attribution semantics
-- change. No deletes of data. No sends. No money movement.

DROP INDEX IF EXISTS public.operator_import_entries_operator_phone_uidx;
CREATE UNIQUE INDEX IF NOT EXISTS operator_import_entries_operator_phone_address_uidx
  ON public.operator_import_entries (operator_user_id, phone_digits, (lower(trim(service_address))));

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
  v_stored integer := 0;
  v_inserted integer := 0;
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
    ON CONFLICT (operator_user_id, phone_digits, (lower(trim(service_address)))) DO NOTHING;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    v_stored := v_stored + v_inserted;
    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.operator_import_list_events (
    operator_user_id, actor_user_id, event_type, detail
  ) VALUES (
    v_operator, v_operator, 'filed',
    jsonb_build_object('entries_submitted', v_count, 'entries_stored', v_stored)
  );

  RETURN jsonb_build_object(
    'status', 'filed',
    'filed_at', now(),
    'entries_submitted', v_count,
    'entries_stored', v_stored
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_file_my_import_list(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_file_my_import_list(jsonb) TO authenticated;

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
  ON CONFLICT (operator_user_id, phone_digits, (lower(trim(service_address)))) DO NOTHING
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

CREATE OR REPLACE FUNCTION public.gsl_admin_decide_import_addition(
  p_request_id uuid,
  p_approve boolean,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_admin uuid := auth.uid();
  v_request public.operator_import_addition_requests%ROWTYPE;
  v_blocker text;
  v_entry public.operator_import_entries%ROWTYPE;
BEGIN
  IF v_admin IS NULL OR NOT public.gsl_referral_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  SELECT * INTO v_request FROM public.operator_import_addition_requests
  WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_found'); END IF;
  IF v_request.status <> 'pending' THEN
    RETURN jsonb_build_object('status', 'already_decided', 'request_status', v_request.status);
  END IF;

  IF p_approve THEN
    v_blocker := public.gsl_import_exception_blocker(v_request.phone_digits);
    IF v_blocker IS NOT NULL THEN
      UPDATE public.operator_import_addition_requests
      SET status = 'denied', decided_by = v_admin, decided_at = now(),
          decision_note = 'Closed at decision time: ' || v_blocker
      WHERE id = v_request.id;
      INSERT INTO public.operator_import_list_events (
        operator_user_id, actor_user_id, event_type, detail
      ) VALUES (
        v_request.operator_user_id, v_admin, 'addition_denied',
        jsonb_build_object('request_id', v_request.id, 'blocker', v_blocker)
      );
      RETURN jsonb_build_object('status', 'denied', 'blocker', v_blocker);
    END IF;

    INSERT INTO public.operator_import_entries (
      operator_user_id, client_name, client_phone, phone_digits,
      service_address, addition_kind, added_by
    ) VALUES (
      v_request.operator_user_id, v_request.client_name, v_request.client_phone,
      v_request.phone_digits, v_request.service_address, 'admin', v_admin
    )
    ON CONFLICT (operator_user_id, phone_digits, (lower(trim(service_address)))) DO NOTHING
    RETURNING * INTO v_entry;

    IF v_entry.id IS NULL THEN
      SELECT * INTO v_entry FROM public.operator_import_entries
      WHERE operator_user_id = v_request.operator_user_id
        AND phone_digits = v_request.phone_digits
        AND lower(trim(service_address)) = lower(trim(v_request.service_address))
      LIMIT 1;

      UPDATE public.operator_import_addition_requests
      SET status = 'approved', decided_by = v_admin, decided_at = now(),
          decision_note = nullif(trim(coalesce(p_note, '')), ''),
          entry_id = v_entry.id
      WHERE id = v_request.id;

      INSERT INTO public.operator_import_list_events (
        operator_user_id, actor_user_id, event_type, detail
      ) VALUES (
        v_request.operator_user_id, v_admin, 'addition_approved',
        jsonb_build_object(
          'request_id', v_request.id,
          'entry_id', v_entry.id,
          'approved_by', v_admin,
          'note', p_note,
          'already_on_list', true
        )
      );
      RETURN jsonb_build_object('status', 'already_on_list', 'entry_id', v_entry.id);
    END IF;

    UPDATE public.operator_import_addition_requests
    SET status = 'approved', decided_by = v_admin, decided_at = now(),
        decision_note = nullif(trim(coalesce(p_note, '')), ''),
        entry_id = v_entry.id
    WHERE id = v_request.id;

    INSERT INTO public.operator_import_list_events (
      operator_user_id, actor_user_id, event_type, detail
    ) VALUES (
      v_request.operator_user_id, v_admin, 'addition_approved',
      jsonb_build_object(
        'request_id', v_request.id,
        'entry_id', v_entry.id,
        'approved_by', v_admin,
        'note', p_note
      )
    );
    RETURN jsonb_build_object('status', 'approved', 'entry_id', v_entry.id);
  END IF;

  UPDATE public.operator_import_addition_requests
  SET status = 'denied', decided_by = v_admin, decided_at = now(),
      decision_note = nullif(trim(coalesce(p_note, '')), '')
  WHERE id = v_request.id;

  INSERT INTO public.operator_import_list_events (
    operator_user_id, actor_user_id, event_type, detail
  ) VALUES (
    v_request.operator_user_id, v_admin, 'addition_denied',
    jsonb_build_object('request_id', v_request.id, 'note', p_note)
  );
  RETURN jsonb_build_object('status', 'denied');
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_decide_import_addition(uuid, boolean, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_decide_import_addition(uuid, boolean, text)
  TO authenticated;
