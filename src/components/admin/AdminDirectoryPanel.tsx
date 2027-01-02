import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, RefreshCw } from 'lucide-react';
import {
  distinctValues,
  filterDirectoryRecords,
  loadDirectoryRecords,
  loadDirectorySeats,
  loadDirectoryTemplates,
  type DirectoryFilters,
  type DirectoryRecord,
  type DirectorySeat,
  type DirectoryTemplate,
} from '@/lib/directory';

const selectCls =
  'min-h-[44px] w-full min-w-0 rounded-lg border border-white/10 bg-gray-900 px-2 py-2 text-sm text-white';

function FilterSelect({
  label, value, options, onChange,
}: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs text-gray-400">{label}</span>
      <select className={selectCls} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All</option>
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    </label>
  );
}

const check = (ok: boolean, label: string) => (
  <span className={`mr-2 inline-block text-xs ${ok ? 'text-emerald-300' : 'text-gray-500'}`}>
    {ok ? '✓' : '○'} {label}
  </span>
);

function SeatCard({ seat }: { seat: DirectorySeat }) {
  const label = seat.operator_business_name || seat.operator_email || 'No operator attached';
  const stateCls =
    seat.seat_state === 'locked'
      ? 'text-emerald-300'
      : seat.seat_state === 'seated'
        ? 'text-amber-300'
        : 'text-gray-400';
  return (
    <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
        <p className="min-w-0 truncate font-medium text-white">
          Seat {seat.seat_number} · {label}
        </p>
        <p className={`flex-shrink-0 text-xs font-semibold uppercase tracking-wide ${stateCls}`}>
          {seat.seat_state}
        </p>
      </div>
      {seat.landscaper_id && (
        <p className="mt-2">
          {check(seat.agreement_ok, 'Agreement')}
          {check(seat.payouts_ok, 'Stripe payouts')}
          {check(seat.insurance_ok, 'Verified COI')}
        </p>
      )}
      <p className="mt-1 text-xs text-gray-500">
        Founding import rate {seat.founding_import_rate_percent}% for founding seat holders only.
      </p>
      {seat.notes && <p className="mt-1 break-words text-xs text-gray-500">{seat.notes}</p>}
    </div>
  );
}

