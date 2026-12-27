import { describe, expect, it } from 'vitest';
import {
  businessDeadline,
  businessMinutesBetween,
  isOverdue,
  sortCommsBoardItems,
  type CommsBoardItem,
} from './commsBoard';

// December 2026 reference points (all EST, UTC-5):
//   Sat Dec 26 · Sun Dec 27 · Mon Dec 28 · Tue Dec 29
const et = (iso: string) => new Date(`${iso}-05:00`);

describe('gsl comms business deadline (4 business hours, Mon–Sat 08:00–20:00 ET)', () => {
  it('same morning: Mon 09:00 → Mon 13:00', () => {
    expect(businessDeadline(et('2026-12-28T09:00:00')).toISOString())
      .toBe(et('2026-12-28T13:00:00').toISOString());
  });

  it('spills past close: Mon 19:30 → Tue 11:30 (30m Mon + 3h30m Tue)', () => {
    expect(businessDeadline(et('2026-12-28T19:30:00')).toISOString())
      .toBe(et('2026-12-29T11:30:00').toISOString());
  });

  it('skips Sunday: Sat 19:00 → Mon 11:00 (1h Sat + 3h Mon)', () => {
    expect(businessDeadline(et('2026-12-26T19:00:00')).toISOString())
      .toBe(et('2026-12-28T11:00:00').toISOString());
  });

  it('received Sunday: clock starts Mon 08:00 → Mon 12:00', () => {
    expect(businessDeadline(et('2026-12-27T10:00:00')).toISOString())
      .toBe(et('2026-12-28T12:00:00').toISOString());
  });

  it('received before open: Mon 06:00 → Mon 12:00', () => {
    expect(businessDeadline(et('2026-12-28T06:00:00')).toISOString())
      .toBe(et('2026-12-28T12:00:00').toISOString());
  });

  it('received exactly at close: Mon 20:00 → Tue 12:00', () => {
    expect(businessDeadline(et('2026-12-28T20:00:00')).toISOString())
      .toBe(et('2026-12-29T12:00:00').toISOString());
  });

  it('businessMinutesBetween counts only window minutes', () => {
    // Sun 10:00 → Mon 10:00 contains exactly Mon 08:00–10:00 = 120.
    expect(businessMinutesBetween(et('2026-12-27T10:00:00'), et('2026-12-28T10:00:00'))).toBe(120);
    expect(businessMinutesBetween(et('2026-12-28T09:00:00'), et('2026-12-28T09:00:00'))).toBe(0);
  });
});

function item(partial: Partial<CommsBoardItem>): CommsBoardItem {
  return {
    id: 'x', source_channel: 'job_message', source_ref: 'r', job_id: null,
    customer_label: 'A', contact: null, subject: null, summary: null,
    received_at: '2026-12-28T09:00:00-05:00', last_activity_at: null,
    status: 'open', owner: 'Carlos', lane_type: 'automated',
    last_checked_at: null, link_url: null, suggested_match_id: null,
    created_at: '2026-12-28T09:00:00-05:00', updated_at: '2026-12-28T09:00:00-05:00',
    ...partial,
  };
}

describe('isOverdue', () => {
  const receivedMon9 = item({});
  it('not overdue one minute before the deadline', () => {
    expect(isOverdue(receivedMon9, et('2026-12-28T12:59:00'))).toBe(false);
  });
  it('overdue after the deadline (Mon 13:00)', () => {
    expect(isOverdue(receivedMon9, et('2026-12-28T13:00:01'))).toBe(true);
  });
  it('answered and closed items never go overdue', () => {
    const later = et('2026-12-30T13:00:00');
    expect(isOverdue(item({ status: 'answered' }), later)).toBe(false);
    expect(isOverdue(item({ status: 'closed' }), later)).toBe(false);
  });
  it('manual-lane items never go overdue', () => {
    expect(isOverdue(item({ lane_type: 'manual' }), et('2026-12-30T13:00:00'))).toBe(false);
  });
});

describe('sortCommsBoardItems', () => {
  it('overdue first, then open oldest-first, then the rest newest-first', () => {
    const now = et('2026-12-28T14:00:00');
    const overdue = item({ id: 'overdue', received_at: '2026-12-28T08:00:00-05:00' });
    const openFresh = item({ id: 'fresh', received_at: '2026-12-28T13:30:00-05:00' });
    const answered = item({ id: 'done', status: 'answered', received_at: '2026-12-28T10:00:00-05:00' });
    const sorted = sortCommsBoardItems([answered, openFresh, overdue], now);
    expect(sorted.map((i) => i.id)).toEqual(['overdue', 'fresh', 'done']);
  });
});
