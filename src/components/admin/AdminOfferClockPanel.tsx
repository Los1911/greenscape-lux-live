import React, { useCallback, useEffect, useState } from 'react';
import { Clock, RefreshCw } from 'lucide-react';
import {
  loadAdminOfferOverview,
  type AdminOfferOverviewRow,
} from '@/lib/jobOffers';

const formatDateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';

function ageLabel(from: string | null, now: number): string {
  if (!from) return '—';
  const minutes = Math.max(
    0,
    Math.floor((now - new Date(from).getTime()) / 60000),
  );
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function deadlineLabel(row: AdminOfferOverviewRow, now: number): string {
  if (row.status === 'expired') {
    return `Expired ${formatDateTime(row.responded_at ?? row.expires_at)}`;
  }
  if (!row.expires_at) return 'No deadline set';
  const ms = new Date(row.expires_at).getTime() - now;
  if (ms <= 0) return `Deadline passed ${formatDateTime(row.expires_at)}`;
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `${minutes}m left · ${formatDateTime(row.expires_at)}`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m left · ${formatDateTime(row.expires_at)}`;
}

const operatorLabel = (row: AdminOfferOverviewRow) =>
  row.operator_business_name || row.operator_email || row.landscaper_id;

const jobLabel = (row: AdminOfferOverviewRow) =>
  row.job_service_name || row.job_customer_name || row.job_id;

export function AdminOfferClockPanel() {
  const [rows, setRows] = useState<AdminOfferOverviewRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRows(await loadAdminOfferOverview());
      setNow(Date.now());
    } catch (err: any) {
      setError(
        err?.message ||
          'Offer overview is not available yet. Deploy the offer clock migration first.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const open = (rows ?? []).filter((row) => row.status === 'offered');
  const expired = (rows ?? []).filter((row) => row.status === 'expired');

  const renderRow = (row: AdminOfferOverviewRow) => (
    <div
      key={row.assignment_id}
      className="flex flex-col gap-2 border-b border-white/5 pb-3 text-sm sm:flex-row sm:items-start sm:justify-between"
    >
      <div className="min-w-0">
        <p className="truncate font-medium text-white">{operatorLabel(row)}</p>
        <p className="mt-0.5 truncate text-xs text-gray-500">
          {jobLabel(row)}
          {row.job_customer_name && row.job_service_name
            ? ` · ${row.job_customer_name}`
            : ''}
        </p>
        <p className="mt-0.5 break-all text-xs text-gray-600">{row.job_id}</p>
      </div>
      <div className="flex-shrink-0 text-left sm:text-right">
        <p className="text-xs text-gray-400">
          Offered {formatDateTime(row.offered_at)} · age {ageLabel(row.offered_at, now)}
        </p>
        <p
          className={`mt-0.5 text-xs font-medium ${
            row.status === 'expired'
              ? 'text-red-300'
              : row.expires_at && new Date(row.expires_at).getTime() - now <= 0
                ? 'text-amber-300'
                : 'text-emerald-300'
          }`}
        >
          {deadlineLabel(row, now)}
        </p>
      </div>
    </div>
  );

  return (
    <section className="space-y-5 p-4 sm:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-400">
            Job management
          </p>
          <h2 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
            <Clock className="h-6 w-6 text-emerald-300" /> Job Offers
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-400">
            Open offers carry a 24 hour response deadline. The hourly sweep
            expires offers past deadline and returns the job to the
            available pool. Expiry never offers the job to anyone else.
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
        <div
          role="alert"
          className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-4 text-sm text-amber-100"
        >
          {error}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4">
          <p className="text-sm text-gray-400">Open offers</p>
          <p className="mt-1 text-2xl font-bold text-white">{open.length}</p>
        </div>
        <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4">
          <p className="text-sm text-gray-400">Recent expirations shown</p>
          <p className="mt-1 text-2xl font-bold text-white">{expired.length}</p>
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
        <h3 className="font-semibold text-white">Open offers</h3>
        <div className="mt-4 space-y-3">
          {rows !== null && open.length === 0 && (
            <p className="text-sm text-gray-400">No open offers right now.</p>
          )}
          {open.map(renderRow)}
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
        <h3 className="font-semibold text-white">Recent expirations</h3>
        <div className="mt-4 space-y-3">
          {rows !== null && expired.length === 0 && (
            <p className="text-sm text-gray-400">No offers have expired yet.</p>
          )}
          {expired.map(renderRow)}
        </div>
      </div>
    </section>
  );
}

export default AdminOfferClockPanel;
