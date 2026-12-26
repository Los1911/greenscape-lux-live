// ── Client source attribution (Dec 26, 2026) ────────────────────────────
// Shopify-style first-touch attribution for GreenScape Lux.
//
// On a visitor's first page load we capture the UTM tags and referrer of
// the link they arrived on and persist them in localStorage as the
// FIRST touch. First touch is never overwritten by later visits — the
// channel that first brought a client here is the one that gets credit.
// Quote requests, waitlist signups, and partner requests stamp these
// fields onto their records so admin can answer "where do clients come
// from?" from real data instead of guessing.

export interface FirstTouch {
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  referrer: string | null;
  landing_page: string | null;
  captured_at: string;
}

export const FIRST_TOUCH_KEY = 'gsl_first_touch_v1';

export type SourceLabel =
  | 'facebook'
  | 'instagram'
  | 'google'
  | 'nextdoor'
  | 'partner'
  | 'referral'
  | 'direct'
  | 'other';

export const SOURCE_LABELS: SourceLabel[] = [
  'facebook',
  'instagram',
  'google',
  'nextdoor',
  'partner',
  'referral',
  'direct',
  'other',
];

// Options for the quote form's "How did you hear about us?" question.
// Values are stored verbatim on quotes.heard_from / jobs.heard_from.
export const HEARD_FROM_OPTIONS: { value: string; label: string }[] = [
  { value: 'google_search', label: 'Google search' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'nextdoor', label: 'Nextdoor' },
  { value: 'friend_neighbor', label: 'A friend or neighbor' },
  { value: 'realtor_pm', label: 'A realtor or property manager' },
  { value: 'saw_yard', label: 'Saw a yard we serviced' },
  { value: 'other', label: 'Other' },
];

const HEARD_FROM_TO_LABEL: Record<string, SourceLabel> = {
  google_search: 'google',
  facebook: 'facebook',
  instagram: 'instagram',
  nextdoor: 'nextdoor',
  friend_neighbor: 'referral',
  realtor_pm: 'partner',
  saw_yard: 'referral',
  other: 'other',
};

function cap(value: string | null | undefined, max: number): string | null {
  if (value == null) return null;
  const v = String(value).trim();
  if (!v) return null;
  return v.slice(0, max);
}

function labelFromUtmSource(raw: string): SourceLabel | null {
  const s = raw.toLowerCase().trim();
  if (!s) return null;
  if (s === 'fb' || s.includes('facebook')) return 'facebook';
  if (s === 'ig' || s.includes('instagram')) return 'instagram';
  if (s.includes('google')) return 'google';
  if (s.includes('nextdoor')) return 'nextdoor';
  if (s.includes('partner')) return 'partner';
  if (s.includes('referral') || s.includes('friend')) return 'referral';
  return 'other';
}

function labelFromReferrer(referrer: string): SourceLabel | null {
  let host = '';
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host.includes('facebook.com')) return 'facebook';
  if (host.includes('instagram.com')) return 'instagram';
  if (host.includes('google.')) return 'google';
  if (host.includes('nextdoor.com')) return 'nextdoor';
  return null;
}

/**
 * Derive the single source label for a record.
 * Precedence: UTM source (the link was deliberately tagged) → referrer
 * (the site that actually sent them) → self-reported heard_from → direct.
 */
export function deriveSourceLabel(input: {
  utm_source?: string | null;
  referrer?: string | null;
  heard_from?: string | null;
}): SourceLabel {
  if (input.utm_source) {
    const fromUtm = labelFromUtmSource(input.utm_source);
    if (fromUtm) return fromUtm;
  }
  if (input.referrer) {
    const fromRef = labelFromReferrer(input.referrer);
    if (fromRef) return fromRef;
  }
  if (input.heard_from && HEARD_FROM_TO_LABEL[input.heard_from]) {
    return HEARD_FROM_TO_LABEL[input.heard_from];
  }
  return 'direct';
}

export interface RowSource {
  label: SourceLabel | 'unknown';
  /** True when the label came only from the self-reported heard_from. */
  selfReported: boolean;
}

