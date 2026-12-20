# Partner auth preview — Dec 20, 2026

Preview only. No production merge, migration, deployment, or partner promotion
without Carlos explicit approval.

## Built
- Partner role in signup/login/reset routing (`/portal-login?mode=signup&role=partner`).
- `partner_profiles` linked to `auth.users`; quote requests claim only after
  verified email matches the request email.
- Protected `/partner-dashboard` with real claimed requests, status, proof,
  and insights: properties, open/completed, spend, average turnaround,
  proof photos, repeat/recurring, trash-out lane, route/ZIP density, and
  seasonal next service. Empty states are honest; no sample data.
- Trash-out lane on partner page/dashboard: vacant property trash-out,
  cleanout, curb appeal reset, photo proof, prepay, operator capacity and
  insurance gate, no slot promise.
- Admin Partner Requests queue with status, quoted amount, schedule, proof
  URLs, recurring, next service, and invite action.
- Invite after first approved job: admin marks approved/scheduled/completed,
  profile becomes approved with invite ready, admin sends invite through the
  `partner-invite` Edge Function. Partner sets their own password through the
  secure email link. No password or link is returned to the browser.
- Homepage discovery: header Partners, footer Realtors & Property Managers,
  hero question link.

## Staging gate before production
1. Apply migration in staging Supabase only.
2. Deploy `partner-invite` in staging only.
3. Run `tests/partner-auth-rollback-test.sql` with partner/client/landscaper/admin users.
4. Verify negative RLS: client and landscaper read 0 partner rows; partner reads only own claimed requests; anon reads none.
5. Verify signup email confirmation, claim by verified email, login, forgot/reset password, admin approval, invite email, dashboard proof/insights.
6. Carlos explicit approval before production migration/merge/promotion.
