import React, { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { CalendarClock, Check, ChevronDown, Plus, RefreshCw, Users } from 'lucide-react';

type Stage = 'new' | 'contacted' | 'qualified' | 'quoted' | 'won' | 'lost';
type LeadSource = 'website' | 'google' | 'nextdoor' | 'yelp' | 'instagram' | 'facebook' | 'referral' | 'hoa' | 'property_manager' | 'neighborhood' | 'partner' | 'greenpal' | 'thumbtack' | 'outbound' | 'other';

type Prospect = {
  id: string;
  name: string;
  company_or_property: string | null;
  email: string | null;
  phone: string | null;
  lead_source: LeadSource;
  service_interest: string | null;
  stage: Stage;
  last_contacted_at: string | null;
  next_follow_up_at: string | null;
  notes: string | null;
  created_at: string;
};

type Draft = { stage: Stage; next_follow_up_at: string };

const stageLabels: Record<Stage, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  quoted: 'Quoted',
  won: 'Won',
  lost: 'Lost',
};
const sources: Array<{ value: LeadSource; label: string }> = [
  { value: 'website', label: 'Website' },
  { value: 'google', label: 'Google' },
  { value: 'nextdoor', label: 'Nextdoor' },
  { value: 'yelp', label: 'Yelp' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'greenpal', label: 'GreenPal' },
  { value: 'thumbtack', label: 'Thumbtack' },
  { value: 'referral', label: 'Referral' },
  { value: 'hoa', label: 'HOA' },
  { value: 'property_manager', label: 'Property manager' },
  { value: 'neighborhood', label: 'Neighborhood' },
  { value: 'partner', label: 'Partner' },
  { value: 'outbound', label: 'Outbound' },
  { value: 'other', label: 'Other' },
];
const stages: Stage[] = ['new', 'contacted', 'qualified', 'quoted', 'won', 'lost'];
const dateOnly = (value: string | null) => value ? value.slice(0, 10) : '';
const formatDate = (value: string | null) => value
  ? new Date(value + (value.length === 10 ? 'T12:00:00' : '')).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  : 'No follow-up set';

