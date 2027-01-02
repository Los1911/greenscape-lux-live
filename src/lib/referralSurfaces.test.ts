import { describe, expect, it } from 'vitest';
import type { ClientRewardsSummary } from './referralRewards';
import { REFERRAL_TERMS } from './referralRewards';
import {
  REFERRAL_CARD_COLLAPSED_KEY,
  REFERRAL_COMPLETION_PROMPT_KEY,
  buildShareableReferralLink,
  hasSeenCompletionReferralPrompt,
  isReferralCardCollapsed,
  markCompletionReferralPromptSeen,
  setReferralCardCollapsed,
  shapeReferralCardData,
  shouldShowCompletionReferralPrompt,
} from './referralSurfaces';

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

const summary: ClientRewardsSummary = {
  referral_code: 'GSL-AB12CD34',
  referral_link_path: '/portal-login?mode=signup&ref=GSL-AB12CD34',
  points_balance: 500,
  credit_balance_cents: 500,
  next_expiration_at: null,
  friends: [
    {
      first_name: 'Ana',
      status: 'rewarded',
      qualifying_spend_cents: 12000,
      remaining_cents: 0,
      progress_percent: 100,
      created_at: '2026-12-20T00:00:00Z',
      qualified_at: null,
      rewarded_at: null,
    },
    {
      first_name: 'Ben',
      status: 'pending',
      qualifying_spend_cents: 2500,
      remaining_cents: 7500,
      progress_percent: 25,
      created_at: '2026-12-21T00:00:00Z',
      qualified_at: null,
      rewarded_at: null,
    },
  ],
  ledger: [],
  offers: [],
  terms: REFERRAL_TERMS,
};

describe('referralSurfaces card shaping', () => {
  it('builds a full shareable link from the member code', () => {
    expect(buildShareableReferralLink('gsl-ab12cd34', 'https://greenscapelux.com')).toBe(
      'https://greenscapelux.com/portal-login?mode=signup&ref=GSL-AB12CD34',
    );
    expect(buildShareableReferralLink('!!', 'https://greenscapelux.com')).toBe('');
  });

  it('shapes code, credits earned as its own line, and friend counts', () => {
    const card = shapeReferralCardData(summary, 'https://greenscapelux.com');
    expect(card.code).toBe('GSL-AB12CD34');
    expect(card.shareLink).toBe(
      'https://greenscapelux.com/portal-login?mode=signup&ref=GSL-AB12CD34',
    );
    expect(card.creditEarnedLine).toBe('$5.00 in service credit earned');
    expect(card.pointsLine).toBe('500 points earned');
    expect(card.friendsStarted).toBe(2);
    expect(card.friendsRewarded).toBe(1);
  });

  it('states the approved terms in plain words with no hyphenated compounds', () => {
    const card = shapeReferralCardData(summary, 'https://greenscapelux.com');
    expect(card.earnLine).toContain('500 points');
    expect(card.earnLine).toContain('$5.00');
    expect(card.earnLine).toContain('$100.00');
    expect(card.neighborLine).toContain('$3.00');
    expect(card.neighborLine).toContain('second service');
    expect(card.expiryLine).toContain('12 months');
    for (const line of [card.earnLine, card.neighborLine, card.expiryLine]) {
      expect(line).not.toMatch(/[A-Za-z]-[A-Za-z]/);
      expect(line).not.toContain('—');
    }
  });
});

describe('referralSurfaces completion prompt once only behavior', () => {
  it('shows only for a completed job with proof photos and an unseen flag', () => {
    expect(
      shouldShowCompletionReferralPrompt({ jobStatus: 'completed', hasPhotos: true, seen: false }),
    ).toBe(true);
    expect(
      shouldShowCompletionReferralPrompt({ jobStatus: 'completed', hasPhotos: false, seen: false }),
    ).toBe(false);
    expect(
      shouldShowCompletionReferralPrompt({ jobStatus: 'paid', hasPhotos: true, seen: false }),
    ).toBe(false);
    expect(
      shouldShowCompletionReferralPrompt({ jobStatus: 'completed', hasPhotos: true, seen: true }),
    ).toBe(false);
    expect(
      shouldShowCompletionReferralPrompt({ jobStatus: null, hasPhotos: true, seen: false }),
    ).toBe(false);
  });

  it('uses one global flag, so marking seen hides it for every later job', () => {
    const storage = fakeStorage();
    expect(hasSeenCompletionReferralPrompt(storage)).toBe(false);
    markCompletionReferralPromptSeen(storage);
    expect(storage.getItem(REFERRAL_COMPLETION_PROMPT_KEY)).toBe('1');
    expect(hasSeenCompletionReferralPrompt(storage)).toBe(true);
    expect(
      shouldShowCompletionReferralPrompt({
        jobStatus: 'completed',
        hasPhotos: true,
        seen: hasSeenCompletionReferralPrompt(storage),
      }),
    ).toBe(false);
  });
});

describe('referralSurfaces referral card collapse flag', () => {
  it('defaults to open when no choice is stored', () => {
    const storage = fakeStorage();
    expect(isReferralCardCollapsed(storage)).toBe(false);
  });

  it('remembers a collapsed choice and a reopened choice', () => {
    const storage = fakeStorage();
    setReferralCardCollapsed(true, storage);
    expect(storage.getItem(REFERRAL_CARD_COLLAPSED_KEY)).toBe('1');
    expect(isReferralCardCollapsed(storage)).toBe(true);
    setReferralCardCollapsed(false, storage);
    expect(storage.getItem(REFERRAL_CARD_COLLAPSED_KEY)).toBe('0');
    expect(isReferralCardCollapsed(storage)).toBe(false);
  });
});
