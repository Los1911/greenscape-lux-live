import React, { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { clientPaidAmount } from '@/lib/metrics';
import { sourceLabelForRow } from '@/lib/sourceAttribution';

// ── Client source report (Dec 26, 2026) ────────────────────────────────
// "Where do clients come from?" answered from real records: every quote
// request and job carries a first-touch source stamp (UTM / referrer,
// or the self-reported "how did you hear about us" answer). This report
// groups quotes, converted jobs, and paid revenue by that channel.
// Counts reconcile to the rows fetched: the totals row is the sum of
// the channel rows. Test jobs are excluded, matching the rest of admin
// reporting (src/lib/metrics.ts).

interface SourceRow {
  label: string;
  quotes: number;
  jobs: number;
  revenue: number;
  selfReported: number;
}

const LABEL_DISPLAY: Record<string, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  google: 'Google',
  nextdoor: 'Nextdoor',
  partner: 'Partner / realtor',
  referral: 'Referral / word of mouth',
  direct: 'Direct (no source tag)',
  other: 'Other tagged source',
  unknown: 'Not recorded (before tracking)',
};

export default function SourceReport({ days }: { days: number }) {
  const [rows, setRows] = useState<SourceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const start = new Date();
        start.setDate(start.getDate() - days);
        const since = start.toISOString();

        const { data: quotes, error: qErr } = await supabase
          .from('quotes')
          .select('id, source, utm_source, referrer, heard_from, created_at')
          .gte('created_at', since);
        if (qErr) throw qErr;

        const { data: jobs, error: jErr } = await supabase
          .from('jobs')
          .select(
            'id, source, utm_source, referrer, heard_from, client_paid, payment_status, payment_amount_cents, total_amount, price, is_test_data, created_at'
          )
          .gte('created_at', since);
        if (jErr) throw jErr;

        const buckets = new Map<string, SourceRow>();
        const bucketFor = (label: string): SourceRow => {
          let b = buckets.get(label);
          if (!b) {
            b = { label, quotes: 0, jobs: 0, revenue: 0, selfReported: 0 };
            buckets.set(label, b);
          }
          return b;
        };

        for (const q of quotes || []) {
          const s = sourceLabelForRow(q as any);
          const b = bucketFor(s.label);
          b.quotes += 1;
          if (s.selfReported) b.selfReported += 1;
        }
        for (const j of jobs || []) {
          if ((j as any).is_test_data === true) continue; // excluded like everywhere else in admin
          const s = sourceLabelForRow(j as any);
          const b = bucketFor(s.label);
          b.jobs += 1;
          b.revenue += clientPaidAmount(j as any);
          if (s.selfReported) b.selfReported += 1;
        }

        const sorted = [...buckets.values()].sort(
          (a, b) => b.quotes + b.jobs - (a.quotes + a.jobs) || b.revenue - a.revenue
        );
        if (!cancelled) setRows(sorted);
      } catch (e: any) {
        console.error('Source report failed:', e);
        if (!cancelled) setError('Source data could not load. No numbers are shown rather than estimated ones.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [days]);

  if (loading) return <p className="text-center py-8 text-gray-500">Loading source data…</p>;
  if (error) return <p className="text-center py-8 text-red-500">{error}</p>;

  const totals = rows.reduce(
    (acc, r) => ({
      quotes: acc.quotes + r.quotes,
      jobs: acc.jobs + r.jobs,
      revenue: acc.revenue + r.revenue,
    }),
    { quotes: 0, jobs: 0, revenue: 0 }
  );

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left">
              <th className="py-2 pr-3 font-semibold text-gray-700">Source</th>
              <th className="py-2 pr-3 font-semibold text-gray-700 text-right">Quote requests</th>
              <th className="py-2 pr-3 font-semibold text-gray-700 text-right">Jobs</th>
              <th className="py-2 font-semibold text-gray-700 text-right">Paid revenue</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-b border-gray-100">
                <td className="py-2 pr-3 text-gray-800">
                  {LABEL_DISPLAY[r.label] || r.label}
                  {r.selfReported > 0 && (
                    <span className="text-gray-400" title="Count includes self-reported 'how did you hear about us' answers">
                      {' '}
                      (incl. {r.selfReported} self-reported)
                    </span>
                  )}
                </td>
                <td className="py-2 pr-3 text-right text-gray-800">{r.quotes}</td>
                <td className="py-2 pr-3 text-right text-gray-800">{r.jobs}</td>
                <td className="py-2 text-right text-gray-800">${r.revenue.toFixed(2)}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td className="py-2 pr-3 text-gray-900">Total (last {days} days)</td>
              <td className="py-2 pr-3 text-right text-gray-900">{totals.quotes}</td>
              <td className="py-2 pr-3 text-right text-gray-900">{totals.jobs}</td>
              <td className="py-2 text-right text-gray-900">${totals.revenue.toFixed(2)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-xs text-gray-400 mt-4">
        Source is the first-touch channel captured when the visitor first arrived (tagged link or
        referring site). When no tag exists, the client's own "How did you hear about us?" answer is
        used and marked self-reported. Records from before Dec 26, 2026 have no stamp and appear as
        "Not recorded". Test jobs are excluded.
      </p>
    </div>
  );
}
