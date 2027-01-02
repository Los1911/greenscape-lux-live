import { describe, expect, it } from 'vitest';
import {
  COMPLETED_JOBS_COLLAPSED_KEY,
  isCompletedJobsCollapsed,
  setCompletedJobsCollapsed,
} from './completedJobsCollapse';

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('completedJobsCollapse', () => {
  it('defaults to collapsed when no choice is stored', () => {
    const storage = fakeStorage();
    expect(isCompletedJobsCollapsed(storage)).toBe(true);
  });

  it('remembers an open choice and a collapsed choice', () => {
    const storage = fakeStorage();
    setCompletedJobsCollapsed(false, storage);
    expect(storage.getItem(COMPLETED_JOBS_COLLAPSED_KEY)).toBe('0');
    expect(isCompletedJobsCollapsed(storage)).toBe(false);
    setCompletedJobsCollapsed(true, storage);
    expect(storage.getItem(COMPLETED_JOBS_COLLAPSED_KEY)).toBe('1');
    expect(isCompletedJobsCollapsed(storage)).toBe(true);
  });
});
