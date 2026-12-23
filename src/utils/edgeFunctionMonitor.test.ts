import { describe, it, expect } from 'vitest';
import { extractResultError, edgeFunctionMonitor } from './edgeFunctionMonitor';

describe('extractResultError — honest edge function results', () => {
  it('treats a resolved { error } invoke result as failure', () => {
    expect(extractResultError({ data: null, error: new Error('boom') })).toBe('boom');
    expect(extractResultError({ data: null, error: { message: 'nope' } })).toBe('nope');
  });
  it('treats an error payload inside data as failure', () => {
    expect(extractResultError({ data: { error: 'send failed' }, error: null })).toBe('send failed');
    expect(extractResultError({ data: { success: false }, error: null })).toBeTruthy();
  });
  it('treats a clean result as success', () => {
    expect(extractResultError({ data: { success: true }, error: null })).toBeNull();
    expect(extractResultError(null)).toBeNull();
    expect(extractResultError('ok')).toBeNull();
  });
});

describe('trackFunctionCall accounting', () => {
  it('records a resolved { error } result as an error, not a success', async () => {
    const before = edgeFunctionMonitor.getMetrics().find((m) => m.function_name === 'test-fn');
    await edgeFunctionMonitor.trackFunctionCall('test-fn', async () => ({ data: null, error: new Error('invoke failed') }));
    const after = edgeFunctionMonitor.getMetrics().find((m) => m.function_name === 'test-fn');
    expect(after?.invocations).toBe((before?.invocations || 0) + 1);
    expect(after?.errors).toBe((before?.errors || 0) + 1);
    expect(after?.last_error).toBe('invoke failed');
  });
  it('records a clean result as success', async () => {
    await edgeFunctionMonitor.trackFunctionCall('test-fn-ok', async () => ({ data: { ok: true }, error: null }));
    const m = edgeFunctionMonitor.getMetrics().find((x) => x.function_name === 'test-fn-ok');
    expect(m?.errors).toBe(0);
    expect(m?.error_rate).toBe(0);
  });
});
