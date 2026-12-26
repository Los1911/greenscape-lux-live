-- ── Client source attribution (Dec 26, 2026) ────────────────────────────
--
-- Shopify-style "where did this client come from?" tracking. The browser
-- captures first-touch UTM tags + referrer on landing
-- (src/lib/sourceAttribution.ts) and stamps them onto quote requests,
-- waitlist signups, and partner requests at submit time. Quotes also
-- carry the optional self-reported heard_from answer, and both ride
-- through quote -> job conversion onto the job record, so the admin
-- source report can group quotes, converted jobs, and paid revenue by
-- channel from real records.
--
-- All columns are nullable: rows that predate tracking simply have no
-- source, and no insert anywhere is required to provide them.

ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS utm_source text,
  ADD COLUMN IF NOT EXISTS utm_medium text,
  ADD COLUMN IF NOT EXISTS utm_campaign text,
  ADD COLUMN IF NOT EXISTS referrer text,
  ADD COLUMN IF NOT EXISTS landing_page text,
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS heard_from text;

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS utm_source text,
  ADD COLUMN IF NOT EXISTS utm_medium text,
  ADD COLUMN IF NOT EXISTS utm_campaign text,
  ADD COLUMN IF NOT EXISTS referrer text,
  ADD COLUMN IF NOT EXISTS landing_page text,
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS heard_from text;

ALTER TABLE public.expansion_waitlist
  ADD COLUMN IF NOT EXISTS utm_source text,
  ADD COLUMN IF NOT EXISTS utm_medium text,
  ADD COLUMN IF NOT EXISTS utm_campaign text,
  ADD COLUMN IF NOT EXISTS referrer text,
  ADD COLUMN IF NOT EXISTS landing_page text,
  ADD COLUMN IF NOT EXISTS source text;

-- partner_quote_requests already has a `source` column; it gains the raw
-- first-touch fields so the stored label can be audited against them.
ALTER TABLE public.partner_quote_requests
  ADD COLUMN IF NOT EXISTS utm_source text,
  ADD COLUMN IF NOT EXISTS utm_medium text,
  ADD COLUMN IF NOT EXISTS utm_campaign text,
  ADD COLUMN IF NOT EXISTS referrer text,
  ADD COLUMN IF NOT EXISTS landing_page text;

-- ── Partner request RPC: accept the attribution stamp ───────────────────
-- Same function, same behavior, six new OPTIONAL parameters (defaults
-- NULL) so existing callers keep working. The old signature is dropped
-- and replaced; PostgREST calls with the original 12 named arguments
-- still resolve because the new parameters all have defaults.
DROP FUNCTION IF EXISTS public.gsl_partner_quote_request(text, text, text, text, text, text, text, text, text, text, boolean, boolean);

CREATE OR REPLACE FUNCTION public.gsl_partner_quote_request(
  p_name text, p_company text, p_role text, p_email text, p_phone text,
  p_property text, p_service text, p_timeline text, p_properties text,
  p_details text, p_email_consent boolean, p_sms_consent boolean,
  p_utm_source text DEFAULT NULL, p_utm_medium text DEFAULT NULL,
  p_utm_campaign text DEFAULT NULL, p_referrer text DEFAULT NULL,
  p_landing_page text DEFAULT NULL, p_source text DEFAULT NULL
)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
     email_consent,sms_consent,consent_at,updated_at,
     utm_source,utm_medium,utm_campaign,referrer,landing_page,source)
  VALUES
    (left(trim(p_name),120), nullif(left(trim(coalesce(p_company,'')),160),''),
     nullif(left(trim(coalesce(p_role,'')),80),''), v_email,
     nullif(left(trim(coalesce(p_phone,'')),40),''),
     left(trim(p_property),300),
     nullif(left(trim(coalesce(p_service,'')),120),''),
     nullif(left(trim(coalesce(p_timeline,'')),160),''),
     nullif(left(trim(coalesce(p_properties,'')),160),''),
     nullif(left(trim(coalesce(p_details,'')),2000),''),
     true, coalesce(p_sms_consent,false), now(), now(),
     nullif(left(trim(coalesce(p_utm_source,'')),200),''),
     nullif(left(trim(coalesce(p_utm_medium,'')),200),''),
     nullif(left(trim(coalesce(p_utm_campaign,'')),200),''),
     nullif(left(trim(coalesce(p_referrer,'')),500),''),
     nullif(left(trim(coalesce(p_landing_page,'')),500),''),
     CASE WHEN p_source IN ('facebook','instagram','google','nextdoor','partner','referral','direct','other')
          THEN p_source ELSE 'partners' END)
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
END $function$;

REVOKE ALL ON FUNCTION public.gsl_partner_quote_request(text, text, text, text, text, text, text, text, text, text, boolean, boolean, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_partner_quote_request(text, text, text, text, text, text, text, text, text, text, boolean, boolean, text, text, text, text, text, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
