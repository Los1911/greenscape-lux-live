import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(p, 'utf8');
const mig = read('supabase/migrations/20261220_partner_p0_connectors_preview.sql');
const notify = read('supabase/functions/partner-notify/index.ts');
const docs = read('docs/PARTNER_P0_CONNECTORS.md');

// Preview-only framing, no production claims.
assert.match(mig, /PREVIEW \/ STAGING ONLY/);
assert.match(docs, /No\s+production migration/);

// Request-to-job bridge.
for (const s of [
  'ADD COLUMN IF NOT EXISTS job_id uuid REFERENCES public.jobs(id)',
  'ADD COLUMN IF NOT EXISTS client_id uuid REFERENCES auth.users(id)',
  'CREATE OR REPLACE FUNCTION public.gsl_partner_convert_to_job',
  'already_converted',
  'no client is invented',
  'information_schema.columns', // dynamic jobs-column insert (schema drift)
  'jsonb_populate_record(NULL::public.jobs',
  "v_status NOT IN ('pending','priced','quoted')",
]) assert.ok(mig.includes(s), s);

// Photo upload support reusing the private quote-photos bucket.
for (const s of [
  "ADD COLUMN IF NOT EXISTS photo_paths text[] NOT NULL DEFAULT '{}'",
  "'quote-photos','quote-photos', false",
  'partner_quote_photos_own_insert',
  'partner_quote_photos_own_read',
  'CREATE OR REPLACE FUNCTION public.gsl_partner_attach_photos',
  'Max 12 photos per partner request',
]) assert.ok(mig.includes(s), s);
assert.doesNotMatch(mig, /CREATE POLICY[^;]*storage\.objects[^;]*TO anon/i);

// Agreement acceptance with version + timestamp.
for (const s of [
  'CREATE TABLE IF NOT EXISTS public.partner_agreement_acceptances',
  'UNIQUE (partner_profile_id, agreement_version)',
  'CREATE OR REPLACE FUNCTION public.gsl_accept_partner_agreement',
  '2026-12-20-v1',
  'agreement_accepted_at',
]) assert.ok(mig.includes(s), s);

// Referral/introduction tracking, explicitly no rewards promised.
for (const s of [
  'CREATE TABLE IF NOT EXISTS public.partner_introductions',
  'CREATE OR REPLACE FUNCTION public.gsl_partner_create_introduction',
  'CREATE OR REPLACE FUNCTION public.gsl_admin_update_partner_introduction',
  'no points, credit,',
]) assert.ok(mig.includes(s), s);

// Notification outbox with dedup, admin-only read.
for (const s of [
  'CREATE TABLE IF NOT EXISTS public.partner_notification_outbox',
  'dedup_key text NOT NULL UNIQUE',
  "channel text NOT NULL CHECK (channel IN ('admin_email','email','sms'))",
  'partner_outbox_admin_read',
  'gsl_partner_enqueue_request_event',
]) assert.ok(mig.includes(s), s);
// Internal enqueue helpers are not callable by app roles.
assert.match(mig, /REVOKE ALL ON FUNCTION public\.gsl_partner_enqueue_notification\([^)]*\)\s*\n?\s*FROM PUBLIC, anon, authenticated/);

// Stripe prepay: recorded link/status only, Stripe domains only.
for (const s of [
  'ADD COLUMN IF NOT EXISTS payment_link text',
  'ADD COLUMN IF NOT EXISTS payment_status text',
  'CREATE OR REPLACE FUNCTION public.gsl_admin_record_partner_payment',
  'buy\\.stripe\\.com|checkout\\.stripe\\.com',
  'no live Stripe call',
]) assert.ok(mig.includes(s), s);
assert.doesNotMatch(mig, /sk_(live|test)_/);

// Security fixes.
assert.match(mig, /status <> 'suspended'/); // suspended RLS deny
assert.match(mig, /partner_profile_own_or_admin_read[\s\S]*?status <> 'suspended'/);
assert.match(mig, /Partner signup or invite required/); // intent/invite gate
assert.match(mig, /raw_user_meta_data ->> 'role'/);
assert.match(mig, /Landscaper account cannot also create a partner profile/);
assert.match(mig, /never flipped back to approved/); // suspended not auto-approved
assert.match(mig, /gsl_partner_proof_url_ok/);
assert.match(mig, /greenscapelux\\\.com/);
assert.match(mig, /supabase\\\.co\/storage\/v1\/object/);
assert.match(mig, /Proof URLs must be GreenScape Lux or Supabase Storage HTTPS URLs/);
// No anon policies anywhere in the new migration.
assert.doesNotMatch(mig, /CREATE POLICY[^;]*TO anon/i);
// Partner creation never writes client/landscaper/profile records.
assert.doesNotMatch(mig, /UPDATE public\.(profiles|clients|landscapers)\b/);
assert.doesNotMatch(mig, /INSERT INTO public\.(profiles|clients|landscapers)\b/);

// partner-notify: env secrets only, consent-gated SMS, admin/service auth.
assert.match(notify, /Deno\.env\.get\('RESEND_API_KEY'\)/);
assert.match(notify, /Deno\.env\.get\('SUPABASE_SERVICE_ROLE_KEY'\)/);
assert.match(notify, /https:\/\/api\.resend\.com\/emails/);
assert.match(notify, /functions\/v1\/send-sms/);
assert.match(notify, /request\.sms_consent !== true/);
assert.match(notify, /Admin access required/);
assert.match(notify, /partner_notification_outbox/);
assert.doesNotMatch(notify, /re_[A-Za-z0-9]{10,}/); // no hardcoded Resend key
assert.doesNotMatch(notify, /sk_(live|test)_/);
assert.doesNotMatch(notify, /action_link|password:/);

// Docs cover gaps honestly.
for (const s of ['send-sms', 'unified-email', 'create-payment-intent', 'handle_new_user', 'upload-quote-photos']) {
  assert.ok(docs.includes(s), s);
}
console.log('partner p0 connectors tests passed');
