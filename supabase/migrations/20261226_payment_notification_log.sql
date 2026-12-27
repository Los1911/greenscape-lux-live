-- ── Payment notification idempotency log (Dec 26, 2026) ─────────────
--
-- Backs the stripe-webhook payment emails added the same day
-- (silent-failure audit fix #1/#2: payment success and payment failure
-- notified NOBODY — the webhook only flipped database state).
--
-- The webhook claims a row here BEFORE sending (unique
-- (kind, dedup_key)); a redelivered Stripe event hits the unique
-- constraint and skips, so a client can never be double-emailed for
-- the same payment. Keys (see _shared/paymentNotify.ts):
--   payment_received → 'pi:<payment_intent_id>' (falls back to
--                      'session:<id>', then 'job:<id>')
--   payment_failed   → 'event:<stripe_event_id>'
-- Test-mode sends use 'test:…' keys so they never block a real send.
-- A failed send deletes its claim row so a redelivery can retry.
--
-- Service-role only: RLS is enabled with no policies; the webhook
-- writes with the service role key, which bypasses RLS.

CREATE TABLE IF NOT EXISTS public.webhook_notification_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  dedup_key text NOT NULL,
  job_id uuid,
  event_id text,
  intended_recipient text,
  sent_to text,
  resend_id text,
  status text NOT NULL DEFAULT 'claimed',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, dedup_key)
);

ALTER TABLE public.webhook_notification_log ENABLE ROW LEVEL SECURITY;
