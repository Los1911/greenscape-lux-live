import { supabase } from './supabase';

/**
 * GreenScape Rewards V1 (approved Dec 15, 2026).
 *
 * Phase 1 is tracking and visibility: stable code, signup attribution,
 * qualifying-spend progress, ledger, client Rewards tab, admin overview.
 * Checkout redemption is intentionally not implemented in this phase.
 */
export const REFERRAL_TERMS = {
  referrerPoints: 500,
  referrerCreditCents: 500,
  qualifyingSpendCents: 10000,
  newClientPoints: 300,
  newClientSecondServiceCents: 300,
  redemptionCapPercent: 10,
  creditExpiryMonths: 12,
} as const;

export const PENDING_REFERRAL_CODE_KEY = 'gsl_pending_referral_code';

export type ReferralFriendProgress = {
  first_name: string;
  status: string;
  qualifying_spend_cents: number;
  remaining_cents: number;
  progress_percent: number;
  created_at: string;
  qualified_at: string | null;
  rewarded_at: string | null;
};

export type ReferralLedgerEntry = {
  id: string;
  entry_type: string;
  points_delta: number;
  credit_cents_delta: number;
  expires_at: string | null;
  related_job_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

export type ReferralOffer = {
  id: string;
  offer_type: string;
  amount_cents: number;
  status: string;
  unlocked_at: string | null;
  redeemed_at: string | null;
  expires_at: string | null;
  created_at: string;
};

export type ClientRewardsSummary = {
  referral_code: string;
  referral_link_path: string;
  points_balance: number;
  credit_balance_cents: number;
  next_expiration_at: string | null;
  friends: ReferralFriendProgress[];
  ledger: ReferralLedgerEntry[];
  offers: ReferralOffer[];
  terms: typeof REFERRAL_TERMS;
};

export type AdminReferralOverview = {
  total_referrals: number;
  first_timer_offers: number;
  first_timer_eligible: number;
  pending_referrals: number;
  qualified_referrals: number;
  rewarded_referrals: number;
  rejected_referrals: number;
  conversion_rate_percent: number;
  credits_issued_cents: number;
  credits_redeemed_cents: number;
  credits_expired_cents: number;
  credits_reversed_cents: number;
  outstanding_liability_cents: number;
  points_outstanding: number;
  pending_threshold: Array<{
    referrer_name: string;
    referred_name: string;
    qualifying_spend_cents: number;
    remaining_cents: number;
    created_at: string;
  }>;
  top_referrers: Array<{
    referrer_name: string;
    referrals: number;
    rewarded: number;
    credit_issued_cents: number;
  }>;
  recent_ledger: Array<ReferralLedgerEntry & { user_name: string }>;
  terms: typeof REFERRAL_TERMS;
};

export function normalizeReferralCode(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = value.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (normalized.length < 4 || normalized.length > 32) return null;
  return normalized;
}

export function referralLinkPath(code: string): string {
  return `/portal-login?mode=signup&ref=${encodeURIComponent(code)}`;
}

export function formatCents(cents: number | null | undefined): string {
  return `$${((Number(cents) || 0) / 100).toFixed(2)}`;
}

export function referralProgressPercent(qualifyingSpendCents: number): number {
  const spend = Math.max(0, Number(qualifyingSpendCents) || 0);
  return Math.min(100, Math.round((spend / REFERRAL_TERMS.qualifyingSpendCents) * 100));
}

export function maxRedeemableCents(serviceChargeCents: number, balanceCents: number): number {
  const charge = Math.max(0, Math.floor(Number(serviceChargeCents) || 0));
  const balance = Math.max(0, Math.floor(Number(balanceCents) || 0));
  return Math.min(balance, Math.floor((charge * REFERRAL_TERMS.redemptionCapPercent) / 100));
}

/**
 * Phase 2 pure helpers. These mirror the database rules in
 * 20270102_referral_rewards_phase2.sql one for one: issuance on
 * qualification with a single idempotency key per referred client,
 * lot based availability where expired lots never count, and a
 * redemption plan capped at 10 percent of the job price that never
 * touches the operator payout base.
 */
export function issuanceIdempotencyKey(referredUserId: string): string {
  return `referrer_credit:${referredUserId}`;
}

export function redemptionIdempotencyKey(jobId: string): string {
  return `credit_redeem:${jobId}`;
}

export function isCreditExpired(expiresAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!expiresAt) return false;
  return new Date(expiresAt).getTime() <= now.getTime();
}

