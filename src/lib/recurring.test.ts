import { describe, it, expect } from 'vitest';
import { nextOccurrenceDate } from './recurring';

describe('nextOccurrenceDate', () => {
  it('weekly adds 7 days', () => {
    expect(nextOccurrenceDate('2026-12-14', 'weekly')).toBe('2026-12-21');
  });
  it('biweekly adds 14 days across month end', () => {
    expect(nextOccurrenceDate('2026-12-25', 'biweekly')).toBe('2027-01-08');
  });
  it('monthly adds one month', () => {
    expect(nextOccurrenceDate('2026-12-14', 'monthly')).toBe('2027-01-14');
  });
});