export function AdminProspectTracker() {
  const [prospects, setProspects] = useState<Prospect[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [form, setForm] = useState({
    name: '',
    company_or_property: '',
    email: '',
    phone: '',
    lead_source: 'other' as LeadSource,
    service_interest: '',
    next_follow_up_at: '',
    notes: '',
  });

  const loadProspects = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: loadError } = await supabase
      .from('client_prospects')
      .select('id, name, company_or_property, email, phone, lead_source, service_interest, stage, last_contacted_at, next_follow_up_at, notes, created_at')
      .order('next_follow_up_at', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true });

    if (loadError) {
      setError('Prospect tracker needs its reviewed database migration before it can load.');
      setLoading(false);
      return;
    }
    const rows = (data || []) as Prospect[];
    setProspects(rows);
    setDrafts(Object.fromEntries(rows.map((row) => [row.id, {
      stage: row.stage,
      next_follow_up_at: dateOnly(row.next_follow_up_at),
    }])));
    setLoading(false);
  }, []);

  useEffect(() => { void loadProspects(); }, [loadProspects]);

  const openProspects = useMemo(() => prospects.filter((row) => row.stage !== 'won' && row.stage !== 'lost'), [prospects]);
  const wonCount = prospects.filter((row) => row.stage === 'won').length;
  const daysToGoal = Math.max(0, Math.ceil((new Date(2027, 3, 1).getTime() - Date.now()) / 86400000));
  const weeklyWinsNeeded = daysToGoal > 0 ? Math.ceil(Math.max(0, 100 - wonCount) * 7 / daysToGoal) : Math.max(0, 100 - wonCount);
  const dueCount = openProspects.filter((row) => row.next_follow_up_at && row.next_follow_up_at <= new Date().toISOString().slice(0, 10)).length;
  const visibleProspects = showClosed ? prospects : openProspects;

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) {
      setError('Your admin session could not be verified. Sign in again and retry.');
      setSaving(false);
      return;
    }

    const { error: insertError } = await supabase.from('client_prospects').insert({
      name: form.name.trim(),
      company_or_property: form.company_or_property.trim() || null,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      lead_source: form.lead_source,
      service_interest: form.service_interest.trim() || null,
      stage: 'new',
      next_follow_up_at: form.next_follow_up_at || null,
      notes: form.notes.trim() || null,
      created_by: authData.user.id,
    });

    if (insertError) {
      setError(insertError.message);
      setSaving(false);
      return;
    }
    setForm({ name: '', company_or_property: '', email: '', phone: '', lead_source: 'other', service_interest: '', next_follow_up_at: '', notes: '' });
    setShowForm(false);
    setNotice('Prospect added to the follow-up queue.');
    setSaving(false);
    await loadProspects();
  };

  const saveDraft = async (row: Prospect) => {
    const draft = drafts[row.id];
    if (!draft || (draft.stage === row.stage && draft.next_follow_up_at === dateOnly(row.next_follow_up_at))) return;
    setSavingId(row.id);
    setError(null);
    setNotice(null);
    const justContacted = draft.stage === 'contacted' && row.stage !== 'contacted';
    const { error: updateError } = await supabase.from('client_prospects').update({
      stage: draft.stage,
      next_follow_up_at: draft.next_follow_up_at || null,
      last_contacted_at: justContacted ? new Date().toISOString() : row.last_contacted_at,
      updated_at: new Date().toISOString(),
    }).eq('id', row.id);

    if (updateError) {
      setError(updateError.message);
      setSavingId(null);
      return;
    }
    setNotice('Prospect updated.');
    setSavingId(null);
    await loadProspects();
  };

  return (
    <section className="space-y-4 rounded-2xl border border-emerald-500/20 bg-black/35 p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold text-white"><Users className="h-5 w-5 text-emerald-400" /> Prospect tracker</h3>
          <p className="mt-1 text-sm text-gray-400">Track each opportunity before it becomes a quote request. Follow-up dates keep the pipeline from going stale.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void loadProspects()} disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-gray-300 hover:bg-white/5 disabled:opacity-50">
            <RefreshCw className={'h-4 w-4 ' + (loading ? 'animate-spin' : '')} /> Refresh
          </button>
          <button type="button" onClick={() => setShowForm((value) => !value)}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-500">
            <Plus className="h-4 w-4" /> Add prospect
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/25 p-3">
          <p className="text-xs uppercase tracking-wide text-emerald-200/70">March 31, 2027 goal</p>
          <p className="mt-1 text-2xl font-bold text-white">{wonCount} <span className="text-sm font-medium text-gray-400">/ 100 client wins</span></p>
        </div>
        <div className="rounded-xl border border-white/10 bg-gray-950/70 p-3">
          <p className="text-xs uppercase tracking-wide text-gray-500">Open prospects</p>
          <p className="mt-1 text-2xl font-bold text-white">{openProspects.length}</p>
        </div>
        <div className="rounded-xl border border-amber-500/20 bg-amber-950/15 p-3">
          <p className="text-xs uppercase tracking-wide text-amber-200/70">Follow-ups due</p>
          <p className="mt-1 text-2xl font-bold text-white">{dueCount}</p>
        </div>
        <div className="rounded-xl border border-sky-500/20 bg-sky-950/15 p-3">
          <p className="text-xs uppercase tracking-wide text-sky-200/70">Wins needed per week</p>
          <p className="mt-1 text-2xl font-bold text-white">{daysToGoal > 0 ? weeklyWinsNeeded : 'Deadline passed'}</p>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleCreate} className="grid gap-3 rounded-xl border border-emerald-500/20 bg-gray-950/80 p-4 sm:grid-cols-2">
          <label className="text-sm text-gray-300">Name *
            <input required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black px-3 py-2 text-white outline-none focus:border-emerald-500" />
          </label>
          <label className="text-sm text-gray-300">Company, HOA, or property
            <input maxLength={180} value={form.company_or_property} onChange={(e) => setForm({ ...form, company_or_property: e.target.value })}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black px-3 py-2 text-white outline-none focus:border-emerald-500" />
          </label>
          <label className="text-sm text-gray-300">Email
            <input type="email" maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black px-3 py-2 text-white outline-none focus:border-emerald-500" />
          </label>
          <label className="text-sm text-gray-300">Phone
            <input type="tel" maxLength={32} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black px-3 py-2 text-white outline-none focus:border-emerald-500" />
          </label>
          <label className="text-sm text-gray-300">Lead source
            <select value={form.lead_source} onChange={(e) => setForm({ ...form, lead_source: e.target.value as LeadSource })}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black px-3 py-2 text-white">
              {sources.map((source) => <option key={source.value} value={source.value}>{source.label}</option>)}
            </select>
          </label>
          <label className="text-sm text-gray-300">Service interest
            <input maxLength={200} value={form.service_interest} onChange={(e) => setForm({ ...form, service_interest: e.target.value })}
              placeholder="Lawn care, mulch, HOA maintenance…"
              className="mt-1 w-full rounded-lg border border-white/10 bg-black px-3 py-2 text-white outline-none focus:border-emerald-500" />
          </label>
          <label className="text-sm text-gray-300">Next follow-up
            <input type="date" value={form.next_follow_up_at} onChange={(e) => setForm({ ...form, next_follow_up_at: e.target.value })}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black px-3 py-2 text-white" />
          </label>
          <label className="text-sm text-gray-300 sm:col-span-2">Notes
            <textarea maxLength={2000} rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black px-3 py-2 text-white outline-none focus:border-emerald-500" />
          </label>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-white/10 px-4 py-2 text-sm text-gray-300">Cancel</button>
            <button disabled={saving} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save prospect'}</button>
          </div>
        </form>
      )}

      {error && <div role="alert" className="rounded-lg border border-red-500/30 bg-red-950/20 p-3 text-sm text-red-200">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-emerald-500/25 bg-emerald-950/20 p-3 text-sm text-emerald-200">{notice}</div>}

      <div className="flex items-center justify-between">
        <h4 className="font-medium text-white">Follow-up queue <span className="text-sm text-gray-500">({visibleProspects.length})</span></h4>
        <button type="button" onClick={() => setShowClosed((value) => !value)} className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-white">
          <ChevronDown className="h-4 w-4" /> {showClosed ? 'Hide won/lost' : 'Show won/lost'}
        </button>
      </div>

      {!loading && visibleProspects.length === 0 && <p className="rounded-lg border border-white/10 p-4 text-sm text-gray-400">No prospects yet. Add the first opportunity to start the March count.</p>}
      <div className="space-y-2">
        {visibleProspects.map((row) => {
          const draft = drafts[row.id] || { stage: row.stage, next_follow_up_at: dateOnly(row.next_follow_up_at) };
          const due = Boolean(row.next_follow_up_at && row.next_follow_up_at <= new Date().toISOString().slice(0, 10) && row.stage !== 'won' && row.stage !== 'lost');
          const changed = draft.stage !== row.stage || draft.next_follow_up_at !== dateOnly(row.next_follow_up_at);
          return (
            <article key={row.id} className={'rounded-xl border p-3 ' + (due ? 'border-amber-500/35 bg-amber-950/10' : 'border-white/10 bg-gray-950/55')}>
              <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_170px_170px_auto] lg:items-center">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium text-white">{row.name}</p>
                    <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-gray-300">{stageLabels[row.stage]}</span>
                    {due && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-200">Follow-up due</span>}
                  </div>
                  <p className="mt-1 text-sm text-gray-400">{row.company_or_property || row.service_interest || 'Service not recorded'} · {sources.find((source) => source.value === row.lead_source)?.label || 'Other'}</p>
                  <p className="mt-1 text-xs text-gray-500">{row.email || row.phone || 'No contact detail'} · {row.last_contacted_at ? 'Last contact ' + formatDate(row.last_contacted_at) : 'No contact logged'}</p>
                </div>
                <label className="text-xs text-gray-400">Stage
                  <select value={draft.stage} onChange={(e) => setDrafts((current) => ({ ...current, [row.id]: { ...draft, stage: e.target.value as Stage } }))}
                    className="mt-1 w-full rounded-lg border border-white/10 bg-black px-2 py-2 text-sm text-white">
                    {stages.map((stage) => <option key={stage} value={stage}>{stageLabels[stage]}</option>)}
                  </select>
                </label>
                <label className="text-xs text-gray-400">Next follow-up
                  <span className="mt-1 flex items-center gap-2 rounded-lg border border-white/10 bg-black px-2 py-1.5">
                    <CalendarClock className="h-4 w-4 text-gray-500" />
                    <input type="date" value={draft.next_follow_up_at} onChange={(e) => setDrafts((current) => ({ ...current, [row.id]: { ...draft, next_follow_up_at: e.target.value } }))}
                      className="min-w-0 w-full bg-transparent text-sm text-white outline-none" />
                  </span>
                </label>
                <button type="button" onClick={() => void saveDraft(row)} disabled={!changed || savingId === row.id}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-500/30 px-3 py-2 text-sm text-emerald-200 disabled:cursor-not-allowed disabled:opacity-40">
                  <Check className="h-4 w-4" /> {savingId === row.id ? 'Saving…' : 'Save'}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      <p className="text-xs text-gray-500">Admin-only prospect details. This tracker records stages and follow-up dates; it never sends email, texts, or reminders.</p>
    </section>
  );
}