export function AdminDirectoryPanel() {
  const [records, setRecords] = useState<DirectoryRecord[] | null>(null);
  const [seats, setSeats] = useState<DirectorySeat[] | null>(null);
  const [templates, setTemplates] = useState<DirectoryTemplate[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<DirectoryFilters>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [r, s, t] = await Promise.all([
        loadDirectoryRecords(),
        loadDirectorySeats(),
        loadDirectoryTemplates(),
      ]);
      setRecords(r);
      setSeats(s);
      setTemplates(t);
    } catch (err: any) {
      setError(err?.message || 'Directory is not available yet. Deploy the Directory migration first.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(
    () => (records ? filterDirectoryRecords(records, filters) : []),
    [records, filters],
  );

  const seatGroups = useMemo(() => {
    const groups = new Map<string, DirectorySeat[]>();
    for (const s of seats ?? []) {
      const key = `${s.market} · ${s.trade}`;
      groups.set(key, [...(groups.get(key) ?? []), s]);
    }
    return [...groups.entries()];
  }, [seats]);

  const set = (patch: Partial<DirectoryFilters>) => setFilters((f) => ({ ...f, ...patch }));

  return (
    <section className="space-y-5 p-4 sm:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-400">Directory</p>
          <h2 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
            <BookOpen className="h-6 w-6 text-emerald-300" /> Directory
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-400">
            Internal records for operators, property managers, realtors, and clients, plus the
            founding seats ledger. Seat state is read live from operator verification. This area
            stores records and templates only. Nothing here sends anything.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-emerald-500/30 px-3 py-2 text-sm text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </header>

      {error && (
        <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-4 text-sm text-amber-100">
          {error}
        </div>
      )}

      <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
        <h3 className="font-semibold text-white">Founding seats</h3>
        <p className="mt-1 text-xs text-gray-500">
          Three seats per trade per market. A seat shows locked only when agreement, Stripe payouts,
          and verified insurance are all complete at read time. A payout override never locks a seat.
          Founder offers are interest led, never a mass pitch.
        </p>
        <div className="mt-4 space-y-5">
          {seatGroups.map(([key, group]) => (
            <div key={key}>
              <p className="mb-2 text-sm font-medium text-gray-300">{key}</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {group.map((s) => (
                  <SeatCard key={s.assignment_id} seat={s} />
                ))}
              </div>
            </div>
          ))}
          {seats !== null && seatGroups.length === 0 && (
            <p className="text-sm text-gray-400">No seat slots yet.</p>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
        <h3 className="font-semibold text-white">Records</h3>
        <p className="mt-1 text-xs text-gray-500">
          {records ? `${filtered.length} of ${records.length} records shown.` : 'Loading records.'}
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FilterSelect label="Lane" value={filters.lane ?? ''} options={records ? distinctValues(records, 'lane') : []} onChange={(v) => set({ lane: v || undefined })} />
          <FilterSelect label="Trade" value={filters.trade ?? ''} options={records ? distinctValues(records, 'trade') : []} onChange={(v) => set({ trade: v || undefined })} />
          <FilterSelect label="Status" value={filters.status ?? ''} options={records ? distinctValues(records, 'status') : []} onChange={(v) => set({ status: v || undefined })} />
          <FilterSelect label="Market" value={filters.market ?? ''} options={records ? distinctValues(records, 'market') : []} onChange={(v) => set({ market: v || undefined })} />
          <FilterSelect label="City" value={filters.city ?? ''} options={records ? distinctValues(records, 'city') : []} onChange={(v) => set({ city: v || undefined })} />
          <FilterSelect label="County" value={filters.county ?? ''} options={records ? distinctValues(records, 'county') : []} onChange={(v) => set({ county: v || undefined })} />
          <FilterSelect label="State" value={filters.state ?? ''} options={records ? distinctValues(records, 'state') : []} onChange={(v) => set({ state: v || undefined })} />
          <label className="block min-w-0">
            <span className="mb-1 block text-xs text-gray-400">Search</span>
            <input
              className={selectCls}
              value={filters.search ?? ''}
              onChange={(e) => set({ search: e.target.value || undefined })}
              placeholder="Name, company, contact, notes"
            />
          </label>
        </div>
        <div className="mt-4 space-y-3">
          {filtered.map((r) => (
            <div key={r.id} className="flex flex-col gap-2 border-b border-white/5 pb-3 text-sm sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="truncate font-medium text-white">{r.company || r.name}</p>
                <p className="mt-0.5 truncate text-xs text-gray-500">
                  {r.lane}{r.trade ? ` · ${r.trade}` : ''} · {r.status}
                  {r.decision_maker_name ? ` · Decision maker: ${r.decision_maker_name}` : ''}
                </p>
                <p className="mt-0.5 break-words text-xs text-gray-600">{r.notes}</p>
              </div>
              <div className="flex-shrink-0 text-left sm:text-right">
                <p className="text-xs text-gray-400">{[r.city, r.state].filter(Boolean).join(', ')}{r.market ? ` · ${r.market}` : ''}</p>
                <p className="mt-0.5 break-all text-xs text-gray-500">{r.email || r.phone || r.website || 'No contact on record'}</p>
                <p className="mt-0.5 text-xs text-gray-600">Best channel: {r.best_channel} · Source: {r.source_file}</p>
              </div>
            </div>
          ))}
          {records !== null && filtered.length === 0 && (
            <p className="text-sm text-gray-400">No records match these filters.</p>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
        <h3 className="font-semibold text-white">Templates by lane</h3>
        <p className="mt-1 text-xs text-gray-500">Stored only. No template in this area can be sent from this build.</p>
        <div className="mt-4 space-y-3">
          {(templates ?? []).map((t) => (
            <div key={t.id} className="border-b border-white/5 pb-3 text-sm">
              <p className="font-medium text-white">{t.lane} · {t.name}</p>
              {t.subject && <p className="mt-0.5 text-xs text-gray-400">{t.subject}</p>}
              <p className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-500">{t.body}</p>
            </div>
          ))}
          {templates !== null && templates.length === 0 && (
            <p className="text-sm text-gray-400">
              No templates are stored yet. No approved Directory lane template text exists in the
              project records, so V1 seeds none rather than inventing outreach copy.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

export default AdminDirectoryPanel;
