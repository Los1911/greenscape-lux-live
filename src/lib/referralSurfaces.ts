import {
  REFERRAL_TERMS,
  formatCents,
  normalizeReferralCode,
  referralLinkPath,
  type ClientRewardsSummary,
} from './referralRewards';

/**
 * Referral surfaces (Carlos, Jan 1, 2027 spec; confirmed Jan 2, 2027).
 *
 * Three surfaces sit on top of GreenScape Rewards V1 Phase 1:
 *   1. A compact referral card on the client dashboard.
 *   2. One referral prompt at job completion, shown with the proof photos.
 *   3. Invite tools on the operator dashboard.
 *
 * This module holds the pure shaping and link logic for those surfaces so
 * the components stay thin and the behavior is testable. No new economics
 * live here: every figure comes from REFERRAL_TERMS and the Phase 1
 * summary returned by gsl_my_referral_rewards.
 *
 * Copy rule for user facing strings in this feature: no hyphenated
 * compound words and no em dashes. Rephrase instead.
 */

export function defaultOrigin(): string {
  return typeof window !== 'undefined'
    ? window.location.origin
    : 'https://greenscapelux.com';
}

/** Full shareable link for a member referral code, for use outside the app. */
export function buildShareableReferralLink(code: string, origin?: string): string {
  const normalized = normalizeReferralCode(code);
  if (!normalized) return '';
  return `${origin || defaultOrigin()}${referralLinkPath(normalized)}`;
}

export type ReferralCardData = {
  code: string;
  linkPath: string;
  shareLink: string;
  pointsBalance: number;
  creditBalanceCents: number;
  /** Credits earned, shaped as its own line for the card. */
  creditEarnedLine: string;
  pointsLine: string;
  friendsStarted: number;
  friendsRewarded: number;
  /** Plain words for what the member earns. */
  earnLine: string;
  /** Plain words for what the neighbor gets. */
  neighborLine: string;
  expiryLine: string;
};

export function shapeReferralCardData(
  summary: ClientRewardsSummary,
  origin?: string,
): ReferralCardData {
  const friends = summary.friends || [];
  return {
    code: summary.referral_code,
    linkPath: summary.referral_link_path || referralLinkPath(summary.referral_code),
    shareLink: buildShareableReferralLink(summary.referral_code, origin),
    pointsBalance: summary.points_balance || 0,
    creditBalanceCents: summary.credit_balance_cents || 0,
    creditEarnedLine: `${formatCents(summary.credit_balance_cents)} in service credit earned`,
    pointsLine: `${summary.points_balance || 0} points earned`,
    friendsStarted: friends.length,
    friendsRewarded: friends.filter((friend) => friend.status === 'rewarded').length,
    earnLine:
      `You earn ${REFERRAL_TERMS.referrerPoints} points, worth ` +
      `${formatCents(REFERRAL_TERMS.referrerCreditCents)} in service credit, after a ` +
      `neighbor you referred reaches ${formatCents(REFERRAL_TERMS.qualifyingSpendCents)} ` +
      `in completed and paid service charges.`,
    neighborLine:
      `Your neighbor gets ${formatCents(REFERRAL_TERMS.newClientSecondServiceCents)} ` +
      `toward their second service after their first service is paid.`,
    expiryLine: `Credit expires ${REFERRAL_TERMS.creditExpiryMonths} months after it is issued.`,
  };
}

/**
 * Job completion referral prompt: once only persistence.
 *
 * The codebase pattern for one time prompts is a local storage flag (see
 * ReviewReferralPrompt, which stores one flag per job). This prompt is
 * stricter by design: one flag per member, not per job, so it can appear
 * at most once and never nags across later jobs. Dismissing it and acting
 * on it both set the same flag.
 */
export const REFERRAL_COMPLETION_PROMPT_KEY = 'gsl-referral-completion-prompt-seen';

type FlagStorage = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): FlagStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function hasSeenCompletionReferralPrompt(storage?: FlagStorage | null): boolean {
  const store = storage ?? browserStorage();
  if (!store) return false;
  try {
    return store.getItem(REFERRAL_COMPLETION_PROMPT_KEY) === '1';
  } catch {
    return false;
  }
}

export function markCompletionReferralPromptSeen(storage?: FlagStorage | null): void {
  const store = storage ?? browserStorage();
  if (!store) return;
  try {
    store.setItem(REFERRAL_COMPLETION_PROMPT_KEY, '1');
  } catch {
    // Storage can fail in private browsing; the prompt then simply
    // behaves like component state for this session.
  }
}

/**
 * Referral card collapse: per member local storage flag, following the
 * same pattern as the completion prompt flag above. The card starts open.
 * Only a stored collapsed choice closes it on a later visit.
 */
export const REFERRAL_CARD_COLLAPSED_KEY = 'gsl-referral-card-collapsed';

export function isReferralCardCollapsed(storage?: FlagStorage | null): boolean {
  const store = storage ?? browserStorage();
  if (!store) return false;
  try {
    return store.getItem(REFERRAL_CARD_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setReferralCardCollapsed(
  collapsed: boolean,
  storage?: FlagStorage | null,
): void {
  const store = storage ?? browserStorage();
  if (!store) return;
  try {
    store.setItem(REFERRAL_CARD_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // Storage can fail in private browsing; the choice then lasts only
    // for this session through component state.
  }
}

export function shouldShowCompletionReferralPrompt(args: {
  jobStatus: string | null | undefined;
  hasPhotos: boolean;
  seen: boolean;
}): boolean {
  if (args.seen) return false;
  if (!args.hasPhotos) return false;
  return (args.jobStatus || '').toLowerCase() === 'completed';
}
