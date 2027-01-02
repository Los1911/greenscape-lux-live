/**
 * Directory V1 — pure derivations and admin loaders.
 * Design: DIRECTORY_ARCHITECTURE.md.
 *
 * Seat state is DERIVED, never stored. The SQL view directory_seats and
 * this module share one rule: a seat is locked only when the attached
 * operator verification is complete at read time (agreement accepted,
 * Stripe payouts live, verified insurance on file and unexpired). A
 * payout override never locks a seat.
 */
import { supabase } from '@/lib/supabase';

export const DIRECTORY_LANES = ['operator', 'property_manager', 'realtor', 'client'] as const;
export type DirectoryLane = (typeof DIRECTORY_LANES)[number];

export const SEAT_STATES = ['open', 'seated', 'locked'] as const;
export type SeatState = (typeof SEAT_STATES)[number];

export interface VerificationChecklist {
  agreement_ok: boolean;
  payouts_ok: boolean;
  insurance_ok: boolean;
}

export interface SeatLike extends VerificationChecklist {
  landscaper_id: string | null;
  directory_record_id?: string | null;
}

export function deriveSeatState(seat: SeatLike): SeatState {
  if (!seat.landscaper_id && !seat.directory_record_id) return 'open';
  if (seat.agreement_ok && seat.payouts_ok && seat.insurance_ok) return 'locked';
  return 'seated';
}

export function isVerificationComplete(check: VerificationChecklist): boolean {
  return check.agreement_ok && check.payouts_ok && check.insurance_ok;
}

export interface DirectoryRecord {
  id: string;
  name: string;
  company: string | null;
  decision_maker_name: string | null;
  decision_maker_role: string | null;
  email: string | null;
  phone: string | null;
  form_url: string | null;
  website: string | null;
  social_handle: string | null;
  best_channel: string;
  sender_identity: string | null;
  lane: string;
  trade: string | null;
  status: string;
  market: string | null;
  city: string | null;
  county: string | null;
  state: string | null;
  service_area: string | null;
  notes: string | null;
  source_file: string;
  source_key: string;
  landscaper_id: string | null;
  last_touch_at: string | null;
}

export interface DirectoryFilters {
  lane?: string;
  trade?: string;
  status?: string;
  market?: string;
  city?: string;
  county?: string;
  state?: string;
  search?: string;
}

const eqFilter = (value: string | null | undefined, filter?: string) =>
  !filter || (value ?? '').toLowerCase() === filter.toLowerCase();

export function filterDirectoryRecords(
  records: DirectoryRecord[],
  filters: DirectoryFilters,
): DirectoryRecord[] {
  const q = (filters.search ?? '').trim().toLowerCase();
  return records.filter((r) => {
    if (!eqFilter(r.lane, filters.lane)) return false;
    if (!eqFilter(r.trade, filters.trade)) return false;
    if (!eqFilter(r.status, filters.status)) return false;
    if (!eqFilter(r.market, filters.market)) return false;
    if (!eqFilter(r.city, filters.city)) return false;
    if (!eqFilter(r.county, filters.county)) return false;
    if (!eqFilter(r.state, filters.state)) return false;
    if (q) {
      const hay = [r.name, r.company, r.decision_maker_name, r.email, r.phone, r.service_area, r.notes]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function distinctValues(records: DirectoryRecord[], key: keyof DirectoryRecord): string[] {
  const set = new Set<string>();
  for (const r of records) {
    const v = r[key];
    if (typeof v === 'string' && v) set.add(v);
  }
  return [...set].sort();
}

export interface DirectorySeat extends SeatLike {
  assignment_id: string;
  market: string;
  trade: string;
  seat_number: number;
  founding_import_rate_percent: number;
  notes: string | null;
  operator_business_name: string | null;
  operator_email: string | null;
  seat_state: SeatState;
  verified: boolean;
}

export interface DirectoryTemplate {
  id: string;
  lane: string;
  name: string;
  subject: string | null;
  body: string;
}

export async function loadDirectoryRecords(): Promise<DirectoryRecord[]> {
  const { data, error } = await supabase.rpc('gsl_admin_directory_records');
  if (error) throw error;
  return (data ?? []) as DirectoryRecord[];
}

export async function loadDirectorySeats(): Promise<DirectorySeat[]> {
  const { data, error } = await supabase.rpc('gsl_admin_directory_seats');
  if (error) throw error;
  return (data ?? []) as DirectorySeat[];
}

export async function loadDirectoryTemplates(): Promise<DirectoryTemplate[]> {
  const { data, error } = await supabase.rpc('gsl_admin_directory_templates');
  if (error) throw error;
  return (data ?? []) as DirectoryTemplate[];
}
