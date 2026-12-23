-- Staging only. Run after applying 20261220_partner_auth_preview.sql in a
-- preview Supabase project with seeded auth users for partner/client/landscaper/admin.
-- Replace the UUIDs, then run inside a transaction and roll back.
BEGIN;
-- set local role authenticated;
-- set local request.jwt.claim.sub = '<partner-user-uuid>';
-- SELECT public.gsl_ensure_partner_profile('Test Partner','Test Realty','Realtor',NULL);
-- SELECT count(*) FROM public.partner_quote_requests; -- own claimed rows only
-- set local request.jwt.claim.sub = '<client-user-uuid>';
-- SELECT count(*) FROM public.partner_profiles; -- expect 0 unless own/admin
-- SELECT count(*) FROM public.partner_quote_requests; -- expect 0
-- set local request.jwt.claim.sub = '<landscaper-user-uuid>';
-- SELECT count(*) FROM public.partner_quote_requests; -- expect 0
-- SELECT public.gsl_admin_update_partner_request('<request-uuid>','approved',100,NULL,NULL,false,NULL,NULL); -- expect Admin access required
ROLLBACK;
