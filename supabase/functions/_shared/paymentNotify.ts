// ═══════════════════════════════════════════════════════════════════════
// PAYMENT WEBHOOK NOTIFICATIONS — decision planner (Dec 26, 2026).
//
// Pure decision logic for the stripe-webhook payment emails. Given the
// facts the webhook resolved (event kind, recipient, job facts), decide
// whether a client email goes out and under what subject. Kept pure and
// shared so the rules are unit-tested (src/lib/paymentNotify.test.ts)
// and the webhook stays a thin resolve-claim-send shell.
//
// Why this exists: the Dec 26, 2026 silent-failure audit found the
// deployed stripe-webhook flipped payment state in the database and
// notified NOBODY — a client whose payment succeeded got no
// confirmation, and a client whose payment failed got no warning
// (send-payment-followup only fired if the client happened to open
// My Jobs). These are the "system knows, the human doesn't" failures.
//
// Rules:
//  1. Test jobs never email (codebase convention, shared with
//     reminder-engine and job-message-notify: is_test_data === true or
//     customer_name starting with TEST) — reason 'test_job'.
//  2. No resolvable recipient email → no send — reason 'no_recipient'.
//  3. Idempotency keys (the webhook claims a row in
//     webhook_notification_log BEFORE sending; a redelivered event
//     hits the unique (kind, dedup_key) row and skips):
//       - payment_received: keyed by the Stripe payment intent id, so
//         checkout.session.completed AND payment_intent.succeeded for
//         the same payment can never double-email. Falls back to the
//         checkout session id, then the job id.
//       - payment_failed: keyed by the Stripe event id, so an exact
//         redelivery of the same failure event never double-emails
//         (a genuinely new failed attempt is a new event and may
//         email again — send-payment-followup's own 30-minute window
//         dedup applies on top of that path).
// ═══════════════════════════════════════════════════════════════════════

export type PaymentNotifyKind = "payment_received" | "payment_failed";

export interface PaymentNotifyInput {
  kind: PaymentNotifyKind;
  recipientEmail: string | null;
  isTestJob: boolean;
}

export type PaymentNotifyReason = "ok" | "test_job" | "no_recipient";

export interface PaymentNotifyPlan {
  send: boolean;
  reason: PaymentNotifyReason;
}

export function planPaymentNotification(input: PaymentNotifyInput): PaymentNotifyPlan {
  if (input.isTestJob) return { send: false, reason: "test_job" };
  if (!input.recipientEmail) return { send: false, reason: "no_recipient" };
  return { send: true, reason: "ok" };
}

export function paymentEmailSubject(kind: PaymentNotifyKind, jobRef: string): string {
  return kind === "payment_received"
    ? `Payment received — GreenScape Lux job ${jobRef}`
    : `Payment failed — action needed for job ${jobRef}`;
}

/** Format a Stripe amount (integer cents) for display. Null-safe. */
export function formatCents(amountCents: number | null | undefined): string | null {
  if (amountCents === null || amountCents === undefined || !Number.isFinite(amountCents)) return null;
  return `$${(amountCents / 100).toFixed(2)}`;
}

/** Format a dollar amount (payments.amount / jobs.price are dollars). Null-safe. */
export function formatDollars(amount: number | null | undefined): string | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return null;
  return `$${Number(amount).toFixed(2)}`;
}

export interface PaymentEventIds {
  eventId?: string | null;
  paymentIntentId?: string | null;
  sessionId?: string | null;
  jobId?: string | null;
}

/** Idempotency key per the rules in the header. Never empty. */
export function dedupKeyForPaymentEvent(kind: PaymentNotifyKind, ids: PaymentEventIds): string {
  if (kind === "payment_failed") {
    if (ids.eventId) return `event:${ids.eventId}`;
    if (ids.paymentIntentId) return `pi:${ids.paymentIntentId}`;
    return `job:${ids.jobId || "unknown"}`;
  }
  // payment_received
  if (ids.paymentIntentId) return `pi:${ids.paymentIntentId}`;
  if (ids.sessionId) return `session:${ids.sessionId}`;
  return `job:${ids.jobId || "unknown"}`;
}
