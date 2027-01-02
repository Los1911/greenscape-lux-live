import { supabase } from './supabase';
import { normalizeReferralCode } from './referralRewards';

/**
 * Client source rules (Carlos, Jan 2, 2027). These rules plug a loophole
 * in the founding import design: an operator may not claim clients as
 * imports after they arrived through another member referral link, may
 * not convert platform sourced work into import work, and may not stack
 * referral rewards on top of the import rate. In Carlos's words, you
 * cannot have both.
 *
 *   1. Frozen import list. A founding operator files the book of business
 *      once, at seating, before first dispatch: name, phone, and service
 *      address per client. The list is timestamped and locked. Only
 *      people on that filed list can ever carry the import rate for that
 *      operator. Later additions are admin only and logged.
 *   2. First touch wins. Source is decided by the system first record, by
 *      timestamp, never by a later claim. Anyone who joins through any
 *      referral link, or arrives by any channel, before appearing on a
 *      filed import list is platform sourced permanently.
 *   3. No double dip. An import signup generates no referral rewards for
 *      anyone, and the importing operator earns no GreenScape Rewards on
 *      imported book clients. Imported clients, once members, can refer
 *      brand new people and earn rewards on those referrals like any
 *      member; those referred people are platform sourced.
 *
 * This module is the pure decision layer. The database layer in
 * supabase/migrations/20270102_operator_import_list.sql mirrors it:
 * client_source_decisions is written once and never rewritten.
 *
 * No rate logic lives here. The 85/15 and 95/5 splits are pricing policy
 * owned elsewhere; this module only decides which source a client is.
 */

export type ClientSource = 'import' | 'platform';

export type ClientSourceDecision = {
  source: ClientSource;
  /** Why, in stable machine readable words. */
  basis:
    | 'filed_list_first_touch'
    | 'referral_first_touch'
    | 'arrival_before_filing'
    | 'no_import_entry'
    | 'already_decided';
  decidedAt: string;
};

function toTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

/**
 * Decide a client source from the first records the system holds.
 *
 * @param importListFiledAt when the operator filed list was locked, or
 *   null when no list was ever filed.
 * @param hasMatchingImportEntry whether this client appears on that list.
 * @param firstArrivalAt the earliest arrival record for the client: a
 *   referral attribution timestamp, or the account creation timestamp,
 *   whichever the system recorded first.
 * @param referralAttributionAt when a referral attribution was recorded
 *   for this client, if one exists. A referral record earlier than the
 *   filing settles the question on its own.
 */
export function classifyClientSource(args: {
  importListFiledAt: string | null;
  hasMatchingImportEntry: boolean;
  firstArrivalAt: string | null;
  referralAttributionAt?: string | null;
  decidedAt?: string;
}): ClientSourceDecision {
  const decidedAt = args.decidedAt || new Date().toISOString();
  const filedAt = toTime(args.importListFiledAt);
  const referralAt = toTime(args.referralAttributionAt);

  // Rule 2, sharpest case: a referral record predates the filing, so the
  // client was platform sourced before the list existed. A later import
  // claim can never move them.
  if (referralAt !== null && (filedAt === null || referralAt < filedAt)) {
    return { source: 'platform', basis: 'referral_first_touch', decidedAt };
  }

  if (!args.hasMatchingImportEntry || filedAt === null) {
    return { source: 'platform', basis: 'no_import_entry', decidedAt };
  }

  const arrivalAt = toTime(args.firstArrivalAt);
  if (arrivalAt !== null && filedAt < arrivalAt) {
    // The name sat on the locked list before the client ever arrived.
    return { source: 'import', basis: 'filed_list_first_touch', decidedAt };
  }

  // The client arrived before the list was filed, whatever channel
  // brought them. Platform sourced, permanently.
  return { source: 'platform', basis: 'arrival_before_filing', decidedAt };
}

/**
 * A decided source never changes. Any later claim, import or referral,
 * returns the original decision untouched.
 */
export function applyLaterClaim(
  existing: ClientSourceDecision,
  _laterClaim: ClientSourceDecision,
): ClientSourceDecision {
  return { ...existing, basis: 'already_decided' };
}

/** What a signup of the given source writes into the rewards system. */
export function planSignupRewardsWrites(source: ClientSource): {
  referralAttribution: boolean;
  referralOffer: boolean;
  firstTimerOffer: boolean;
  ledgerEntries: number;
  operatorReward: boolean;
} {
  if (source === 'import') {
    // Rule 3: an import signup writes nothing into rewards at all.
    return {
      referralAttribution: false,
      referralOffer: false,
      firstTimerOffer: false,
      ledgerEntries: 0,
      operatorReward: false,
    };
  }
  return {
    referralAttribution: true,
    referralOffer: true,
    firstTimerOffer: true,
    ledgerEntries: 0,
    operatorReward: true,
  };
}

