import { describe, expect, it } from 'vitest';
import {
  applyLaterClaim,
  classifyClientSource,
  importExceptionBlocker,
  importExceptionStatusMessage,
  importLinkPath,
  planSignupRewardsWrites,
  signupCanEarnReferralReward,
  sourceOfPersonReferredBy,
} from './clientSource';

const FILED = '2027-01-02T10:00:00Z';
const BEFORE_FILING = '2026-12-28T10:00:00Z';
const AFTER_FILING = '2027-01-05T10:00:00Z';

describe('clientSource first touch wins (Carlos, Jan 2, 2027 rule 2)', () => {
  it('classifies a client on a list filed before they arrived as an import', () => {
    const decision = classifyClientSource({
      importListFiledAt: FILED,
      hasMatchingImportEntry: true,
      firstArrivalAt: AFTER_FILING,
      decidedAt: AFTER_FILING,
    });
    expect(decision.source).toBe('import');
    expect(decision.basis).toBe('filed_list_first_touch');
  });

  it('keeps a referral sourced signup platform even when a list is filed later', () => {
    const decision = classifyClientSource({
      importListFiledAt: FILED,
      hasMatchingImportEntry: true,
      firstArrivalAt: BEFORE_FILING,
      referralAttributionAt: BEFORE_FILING,
      decidedAt: AFTER_FILING,
    });
    expect(decision.source).toBe('platform');
    expect(decision.basis).toBe('referral_first_touch');
  });

  it('keeps any arrival before filing platform, whatever channel brought them', () => {
    const decision = classifyClientSource({
      importListFiledAt: FILED,
      hasMatchingImportEntry: true,
      firstArrivalAt: BEFORE_FILING,
      decidedAt: AFTER_FILING,
    });
    expect(decision.source).toBe('platform');
    expect(decision.basis).toBe('arrival_before_filing');
  });

  it('never reclassifies a decided platform client as an import on a later claim', () => {
    const original = classifyClientSource({
      importListFiledAt: FILED,
      hasMatchingImportEntry: true,
      firstArrivalAt: BEFORE_FILING,
      referralAttributionAt: BEFORE_FILING,
      decidedAt: BEFORE_FILING,
    });
    const laterImportClaim = classifyClientSource({
      importListFiledAt: FILED,
      hasMatchingImportEntry: true,
      firstArrivalAt: AFTER_FILING,
      decidedAt: AFTER_FILING,
    });
    expect(laterImportClaim.source).toBe('import');
    const settled = applyLaterClaim(original, laterImportClaim);
    expect(settled.source).toBe('platform');
    expect(settled.basis).toBe('already_decided');
    expect(settled.decidedAt).toBe(original.decidedAt);
  });

  it('treats a client with no filed entry as platform sourced', () => {
    const decision = classifyClientSource({
      importListFiledAt: FILED,
      hasMatchingImportEntry: false,
      firstArrivalAt: AFTER_FILING,
    });
    expect(decision.source).toBe('platform');
    expect(decision.basis).toBe('no_import_entry');
  });
});

describe('clientSource no double dip (Carlos, Jan 2, 2027 rule 3)', () => {
  it('writes no referral reward of any kind for an import signup', () => {
    const writes = planSignupRewardsWrites('import');
    expect(writes).toEqual({
      referralAttribution: false,
      referralOffer: false,
      firstTimerOffer: false,
      ledgerEntries: 0,
      operatorReward: false,
    });
    expect(signupCanEarnReferralReward('import')).toBe(false);
  });

  it('keeps the ordinary Phase 1 writes for a platform signup', () => {
    const writes = planSignupRewardsWrites('platform');
    expect(writes.referralAttribution).toBe(true);
    expect(writes.referralOffer).toBe(true);
    expect(writes.firstTimerOffer).toBe(true);
    expect(signupCanEarnReferralReward('platform')).toBe(true);
  });

  it('makes people referred by an imported client platform sourced', () => {
    expect(sourceOfPersonReferredBy('import')).toBe('platform');
    expect(sourceOfPersonReferredBy('platform')).toBe('platform');
  });
});

describe('clientSource exception path (Carlos, Jan 2, 2027)', () => {
  const base = {
    listFiled: true,
    alreadyOnList: false,
    hasPendingRequest: false,
    alreadyInSystem: false,
    alreadyAttributed: false,
    alreadyDecided: false,
  };

  it('allows a request for a person who has not arrived yet', () => {
    expect(importExceptionBlocker(base)).toBeNull();
  });

  it('blocks anyone already in the system, attributed, or decided', () => {
    expect(importExceptionBlocker({ ...base, alreadyInSystem: true })).toBe('already_in_system');
    expect(importExceptionBlocker({ ...base, alreadyAttributed: true })).toBe('already_attributed');
    expect(importExceptionBlocker({ ...base, alreadyDecided: true })).toBe('already_decided');
    expect(
      importExceptionBlocker({ ...base, alreadyAttributed: true, alreadyInSystem: true }),
    ).toBe('already_attributed');
  });

  it('blocks duplicates and requests before filing', () => {
    expect(importExceptionBlocker({ ...base, alreadyOnList: true })).toBe('already_on_list');
    expect(importExceptionBlocker({ ...base, hasPendingRequest: true })).toBe(
      'request_already_pending',
    );
    expect(importExceptionBlocker({ ...base, listFiled: false })).toBe('list_not_filed');
  });

  it('tells the operator in plain words that a joined person is settled', () => {
    expect(importExceptionStatusMessage('already_attributed')).toContain('already settled');
    expect(importExceptionStatusMessage('requested')).toContain('only after');
  });
});

describe('clientSource import link', () => {
  it('builds an import path that is distinct from the referral path', () => {
    expect(importLinkPath('gsl-xy99')).toBe('/portal-login?mode=signup&import=GSL-XY99');
    expect(importLinkPath('gsl-xy99')).not.toContain('ref=');
  });
});
