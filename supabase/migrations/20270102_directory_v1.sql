-- ─────────────────────────────────────────────────────────────────────────────
-- Directory V1 (Jan 2, 2027). Gear 4 of the workflow build.
-- Design: DIRECTORY_ARCHITECTURE.md (written before this build).
--
-- What this adds, and nothing more:
--   * public.directory_records: one internal record per company or person,
--     with the contact picture, lane, trade, status, and geography.
--   * public.directory_templates: templates stored by lane. Stored only.
--     Nothing in this build sends anything, and no send path is added.
--   * public.directory_seat_assignments: the founding seats ledger slots,
--     3 seats per trade per market. Seat state is NEVER stored. The view
--     public.directory_seats and the RPC public.gsl_admin_directory_seats
--     derive open, seated, or locked at read time from live operator
--     verification (landscapers record plus vendor_terms_acceptances,
--     Stripe payout flags, and verified insurance with expiry). A payout
--     override is deliberately never read, so an override can never lock
--     a seat.
--   * Admin gated reads following the codebase pattern for admin only
--     data: RLS on, one policy gated on public.gsl_is_admin(), and RPCs
--     that raise for non admin callers.
--
-- Additive only. Rerunnable. No money movement. No payment amounts,
-- splits, or payout logic touched. The 5 percent founding import rate
-- is recorded as a seat fact only, for founding seat holders only.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.directory_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  company text,
  decision_maker_name text,
  decision_maker_role text,
  email text,
  phone text,
  form_url text,
  website text,
  social_handle text,
  best_channel text NOT NULL DEFAULT 'unknown'
    CHECK (best_channel IN ('email', 'phone', 'form', 'social', 'unknown')),
  sender_identity text,
  lane text NOT NULL
    CHECK (lane IN ('operator', 'property_manager', 'realtor', 'client')),
  trade text,
  status text NOT NULL DEFAULT 'prospect'
    CHECK (status IN ('prospect', 'in_conversation', 'seated', 'watch', 'active', 'passed')),
  market text,
  city text,
  county text,
  state text,
  service_area text,
  notes text,
  source_file text NOT NULL,
  source_key text NOT NULL,
  landscaper_id uuid REFERENCES public.landscapers(id) ON DELETE SET NULL,
  last_touch_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_file, source_key)
);

CREATE INDEX IF NOT EXISTS idx_directory_records_lane ON public.directory_records(lane);
CREATE INDEX IF NOT EXISTS idx_directory_records_trade ON public.directory_records(trade);
CREATE INDEX IF NOT EXISTS idx_directory_records_status ON public.directory_records(status);
CREATE INDEX IF NOT EXISTS idx_directory_records_market ON public.directory_records(market);
CREATE INDEX IF NOT EXISTS idx_directory_records_geo ON public.directory_records(city, county, state);

COMMENT ON TABLE public.directory_records IS
  'GreenScape Lux Directory V1. Internal records only. Never sent to anyone. See DIRECTORY_ARCHITECTURE.md.';

CREATE TABLE IF NOT EXISTS public.directory_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lane text NOT NULL
    CHECK (lane IN ('operator', 'property_manager', 'realtor', 'client')),
  name text NOT NULL,
  subject text,
  body text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lane, name)
);

COMMENT ON TABLE public.directory_templates IS
  'Directory templates stored by lane. Stored only in V1. No send path exists. Zero rows are seeded because no approved Directory lane template text exists in the repo or the project docs.';

CREATE TABLE IF NOT EXISTS public.directory_seat_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  market text NOT NULL,
  trade text NOT NULL,
  seat_number integer NOT NULL CHECK (seat_number BETWEEN 1 AND 3),
  landscaper_id uuid REFERENCES public.landscapers(id) ON DELETE SET NULL,
  directory_record_id uuid REFERENCES public.directory_records(id) ON DELETE SET NULL,
  founding_import_rate_percent numeric NOT NULL DEFAULT 5,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (market, trade, seat_number)
);

COMMENT ON TABLE public.directory_seat_assignments IS
  'Founding seat slots, 3 per trade per market. Seat state is derived live by public.directory_seats and is never stored on this table. The founding import rate of 5 percent applies to founding seat holders only and is recorded here as a fact only. Founder offers are interest led, never a mass pitch.';

