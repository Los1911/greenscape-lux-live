-- Keep auth-created client records linked to their auth user and persist the signup fields.
-- Also make the profile RPC repair pre-existing rows keyed by auth user ID.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_role text;
BEGIN
  v_role := NEW.raw_user_meta_data->>'role';
  IF v_role NOT IN ('client', 'landscaper') THEN
    v_role := 'client';
  END IF;

  INSERT INTO public.profiles (id, email, role, first_name, last_name, phone)
  VALUES (
    NEW.id,
    NEW.email,
    v_role,
    NULLIF(NEW.raw_user_meta_data->>'first_name', ''),
    NULLIF(NEW.raw_user_meta_data->>'last_name', ''),
    NULLIF(NEW.raw_user_meta_data->>'phone', '')
  );

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.ensure_client_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  INSERT INTO public.clients (id, user_id, first_name, last_name, email, phone)
  VALUES (
    NEW.id,
    NEW.id,
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'first_name', ''), ''),
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'last_name', ''), ''),
    NEW.email,
    NULLIF(NEW.raw_user_meta_data->>'phone', '')
  )
  ON CONFLICT (id) DO UPDATE
  SET user_id = EXCLUDED.user_id,
      first_name = CASE
        WHEN public.clients.first_name = '' THEN EXCLUDED.first_name
        ELSE public.clients.first_name
      END,
      last_name = CASE
        WHEN public.clients.last_name = '' THEN EXCLUDED.last_name
        ELSE public.clients.last_name
      END,
      email = EXCLUDED.email,
      phone = COALESCE(public.clients.phone, EXCLUDED.phone);

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.ensure_user_and_client(
  p_user_id uuid,
  p_email text,
  p_first_name text,
  p_last_name text,
  p_phone text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_client_id uuid;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND (auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'AUTH_USER_MISMATCH');
  END IF;

  SELECT c.id
    INTO v_client_id
    FROM public.clients c
   WHERE c.user_id = p_user_id OR c.id = p_user_id
   ORDER BY (c.user_id = p_user_id) DESC
   LIMIT 1;

  IF v_client_id IS NULL THEN
    v_client_id := p_user_id;
    INSERT INTO public.clients (id, user_id, email, first_name, last_name, phone, role)
    VALUES (
      v_client_id,
      p_user_id,
      p_email,
      COALESCE(p_first_name, ''),
      COALESCE(p_last_name, ''),
      p_phone,
      'client'
    );
  ELSE
    UPDATE public.clients
       SET user_id = p_user_id,
           email = p_email,
           first_name = COALESCE(p_first_name, ''),
           last_name = COALESCE(p_last_name, ''),
           phone = p_phone,
           role = 'client',
           updated_at = now()
     WHERE id = v_client_id;
  END IF;

  RETURN jsonb_build_object('success', true, 'id', v_client_id, 'user_id', p_user_id);
EXCEPTION
  WHEN others THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$function$;