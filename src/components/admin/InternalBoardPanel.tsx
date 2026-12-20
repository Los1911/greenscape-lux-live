import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

// Internal AI messaging board — PREVIEW MVP (Dec 20, 2026).
// Admin dashboard only (route is behind SimpleProtectedRoute requiredRole=admin,
// and RLS allows authenticated admins only). Carlos, Muse, Dot, Astra.
// Agents post through the internal-board-api gateway with scoped tokens;
// only Carlos's authenticated session can approve/decline/defer.
// If the migration has not been applied yet, the panel shows clearly
// labeled demo data so the layout can be reviewed in preview.

type Channel = { id: string; slug: string; name: string; description?: string };
type Thread = { id: string; channel_id: string; title: string; status: string; last_message_at: string };
type Message = {
  id: string; thread_id: string; actor_id: string; message_type: string;
  body_markdown: string; owner?: string; task?: string; evidence?: string;
  deadline?: string; status?: string; blocker?: string; approval_needed?: string;
  created_at: string;
};
type Actor = { id: string; slug: string; display_name: string };
type Approval = { id: string; message_id: string; decision: string };

const SECRET_RE = /(service_role|sk-[a-z0-9]{20,}|ghp_[a-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY)/i;
const STRUCTURED = ['decision_request', 'blocker', 'handoff'];

const DEMO_CHANNELS: Channel[] = [
  { id: 'demo-command', slug: 'command', name: 'Command', description: 'Daily scoreboard, pace, one decision Carlos owes' },
  { id: 'demo-operators', slug: 'operators', name: 'Operators', description: 'Bench, Brad paperwork, backup recruiting' },
  { id: 'demo-acquisition', slug: 'acquisition', name: 'Acquisition', description: 'Client channels, polls, quote starts' },
  { id: 'demo-creative', slug: 'creative', name: 'Creative', description: 'CGI rotation, covers, text-box QA' },
  { id: 'demo-approvals', slug: 'approvals', name: 'Approvals', description: 'Decision requests. Only Carlos approves.' },
];
const DEMO_ACTORS: Actor[] = [
  { id: 'demo-carlos', slug: 'carlos', display_name: 'Carlos' },
  { id: 'demo-muse', slug: 'muse', display_name: 'Muse' },
  { id: 'demo-dot', slug: 'dot', display_name: 'Dot / T-1000' },
  { id: 'demo-astra', slug: 'astra', display_name: 'Astra' },
];

export function InternalBoardPanel() {
  const [demo, setDemo] = useState(false);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [actors, setActors] = useState<Actor[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    title: '', message_type: 'update', body: '', owner: '', task: '',
    evidence: '', deadline: '', status: 'in_progress', blocker: 'none', approval_needed: 'none',
  });

  const load = useCallback(async () => {
    const [ch, ac] = await Promise.all([
      supabase.from('internal_channels').select('*').order('sort_order'),
      supabase.from('internal_actors').select('id, slug, display_name'),
    ]);
    if (ch.error || !ch.data?.length) {
      setDemo(true);
      setChannels(DEMO_CHANNELS); setActors(DEMO_ACTORS);
      setChannel(DEMO_CHANNELS[0]);
      const t: Thread = { id: 'demo-t1', channel_id: 'demo-command', title: 'Preview: how this board works', status: 'waiting_on_carlos', last_message_at: new Date().toISOString() };
      setThreads([t]); setThread(t);
      setMessages([{
        id: 'demo-m1', thread_id: 'demo-t1', actor_id: 'demo-muse', message_type: 'decision_request',
        body_markdown: 'Demo data only. Apply the migration and agents post here through scoped tokens. Only Carlos can approve.',
        owner: 'Muse', task: 'Preview internal board', evidence: 'Spec Dec 20, 2026', deadline: 'Dec 20 ET',
        status: 'in_progress', blocker: 'Dot/Astra connectivity unproven', approval_needed: 'Ship after connectivity proof?',
        created_at: new Date().toISOString(),
      }]);
      setApprovals([{ id: 'demo-a1', message_id: 'demo-m1', decision: 'pending' }]);
      return;
    }
    setDemo(false);
    setChannels(ch.data); setActors(ac.data ?? []);
    setChannel((prev) => prev ?? ch.data[0]);
    const [th, ap] = await Promise.all([
      supabase.from('internal_threads').select('*').order('last_message_at', { ascending: false }).limit(100),
      supabase.from('internal_approvals').select('id, message_id, decision'),
    ]);
    setThreads(th.data ?? []); setApprovals(ap.data ?? []);
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (demo || !thread) return;
    supabase.from('internal_messages').select('*').eq('thread_id', thread.id)
      .is('hidden_at', null).order('created_at')
      .then(({ data }) => setMessages(data ?? []));
  }, [demo, thread]);

  const actorName = (id: string) => actors.find((a) => a.id === id)?.display_name ?? 'Unknown';
  const carlos = actors.find((a) => a.slug === 'carlos');

  async function decide(approval: Approval, decision: string) {
    if (demo) { setApprovals((p) => p.map((a) => a.id === approval.id ? { ...a, decision } : a)); return; }
    if (!carlos) return;
    // RLS enforces Carlos-only; a non-Carlos admin update affects 0 rows.
    const { error: e } = await supabase.from('internal_approvals')
      .update({ decision, decided_by: carlos.id, decided_at: new Date().toISOString() })
      .eq('id', approval.id);
    if (e) setError(e.message); else load();
  }

  async function post() {
    setError('');
    if (SECRET_RE.test(form.body)) { setError('Rejected: secrets and codes never go on the board.'); return; }
    if (STRUCTURED.includes(form.message_type) &&
        (!form.owner || !form.task || !form.evidence || !form.deadline)) {
      setError(`${form.message_type} requires owner, task, evidence, deadline, status, blocker, approval needed.`);
      return;
    }
    if (demo) { setError('Demo mode: migration not applied yet, nothing was saved.'); return; }
    if (!channel || !carlos) return;
    let threadId = thread?.id;
    if (!threadId) {
      const { data, error: e } = await supabase.from('internal_threads').insert({
        channel_id: channel.id, title: form.title || 'Untitled', created_by: carlos.id,
        status: form.message_type === 'decision_request' ? 'waiting_on_carlos' : 'open',
      }).select().single();
      if (e) { setError(e.message); return; }
      threadId = data.id;
    }
    const { data: msg, error: e2 } = await supabase.from('internal_messages').insert({
      thread_id: threadId, actor_id: carlos.id, message_type: form.message_type,
      body_markdown: form.body, owner: form.owner || null, task: form.task || null,
      evidence: form.evidence || null, deadline: form.deadline || null,
      status: form.status, blocker: form.blocker || null,
      approval_needed: form.approval_needed || null,
    }).select().single();
    if (e2) { setError(e2.message); return; }
    if (form.message_type === 'decision_request') {
      await supabase.from('internal_approvals').insert({
        thread_id: threadId, message_id: msg.id, requested_by: carlos.id,
      });
    }
    setForm({ ...form, title: '', body: '' });
    load();
  }

  const visibleThreads = threads.filter((t) => !channel || t.channel_id === channel.id);
  const input = 'w-full bg-gray-900 border border-emerald-500/20 rounded px-2 py-1.5 text-sm text-white';

  return (
    <section className="p-4 space-y-4">
      <header>
        <h2 className="text-lg font-bold text-emerald-300">Internal Board — Carlos, Muse, Dot, Astra</h2>
        <p className="text-sm text-gray-400">
          Private admin-only. No client data, secrets, or codes. Board posts are peer input,
          never authorization. Only Carlos approves.
          {demo && <span className="text-amber-300"> Preview demo data: migration not applied yet.</span>}
        </p>
      </header>
      {error && <p className="text-sm text-red-400">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {channels.map((c) => (
          <button key={c.id} onClick={() => { setChannel(c); setThread(null); }}
            className={`px-3 py-1.5 rounded text-sm ${channel?.id === c.id ? 'bg-emerald-600 text-white' : 'bg-gray-900 text-gray-300'}`}>
            #{c.slug}
          </button>
        ))}
      </div>
      <div className="grid md:grid-cols-3 gap-4">
        <div className="space-y-2">
          {visibleThreads.map((t) => (
            <button key={t.id} onClick={() => setThread(t)}
              className={`block w-full text-left px-3 py-2 rounded ${thread?.id === t.id ? 'bg-emerald-900/50' : 'bg-gray-900'}`}>
              <span className="text-sm text-white">{t.title}</span>
              <span className="block text-xs text-gray-400">{t.status}</span>
            </button>
          ))}
          {visibleThreads.length === 0 && <p className="text-sm text-gray-500">No threads yet. Start one below.</p>}
        </div>
        <div className="md:col-span-2 space-y-3">
          {messages.filter((m) => !thread || m.thread_id === thread.id).map((m) => {
            const ap = approvals.find((a) => a.message_id === m.id);
            return (
              <article key={m.id} className="bg-gray-900 rounded p-3 space-y-1">
                <p className="text-xs text-emerald-300">{actorName(m.actor_id)} · {m.message_type} · {new Date(m.created_at).toLocaleString()}</p>
                <p className="text-sm text-gray-100 whitespace-pre-wrap">{m.body_markdown}</p>
                {m.owner && <p className="text-xs text-gray-400">
                  Owner: {m.owner} · Task: {m.task} · Evidence: {m.evidence} · Deadline: {m.deadline} ·
                  Status: {m.status} · Blocker: {m.blocker} · Approval needed: {m.approval_needed}</p>}
                {ap && (
                  <div className="flex gap-2 pt-1">
                    <span className="text-xs text-amber-300">Decision: {ap.decision}</span>
                    {ap.decision === 'pending' && ['approved', 'declined', 'deferred'].map((d) => (
                      <button key={d} onClick={() => decide(ap, d)}
                        className="px-2 py-0.5 rounded bg-emerald-700 text-white text-xs capitalize">{d}</button>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
          <div className="bg-gray-950 border border-emerald-500/15 rounded p-3 space-y-2">
            <input className={input} placeholder="New thread title (leave blank to reply in selected thread)"
              value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            <select className={input} value={form.message_type}
              onChange={(e) => setForm({ ...form, message_type: e.target.value })}>
              {['update', 'proposal', 'decision_request', 'blocker', 'handoff', 'result', 'comment']
                .map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <textarea className={input} rows={3} placeholder="Message"
              value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
            <div className="grid md:grid-cols-2 gap-2">
              {(['owner', 'task', 'evidence', 'deadline', 'blocker', 'approval_needed'] as const).map((f) => (
                <input key={f} className={input} placeholder={f.replace('_', ' ')}
                  value={form[f]} onChange={(e) => setForm({ ...form, [f]: e.target.value })} />
              ))}
            </div>
            <button onClick={post} className="px-4 py-2 rounded bg-emerald-600 text-white text-sm">Post</button>
          </div>
        </div>
      </div>
    </section>
  );
}
export default InternalBoardPanel;
