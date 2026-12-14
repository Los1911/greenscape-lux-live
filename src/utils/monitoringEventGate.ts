export interface MonitoringEventFingerprint {
  category: string;
  message: string;
  source?: string;
}

export interface MonitoringEventGateOptions {
  dedupeWindowMs?: number;
  rateWindowMs?: number;
  maxEventsPerWindow?: number;
  maxFingerprints?: number;
}

const DEFAULT_OPTIONS: Required<MonitoringEventGateOptions> = {
  dedupeWindowMs: 60_000,
  rateWindowMs: 60_000,
  maxEventsPerWindow: 20,
  maxFingerprints: 200,
};

function normalize(value: string): string {
  return value.trim().replace(/\\s+/g, ' ').slice(0, 500).toLowerCase();
}

function normalizeSource(source?: string): string {
  if (!source) return '';
  try {
    // Retain only the path; query strings and fragments can contain secrets.
    return new URL(source, 'https://monitoring.invalid').pathname.slice(0, 240);
  } catch {
    return source.split(/[?#]/, 1)[0].slice(0, 240);
  }
}

/**
 * In-memory duplicate suppression and per-window rate limiting for browser errors.
 * This protects the client from log floods; it is not a substitute for server-side limits.
 */
export class MonitoringEventGate {
  private readonly options: Required<MonitoringEventGateOptions>;
  private recent = new Map<string, number>();
  private windowStartedAt = 0;
  private emittedInWindow = 0;

  constructor(options: MonitoringEventGateOptions = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
  }

  shouldReport(event: MonitoringEventFingerprint, now = Date.now()): boolean {
    if (!Number.isFinite(now)) return false;

    if (this.windowStartedAt === 0 || now < this.windowStartedAt ||
        now - this.windowStartedAt >= this.options.rateWindowMs) {
      this.windowStartedAt = now;
      this.emittedInWindow = 0;
      this.recent.clear();
    }

    const key = [
      normalize(event.category),
      normalize(event.message),
      normalizeSource(event.source),
    ].join('|');

    const previous = this.recent.get(key);
    if (previous !== undefined && now - previous < this.options.dedupeWindowMs) {
      return false;
    }

    if (this.emittedInWindow >= this.options.maxEventsPerWindow) {
      return false;
    }

    this.emittedInWindow += 1;
    this.recent.set(key, now);

    if (this.recent.size > this.options.maxFingerprints) {
      const oldest = this.recent.keys().next().value;
      if (oldest !== undefined) this.recent.delete(oldest);
    }

    return true;
  }
}

export const monitoringEventGate = new MonitoringEventGate();
