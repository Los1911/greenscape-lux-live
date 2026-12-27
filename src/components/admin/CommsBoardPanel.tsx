import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import {
  COMMS_CHANNEL_LABELS,
  formatAge,
  isOverdue,
  sortCommsBoardItems,
  type CommsBoardItem,
  type CommsChannel,
  type CommsItemStatus,
  type CommsManualLane,
} from '@/lib/commsBoard';

// Comms Safety Net v1 (Dec 27, 2026): one board for every inbound
// channel. Read-only by design — this panel never sends or replies;
// the "Open" link goes back to the original conversation or inbox.
// Automated lanes (job messages, quote requests) are fed by database
// triggers; the five manual lanes show a named owner and a
// last-checked stamp so a stale channel is visible, not silent.

const input = 'w-full rounded-lg bg-gray-900 border border-white/10 px-3 py-2 text-base sm:text-sm text-white min-h-[44px]';
const btn = 'rounded-lg px-3 py-2 min-h-[44px] text-sm font-semibold';
const btnGhost = `${btn} bg-white/10 text-white hover:bg-white/20`;
const btnAccent = `${btn} bg-emerald-600 text-white hover:bg-emerald-500`;

const CHANNEL_FILTERS: Array<'all' | CommsChannel> = [
  'all', 'job_message', 'quote_request', 'zoho_email', 'quo',
  'facebook_messenger', 'instagram_dm', 'nextdoor',
];
const STATUS_FILTERS: Array<'all' | CommsItemStatus> = ['all', 'open', 'answered', 'closed'];

function formatStamp(iso: string | null): string {
  if (!iso) return 'Never';
  return new Date(iso).toLocaleString('en-US', {
    timeZone: 'America/New_York', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit',
  });
}

