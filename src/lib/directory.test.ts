import { describe, it, expect } from 'vitest';
import {
  deriveSeatState,
  filterDirectoryRecords,
  isVerificationComplete,
  type DirectoryRecord,
} from './directory';

const rec = (over: Partial<DirectoryRecord>): DirectoryRecord => ({
  id: 'x', name: 'Name', company: null, decision_maker_name: null, decision_maker_role: null,
  email: null, phone: null, form_url: null, website: null, social_handle: null,
  best_channel: 'unknown', sender_identity: null, lane: 'operator', trade: 'lawn',
  status: 'prospect', market: 'Charlotte', city: 'Charlotte', county: null, state: 'NC',
  service_area: null, notes: null, source_file: 'f.md', source_key: 'k',
  landscaper_id: null, last_touch_at: null, ...over,
});

describe('directory seat state derivation', () => {
  it('open when nobody is attached', () => {
    expect(deriveSeatState({ landscaper_id: null, agreement_ok: true, payouts_ok: true, insurance_ok: true })).toBe('open');
  });
  it('locked only when every verification item is complete', () => {
    expect(deriveSeatState({ landscaper_id: 'a', agreement_ok: true, payouts_ok: true, insurance_ok: true })).toBe('locked');
    expect(isVerificationComplete({ agreement_ok: true, payouts_ok: true, insurance_ok: true })).toBe(true);
  });
  it('override only operator stays seated, never locked', () => {
    // Payouts not live is the override case: the override is not an input
    // to this derivation at all, so it can never produce locked.
    expect(deriveSeatState({ landscaper_id: 'a', agreement_ok: true, payouts_ok: false, insurance_ok: true })).toBe('seated');
  });
  it('any missing item keeps the seat seated', () => {
    expect(deriveSeatState({ landscaper_id: 'a', agreement_ok: false, payouts_ok: true, insurance_ok: true })).toBe('seated');
    expect(deriveSeatState({ landscaper_id: 'a', agreement_ok: true, payouts_ok: true, insurance_ok: false })).toBe('seated');
  });
});

describe('directory record filtering', () => {
  const rows = [
    rec({ name: 'Alpha Lawn', lane: 'operator', trade: 'lawn', city: 'Charlotte', county: 'Mecklenburg', state: 'NC', market: 'Charlotte', status: 'prospect' }),
    rec({ name: 'Beta Trash', lane: 'operator', trade: 'trash_out', city: 'Charlotte', county: null, state: 'NC', market: 'Charlotte', status: 'watch' }),
    rec({ name: 'Gamma PM', lane: 'property_manager', trade: null, city: 'Columbia', county: null, state: 'SC', market: 'Columbia', status: 'prospect', notes: 'grounds contracts' }),
  ];
  it('empty filters return everything', () => {
    expect(filterDirectoryRecords(rows, {})).toHaveLength(3);
  });
  it('combined filters apply together', () => {
    expect(filterDirectoryRecords(rows, { lane: 'operator', trade: 'lawn', state: 'NC', city: 'Charlotte', county: 'Mecklenburg', market: 'Charlotte', status: 'prospect' }).map((r) => r.name)).toEqual(['Alpha Lawn']);
    expect(filterDirectoryRecords(rows, { lane: 'operator', state: 'SC' })).toHaveLength(0);
  });
  it('text search reads notes and names', () => {
    expect(filterDirectoryRecords(rows, { search: 'grounds' }).map((r) => r.name)).toEqual(['Gamma PM']);
    expect(filterDirectoryRecords(rows, { search: 'beta' }).map((r) => r.name)).toEqual(['Beta Trash']);
  });
});
