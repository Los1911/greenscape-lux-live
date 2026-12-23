# Partner P0 connectors preview — Dec 20, 2026

Preview only, on top of the partner auth preview (PR56 branch). No
production migration, merge, deployment, send, or money movement without
Carlos explicit approval. Nothing in `src/` was changed for this slice;
the admin/partner UI wiring for the new RPCs is a follow-up.

## What was built

Migration `supabase/migrations/20261220_partner_p0_connectors_preview.sql`
(apply after `20261217_partner_quote_requests.sql` and
`20261220_partner_auth_preview.sql`, staging first):

1. **Request-to-job bridge** — `job_id`, `client_id`, `converted_at/by` on
   `partner_quote_requests`. Admin RPC `gsl_partner_convert_to_job` is
   idempotent (second call returns the same job), refuses closed/removed/
   completed requests and suspended partners, never invents a client
   (claimed partner is the client of record, or admin passes
   `p_client_id`), starts the job `pending`/`priced`/`quoted` only, and
   unpaid unless prepay was already recorded paid, so the existing
   payment-before-work gates apply unchanged. The jobs insert is built
   from columns that exist live (same dynamic pattern as
   `generate_recurring_job`) because the jobs schema has drifted across
   migrations.
2. **Partner photos** — `photo_paths text[]` (max 12) on the request,
   reusing the private `quote-photos` bucket. Storage policies let an
   authenticated, non-suspended partner upload/read only
   `partner/<request-id>/...` for their own claimed request; admins read
   all; anon gets nothing; no partner update/delete.
   `gsl_partner_attach_photos` validates and records paths.
3. **Partner agreement acceptance** — `partner_agreement_acceptances`
   (partner, version, signer name, `accepted_at`, user agent; unique per
   partner+version, vendor-terms pattern), current version
   `2026-12-20-v1`, RPCs `gsl_accept_partner_agreement` /
   `gsl_my_partner_agreement_status`, version+timestamp denormalized onto
   `partner_profiles`. Acceptance enqueues an admin alert.
4. **Referral/introduction tracking** — `partner_introductions` (who was
   introduced, type, status, optional referral code, converted job link,
   dedup per partner+email+type). Tracking only: no points, credit,
   commission, or payout is promised or issued; this is separate from
   the client referral rewards program.
5. **Status notification outbox** — `partner_notification_outbox`
   (event, channel `admin_email|email|sms`, recipient, subject, body,
   payload, status, attempts, unique `dedup_key`). RPCs enqueue on: new
   partner request, admin status change, job conversion, payment link
   sent, payment recorded, agreement accepted, introduction created.
   Partner email requires `email_consent`; SMS is enqueued only when
   `sms_consent` is true with a phone on file. Admin-read RLS only.
6. **Stripe prepay recording** — `payment_link`, `payment_status`
   (`not_requested|link_sent|paid|failed|refunded|waived`),
   `payment_amount`, `payment_recorded_at`, Stripe link/session IDs.
   Admin RPC `gsl_admin_record_partner_payment` accepts only
   `buy.stripe.com` / `checkout.stripe.com` HTTPS links, requires a link
   for `link_sent` and an amount for `paid`, marks the bridged job paid
   only on `paid`, and enqueues the partner email (with the Stripe
   button) / paid confirmation.
7. **Security fixes**
   - Suspended partner RLS deny on profiles, requests, agreement,
     introductions, and photo storage; a suspended partner is never
     auto-flipped back to approved by an admin request update.
   - `gsl_ensure_partner_profile` creation is gated on partner signup
     intent (`auth metadata role = 'partner'`) or an invite trail
     (verified email matching a partner quote request). It never writes
     `profiles`/`clients`/`landscapers`; a landscaper identity blocks
     creation, and a plain client without intent/invite is refused.
   - Proof URLs restricted to GreenScape Lux / Supabase Storage HTTPS
     (`gsl_partner_proof_url_ok`, check constraint `NOT VALID` so legacy
     preview rows do not block the migration, plus RPC validation).

Edge Function `supabase/functions/partner-notify/index.ts` drains the
outbox (batch ≤ 25, optimistic claim, max 5 attempts): email via the
Resend HTTPS API with `RESEND_API_KEY` from env (the
`create-quote-and-job-public` pattern), SMS via the existing `send-sms`
function with consent re-checked against the request at send time.
Callable by service-role bearer (scheduler) or an admin JWT
(`partner-invite` pattern). Env: `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `RESEND_API_KEY`,
optional `PARTNER_NOTIFY_FROM`, `PARTNER_ADMIN_EMAIL`
(default `admin.1@greenscapelux.com`). No hardcoded keys.

## Stripe prepay: why recording, not a live call

There is no Payment Link creation function in this repo, and
`create-payment-intent` is an unauthenticated client-session
PaymentIntent flow (amount/customer taken from the request body), so
wiring partner prepay into it would be unsafe. Preview flow: admin
creates a Payment Link in Stripe for the quoted amount, records it with
`gsl_admin_record_partner_payment(...,'link_sent',...)`, partner pays,
admin records `'paid'` with the checkout session ID. A future
admin-only link-creation function plus webhook mapping (metadata:
partner request ID) can automate this; the Stripe webhook does not
update partner requests today.

## Gaps / follow-ups (not in this slice)

- **UI wiring**: admin panel buttons for convert / record payment /
  introductions, partner dashboard agreement + photo upload + payment
  link display. RPCs and storage policies are ready for it.
- **Guest photo upload**: the public partner form still cannot attach
  photos. `upload-quote-photos` validates `jobs` (id + client_email),
  not partner requests; it needs a partner branch (request id + email,
  service role, `partner/<request-id>/` prefix) before anon upload.
- **Outbox draining schedule**: no cron is wired. Until then an admin
  (or a scheduler with the service-role key) invokes `partner-notify`
  after status changes; rows wait safely as `pending`.
- **`unified-email` drift**: the repo function only handles
  `stripe_connect_status` and contains a hardcoded Resend key. It was
  not reused here; that key should be rotated and moved to env by its
  owner. `send-sms` is deployed but not in this repo, so its contract
  is taken from the `create-quote-and-job-public` / `reminder-engine`
  callers and must be confirmed in staging.
- **`handle_new_user` default**: partner signups still get
  `profiles.role = 'client'` from the auth trigger. This slice leaves
  that row untouched (never override) and gates on metadata intent;
  fixing the trigger is a separate, carefully tested change.
- **Agreement text**: version `2026-12-20-v1` is a placeholder pending
  legal review of the partner agreement; acceptance records the version
  shown, it does not publish terms by itself.
- **Proof URL cleanup**: validate the `NOT VALID` proof constraint in
  staging after removing any legacy third-party proof URLs.

## Staging verification

1. Apply the three partner migrations in order in staging only.
2. Deploy `partner-notify` in staging with the env above.
3. Run `tests/partner-p0-rollback-test.sql` with seeded
   partner/suspended/client/landscaper/admin users.
4. `node tests/partner-p0-connectors.test.mjs` (static checks).
5. Convert a claimed request twice (same job), record a test-mode
   Stripe link, drain the outbox, confirm admin + partner email and
   consent-gated SMS, confirm suspended/client/landscaper read 0 rows.
6. Carlos explicit approval before any production step.
