import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { RefreshCw, AlertTriangle, Clock3, CalendarClock, ClipboardList, PhoneCall, XCircle } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { AdminProspectTracker } from '@/components/admin/AdminProspectTracker';
import { verifiedPayingClientCount } from '@/lib/dispatchReadiness';

type QuoteRequest = {
  id: string;
  display_id: string | null;
  name: string | null;
  services: string[] | null;
  status: string | null;
  created_at: string;
  updated_at: string | null;
  preferred_date: string | null;
};

type Job = {
  id: string;
  display_id: string | null;
  customer_name: string | null;
  service_name: string | null;
  service_type: string | null;
  status: string | null;
  created_at: string;
  updated_at: string | null;
  preferred_date: string | null;
  scheduled_date: string | null;
  quote_request_id: string | null;
  is_stale: boolean | null;
  hidden_from_dashboard: boolean | null;
  is_archived: boolean | null;
  is_test_data: boolean | null;
  payment_status: string | null;
  client_user_id: string | null;
  user_id: string | null;
  client_email: string | null;
  price: number | null;
  admin_price: number | null;
  refund_id: string | null;
};

const terminalStatuses = new Set(['completed', 'cancelled', 'rejected', 'archived']);
const today = () => new Date(new Date().toDateString());
const daysSince = (value?: string | null) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.max(0, Math.floor((today().getTime() - date.getTime()) / 86400000));
};
const formatDate = (value?: string | null) => value
  ? new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  : 'No date set';

