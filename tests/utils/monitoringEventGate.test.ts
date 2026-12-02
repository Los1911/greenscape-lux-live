import { describe, expect, it } from 'vitest';
import { MonitoringEventGate } from '@/utils/monitoringEventGate';

describe('MonitoringEventGate', () => {
  it('suppresses the same normalized error within the dedupe window', () => {
    const gate = new MonitoringEventGate({ dedupeWindowMs: 1_000 });
    const event = { category: 'window-error', message: '  TypeError   failed  ' };

    expect(gate.shouldReport(event, 10_000)).toBe(true);
    expect(gate.shouldReport({ ...event, message: 'typeerror failed' }, 10_500)).toBe(false);
    expect(gate.shouldReport(event, 11_001)).toBe(true);
  });

  it('does not distinguish source URLs by query strings or fragments', () => {
    const gate = new MonitoringEventGate({ dedupeWindowMs: 10_000 });
    const event = { category: 'resource-error', message: 'script failed' };

    expect(gate.shouldReport({ ...event, source: '/assets/app.js?token=a#one' }, 1_000)).toBe(true);
    expect(gate.shouldReport({ ...event, source: '/assets/app.js?token=b#two' }, 1_100)).toBe(false);
  });

  it('limits unique errors in each rate window', () => {
    const gate = new MonitoringEventGate({
      dedupeWindowMs: 0,
      rateWindowMs: 10_000,
      maxEventsPerWindow: 2,
    });

    expect(gate.shouldReport({ category: 'error', message: 'one' }, 1_000)).toBe(true);
    expect(gate.shouldReport({ category: 'error', message: 'two' }, 1_001)).toBe(true);
    expect(gate.shouldReport({ category: 'error', message: 'three' }, 1_002)).toBe(false);
    expect(gate.shouldReport({ category: 'error', message: 'three' }, 11_000)).toBe(true);
  });
});
