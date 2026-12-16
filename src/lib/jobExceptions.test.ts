import { describe, it, expect } from 'vitest';
import { exceptionSla, isTestJob, CLIENT_OPTIONS_MESSAGE } from './jobExceptions';
describe('jobExceptions', () => {
  it('SLA bands', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    expect(exceptionSla('2026-12-15T11:00:00Z', now)).toBe('ok');
    expect(exceptionSla('2026-12-15T09:30:00Z', now)).toBe('due');
    expect(exceptionSla('2026-12-15T07:00:00Z', now)).toBe('overdue');
  });
  it('TEST detection', () => {
    expect(isTestJob({ is_test_data: true })).toBe(true);
    expect(isTestJob({ customer_name: 'TEST Carlos' })).toBe(true);
    expect(isTestJob({ customer_name: 'Real Client' })).toBe(false);
  });
  it('client message has 980 and question, no blame', () => {
    expect(CLIENT_OPTIONS_MESSAGE).toContain('(980) 746-3836');
    expect(CLIENT_OPTIONS_MESSAGE).toContain('?');
    expect(CLIENT_OPTIONS_MESSAGE.toLowerCase()).not.toContain('landscaper cancelled');
  });
});