export function AdminClientGrowthPanel() {
  const { toast } = useToast();
  const [quotes, setQuotes] = useState<QuoteRequest[]>([]);
  const [quoteActionLoading, setQuoteActionLoading] = useState<string | null>(null);
  const [quoteCloseConfirmId, setQuoteCloseConfirmId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);
  const [sourceCounts, setSourceCounts] = useState<Array<[string, number]>>([]);

  const loadPipeline = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [quoteResult, jobResult, prospectResult] = await Promise.all([
      supabase.from('quote_requests')
        .select('id, display_id, name, services, status, created_at, updated_at, preferred_date')
        .in('status', ['pending', 'contacted'])
        .order('created_at', { ascending: true }),
      supabase.from('jobs')
        .select('id, display_id, customer_name, service_name, service_type, status, created_at, updated_at, preferred_date, scheduled_date, quote_request_id, is_stale, hidden_from_dashboard, is_archived, is_test_data, payment_status, client_user_id, user_id, client_email, price, admin_price, refund_id')
        .order('created_at', { ascending: true }),
      supabase.from('client_prospects').select('lead_source, stage'),
    ]);

    if (quoteResult.error || jobResult.error) {
      setError(quoteResult.error?.message || jobResult.error?.message || 'Could not load the pipeline.');
      setLoading(false);
      return;
    }

    setQuotes((quoteResult.data || []) as QuoteRequest[]);
    const counts = new Map<string, number>();
    ((prospectResult.data || []) as any[]).forEach((r) => counts.set(r.lead_source || 'other', (counts.get(r.lead_source || 'other') || 0) + 1));
    setSourceCounts([...counts.entries()].sort((a,b)=>b[1]-a[1]));
    setJobs(((jobResult.data || []) as Job[]).filter((job) => job.is_test_data !== true));
    setLastRefreshed(new Date());
    setLoading(false);
  }, []);

  useEffect(() => { void loadPipeline(); }, [loadPipeline]);

  // Quote-request close-out (Finding Q): persist a status change on
  // quote_requests. 'contacted' keeps the request in this list; 'closed'
  // removes it (this list only loads pending/contacted).
  const handleQuoteRequestStatus = async (quote: QuoteRequest, newStatus: 'contacted' | 'closed') => {
    setQuoteActionLoading(quote.id);
    try {
      const { error: updateError } = await supabase
        .from('quote_requests')
        .update({ status: newStatus, updated_at: new Date().toISOString() })
        .eq('id', quote.id);
      if (updateError) throw updateError;

      if (newStatus === 'closed') {
        setQuotes((prev) => prev.filter((q) => q.id !== quote.id));
      } else {
        setQuotes((prev) => prev.map((q) => (q.id === quote.id ? { ...q, status: newStatus } : q)));
      }
      setQuoteCloseConfirmId(null);
      toast({
        title: newStatus === 'closed' ? 'Quote Request Closed' : 'Marked as Contacted',
        description: newStatus === 'closed'
          ? `The quote request from ${quote.name || 'this customer'} has been closed.`
          : `${quote.name || 'This customer'} has been marked as contacted.`,
      });
    } catch (e: any) {
      console.error('[ClientGrowth] Quote request status update failed:', e);
      toast({
        title: 'Update Failed',
        description: e?.message || 'Could not update the quote request. It has not been changed.',
        variant: 'destructive',
      });
    } finally {
      setQuoteActionLoading(null);
    }
  };

  const openJobs = useMemo(
    () => jobs.filter((job) => !terminalStatuses.has((job.status || '').toLowerCase())),
    [jobs]
  );
  const paidJobs = jobs.filter((j) => j.payment_status === 'paid');
  const overdueCount = openJobs.filter((job) => Boolean(job.scheduled_date && new Date(job.scheduled_date) < today())).length;
  const needsSchedulingCount = openJobs.filter((job) => !job.scheduled_date && job.preferred_date && new Date(job.preferred_date) < today()).length;
  const paidIdentities = new Set(paidJobs.map((j) => j.client_user_id || j.user_id || (j.client_email || '').toLowerCase()).filter(Boolean)).size;
  const clientRecords = (() => {
    const map = new Map<string, {key:string; name:string; email:string; jobs:number; paid:number; completedPaid:number; last:string}>();
    for (const j of jobs) {
      const key = (j.client_email || '').toLowerCase() || j.client_user_id || j.user_id || (j.customer_name || '').toLowerCase();
      if (!key) continue;
      const r = map.get(key) || {key, name: j.customer_name || 'Client', email: j.client_email || '', jobs:0, paid:0, completedPaid:0, last:''};
      r.jobs++; if (j.payment_status==='paid') r.paid++;
      if (j.payment_status==='paid' && ['completed','approved'].includes((j.status||'').toLowerCase()) && !j.refund_id) r.completedPaid++;
      if ((j.created_at||'') > r.last) r.last = j.created_at;
      map.set(key, r);
    }
    return [...map.values()].sort((a,b)=>b.completedPaid-a.completedPaid || b.paid-a.paid || b.jobs-a.jobs).slice(0,20);
  })();
  const hiddenCount = openJobs.filter((job) => job.is_stale || job.hidden_from_dashboard || job.is_archived).length;
  const verifiedPayingClients = verifiedPayingClientCount(jobs);
  const pricedJobs = jobs.filter((j) => Number(j.admin_price || j.price || 0) > 0);
  const quoteToPaid = pricedJobs.length ? Math.round((paidJobs.length / pricedJobs.length) * 100) : 0;

  const rowClass = 'rounded-xl border border-white/10 bg-gray-950/70 p-4';
  const text = 'text-sm text-gray-300';

  return (
    <section className="space-y-5 p-4 sm:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-400">Growth & operations</p>
          <h2 className="mt-1 text-2xl font-bold text-white">Client Growth Pipeline</h2>
          <p className="mt-1 text-sm text-gray-400">A daily work queue for turning inquiries into completed, repeat clients.</p>
        </div>
        <button type="button" onClick={() => void loadPipeline()} disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/30 px-3 py-2 text-sm text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50">
          <RefreshCw className={'h-4 w-4 ' + (loading ? 'animate-spin' : '')} /> Refresh
        </button>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/30 p-4 sm:col-span-2">
          <p className="text-sm text-emerald-200">March 20, 2027 target</p>
          <p className="mt-1 text-3xl font-bold text-white">{verifiedPayingClients} / 100 <span className="text-base font-medium text-gray-400">verified paying clients</span></p>
          <p className="mt-2 text-xs text-gray-400">Distinct non-test clients with a paid and completed or approved job, not cancelled or refunded. Paid identities needing reconciliation: {paidIdentities} paid, {verifiedPayingClients} verified completed. Unverified paid jobs do not count toward 100. Pace: 2 Dec 21 · 5 Dec 28 · 15 Jan 15 · 40 Feb 1 · 70 Mar 1 · 100 Mar 20.</p>
        </div>
        <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4">
          <p className="text-sm text-gray-400">Open inquiries</p>
          <p className="mt-1 text-3xl font-bold text-white">{quotes.length}</p>
          <p className="text-xs text-gray-500">Pending or contacted, oldest first</p>
        </div>
        <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4">
          <p className="text-sm text-gray-400">Open jobs needing attention</p>
          <p className="mt-1 text-3xl font-bold text-white">{openJobs.length}</p>
          <p className="text-xs text-gray-500">{overdueCount} past confirmed service date · {needsSchedulingCount} needs scheduling (preferred date passed, no confirmed date) · {hiddenCount} stale or hidden</p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className={rowClass}><p className="text-sm text-gray-400">Priced jobs</p><p className="mt-1 text-3xl font-bold text-white">{pricedJobs.length}</p><p className="text-xs text-gray-500">Quote-to-paid proxy: {quoteToPaid}%</p></div>
        <div className={rowClass}><p className="text-sm text-gray-400">Paid jobs</p><p className="mt-1 text-3xl font-bold text-white">{paidJobs.length}</p><p className="text-xs text-gray-500">Test jobs excluded</p></div>
        <div className={rowClass}><p className="text-sm text-gray-400">Lead sources tracked</p><p className="mt-2 text-sm text-gray-300">{sourceCounts.length ? sourceCounts.map(([s,n]) => `${s}: ${n}`).join(' · ') : 'No prospect sources recorded yet'}</p><p className="text-xs text-gray-500">Record source on every prospect</p></div>
      </div>
      <div className={rowClass}>
        <h3 className="font-semibold text-white">Unified client records</h3>
        <p className="text-xs text-gray-500">One record per client identity across job history. Verified only after paid completion.</p>
        <div className="mt-2 space-y-1">
          {clientRecords.map((r) => (
            <p key={r.key} className="text-sm text-gray-300">{r.name}{r.email ? ` · ${r.email}` : ''} · {r.jobs} jobs · {r.paid} paid · {r.completedPaid > 0 ? 'verified paying client' : 'not verified yet'}</p>
          ))}
          {clientRecords.length===0 && <p className="text-sm text-gray-500">No client job history yet.</p>}
        </div>
      </div>
      <AdminProspectTracker />

      {error && <div role="alert" className="rounded-lg border border-red-500/30 bg-red-950/30 p-3 text-sm text-red-200">{error}</div>}

      <div className="rounded-xl border border-amber-500/25 bg-amber-950/20 p-4">
        <div className="flex gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
          <div>
            <h3 className="font-semibold text-amber-100">A lead is not done until its outcome is recorded</h3>
            <p className="mt-1 text-sm text-amber-100/75">This page keeps pending inquiries and open jobs visible, including stale or hidden jobs. It does not send reminders or contact prospects. Quote requests can be marked contacted or closed from the list below, and that outcome is recorded on the request.</p>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-white"><ClipboardList className="h-5 w-5 text-emerald-400" /> Inquiries to work</h3>
        {!loading && quotes.length === 0 && <div className={rowClass}><p className={text}>No pending or contacted quote requests.</p></div>}
        {quotes.map((quote) => {
          const age = daysSince(quote.created_at) || 0;
          const linkedJobs = jobs.filter((job) => job.quote_request_id === quote.id);
          const linkedStatus = linkedJobs.map((job) => job.status || 'unknown').join(', ');
          const targetDate = quote.preferred_date;
          const overdue = Boolean(targetDate && new Date(targetDate) < today());
          return (
            <article key={quote.id} className={rowClass + (age >= 3 || overdue ? ' border-amber-500/30' : '')}>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-white">{quote.display_id || 'Quote request'}</span>
                    <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-200">{quote.status || 'pending'}</span>
                    {age >= 3 && <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-xs text-red-200">{age} days open</span>}
                  </div>
                  <p className="mt-1 text-sm text-gray-300">{quote.name || 'Name not provided'} · {(quote.services || []).join(', ') || 'Service not specified'}</p>
                  <p className="mt-1 text-xs text-gray-500">Related job: {linkedStatus || 'none'} · Opened {formatDate(quote.created_at)}</p>
                </div>
                <div className="text-left sm:text-right">
                  <p className={'flex items-center gap-1 text-sm ' + (overdue ? 'text-red-300' : 'text-gray-300')}><CalendarClock className="h-4 w-4" /> Preferred: {formatDate(targetDate)}</p>
                  <p className="mt-1 flex items-center gap-1 text-xs text-gray-500 sm:justify-end"><Clock3 className="h-3.5 w-3.5" /> Updated {formatDate(quote.updated_at || quote.created_at)}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {quote.status !== 'contacted' && (
                  <button
                    type="button"
                    disabled={quoteActionLoading === quote.id}
                    onClick={() => void handleQuoteRequestStatus(quote, 'contacted')}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-emerald-500/40 px-3 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50 sm:min-h-0"
                  >
                    <PhoneCall className="h-3.5 w-3.5" /> Mark Contacted
                  </button>
                )}
                {quoteCloseConfirmId === quote.id ? (
                  <>
                    <button
                      type="button"
                      disabled={quoteActionLoading === quote.id}
                      onClick={() => void handleQuoteRequestStatus(quote, 'closed')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-50 sm:min-h-0"
                    >
                      Confirm Close
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuoteCloseConfirmId(null)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 py-2 text-xs text-gray-400 hover:text-gray-200 sm:min-h-0"
                    >
                      Keep Open
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={quoteActionLoading === quote.id}
                    onClick={() => setQuoteCloseConfirmId(quote.id)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-gray-600 px-3 py-2 text-xs font-medium text-gray-300 hover:bg-gray-700/40 disabled:opacity-50 sm:min-h-0"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Close Request
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      <div className="space-y-3">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-white"><Clock3 className="h-5 w-5 text-emerald-400" /> Open jobs, including stale</h3>
        {!loading && openJobs.length === 0 && <div className={rowClass}><p className={text}>No open jobs.</p></div>}
        {openJobs.map((job) => {
          const dueDate = job.scheduled_date || job.preferred_date;
          const overdue = Boolean(dueDate && new Date(dueDate) < today());
          const aging = daysSince(job.updated_at || job.created_at) || 0;
          const needsReview = Boolean(job.is_stale || job.hidden_from_dashboard || job.is_archived);
          return (
            <article key={job.id} className={rowClass + (needsReview || overdue || aging >= 7 ? ' border-amber-500/30' : '')}>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-white">{job.display_id || 'Job'}</span>
                    <span className="rounded-full bg-sky-500/10 px-2 py-0.5 text-xs text-sky-200">{job.status || 'unknown'}</span>
                    {needsReview && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-200">Hidden/stale — review</span>}
                    {overdue && <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-xs text-red-200">Past target date</span>}
                  </div>
                  <p className="mt-1 text-sm text-gray-300">{job.customer_name || 'Name not provided'} · {job.service_name || job.service_type || 'Service not specified'}</p>
                  <p className="mt-1 text-xs text-gray-500">Last updated {formatDate(job.updated_at || job.created_at)} · {aging} days since update</p>
                </div>
                <p className={'flex items-center gap-1 text-sm ' + (overdue ? 'text-red-300' : 'text-gray-300')}><CalendarClock className="h-4 w-4" /> Target: {formatDate(dueDate)}</p>
              </div>
            </article>
          );
        })}
      </div>

      <p className="text-xs text-gray-500">Jobs on this page are read-only; quote requests can be marked contacted or closed. Last refreshed: {lastRefreshed ? lastRefreshed.toLocaleTimeString() : 'not yet'}.</p>
    </section>
  );
}

export default AdminClientGrowthPanel;
