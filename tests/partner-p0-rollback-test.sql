-- Staging only. Run after applying, in order, in a preview Supabase project:
--   20261217_partner_quote_requests.sql
--   20261220_partner_auth_preview.sql
--   20261220_partner_p0_connectors_preview.sql
-- Seed auth users for partner / suspended partner / client / landscaper /
-- admin plus one claimed partner_quote_requests row, replace the UUID
-- placeholders, uncomment the checks, and roll back. Nothing here should
-- ever run against production data.
BEGIN;

-- Catalog checks (safe to run as-is after the migration):
SELECT tablename, policyname, roles, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('partner_profiles','partner_quote_requests',
                    'partner_agreement_acceptances','partner_introductions',
                    'partner_notification_outbox')
ORDER BY tablename, policyname;
-- Expect: no anon role anywhere; partner reads carry the suspended deny;
-- outbox is admin-read only.

SELECT conname, convalidated FROM pg_constraint
WHERE conrelid = 'public.partner_quote_requests'::regclass
  AND conname LIKE 'partner_quote_requests_%';
-- Expect proof_url_check present (NOT VALID until legacy rows are cleaned).

-- Proof URL domain restriction:
SELECT public.gsl_partner_proof_url_ok('https://greenscapelux.com/proof/a.jpg') AS gsl_ok,
       public.gsl_partner_proof_url_ok('https://example.com/a.jpg') AS third_party_blocked,
       public.gsl_partner_proof_url_ok('javascript:alert(1)') AS js_blocked,
       public.gsl_partner_proof_url_ok('http://greenscapelux.com/a.jpg') AS http_blocked;
-- Expect: true, false, false, false.

-- Suspended partner deny (replace UUIDs, then uncomment):
-- set local role authenticated;
-- set local request.jwt.claim.sub = '<suspended-partner-uuid>';
-- SELECT count(*) FROM public.partner_profiles;        -- expect 0
-- SELECT count(*) FROM public.partner_quote_requests;  -- expect 0
-- SELECT count(*) FROM public.partner_introductions;   -- expect 0
-- SELECT public.gsl_accept_partner_agreement('Test Partner'); -- expect suspended error

-- Client / landscaper isolation:
-- set local request.jwt.claim.sub = '<client-user-uuid>';
-- SELECT count(*) FROM public.partner_quote_requests;  -- expect 0
-- SELECT public.gsl_ensure_partner_profile('Test','Co','Realtor',NULL);
--   -- expect 'Partner signup or invite required' (no intent, no invite)
-- set local request.jwt.claim.sub = '<landscaper-user-uuid>';
-- SELECT public.gsl_ensure_partner_profile('Test','Co','Realtor',NULL);
--   -- expect intent/invite or landscaper-block error, never a profile

-- Partner happy path:
-- set local request.jwt.claim.sub = '<partner-user-uuid>';
-- SELECT public.gsl_accept_partner_agreement('Test Partner','2026-12-20-v1',NULL);
-- SELECT public.gsl_accept_partner_agreement('Test Partner','2026-12-20-v1',NULL);
--   -- second call returns the same acceptance, no duplicate row/admin alert
-- SELECT public.gsl_partner_create_introduction('Neighbor','neighbor@example.com',NULL,'client',NULL,NULL,NULL);
-- SELECT public.gsl_partner_attach_photos('<request-uuid>',
--   ARRAY['partner/<request-uuid>/front.jpg']);
-- SELECT public.gsl_partner_attach_photos('<request-uuid>',
--   ARRAY['partner/<other-request-uuid>/front.jpg']); -- expect path error

-- Admin bridge + prepay (idempotent convert, Stripe-domain link only):
-- set local request.jwt.claim.sub = '<admin-user-uuid>';
-- SELECT public.gsl_admin_record_partner_payment('<request-uuid>','link_sent',
--   'https://buy.stripe.com/test_example', 250, NULL, NULL);
-- SELECT public.gsl_admin_record_partner_payment('<request-uuid>','link_sent',
--   'https://example.com/pay', 250, NULL, NULL); -- expect Stripe link error
-- SELECT public.gsl_partner_convert_to_job('<request-uuid>');  -- creates job
-- SELECT public.gsl_partner_convert_to_job('<request-uuid>');
--   -- expect same job_id, already_converted = true, no second job
-- SELECT public.gsl_admin_record_partner_payment('<request-uuid>','paid',NULL,250,NULL,'cs_test_example');
-- SELECT job_id, client_id, payment_status FROM public.partner_quote_requests
--   WHERE id = '<request-uuid>';
-- SELECT event_type, channel, status, dedup_key
--   FROM public.partner_notification_outbox ORDER BY created_at;
--   -- expect admin_email + email rows, sms row only if sms_consent was true;
--   -- drain with partner-notify in staging, never production.

ROLLBACK;