/** Whether this signup can earn the referrer a GreenScape Reward. */
export function signupCanEarnReferralReward(source: ClientSource): boolean {
  return source === 'platform';
}

/**
 * An imported client referring a brand new person: the new person is
 * platform sourced and the imported client earns on that referral like
 * any member (rule 3, second half).
 */
export function sourceOfPersonReferredBy(_referrerSource: ClientSource): ClientSource {
  return 'platform';
}

/**
 * Exception path eligibility (Carlos, Jan 2, 2027: "Let's leave a minor
 * backdoor for exceptions.").
 *
 * A founding operator may request an addition to the locked list after
 * filing. The addition takes effect only with admin approval, and every
 * approved addition is logged with who approved it and when. The
 * boundary that keeps the backdoor minor: an exception can only add a
 * person who is not already in the system and not already attributed.
 * If the person has already joined through any channel, first touch has
 * decided their sourcing permanently and no exception can reclassify
 * them. The backdoor reaches people who have not arrived yet, never
 * backward into existing records. The database mirrors this check in
 * gsl_import_exception_blocker, at request time and again at decision
 * time.
 */
export type ImportExceptionBlocker =
  | 'list_not_filed'
  | 'already_on_list'
  | 'request_already_pending'
  | 'already_in_system'
  | 'already_attributed'
  | 'already_decided';

export function importExceptionBlocker(args: {
  listFiled: boolean;
  alreadyOnList: boolean;
  hasPendingRequest: boolean;
  alreadyInSystem: boolean;
  alreadyAttributed: boolean;
  alreadyDecided: boolean;
}): ImportExceptionBlocker | null {
  if (!args.listFiled) return 'list_not_filed';
  if (args.alreadyOnList) return 'already_on_list';
  if (args.hasPendingRequest) return 'request_already_pending';
  if (args.alreadyAttributed) return 'already_attributed';
  if (args.alreadyDecided) return 'already_decided';
  if (args.alreadyInSystem) return 'already_in_system';
  return null;
}

export function importExceptionStatusMessage(status: string): string {
  switch (status) {
    case 'requested':
      return 'Request sent. An addition counts only after the GreenScape Lux team approves it.';
    case 'already_on_list':
      return 'That client is already on your filed list.';
    case 'request_already_pending':
      return 'A request for that client is already waiting for a decision.';
    case 'already_in_system':
    case 'already_attributed':
    case 'already_decided':
      return 'That person has already joined GreenScape Lux, so their sourcing is already settled and cannot change.';
    case 'list_not_filed':
      return 'File your import list first. Requests open after the list is locked.';
    default:
      return 'That request could not be sent. Please try again.';
  }
}

// ---------------------------------------------------------------------------
// Browser capture and claim for import links (?import=CODE)
// ---------------------------------------------------------------------------

export const PENDING_IMPORT_CODE_KEY = 'gsl_pending_import_code';

export function importLinkPath(code: string): string {
  const normalized = normalizeReferralCode(code);
  if (!normalized) return '/portal-login?mode=signup';
  return `/portal-login?mode=signup&import=${encodeURIComponent(normalized)}`;
}

export function capturePendingImportCode(value: string | null | undefined): string | null {
  const code = normalizeReferralCode(value);
  if (!code || typeof window === 'undefined') return null;
  try {
    window.localStorage.setItem(PENDING_IMPORT_CODE_KEY, code);
  } catch {
    // Best effort, like referral capture.
  }
  return code;
}

export function readPendingImportCode(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return normalizeReferralCode(window.localStorage.getItem(PENDING_IMPORT_CODE_KEY));
  } catch {
    return null;
  }
}

export function clearPendingImportCode(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PENDING_IMPORT_CODE_KEY);
  } catch {
    // Ignore storage failures.
  }
}

/**
 * Claims import attribution for the signed in client. The server decides
 * the source by first touch (migration 20270102_operator_import_list.sql)
 * and writes no referral rows at all for an import decision.
 */
export async function claimPendingImportAttribution(
  explicitCode?: string | null,
): Promise<Record<string, unknown> | null> {
  const code = normalizeReferralCode(explicitCode) || readPendingImportCode();
  if (!code) return null;

  const { data, error } = await supabase.rpc('gsl_claim_import_attribution', {
    p_code: code,
  });
  if (error) {
    console.warn('[import] Import claim deferred:', error.message);
    return null;
  }
  const result = (data || {}) as Record<string, unknown>;
  const status = String(result.status || '');
  if (
    ['imported', 'platform_sourced', 'already_decided', 'invalid_code'].includes(status)
  ) {
    clearPendingImportCode();
  }
  return result;
}
