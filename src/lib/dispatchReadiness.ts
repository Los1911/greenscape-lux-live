export const CURRENT_VENDOR_AGREEMENT_VERSION = '2026-12-15-v1';

// Brad-only payout override (Dec 26, 2026): keep in sync with
// PAYOUT_OVERRIDE_ELIGIBLE_EMAIL in src/lib/onboardingChecklist.ts and with
// public.gsl_dispatch_blockers. A DB CHECK constraint pins the flag to
// Brad's record; this email check is the fail-safe second gate.
export const PAYOUT_OVERRIDE_ELIGIBLE_EMAIL = 'begreenlawnmaintenance@gmail.com';

export type DispatchCandidate = {
  approved?: boolean | null;
  agreement_accepted?: boolean | null;
  /** landscapers.terms_accepted_at. Queued item 10 (Jan 1, 2027): the gate
   *  accepts this timestamp OR a vendor_terms_acceptances row, exactly like
   *  the onboarding checklist. Either one satisfies the agreement item. */
  terms_accepted_at?: string | null;
  stripe_payouts_enabled?: boolean | null;
  connect_payouts_enabled?: boolean | null;
  /** landscapers.email of the candidate record (override identity check). */
  record_email?: string | null;
  payout_override?: boolean | null;
  payout_override_expires_at?: string | null;
  insurance_file?: string | null;
  insurance_verified?: boolean | null;
  insurance_expiration?: string | null;
  insurance_expiry_date?: string | null;
  license_file?: string | null;
  license_number?: string | null;
  license_expiration?: string | null;
  trades?: string[] | null;
  service_areas?: string[] | null;
  service_zip_codes?: string | null;
  weekly_capacity?: number | null;
  available?: boolean | null;
  specialties?: string[] | null;
  job_zip?: string | null;
  job_service?: string | null;
  open_jobs?: number | null;
};

const REGULATED_TRADES = new Set(['tree_care','tree','irrigation','hardscape','hardscaping','sod','commercial_hoa']);
const notExpired = (d?: string | null) => !d || new Date(d).getTime() >= Date.now();

export function dispatchBlockers(c: DispatchCandidate): string[] {
  const b: string[] = [];
  if (!c.approved) b.push('not approved');
  if (!(c.agreement_accepted || c.terms_accepted_at)) b.push('vendor agreement missing');
  // Stripe blocker is the ONLY one the payout override waives, and only for
  // Brad's record while the override is unexpired. Capacity etc. still apply.
  const overrideActive =
    String(c.record_email || '').trim().toLowerCase() === PAYOUT_OVERRIDE_ELIGIBLE_EMAIL &&
    c.payout_override === true &&
    !!c.payout_override_expires_at &&
    new Date(c.payout_override_expires_at).getTime() > Date.now();
  if (!(c.stripe_payouts_enabled || c.connect_payouts_enabled) && !overrideActive) b.push('Stripe payouts not ready');
  if (!((c.insurance_file || c.insurance_verified) && notExpired(c.insurance_expiration || c.insurance_expiry_date))) b.push('insurance not on file');
  const regulated = (c.trades || []).some((t) => REGULATED_TRADES.has(String(t).toLowerCase()));
  if (regulated && !((c.license_file || c.license_number) && notExpired(c.license_expiration))) b.push('license not on file');
  if (!((c.service_areas || []).length || (c.service_zip_codes || '').trim())) b.push('areas missing');
  if (!(Number(c.weekly_capacity || 0) > 0)) b.push('capacity missing');
  if (c.available === false) b.push('unavailable');
  if (c.weekly_capacity && Number(c.open_jobs || 0) >= c.weekly_capacity) b.push('weekly capacity full');
  if (c.job_zip && (c.service_zip_codes || '').trim() && !(c.service_zip_codes || '').includes(c.job_zip) && !(c.service_areas || []).some((a) => String(a).includes(c.job_zip!))) b.push('job area not covered');
  if (c.job_service) {
    const svc = c.job_service.toLowerCase();
    const skills = [...(c.trades || []), ...(c.specialties || [])].map((t) => String(t).toLowerCase());
    const keyword = ['mulch','hedge','leaf','pressure','tree','irrigation','sod','gutter','junk','trash'].find((k) => svc.includes(k));
    if (keyword && skills.length && !skills.some((t) => t.includes(keyword))) b.push('service fit not confirmed');
  }
  return b;
}
export const isDispatchReady = (c: DispatchCandidate) => dispatchBlockers(c).length === 0;

export type GrowthJob = {
  status?: string | null; payment_status?: string | null; is_test_data?: boolean | null;
  client_user_id?: string | null; user_id?: string | null; client_email?: string | null;
  customer_name?: string | null; refund_id?: string | null;
};
export function verifiedPayingClientCount(jobs: GrowthJob[]): number {
  const done = new Set(['completed','approved']);
  return new Set(jobs.filter((j) =>
    j.payment_status === 'paid' && j.is_test_data !== true && done.has((j.status || '').toLowerCase())
    && !j.refund_id && !/^TEST\b/i.test(j.customer_name || '')
  ).map((j) => j.client_user_id || j.user_id || (j.client_email || '').toLowerCase()).filter(Boolean)).size;
}
