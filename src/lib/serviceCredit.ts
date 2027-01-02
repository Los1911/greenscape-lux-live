/**
 * Pure mirror of the Jan 4, 2027 tail fix migration rules for the
 * admin percentage service credit (queue item 16, approved by Carlos
 * Matthews on Dec 31, 2026). SQL is the authority
 * (gsl_service_credit_amounts and gsl_set_job_service_credit in
 * 20270104_tail_fixes.sql). These helpers mirror it one for one for
 * tests and for client side rendering.
 *
 * The credit lives and dies on one job. There is no stored balance,
 * no wallet, and no carry forward anywhere in this module.
 */

export interface ServiceCreditAmounts {
  percent: number;
  fullPriceCents: number;
  creditCents: number;
  clientDueCents: number;
}

export interface ServiceCreditLine {
  label: string;
  cents: number;
  kind: 'full' | 'credit' | 'due';
}

export function normalizeCreditPercent(percent: number | null | undefined): number {
  if (percent == null || !Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, Math.floor(percent)));
}

/**
 * The math in one place, mirroring gsl_service_credit_amounts: the
 * credit rounds to the nearest cent on the FULL priced amount, and
 * the client due is the remainder, so credit plus due always equals
 * the full price.
 */
export function computeServiceCredit(
  fullPriceCents: number,
  percent: number | null | undefined,
): ServiceCreditAmounts {
  const full = Math.max(0, Math.floor(fullPriceCents || 0));
  const pct = normalizeCreditPercent(percent);
  const creditCents = Math.round((full * pct) / 100);
  return {
    percent: pct,
    fullPriceCents: full,
    creditCents,
    clientDueCents: full - creditCents,
  };
}

/**
 * The operator payout is always computed on the FULL priced amount,
 * so the platform absorbs the credit and the operator never pays for
 * a service mistake. The default operator share is 85 percent, the
 * standard platform split; a stamped payout ratio wins when present.
 */
export function payoutOnFullPriceCents(
  fullPriceCents: number,
  payoutRatio: number | null | undefined,
): number {
  const full = Math.max(0, Math.floor(fullPriceCents || 0));
  const ratio = payoutRatio != null && payoutRatio > 0 ? payoutRatio : 0.85;
  return Math.min(full, Math.round(full * ratio));
}

/**
 * The three client visible lines, returned only when a percentage is
 * set. Zero or unset returns null, and every surface then renders
 * exactly as it did before this feature existed.
 */
export function serviceCreditLines(input: {
  fullPriceCents: number;
  percent: number | null | undefined;
}): ServiceCreditLine[] | null {
  const pct = normalizeCreditPercent(input.percent);
  if (pct <= 0) return null;
  const amounts = computeServiceCredit(input.fullPriceCents, pct);
  return [
    { label: 'Price', cents: amounts.fullPriceCents, kind: 'full' },
    {
      label: `Service credit, ${pct} percent off`,
      cents: amounts.creditCents,
      kind: 'credit',
    },
    { label: 'Amount you pay', cents: amounts.clientDueCents, kind: 'due' },
  ];
}

/** What the client actually pays, in cents, credit applied. */
export function clientDueCents(
  fullPriceCents: number,
  percent: number | null | undefined,
): number {
  return computeServiceCredit(fullPriceCents, percent).clientDueCents;
}
