/**
 * Canonical dashboard metric definitions (Dec 14, 2026).
 * One definition everywhere so admin/client/landscaper numbers agree:
 * - Test jobs (is_test_data=true) never count in business metrics.
 *   They may still appear in operational lists, labelled as test.
 * - Completed (approved) = status 'completed'. Pending review is separate.
 * - Landscaper earnings = payout_amount (net), never client price,
 *   only when payout_status shows the money is earned/owed/paid.
 * - Client paid amount = payment_amount_cents/100, falling back to
 *   total_amount, then price (legacy paid jobs may lack a payments row).
 */
export const isTestJob = (j: any): boolean => j?.is_test_data === true;
export const isRealJob = (j: any): boolean => !isTestJob(j);
export const realJobs = <T,>(jobs: T[] | null | undefined): T[] =>
  (jobs || []).filter((j: any) => isRealJob(j));

export const isApprovedCompleted = (j: any): boolean => j?.status === 'completed';
export const isCompletedOrReview = (j: any): boolean =>
  j?.status === 'completed' || j?.status === 'completed_pending_review';
export const isActiveWork = (j: any): boolean =>
  j?.status === 'active' || j?.status === 'in_progress';

export const EARNED_PAYOUT_STATUSES = [
  'pending', 'ready', 'ready_for_release', 'processing',
  'paid', 'released',
] as const;
export const PAID_PAYOUT_STATUSES = ['paid', 'released'] as const;

export function landscaperEarnings(j: any): number {
  if (!isRealJob(j) || !isApprovedCompleted(j)) return 0;
  if (!EARNED_PAYOUT_STATUSES.includes(j?.payout_status)) return 0;
  return Number(j?.payout_amount) || 0;
}
export function pendingPayout(j: any): number {
  if (PAID_PAYOUT_STATUSES.includes(j?.payout_status)) return 0;
  return landscaperEarnings(j);
}
export const sumBy = (jobs: any[], fn: (j: any) => number): number =>
  jobs.reduce((sum, j) => sum + fn(j), 0);

export function clientPaidAmount(j: any): number {
  if (!isRealJob(j)) return 0;
  if (j?.payment_status !== 'paid' && j?.client_paid !== true) return 0;
  if (Number(j?.payment_amount_cents) > 0) return Number(j.payment_amount_cents) / 100;
  if (Number(j?.total_amount) > 0) return Number(j.total_amount);
  return Number(j?.price) || 0;
}

/** Notification types that belong to one role only (dual-role users). */
export const LANDSCAPER_ONLY_NOTIFICATION_TYPES = new Set([
  'new_job_available', 'job_assigned',
  'payout_success', 'payout_failed', 'payout_processing', 'payout_retry',
]);
export const CLIENT_ONLY_NOTIFICATION_TYPES = new Set([
  'payment_confirmation', 'payment_success', 'quote_response', 'quote_received',
]);
export function notificationVisibleForRole(type: string, role: string | null): boolean {
  if (role === 'client') return !LANDSCAPER_ONLY_NOTIFICATION_TYPES.has(type);
  if (role === 'landscaper') return !CLIENT_ONLY_NOTIFICATION_TYPES.has(type);
  return true;
}
