import { describe, it, expect } from 'vitest';
import {
  JOB_OFFER_STATUSES,
  isJobOfferStatus,
  isOpenOffer,
  canBeOffered,
  declinedBy,
  isDispatchBlockerRefusal,
  type JobOffer,
} from './jobOffers';

const row = (
  landscaper_id: string,
  status: JobOffer['status'],
  responded_at: string | null = null,
): Pick<JobOffer, 'landscaper_id' | 'status' | 'responded_at'> => ({
  landscaper_id,
  status,
  responded_at,
});

describe('jobOffers', () => {
  it('status vocabulary matches the job_assignments CHECK after the offer migration', () => {
    expect(JOB_OFFER_STATUSES).toEqual([
      'offered',
      'assigned',
      'accepted',
      'declined',
      'completed',
    ]);
    expect(isJobOfferStatus('offered')).toBe(true);
    expect(isJobOfferStatus('declined')).toBe(true);
    expect(isJobOfferStatus('pending')).toBe(false);
    expect(isJobOfferStatus(null)).toBe(false);
  });

  it('only an offered row is an open offer', () => {
    expect(isOpenOffer({ status: 'offered' })).toBe(true);
    expect(isOpenOffer({ status: 'accepted' })).toBe(false);
    expect(isOpenOffer({ status: 'declined' })).toBe(false);
  });

  it('an operator with no history can be offered the job', () => {
    expect(canBeOffered([], 'op-a')).toBe(true);
    expect(canBeOffered([row('op-b', 'declined')], 'op-a')).toBe(true);
  });

  it('an operator who declined can never be offered the same job again', () => {
    const history = [row('op-a', 'declined', '2027-01-01T10:00:00Z')];
    expect(canBeOffered(history, 'op-a')).toBe(false);
  });

  it('a live or settled row for the pair also blocks a fresh offer', () => {
    expect(canBeOffered([row('op-a', 'offered')], 'op-a')).toBe(false);
    expect(canBeOffered([row('op-a', 'accepted')], 'op-a')).toBe(false);
    expect(canBeOffered([row('op-a', 'completed')], 'op-a')).toBe(false);
  });

  it('declinedBy lists decliners in decline order and nobody else', () => {
    const history = [
      row('op-b', 'declined', '2027-01-01T12:00:00Z'),
      row('op-c', 'accepted', '2027-01-01T13:00:00Z'),
      row('op-a', 'declined', '2027-01-01T09:00:00Z'),
    ];
    expect(declinedBy(history)).toEqual(['op-a', 'op-b']);
    expect(declinedBy([])).toEqual([]);
  });

  it('gate refusals are recognised by the guard wording', () => {
    expect(
      isDispatchBlockerRefusal(
        'Operator not dispatch-ready: Stripe payouts not ready',
      ),
    ).toBe(true);
    expect(isDispatchBlockerRefusal('operator already declined this job')).toBe(
      false,
    );
  });
});
