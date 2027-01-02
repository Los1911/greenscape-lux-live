-- GreenScape Lux import list exception path (Carlos, Jan 2, 2027).
-- STATUS: written locally Jan 2, 2027. Needs Carlos ship approval
-- before it is applied anywhere, like any migration. Apply after
-- 20270102_operator_import_list.sql.
--
-- Carlos's decision, in his words: "Let's leave a minor backdoor for
-- exceptions." A founding operator may REQUEST an addition to the
-- locked import list after filing. The addition takes effect only with
-- admin approval, and every approved addition is logged with who
-- approved it and when. Additions are expected to be rare and cover the
-- honest case: a genuine client from before the platform whom the
-- operator forgot to list.
--
-- The boundary that keeps the backdoor minor, per first touch: an
-- exception can only add a person who is NOT already in the system and
-- NOT already attributed. If the person has already joined through any
-- channel, first touch has decided their sourcing permanently and no
-- exception can reclassify them. The backdoor reaches people who have
-- not arrived yet, never backward into existing records. Both the
-- request function and the approval function enforce this, so a person
-- who joins while a request sits pending can no longer be approved in.
--
-- Additive and rerunnable. No deletes. No sends. No money movement.

CREATE TABLE IF NOT EXISTS public.operator_import_addition_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_name text NOT NULL,
  client_phone text NOT NULL,
  phone_digits text NOT NULL,
  service_address text NOT NULL,
  reason text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'denied')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text,
  entry_id uuid REFERENCES public.operator_import_entries(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operator_import_addition_requests_name_required
    CHECK (length(trim(client_name)) > 0),
  CONSTRAINT operator_import_addition_requests_address_required
    CHECK (length(trim(service_address)) > 0),
  CONSTRAINT operator_import_addition_requests_phone_digits
    CHECK (length(phone_digits) = 10)
);
CREATE INDEX IF NOT EXISTS operator_import_addition_requests_status_idx
  ON public.operator_import_addition_requests(status, requested_at ASC);
CREATE INDEX IF NOT EXISTS operator_import_addition_requests_operator_idx
  ON public.operator_import_addition_requests(operator_user_id, requested_at DESC);

-- Widen the event log vocabulary for the exception path.
ALTER TABLE public.operator_import_list_events
  DROP CONSTRAINT IF EXISTS operator_import_list_events_event_type_check;
ALTER TABLE public.operator_import_list_events
  ADD CONSTRAINT operator_import_list_events_event_type_check
  CHECK (event_type IN (
    'filed', 'admin_addition', 'import_claimed', 'platform_decided',
    'addition_requested', 'addition_approved', 'addition_denied'
  ));

ALTER TABLE public.operator_import_addition_requests ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
    AND tablename = 'operator_import_addition_requests'
    AND policyname = 'operator_import_addition_requests_select_own_or_admin') THEN
    CREATE POLICY operator_import_addition_requests_select_own_or_admin
      ON public.operator_import_addition_requests
      FOR SELECT TO authenticated
      USING (operator_user_id = auth.uid() OR public.gsl_referral_is_admin());
  END IF;
END $$;

REVOKE ALL ON public.operator_import_addition_requests FROM PUBLIC, anon;
GRANT SELECT ON public.operator_import_addition_requests TO authenticated;

-- Is this phone number already in the system? A profile carrying the
-- number means the person has arrived, whatever channel brought them.
-- Attributed means a referral_attributions row names them; decided
-- means a source decision already exists for them. Any of the three
-- closes the exception door for that person.
CREATE OR REPLACE FUNCTION public.gsl_import_exception_blocker(p_phone_digits text)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id uuid;
BEGIN
  SELECT p.id INTO v_user_id
  FROM public.profiles p
  WHERE p.phone IS NOT NULL
    AND length(regexp_replace(p.phone, '\D', '', 'g')) >= 10
    AND right(regexp_replace(p.phone, '\D', '', 'g'), 10) = p_phone_digits
  ORDER BY p.created_at ASC
  LIMIT 1;

  IF v_user_id IS NULL THEN RETURN NULL; END IF;

  IF EXISTS (
    SELECT 1 FROM public.referral_attributions WHERE referred_user_id = v_user_id
  ) THEN
    RETURN 'already_attributed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.client_source_decisions WHERE client_user_id = v_user_id
  ) THEN
    RETURN 'already_decided';
  END IF;
  RETURN 'already_in_system';
END $$;
REVOKE ALL ON FUNCTION public.gsl_import_exception_blocker(text)
  FROM PUBLIC, anon, authenticated;