-- Live verification checklist, shared by the view and the RPC. A seat
-- locks only when every item is true at read time.
CREATE OR REPLACE FUNCTION public.gsl_directory_operator_verified(p_landscaper_id uuid)
RETURNS TABLE (
  agreement_ok boolean,
  payouts_ok boolean,
  insurance_ok boolean,
  verified boolean,
  verification_completed_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    (l.terms_accepted_at IS NOT NULL OR EXISTS (
      SELECT 1 FROM public.vendor_terms_acceptances v
      WHERE v.agreement_version = '2026-12-15-v1'
        AND (v.landscaper_id = l.id OR v.user_id = l.user_id)
    )) AS agreement_ok,
    (coalesce(l.stripe_payouts_enabled, false) OR coalesce(l.connect_payouts_enabled, false)) AS payouts_ok,
    (coalesce(l.insurance_verified, false)
      AND l.insurance_file IS NOT NULL
      AND coalesce(l.insurance_expiration, l.insurance_expiry_date, CURRENT_DATE) >= CURRENT_DATE) AS insurance_ok,
    ((l.terms_accepted_at IS NOT NULL OR EXISTS (
      SELECT 1 FROM public.vendor_terms_acceptances v
      WHERE v.agreement_version = '2026-12-15-v1'
        AND (v.landscaper_id = l.id OR v.user_id = l.user_id)
    ))
    AND (coalesce(l.stripe_payouts_enabled, false) OR coalesce(l.connect_payouts_enabled, false))
    AND (coalesce(l.insurance_verified, false)
      AND l.insurance_file IS NOT NULL
      AND coalesce(l.insurance_expiration, l.insurance_expiry_date, CURRENT_DATE) >= CURRENT_DATE)) AS verified,
    greatest(
      coalesce(l.terms_accepted_at, 'epoch'::timestamptz),
      coalesce((SELECT max(v.accepted_at) FROM public.vendor_terms_acceptances v
        WHERE v.agreement_version = '2026-12-15-v1'
          AND (v.landscaper_id = l.id OR v.user_id = l.user_id)), 'epoch'::timestamptz),
      coalesce(l.insurance_verified_at, 'epoch'::timestamptz)
    ) AS verification_completed_at
  FROM public.landscapers l
  WHERE l.id = p_landscaper_id;
$function$;

REVOKE ALL ON FUNCTION public.gsl_directory_operator_verified(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_directory_operator_verified(uuid) TO authenticated;

-- Seats view: one row per slot, state derived live. Never stored.
CREATE OR REPLACE VIEW public.directory_seats AS
SELECT
  s.id AS assignment_id,
  s.market,
  s.trade,
  s.seat_number,
  s.landscaper_id,
  s.directory_record_id,
  s.founding_import_rate_percent,
  s.notes,
  l.business_name AS operator_business_name,
  l.email AS operator_email,
  CASE
    WHEN s.landscaper_id IS NULL AND s.directory_record_id IS NULL THEN 'open'
    WHEN coalesce(v.verified, false) THEN 'locked'
    ELSE 'seated'
  END AS seat_state,
  coalesce(v.agreement_ok, false) AS agreement_ok,
  coalesce(v.payouts_ok, false) AS payouts_ok,
  coalesce(v.insurance_ok, false) AS insurance_ok,
  coalesce(v.verified, false) AS verified,
  v.verification_completed_at
FROM public.directory_seat_assignments s
LEFT JOIN public.landscapers l ON l.id = s.landscaper_id
LEFT JOIN LATERAL public.gsl_directory_operator_verified(s.landscaper_id) v ON s.landscaper_id IS NOT NULL;

COMMENT ON VIEW public.directory_seats IS
  'Founding seats with state derived live from operator verification. open has no operator, seated has an operator whose verification is incomplete, locked has an operator whose verification is complete at read time. A payout override never locks a seat.';

ALTER TABLE public.directory_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.directory_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.directory_seat_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS directory_records_admin_all ON public.directory_records;
CREATE POLICY directory_records_admin_all ON public.directory_records
  FOR ALL TO authenticated USING (public.gsl_is_admin()) WITH CHECK (public.gsl_is_admin());

DROP POLICY IF EXISTS directory_templates_admin_all ON public.directory_templates;
CREATE POLICY directory_templates_admin_all ON public.directory_templates
  FOR ALL TO authenticated USING (public.gsl_is_admin()) WITH CHECK (public.gsl_is_admin());

DROP POLICY IF EXISTS directory_seat_assignments_admin_all ON public.directory_seat_assignments;
CREATE POLICY directory_seat_assignments_admin_all ON public.directory_seat_assignments
  FOR ALL TO authenticated USING (public.gsl_is_admin()) WITH CHECK (public.gsl_is_admin());

REVOKE ALL ON public.directory_records FROM PUBLIC, anon;
REVOKE ALL ON public.directory_templates FROM PUBLIC, anon;
REVOKE ALL ON public.directory_seat_assignments FROM PUBLIC, anon;
REVOKE ALL ON public.directory_seats FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.directory_records TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.directory_templates TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.directory_seat_assignments TO authenticated;
GRANT SELECT ON public.directory_seats TO authenticated;

-- Admin gated reads.
CREATE OR REPLACE FUNCTION public.gsl_admin_directory_records()
RETURNS SETOF public.directory_records
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  RETURN QUERY SELECT * FROM public.directory_records ORDER BY lane, name;
END $function$;

CREATE OR REPLACE FUNCTION public.gsl_admin_directory_templates()
RETURNS SETOF public.directory_templates
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  RETURN QUERY SELECT * FROM public.directory_templates ORDER BY lane, name;
END $function$;

CREATE OR REPLACE FUNCTION public.gsl_admin_directory_seats()
RETURNS TABLE (
  assignment_id uuid, market text, trade text, seat_number integer,
  landscaper_id uuid, directory_record_id uuid,
  founding_import_rate_percent numeric, notes text,
  operator_business_name text, operator_email text,
  seat_state text, agreement_ok boolean, payouts_ok boolean,
  insurance_ok boolean, verified boolean, verification_completed_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.gsl_is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  RETURN QUERY
    SELECT d.assignment_id, d.market, d.trade, d.seat_number,
      d.landscaper_id, d.directory_record_id, d.founding_import_rate_percent,
      d.notes, d.operator_business_name, d.operator_email, d.seat_state,
      d.agreement_ok, d.payouts_ok, d.insurance_ok, d.verified,
      d.verification_completed_at
    FROM public.directory_seats d
    ORDER BY d.market, d.trade, d.seat_number;
END $function$;

REVOKE ALL ON FUNCTION public.gsl_admin_directory_records() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_admin_directory_templates() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gsl_admin_directory_seats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gsl_admin_directory_records() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_admin_directory_templates() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gsl_admin_directory_seats() TO authenticated;