/**
 * Resolve the display label for a stored record (admin report).
 * A stored `source` label wins. Otherwise fall back to heard_from
 * (flagged self-reported), then UTM/referrer, then 'unknown' for rows
 * that predate tracking.
 */
export function sourceLabelForRow(row: {
  source?: string | null;
  utm_source?: string | null;
  referrer?: string | null;
  heard_from?: string | null;
}): RowSource {
  if (row.source && (SOURCE_LABELS as string[]).includes(row.source)) {
    return { label: row.source as SourceLabel, selfReported: false };
  }
  if (row.heard_from && HEARD_FROM_TO_LABEL[row.heard_from]) {
    return { label: HEARD_FROM_TO_LABEL[row.heard_from], selfReported: true };
  }
  if (row.utm_source || row.referrer) {
    return {
      label: deriveSourceLabel({ utm_source: row.utm_source, referrer: row.referrer }),
      selfReported: false,
    };
  }
  return { label: 'unknown', selfReported: false };
}

// ── First-touch capture ─────────────────────────────────────────────────

export interface TouchEnv {
  search: string;
  referrer: string;
  origin: string;
  pathname: string;
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
}

function defaultEnv(): TouchEnv | null {
  if (typeof window === 'undefined') return null;
  let storage: TouchEnv['storage'] = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  return {
    search: window.location.search || '',
    referrer: document.referrer || '',
    origin: window.location.origin || '',
    pathname: window.location.pathname + window.location.search,
    storage,
  };
}

function readStored(env: TouchEnv): FirstTouch | null {
  try {
    const raw = env.storage?.getItem(FIRST_TOUCH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as FirstTouch;
  } catch {
    return null;
  }
}

/**
 * Capture the first touch if none is stored yet. An existing first touch
 * is returned unchanged — later visits never overwrite it.
 */
export function captureFirstTouch(env: TouchEnv | null = defaultEnv()): FirstTouch | null {
  if (!env) return null;
  const existing = readStored(env);
  if (existing) return existing;

  const params = new URLSearchParams(env.search.startsWith('?') ? env.search.slice(1) : env.search);
  let referrer = cap(env.referrer, 500);
  // A same-origin referrer is internal navigation, not an acquisition source.
  if (referrer && env.origin) {
    try {
      if (new URL(referrer).origin === env.origin) referrer = null;
    } catch {
      /* keep the raw referrer */
    }
  }
  const touch: FirstTouch = {
    utm_source: cap(params.get('utm_source'), 200),
    utm_medium: cap(params.get('utm_medium'), 200),
    utm_campaign: cap(params.get('utm_campaign'), 200),
    referrer,
    landing_page: cap(env.pathname, 500),
    captured_at: new Date().toISOString(),
  };
  try {
    env.storage?.setItem(FIRST_TOUCH_KEY, JSON.stringify(touch));
  } catch {
    /* storage unavailable (private mode) — the touch still returns for this page view */
  }
  return touch;
}

/** The stored first touch, capturing one now if this is the first page view. */
export function getFirstTouch(): FirstTouch | null {
  const env = defaultEnv();
  if (!env) return null;
  return readStored(env) || captureFirstTouch(env);
}

/**
 * Flat stamp for form submissions: the first-touch fields plus the
 * derived source label. Pass heard_from when the form collected it so
 * the stored label can use it as the last fallback.
 */
export function getAttributionStamp(heardFrom?: string | null): {
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  referrer: string | null;
  landing_page: string | null;
  source: SourceLabel;
} {
  const t = getFirstTouch();
  return {
    utm_source: t?.utm_source ?? null,
    utm_medium: t?.utm_medium ?? null,
    utm_campaign: t?.utm_campaign ?? null,
    referrer: t?.referrer ?? null,
    landing_page: t?.landing_page ?? null,
    source: deriveSourceLabel({
      utm_source: t?.utm_source,
      referrer: t?.referrer,
      heard_from: heardFrom ?? null,
    }),
  };
}