-- Operator side: a request, never a self serve add. Requires a filed
-- and locked list, a person not on the list, no pending twin request,
-- and a person who has not arrived yet.
CREATE OR REPLACE FUNCTION public.gsl_request_my_import_addition(
  p_client_name text,
  p_client_phone text,
  p_service_address text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_operator uuid := auth.uid();
  v_digits text := right(regexp_replace(coalesce(p_client_phone, ''), '\D', '', 'g'), 10);
  v_blocker text;
  v_request public.operator_import_addition_requests%ROWTYPE;
BEGIN
  IF v_operator IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT public.gsl_is_operator() THEN RAISE EXCEPTION 'Operator access required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.operator_import_lists WHERE operator_user_id = v_operator
  ) THEN
    RETURN jsonb_build_object('status', 'list_not_filed');
  END IF;
  IF nullif(trim(coalesce(p_client_name, '')), '') IS NULL
     OR nullif(trim(coalesce(p_service_address, '')), '') IS NULL
     OR length(regexp_replace(coalesce(p_client_phone, ''), '\D', '', 'g')) < 10 THEN
    RAISE EXCEPTION 'Every request needs a name, a full phone number, and a service address';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.operator_import_entries
    WHERE operator_user_id = v_operator AND phone_digits = v_digits
  ) THEN
    RETURN jsonb_build_object('status', 'already_on_list');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.operator_import_addition_requests
    WHERE operator_user_id = v_operator AND phone_digits = v_digits AND status = 'pending'
  ) THEN
    RETURN jsonb_build_object('status', 'request_already_pending');
  END IF;

  v_blocker := public.gsl_import_exception_blocker(v_digits);
  IF v_blocker IS NOT NULL THEN
    RETURN jsonb_build_object('status', v_blocker);
  END IF;

  INSERT INTO public.operator_import_addition_requests (
    operator_user_id, client_name, client_phone, phone_digits,
    service_address, reason
  ) VALUES (
    v_operator, trim(p_client_name), trim(p_client_phone), v_digits,
    trim(p_service_address), nullif(trim(coalesce(p_reason, '')), '')
  )
  RETURNING * INTO v_request;

  INSERT INTO public.operator_import_list_events (
    operator_user_id, actor_user_id, event_type, detail
  ) VALUES (
    v_operator, v_operator, 'addition_requested',
    jsonb_build_object('request_id', v_request.id, 'reason', v_request.reason)
  );

  RETURN jsonb_build_object('status', 'requested', 'request_id', v_request.id);
END $$;
REVOKE ALL ON FUNCTION public.gsl_request_my_import_addition(text, text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_request_my_import_addition(text, text, text, text)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.gsl_my_import_addition_requests()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_operator uuid := auth.uid();
BEGIN
  IF v_operator IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  RETURN jsonb_build_object(
    'requests', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id,
        'client_name', r.client_name,
        'client_phone', r.client_phone,
        'service_address', r.service_address,
        'reason', r.reason,
        'status', r.status,
        'requested_at', r.requested_at,
        'decided_at', r.decided_at,
        'decision_note', r.decision_note
      ) ORDER BY r.requested_at DESC)
      FROM public.operator_import_addition_requests r
      WHERE r.operator_user_id = v_operator
    ), '[]'::jsonb)
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_my_import_addition_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_my_import_addition_requests() TO authenticated;

-- Admin side: the queue, with operator names, plus the event log that
-- shows who approved what and when.
CREATE OR REPLACE FUNCTION public.gsl_admin_import_addition_requests()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_referral_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  RETURN jsonb_build_object(
    'requests', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id,
        'operator_user_id', r.operator_user_id,
        'operator_name', coalesce(
          nullif(p.full_name, ''),
          nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
          'Operator'
        ),
        'client_name', r.client_name,
        'client_phone', r.client_phone,
        'service_address', r.service_address,
        'reason', r.reason,
        'status', r.status,
        'requested_at', r.requested_at,
        'decided_by_name', coalesce(
          nullif(dp.full_name, ''),
          nullif(trim(concat_ws(' ', dp.first_name, dp.last_name)), ''),
          NULL
        ),
        'decided_at', r.decided_at,
        'decision_note', r.decision_note
      ) ORDER BY
        CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END,
        r.requested_at ASC)
      FROM public.operator_import_addition_requests r
      LEFT JOIN public.profiles p ON p.id = r.operator_user_id
      LEFT JOIN public.profiles dp ON dp.id = r.decided_by
    ), '[]'::jsonb),
    'log', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', e.id,
        'operator_user_id', e.operator_user_id,
        'event_type', e.event_type,
        'detail', e.detail,
        'created_at', e.created_at
      ) ORDER BY e.created_at DESC)
      FROM (
        SELECT * FROM public.operator_import_list_events
        ORDER BY created_at DESC LIMIT 100
      ) e
    ), '[]'::jsonb)
  );
END $$;
REVOKE ALL ON FUNCTION public.gsl_admin_import_addition_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_import_addition_requests() TO authenticated;

-- The decision. Approval rechecks the boundary at decision time: if the
-- person arrived while the request waited, approval is refused and the
-- request is closed as denied with that reason recorded. An approval
-- writes the entry with addition_kind 'admin' and stamps the request
-- and the event log with the approver and the time.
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
    ON CONFLICT (operator_user_id, phone_digits) DO NOTHING
    RETURNING * INTO v_entry;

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
