/**
 * Completed jobs section collapse on the operator dashboard.
 *
 * Same per member local storage pattern as the referral card collapse
 * in referralSurfaces, with one deliberate difference: this section
 * starts collapsed by default, because it is history rather than an
 * action surface. Only a stored open choice opens it on a later visit.
 *
 * Copy rule for user facing strings in this feature: no hyphenated
 * compound words and no em dashes. Rephrase instead.
 */
export const COMPLETED_JOBS_COLLAPSED_KEY = 'gsl-completed-jobs-collapsed';

type FlagStorage = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): FlagStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function isCompletedJobsCollapsed(storage?: FlagStorage | null): boolean {
  const store = storage ?? browserStorage();
  if (!store) return true;
  try {
    return store.getItem(COMPLETED_JOBS_COLLAPSED_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setCompletedJobsCollapsed(
  collapsed: boolean,
  storage?: FlagStorage | null,
): void {
  const store = storage ?? browserStorage();
  if (!store) return;
  try {
    store.setItem(COMPLETED_JOBS_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // Storage can fail in private browsing; the choice then lasts only
    // for this session through component state.
  }
}
