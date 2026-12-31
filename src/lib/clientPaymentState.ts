/**
 * Client-facing payment display state — STATUS-FIRST derivation.
 *
 * Canonical rule (see src/constants/jobStatus.ts): job.status is the single
 * source of truth for client display. A terminal status therefore wins over
 * the payment lifecycle column:
 *
 * - A CANCELLED job presents as cancelled, never as "Payment Processing",
 *   even when payment_status is still 'pending' (a checkout was started and
 *   the job was cancelled before the webhook settled it). Before this helper
 *   existed, JobDetailsModal checked payment_status first, so a cancelled
 *   job with payment_status='pending' rendered a "Payment Processing" badge
 *   next to its own "Cancelled" timeline.
 * - An approved quote linked to a cancelled job is not payable, and a quote
 *   whose job is already paid must not invite a second payment. Before this
 *   helper existed, ApprovedQuotesSection listed every quotes.status =
 *   'approved' row without ever looking at the linked job, so a quote stayed
 *   in "Quotes Ready for Payment" indefinitely after its job was cancelled,
 *   presenting the client with a payment stuck in limbo and no way to clear
 *   it or rebook.
 */

export type ClientPaymentDisplayState =
  | 'paid'
  | 'processing'
  | 'awaiting_decision'
  | 'cancelled'
  | 'not_yet_priced';

export interface JobPaymentFields {
  status?: string | null;
  payment_status?: string | null;
  client_paid?: boolean | null;
}

/**
 * Derives the payment badge a client should see for a job.
 * Cancelled is checked FIRST: it is terminal and overrides payment_status.
 * The 'paid' override for live jobs is preserved (a job can still show
 * status 'priced' briefly after payment, before the webhook moves it).
 */
export function clientPaymentDisplayState(job: JobPaymentFields): ClientPaymentDisplayState {
  if (job.status === 'cancelled') {
    return 'cancelled';
  }
  if (job.payment_status === 'paid') {
    return 'paid';
  }
  if (job.payment_status === 'pending') {
    return 'processing';
  }

  switch (job.status) {
    case 'priced':
    case 'quoted':
      return 'awaiting_decision';
    case 'scheduled':
    case 'assigned':
    case 'active':
    case 'completed_pending_review':
    case 'pending_review':
    case 'completed':
      return 'paid';
    default:
      return 'not_yet_priced';
  }
}

/**
 * Whether an approved quote should still be offered to the client for
 * payment, given the state of its linked job.
 *
 * Returns true when the job is unknown (missing row or lookup failed): a
 * lookup problem must never hide a legitimately payable quote.
 */
export function isQuoteStillPayable(job: JobPaymentFields | null | undefined): boolean {
  if (!job) return true;
  if (job.status === 'cancelled') return false;
  if (job.payment_status === 'paid' || job.client_paid === true) return false;
  return true;
}
