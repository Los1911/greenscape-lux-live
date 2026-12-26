import { describe, it, expect } from 'vitest';
import {
  deriveSourceLabel,
  sourceLabelForRow,
  captureFirstTouch,
  HEARD_FROM_OPTIONS,
  FIRST_TOUCH_KEY,
  TouchEnv,
} from './sourceAttribution';

describe('deriveSourceLabel', () => {
  it('maps tagged UTM sources to channel labels', () => {
    expect(deriveSourceLabel({ utm_source: 'facebook' })).toBe('facebook');
    expect(deriveSourceLabel({ utm_source: 'fb' })).toBe('facebook');
    expect(deriveSourceLabel({ utm_source: 'instagram' })).toBe('instagram');
    expect(deriveSourceLabel({ utm_source: 'ig' })).toBe('instagram');
    expect(deriveSourceLabel({ utm_source: 'google' })).toBe('google');
    expect(deriveSourceLabel({ utm_source: 'nextdoor' })).toBe('nextdoor');
    expect(deriveSourceLabel({ utm_source: 'partner' })).toBe('partner');
    expect(deriveSourceLabel({ utm_source: 'Facebook' })).toBe('facebook');
  });

  it('keeps an unrecognized UTM source as other (raw value stays on the record)', () => {
    expect(deriveSourceLabel({ utm_source: 'yelp' })).toBe('other');
  });

  it('falls back to the referrer when there is no UTM source', () => {
    expect(deriveSourceLabel({ referrer: 'https://www.facebook.com/groups/xyz' })).toBe('facebook');
    expect(deriveSourceLabel({ referrer: 'https://www.google.com/' })).toBe('google');
    expect(deriveSourceLabel({ referrer: 'https://www.instagram.com/p/abc/' })).toBe('instagram');
    expect(deriveSourceLabel({ referrer: 'https://nextdoor.com/feed/' })).toBe('nextdoor');
    expect(deriveSourceLabel({ referrer: 'https://example.com/blog' })).toBe('direct');
  });

  it('falls back to self-reported heard_from, then direct', () => {
    expect(deriveSourceLabel({ heard_from: 'google_search' })).toBe('google');
    expect(deriveSourceLabel({ heard_from: 'friend_neighbor' })).toBe('referral');
    expect(deriveSourceLabel({ heard_from: 'realtor_pm' })).toBe('partner');
    expect(deriveSourceLabel({ heard_from: 'saw_yard' })).toBe('referral');
    expect(deriveSourceLabel({})).toBe('direct');
    expect(deriveSourceLabel({ utm_source: null, referrer: null, heard_from: null })).toBe('direct');
  });

  it('UTM wins over referrer, and referrer wins over heard_from', () => {
    expect(
      deriveSourceLabel({ utm_source: 'nextdoor', referrer: 'https://www.google.com/', heard_from: 'facebook' })
    ).toBe('nextdoor');
    expect(deriveSourceLabel({ referrer: 'https://www.google.com/', heard_from: 'facebook' })).toBe('google');
  });
});

describe('sourceLabelForRow (admin report)', () => {
  it('prefers the stored label', () => {
    expect(sourceLabelForRow({ source: 'facebook', heard_from: 'google_search' })).toEqual({
      label: 'facebook',
      selfReported: false,
    });
  });
  it('flags heard_from-only rows as self-reported', () => {
    expect(sourceLabelForRow({ source: null, heard_from: 'nextdoor' })).toEqual({
      label: 'nextdoor',
      selfReported: true,
    });
  });
  it('derives from UTM/referrer when no label was stored', () => {
    expect(sourceLabelForRow({ utm_source: 'instagram' })).toEqual({ label: 'instagram', selfReported: false });
  });
  it('returns unknown for rows that predate tracking', () => {
    expect(sourceLabelForRow({})).toEqual({ label: 'unknown', selfReported: false });
    expect(sourceLabelForRow({ source: 'carrier_pigeon' })).toEqual({ label: 'unknown', selfReported: false });
  });
});

describe('captureFirstTouch', () => {
  const makeStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      map,
    };
  };
  const env = (over: Partial<TouchEnv>): TouchEnv => ({
    search: '',
    referrer: '',
    origin: 'https://greenscapelux.com',
    pathname: '/',
    storage: makeStorage(),
    ...over,
  });

  it('captures UTMs, external referrer, and landing page', () => {
    const t = captureFirstTouch(
      env({
        search: '?utm_source=facebook&utm_medium=social&utm_campaign=steele_creek',
        referrer: 'https://www.facebook.com/',
        pathname: '/get-quote?utm_source=facebook',
      })
    );
    expect(t?.utm_source).toBe('facebook');
    expect(t?.utm_medium).toBe('social');
    expect(t?.utm_campaign).toBe('steele_creek');
    expect(t?.referrer).toBe('https://www.facebook.com/');
    expect(t?.landing_page).toContain('/get-quote');
  });

  it('never overwrites an existing first touch', () => {
    const storage = makeStorage();
    const first = captureFirstTouch(
      env({ search: '?utm_source=google', referrer: 'https://www.google.com/', storage })
    );
    const second = captureFirstTouch(
      env({ search: '?utm_source=facebook', referrer: 'https://www.facebook.com/', storage })
    );
    expect(second).toEqual(first);
    expect(second?.utm_source).toBe('google');
    expect(storage.map.get(FIRST_TOUCH_KEY)).toContain('google');
  });

  it('treats a same-origin referrer as internal navigation (null)', () => {
    const t = captureFirstTouch(env({ referrer: 'https://greenscapelux.com/pricing' }));
    expect(t?.referrer).toBeNull();
  });

  it('survives missing storage', () => {
    const t = captureFirstTouch(env({ search: '?utm_source=nextdoor', storage: null }));
    expect(t?.utm_source).toBe('nextdoor');
  });
});

describe('HEARD_FROM_OPTIONS', () => {
  it('matches the approved quote-form wording', () => {
    expect(HEARD_FROM_OPTIONS.map((o) => o.label)).toEqual([
      'Google search',
      'Facebook',
      'Instagram',
      'Nextdoor',
      'A friend or neighbor',
      'A realtor or property manager',
      'Saw a yard we serviced',
      'Other',
    ]);
  });
});