export function CommsBoardPanel() {
  const [items, setItems] = useState<CommsBoardItem[]>([]);
  const [lanes, setLanes] = useState<CommsManualLane[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [channelFilter, setChannelFilter] = useState<'all' | CommsChannel>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | CommsItemStatus>('all');
  const [busyId, setBusyId] = useState('');
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [itemsRes, lanesRes] = await Promise.all([
      supabase.from('comms_board_items').select('*').order('received_at', { ascending: false }).limit(200),
      supabase.from('comms_manual_lanes').select('*'),
    ]);
    if (itemsRes.error || lanesRes.error) {
      setError('The comms board could not load. No sample data is shown.');
    } else {
      setItems((itemsRes.data || []) as CommsBoardItem[]);
      const laneOrder: CommsChannel[] = ['zoho_email', 'quo', 'facebook_messenger', 'instagram_dm', 'nextdoor'];
      setLanes(((lanesRes.data || []) as CommsManualLane[])
        .sort((a, b) => laneOrder.indexOf(a.channel) - laneOrder.indexOf(b.channel)));
    }
    setNow(new Date());
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const visible = useMemo(() => {
    const filtered = items.filter((i) =>
      (channelFilter === 'all' || i.source_channel === channelFilter)
      && (statusFilter === 'all' || i.status === statusFilter));
    return sortCommsBoardItems(filtered, now);
  }, [items, channelFilter, statusFilter, now]);
  const overdueCount = useMemo(() => items.filter((i) => isOverdue(i, now)).length, [items, now]);
  const openCount = useMemo(() => items.filter((i) => i.status === 'open').length, [items]);

  async function setStatus(item: CommsBoardItem, status: CommsItemStatus) {
    setBusyId(item.id); setError(''); setNotice('');
    const { error: updateError } = await supabase
      .from('comms_board_items')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', item.id);
    setBusyId('');
    if (updateError) setError(updateError.message);
    else { setNotice('Board item updated. Replies still go out through the original channel.'); await load(); }
  }

  async function markLaneChecked(lane: CommsManualLane) {
    setBusyId(`lane:${lane.channel}`); setError(''); setNotice('');
    const { data: userData } = await supabase.auth.getUser();
    const stamp = new Date().toISOString();
    const { error: updateError } = await supabase
      .from('comms_manual_lanes')
      .update({ last_checked_at: stamp, last_checked_by: userData?.user?.email || 'admin', updated_at: stamp })
      .eq('channel', lane.channel);
    setBusyId('');
    if (updateError) setError(updateError.message);
    else { setNotice(`${lane.label} marked checked.`); await load(); }
  }

  function openLink(item: CommsBoardItem) {
    if (!item.link_url) return null;
    const cls = 'text-emerald-300 underline underline-offset-2 break-all';
    if (item.link_url.startsWith('http')) {
      return <a className={cls} href={item.link_url} target="_blank" rel="noreferrer">Open original</a>;
    }
    return <Link className={cls} to={item.link_url}>Open original</Link>;
  }

  function statusBadge(item: CommsBoardItem) {
    if (isOverdue(item, now)) {
      return <span className="inline-block rounded-full bg-red-600 px-2 py-1 text-xs font-bold text-white">OVERDUE</span>;
    }
    if (item.status === 'open') {
      return <span className="inline-block rounded-full bg-amber-500 px-2 py-1 text-xs font-bold text-black">Open</span>;
    }
    if (item.status === 'answered') {
      return <span className="inline-block rounded-full bg-emerald-700 px-2 py-1 text-xs font-bold text-white">Answered</span>;
    }
    return <span className="inline-block rounded-full bg-white/20 px-2 py-1 text-xs font-bold text-white">Closed</span>;
  }

  function itemActions(item: CommsBoardItem) {
    const busy = busyId === item.id;
    return (
      <div className="flex flex-wrap gap-2">
        {item.status === 'open' && (
          <button type="button" disabled={busy} className={btnAccent} onClick={() => void setStatus(item, 'answered')}>Mark answered</button>
        )}
        {item.status !== 'closed' && (
          <button type="button" disabled={busy} className={btnGhost} onClick={() => void setStatus(item, 'closed')}>Close</button>
        )}
        {item.status !== 'open' && (
          <button type="button" disabled={busy} className={btnGhost} onClick={() => void setStatus(item, 'open')}>Reopen</button>
        )}
      </div>
    );
  }

  return (
    <section className="space-y-6">
      <header className="space-y-2">
        <h2 className="text-xl font-bold text-white">Comms Board</h2>
        <p className="text-sm text-white/70">
          Every inbound channel in one place. The board never sends or replies — open the original
          conversation to answer. Anything unanswered past 4 business hours (Mon–Sat, 8am–8pm ET)
          is flagged overdue and also surfaces in Smart Monitoring.
        </p>
        <p className="text-sm text-white">
          <strong>{openCount}</strong> open · <strong className="text-red-300">{overdueCount} overdue</strong>
        </p>
        <button type="button" className={btnGhost} onClick={() => void load()}>Refresh</button>
        {error && <p className="rounded-lg bg-red-950 border border-red-500/40 px-3 py-2 text-sm text-red-200">{error}</p>}
        {notice && <p className="rounded-lg bg-emerald-950 border border-emerald-500/40 px-3 py-2 text-sm text-emerald-200">{notice}</p>}
      </header>

      {/* Manual lanes: channels with no automated intake yet. The
          owner + last-checked stamp is the safety net for these. */}
      <div className="space-y-3">
        <h3 className="text-base font-semibold text-white">Manual check lanes</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {lanes.map((lane) => (
            <article key={lane.channel} className="rounded-xl bg-gray-900 border border-white/10 p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <h4 className="font-semibold text-white">{lane.label}</h4>
                {lane.link_url && (
                  <a className="text-emerald-300 underline underline-offset-2 text-sm shrink-0" href={lane.link_url} target="_blank" rel="noreferrer">Open inbox</a>
                )}
              </div>
              <p className="text-sm text-white/70">Owner: <span className="text-white">{lane.owner}</span></p>
              <p className="text-sm text-white/70">
                Last checked: <span className="text-white">{formatStamp(lane.last_checked_at)}</span>
                {lane.last_checked_by && <span> by {lane.last_checked_by}</span>}
              </p>
              {lane.note && <p className="text-xs text-white/50">{lane.note}</p>}
              <button
                type="button"
                disabled={busyId === `lane:${lane.channel}`}
                className={btnAccent}
                onClick={() => void markLaneChecked(lane)}
              >
                Mark checked
              </button>
            </article>
          ))}
        </div>
        {!loading && lanes.length === 0 && (
          <p className="text-sm text-white/60">No manual lanes found. The board migration seeds five; if this persists, the migration has not been applied.</p>
        )}
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm text-white/70">Channel filter</span>
          <select className={input} value={channelFilter} onChange={(e) => setChannelFilter(e.target.value as 'all' | CommsChannel)}>
            {CHANNEL_FILTERS.map((c) => (
              <option key={c} value={c}>{c === 'all' ? 'All channels' : COMMS_CHANNEL_LABELS[c]}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-white/70">Status filter</span>
          <select className={input} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | CommsItemStatus)}>
            {STATUS_FILTERS.map((s) => (
              <option key={s} value={s}>{s === 'all' ? 'All statuses' : s[0].toUpperCase() + s.slice(1)}</option>
            ))}
          </select>
        </label>
      </div>

      {loading && <p className="text-sm text-white/60">Loading the board…</p>}
      {!loading && visible.length === 0 && (
        <p className="text-sm text-white/60">Nothing on the board matches. New job messages and quote requests land here automatically.</p>
      )}

      {/* Mobile / small tablet: stacked cards (no table squeeze). */}
      <div className="space-y-3 md:hidden">
        {visible.map((item) => (
          <article key={item.id} className="rounded-xl bg-gray-900 border border-white/10 p-4 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {statusBadge(item)}
              <span className="text-sm font-semibold text-white">{COMMS_CHANNEL_LABELS[item.source_channel]}</span>
              <span className="text-xs text-white/50">{formatAge(new Date(item.received_at), now)} old</span>
            </div>
            <p className="text-white">{item.customer_label || 'Unknown sender'}</p>
            {item.contact && <p className="text-sm text-white/60 break-all">{item.contact}</p>}
            {item.subject && <p className="text-sm text-white/80">{item.subject}</p>}
            {item.summary && <p className="text-sm text-white/60 break-words">{item.summary}</p>}
            <p className="text-xs text-white/50">Received {formatStamp(item.received_at)} · Owner {item.owner}</p>
            {item.suggested_match_id && itemById.get(item.suggested_match_id) && (
              <p className="text-xs text-amber-300">
                Possible same customer as: {itemById.get(item.suggested_match_id)?.customer_label || 'another item'} — suggestion only, never auto-merged.
              </p>
            )}
            {openLink(item)}
            {itemActions(item)}
          </article>
        ))}
      </div>

      {/* Desktop / large tablet: table inside a horizontal scroller so
          no width can push the page sideways. */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full min-w-[720px] text-left text-sm text-white">
          <thead className="bg-gray-900 text-white/60">
            <tr>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Channel</th>
              <th className="px-3 py-2 font-medium">Customer</th>
              <th className="px-3 py-2 font-medium">Summary</th>
              <th className="px-3 py-2 font-medium">Received</th>
              <th className="px-3 py-2 font-medium">Age</th>
              <th className="px-3 py-2 font-medium">Owner</th>
              <th className="px-3 py-2 font-medium">Original</th>
              <th className="px-3 py-2 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((item) => (
              <tr key={item.id} className="border-t border-white/10 align-top">
                <td className="px-3 py-2">{statusBadge(item)}</td>
                <td className="px-3 py-2 whitespace-nowrap">{COMMS_CHANNEL_LABELS[item.source_channel]}</td>
                <td className="px-3 py-2">
                  <div>{item.customer_label || 'Unknown sender'}</div>
                  {item.contact && <div className="text-white/50 break-all">{item.contact}</div>}
                  {item.suggested_match_id && itemById.get(item.suggested_match_id) && (
                    <div className="text-xs text-amber-300">
                      Possible same customer as: {itemById.get(item.suggested_match_id)?.customer_label || 'another item'} (suggestion only)
                    </div>
                  )}
                </td>
                <td className="px-3 py-2">
                  {item.subject && <div className="text-white/80">{item.subject}</div>}
                  {item.summary && <div className="text-white/60 break-words">{item.summary}</div>}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{formatStamp(item.received_at)}</td>
                <td className="px-3 py-2 whitespace-nowrap">{formatAge(new Date(item.received_at), now)}</td>
                <td className="px-3 py-2">{item.owner}</td>
                <td className="px-3 py-2">{openLink(item)}</td>
                <td className="px-3 py-2">{itemActions(item)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