export type CreditLotEntry = {
  credit_cents_delta: number;
  expires_at: string | null;
  created_at: string;
};

export function availableCreditCents(entries: CreditLotEntry[], now: Date = new Date()): number {
  const sorted = [...entries].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const totalSpent = sorted
    .filter((e) => e.credit_cents_delta < 0)
    .reduce((sum, e) => sum - e.credit_cents_delta, 0);
  let cumulative = 0;
  let available = 0;
  for (const entry of sorted) {
    if (entry.credit_cents_delta <= 0) continue;
    cumulative += entry.credit_cents_delta;
    if (isCreditExpired(entry.expires_at, now)) continue;
    available += Math.max(0, Math.min(entry.credit_cents_delta, cumulative - totalSpent));
  }
  return available;
}

export type RedemptionPlan = {
  appliedCents: number;
  capCents: number;
  clientDueCents: number;
  payoutBaseCents: number;
  capped: boolean;
};

export function planRedemption(input: {
  jobPriceCents: number;
  availableCents: number;
  requestedCents?: number | null;
  payoutBaseCents: number;
}): RedemptionPlan {
  const price = Math.max(0, Math.floor(Number(input.jobPriceCents) || 0));
  const available = Math.max(0, Math.floor(Number(input.availableCents) || 0));
  const cap = Math.floor((price * REFERRAL_TERMS.redemptionCapPercent) / 100);
  const requested = input.requestedCents == null ? available : Math.max(0, Math.floor(input.requestedCents));
  const applied = Math.max(0, Math.min(requested, available, cap, price));
  return {
    appliedCents: applied,
    capCents: cap,
    clientDueCents: price - applied,
    payoutBaseCents: input.payoutBaseCents,
    capped: requested > cap,
  };
}

export async function redeemReferralCredit(
  jobId: string,
  requestedCents?: number | null,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase.rpc('gsl_redeem_referral_credit', {
    p_job_id: jobId,
    p_requested_cents: requestedCents ?? null,
  });
  if (error) throw error;
  return (data || {}) as Record<string, unknown>;
}

export function capturePendingReferralCode(value: string | null | undefined): string | null {
  const code = normalizeReferralCode(value);
  if (!code || typeof window === 'undefined') return null;
  try {
    window.localStorage.setItem(PENDING_REFERRAL_CODE_KEY, code);
  } catch {
    // Attribution is best-effort in the browser; auth metadata is the backup.
  }
  return code;
}

export function readPendingReferralCode(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return normalizeReferralCode(window.localStorage.getItem(PENDING_REFERRAL_CODE_KEY));
  } catch {
    return null;
  }
}

export function clearPendingReferralCode(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PENDING_REFERRAL_CODE_KEY);
  } catch {
    // Ignore storage failures.
  }
}

export async function claimPendingReferralAttribution(
  explicitCode?: string | null,
): Promise<Record<string, unknown> | null> {
  const code = normalizeReferralCode(explicitCode) || readPendingReferralCode();
  if (!code) return null;

  const { data, error } = await supabase.rpc('gsl_claim_referral_attribution', {
    p_code: code,
  });

  if (error) {
    // Do not block login/signup if the migration has not been deployed yet.
    console.warn('[referral] Attribution claim deferred:', error.message);
    return null;
  }

  const result = (data || {}) as Record<string, unknown>;
  const status = String(result.status || '');
  if (
    ['attributed', 'already_attributed', 'self_referral_blocked', 'existing_client_blocked', 'invalid_code'].includes(status)
  ) {
    clearPendingReferralCode();
  }
  return result;
}

/**
 * Saves the one-time 300 point new client offer for a genuinely new
 * client, with or without a referral code. Idempotent server-side;
 * existing clients with a completed paid service are blocked there.
 */
export async function claimFirstTimerOffer(): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase.rpc('gsl_claim_first_timer_offer');
  if (error) {
    // Do not block login/signup if the migration has not been deployed yet.
    console.warn('[rewards] First-timer claim deferred:', error.message);
    return null;
  }
  return (data || {}) as Record<string, unknown>;
}

export async function loadClientRewards(): Promise<ClientRewardsSummary> {
  const { data, error } = await supabase.rpc('gsl_my_referral_rewards');
  if (error) throw error;
  return data as ClientRewardsSummary;
}

export async function loadAdminReferralOverview(): Promise<AdminReferralOverview> {
  const { data, error } = await supabase.rpc('gsl_admin_referral_overview');
  if (error) throw error;
  return data as AdminReferralOverview;
}
