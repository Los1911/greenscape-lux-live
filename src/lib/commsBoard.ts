// Comms Safety Net v1 — board types and the 4-business-hour aging rule.
//
// The aging rule (Astra's, accepted by Carlos Dec 27, 2026): an
// unanswered client inquiry is flagged after 4 BUSINESS hours from
// original receipt. Business hours are GSL hours — Mon–Sat
// 08:00–20:00 America/New_York; the clock pauses outside the window
// and all day Sunday. This module mirrors
// public.gsl_comms_business_deadline() in
// supabase/migrations/20261227_comms_board.sql exactly (minute
// stepping, start-of-minute window test) so the board UI and the
// Smart Monitoring scan agree on what "overdue" means.

export type CommsChannel =
  | 'job_message'
  | 'quote_request'
  | 'zoho_email'
  | 'quo'
  | 'facebook_messenger'
  | 'instagram_dm'
  | 'nextdoor';

export type CommsItemStatus = 'open' | 'answered' | 'closed';
export type CommsLaneType = 'automated' | 'manual';

export interface CommsBoardItem {
  id: string;
  source_channel: CommsChannel;
  source_ref: string;
  job_id: string | null;
  customer_label: string | null;
  contact: string | null;
  subject: string | null;
  summary: string | null;
  received_at: string;
  last_activity_at: string | null;
  status: CommsItemStatus;
  owner: string;
  lane_type: CommsLaneType;
  last_checked_at: string | null;
  link_url: string | null;
  suggested_match_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CommsManualLane {
  channel: CommsChannel;
  label: string;
  owner: string;
  link_url: string | null;
  note: string | null;
  last_checked_at: string | null;
  last_checked_by: string | null;
  updated_at: string;
}

export const COMMS_CHANNEL_LABELS: Record<CommsChannel, string> = {
  job_message: 'Job message',
  quote_request: 'Quote request',
  zoho_email: 'Zoho email',
  quo: 'Quo line',
  facebook_messenger: 'FB Messenger',
  instagram_dm: 'Instagram DM',
  nextdoor: 'Nextdoor',
};

export const COMMS_AGING_BUSINESS_MINUTES = 240; // 4 business hours

const ET_TIME_ZONE = 'America/New_York';
const BUSINESS_START_MINUTES = 8 * 60; // 08:00
const BUSINESS_END_MINUTES = 20 * 60; // 20:00

const etFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: ET_TIME_ZONE,
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const WEEKDAY_TO_DOW: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

/** ET wall-clock facts for one instant: day of week (0=Sun) and minutes since ET midnight. */
export function etWallClock(instant: Date): { dow: number; minutesOfDay: number } {
  const parts = etFormatter.formatToParts(instant);
  let weekday = '';
  let hour = 0;
  let minute = 0;
  for (const part of parts) {
    if (part.type === 'weekday') weekday = part.value;
    else if (part.type === 'hour') hour = Number(part.value) % 24;
    else if (part.type === 'minute') minute = Number(part.value);
  }
  return { dow: WEEKDAY_TO_DOW[weekday] ?? 0, minutesOfDay: hour * 60 + minute };
}

/** True when the minute STARTING at `instant` falls inside a business window. */
export function isBusinessMinuteStart(instant: Date): boolean {
  const { dow, minutesOfDay } = etWallClock(instant);
  return dow >= 1 && dow <= 6
    && minutesOfDay >= BUSINESS_START_MINUTES
    && minutesOfDay < BUSINESS_END_MINUTES;
}

/**
 * The deadline for an item received at `received`: the instant when
 * `businessMinutes` of business-window time have elapsed since
 * receipt. Matches the SQL function minute for minute.
 */
export function businessDeadline(received: Date, businessMinutes = COMMS_AGING_BUSINESS_MINUTES): Date {
  let remaining = businessMinutes;
  let cursor = new Date(received.getTime());
  let guard = 0;
  while (remaining > 0 && guard < 20160) {
    const start = cursor;
    cursor = new Date(cursor.getTime() + 60_000);
    guard += 1;
    if (isBusinessMinuteStart(start)) remaining -= 1;
  }
  return cursor;
}

/** Business-window minutes elapsed in (from, to]. */
export function businessMinutesBetween(from: Date, to: Date): number {
  if (to.getTime() <= from.getTime()) return 0;
  let count = 0;
  let cursor = new Date(from.getTime());
  let guard = 0;
  while (cursor.getTime() < to.getTime() && guard < 20160) {
    if (isBusinessMinuteStart(cursor)) count += 1;
    cursor = new Date(cursor.getTime() + 60_000);
    guard += 1;
  }
  return count;
}

/**
 * Overdue = an automated-lane item still open whose 4 business hours
 * have fully elapsed. Manual lanes never age this way; their staleness
 * is the lane's last_checked_at, shown on the board.
 */
export function isOverdue(item: Pick<CommsBoardItem, 'status' | 'lane_type' | 'received_at'>, now: Date): boolean {
  if (item.status !== 'open' || item.lane_type !== 'automated') return false;
  return businessDeadline(new Date(item.received_at)).getTime() < now.getTime();
}

/** Sort key: overdue first, then other open items, oldest open first. */
export function commsBoardSortKey(item: CommsBoardItem, now: Date): [number, number] {
  if (isOverdue(item, now)) return [0, new Date(item.received_at).getTime()];
  if (item.status === 'open') return [1, new Date(item.received_at).getTime()];
  return [2, -new Date(item.received_at).getTime()];
}

export function sortCommsBoardItems(items: CommsBoardItem[], now: Date): CommsBoardItem[] {
  return [...items].sort((a, b) => {
    const [ga, ta] = commsBoardSortKey(a, now);
    const [gb, tb] = commsBoardSortKey(b, now);
    return ga - gb || ta - tb;
  });
}

/** Human age label, e.g. "25m", "3h 05m", "2d 4h". Wall-clock, for display only. */
export function formatAge(received: Date, now: Date): string {
  const ms = Math.max(0, now.getTime() - received.getTime());
  const totalMinutes = Math.floor(ms / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  return `${minutes}m`;
}
