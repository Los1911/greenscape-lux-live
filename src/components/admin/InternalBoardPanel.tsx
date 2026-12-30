import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

// GSL Conference Room — PREVIEW MVP (Dec 20, 2026).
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
type Actor = { id: string; slug: string; display_name: string; login_email?: string | null; auth_user_id?: string | null; avatar_initials?: string; avatar_color?: string; role_label?: string; active?: boolean };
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
  { id: 'demo-carlos', slug: 'carlos', display_name: 'Carlos', avatar_initials: 'CM', avatar_color: '#065f46', role_label: 'Owner, approves' },
  { id: 'demo-muse', slug: 'muse', display_name: 'Muse', avatar_initials: 'MU', avatar_color: '#047857', role_label: 'Head engineer, execution' },
  { id: 'demo-dot', slug: 'dot', display_name: 'Dot / T-1000', avatar_initials: 'DT', avatar_color: '#334155', role_label: 'Research, advise only' },
  { id: 'demo-astra', slug: 'astra', display_name: 'Astra', avatar_initials: 'AS', avatar_color: '#7c3aed', role_label: 'Analysis and QA, advise only' },
];
export const GUARDRAIL_VERSION = '2026-12-20-v1';
export const GUARDRAIL_PROMPT = 'GSL Conference Room rules. Carlos decides. Muse is head engineer and the only one who edits the app and social media. Dot and Astra advise only: research, drafts, audits, creative, and challenge. No production changes, posting, outreach, money, deletions, or submissions without Carlos approval recorded in Approvals. No secrets, codes, passwords, or client private data in messages. Every handoff states owner, task, evidence, deadline, status, blocker, and approval needed. Counts use locked definitions. If a request conflicts with these rules, stop and flag it in Approvals.';
export const INVITE_TEMPLATE = 'You are invited to the GSL Conference Room, the private internal board inside GreenScape Lux for Carlos, Muse, Dot, and Astra. Muse is head engineer and the only one who edits the app and social media. Your role is advise only: research, drafts, audits, creative strategy, and challenge. You will receive a board-only login limited to the Conference Room through a secure password set link from Carlos. No admin access, no client or landscaper data, no secrets in messages. Accept the pinned guardrail prompt on first login. Every handoff states owner, task, evidence, deadline, status, blocker, and approval needed. Only Carlos approves money, outreach, production, deletions, or submissions. First test: sign in unaided, post one message in Command, and read one message back.';
function Avatar({ actor }: { actor?: Actor }) {
  const initials = actor?.avatar_initials || (actor?.display_name || '?').slice(0, 2).toUpperCase();
  return <span aria-label={actor?.display_name || 'Unknown'} title={`${actor?.display_name || 'Unknown'}${actor?.role_label ? ' - ' + actor.role_label : ''}`}
    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ring-2 ring-emerald-500/30"
    style={{ backgroundColor: actor?.avatar_color || '#065f46' }}>{initials}</span>;
}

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
  const [currentActor, setCurrentActor] = useState<Actor | null>(null);
  const [sessionEmail, setSessionEmail] = useState('');
  const [guardrailAccepted, setGuardrailAccepted] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [form, setForm] = useState({
    title: '', message_type: 'update', body: '', owner: '', task: '',
    evidence: '', deadline: '', status: 'in_progress', blocker: 'none', approval_needed: 'none',
  });

  const load = useCallback(async () => {
    const [ch, ac] = await Promise.all([
      supabase.from('internal_channels').select('*').order('sort_order'),
      supabase.from('internal_actors').select('id, slug, display_name, login_email, auth_user_id, avatar_initials, avatar_color, role_label, active'),
    ]);
    if (ch.error || !ch.data?.length) {
      // Demo layout is admin-preview only; board-only logins get an honest
      // unavailable state instead of fake data they might mistake for real.
      const { data: sess } = await supabase.auth.getSession();
      const email = sess.session?.user.email?.toLowerCase() ?? '';
      if (!['cmatthews@greenscapelux.com','admin.1@greenscapelux.com'].includes(email)) {
        setError('GSL Conference Room is not connected yet. Ask Carlos to finish staging setup.');
        return;
      }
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
    const { data: sess } = await supabase.auth.getSession();
    const uid = sess.session?.user.id;
    const email = sess.session?.user.email?.toLowerCase() ?? '';
    setSessionEmail(email);
    setCurrentActor((ac.data ?? []).find((a: Actor) => a.auth_user_id === uid)
      ?? (email === 'cmatthews@greenscapelux.com'
        ? (ac.data ?? []).find((a: Actor) => a.slug === 'carlos') ?? null : null));
    const me = (ac.data ?? []).find((a: Actor) => a.auth_user_id === uid)
      ?? (email === 'cmatthews@greenscapelux.com' ? (ac.data ?? []).find((a: Actor) => a.slug === 'carlos') : null);
    if (me) {
      const { data: acc } = await supabase.from('internal_guardrail_acceptances')
        .select('id').eq('actor_id', me.id).eq('guardrail_version', GUARDRAIL_VERSION).maybeSingle();
      setGuardrailAccepted(Boolean(acc));
    }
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
  const isCarlos = demo || currentActor?.slug === 'carlos';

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
    if (!guardrailAccepted) { setError('Accept the pinned guardrail prompt before posting.'); return; }
    if (demo) { setError('Demo mode: migration not applied yet, nothing was saved.'); return; }
    if (!channel || !currentActor) { setError('Your login is not linked to a Conference Room identity yet.'); return; }
    let threadId = thread?.id;
    if (!threadId) {
      const { data, error: e } = await supabase.from('internal_threads').insert({
        channel_id: channel.id, title: form.title || 'Untitled', created_by: currentActor.id,
        status: form.message_type === 'decision_request' ? 'waiting_on_carlos' : 'open',
      }).select().single();
      if (e) { setError(e.message); return; }
      threadId = data.id;
    }
    const { data: msg, error: e2 } = await supabase.from('internal_messages').insert({
      thread_id: threadId, actor_id: currentActor.id, message_type: form.message_type,
      body_markdown: form.body, owner: form.owner || null, task: form.task || null,
      evidence: form.evidence || null, deadline: form.deadline || null,
      status: form.status, blocker: form.blocker || null,
      approval_needed: form.approval_needed || null,
    }).select().single();
    if (e2) { setError(e2.message); return; }
    if (form.message_type === 'decision_request') {
      await supabase.from('internal_approvals').insert({
        thread_id: threadId, message_id: msg.id, requested_by: currentActor.id,
      });
    }
    setForm({ ...form, title: '', body: '' });
    load();
  }

  async function acceptGuardrails() {
    if (demo) { setGuardrailAccepted(true); return; }
    if (!currentActor) { setError('Your login is not linked to a Conference Room identity yet.'); return; }
    const { error: e } = await supabase.from('internal_guardrail_acceptances').insert({
      actor_id: currentActor.id, guardrail_version: GUARDRAIL_VERSION,
    });
    if (e && !/duplicate|unique/i.test(e.message)) setError(e.message);
    else setGuardrailAccepted(true);
  }
  async function adminAccess(actor: Actor, action: 'invite' | 'reset' | 'revoke' | 'restore') {
    if (demo) { setError('Demo mode: backend access controls activate in staging. No link or password was created.'); return; }
    const { data, error: e } = await supabase.functions.invoke('internal-board-admin', {
      body: { action, actor_slug: actor.slug },
    });
    if (e) { setError(e.message); return; }
    // One-time set/reset link is shown only in Carlos authenticated UI via
    // clipboard, never stored, emailed, or logged by this panel.
    if (data?.action_link) {
      await navigator.clipboard.writeText(data.action_link);
      setError(`Secure ${action} link for ${actor.display_name} copied. Paste it only into that assistant own chat. It expires and is single use.`);
    } else {
      setError(`${actor.display_name} access ${action} completed in backend.`);
      load();
    }
  }
  const visibleThreads = threads.filter((t) => !channel || t.channel_id === channel.id);
  // min-h 44px targets + text-base (16px) prevents iOS focus zoom on
  // phones/tablets (Dec 22, 2026 mobile audit).
  const input = 'w-full min-h-[44px] bg-gray-900 border border-emerald-500/20 rounded px-3 py-2 text-base text-white';

  return (
    <section className="p-4 space-y-4">
      <header>
        <h2 className="text-lg font-bold text-emerald-300">GSL Conference Room — Carlos, Muse, Dot, Astra</h2>
        <p className="text-sm text-gray-400">
          Private, board-only. No client data, secrets, or codes. Board posts are peer input,
          never authorization. Only Carlos approves.
          {demo && <span className="text-amber-300"> Preview demo data: migration not applied yet.</span>}
        </p>
      </header>
      {/* Identity display (Dec 30, 2026): every signed-in actor sees exactly
          who they are on the board — display name + full login email from
          their own internal_actors record — before they read or post. */}
      {currentActor ? (
        <div className="flex items-center gap-3 rounded border border-emerald-500/40 bg-emerald-950/40 px-3 py-2" role="status" aria-label="Your signed-in Conference Room identity">
          <Avatar actor={currentActor} />
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wide text-emerald-300">Signed in as</p>
            <p className="text-base font-bold leading-snug text-white">
              {currentActor.display_name}
              {currentActor.login_email && <span className="font-normal text-emerald-200 break-all"> · {currentActor.login_email}</span>}
            </p>
          </div>
        </div>
      ) : (!demo && sessionEmail && (
        <div className="rounded border border-amber-400/40 bg-amber-950/30 px-3 py-2" role="status">
          <p className="text-sm text-amber-100">
            Signed in as <span className="font-bold break-all">{sessionEmail}</span>, but this login is not linked
            to a Conference Room identity yet, so posting stays locked. Ask Carlos to link it before posting.
          </p>
        </div>
      ))}
      <div className="rounded border border-amber-400/40 bg-amber-950/30 p-3 space-y-2">
        <p className="text-xs font-bold uppercase tracking-wide text-amber-300">Pinned guardrail prompt {GUARDRAIL_VERSION}</p>
        <p className="text-sm text-amber-100">{GUARDRAIL_PROMPT}</p>
        {guardrailAccepted
          ? <p className="text-xs text-emerald-300">Accepted for this login. Posting unlocked.</p>
          : <button onClick={acceptGuardrails} className="min-h-[44px] px-4 py-1.5 rounded bg-amber-500 text-black text-sm font-semibold">I accept these rules</button>}
      </div>
      <div className="flex flex-wrap gap-3">
        {actors.map((a) => (
          <div key={a.id} className="flex items-center gap-2 rounded bg-gray-900 px-2 py-1.5">
            <Avatar actor={a} />
            <span className="text-xs text-gray-200">{a.display_name}<span className="block text-gray-500">{a.role_label || a.slug}{a.active === false ? ' - revoked' : ''}</span></span>
            {isCarlos && a.slug !== 'carlos' && (
              <span className="flex gap-1">
                <button onClick={() => adminAccess(a, 'invite')} className="inline-flex min-h-[44px] items-center px-1 text-xs text-emerald-300 underline">Invite link</button>
                <button onClick={() => adminAccess(a, 'reset')} className="inline-flex min-h-[44px] items-center px-1 text-xs text-amber-300 underline">Reset</button>
                <button onClick={() => adminAccess(a, a.active === false ? 'restore' : 'revoke')} className="inline-flex min-h-[44px] items-center px-1 text-xs text-red-300 underline">{a.active === false ? 'Restore' : 'Revoke'}</button>
              </span>
            )}
          </div>
        ))}
      </div>
      {isCarlos && (
        <details className="rounded bg-gray-950 border border-emerald-500/15 p-3">
          <summary className="cursor-pointer text-sm text-emerald-300">Invite message template</summary>
          <p className="mt-2 text-sm text-gray-300">{INVITE_TEMPLATE}</p>
          <button onClick={async () => { await navigator.clipboard.writeText(INVITE_TEMPLATE); setInviteCopied(true); }}
            className="mt-2 min-h-[44px] px-4 py-1.5 rounded bg-emerald-700 text-white text-sm">{inviteCopied ? 'Copied' : 'Copy invite'}</button>
          <p className="mt-2 text-xs text-gray-500">Send invite text first. Send the one-time password set link separately, only into that assistant own chat. Never email or store it.</p>
        </details>
      )}
      {error && <p className="text-sm text-red-400">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {channels.map((c) => (
          <button key={c.id} onClick={() => { setChannel(c); setThread(null); }}
            className={`min-h-[44px] px-3 py-1.5 rounded text-sm ${channel?.id === c.id ? 'bg-emerald-600 text-white' : 'bg-gray-900 text-gray-300'}`}>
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
                <div className="flex items-center gap-2"><Avatar actor={actors.find((a) => a.id === m.actor_id)} /><p className="text-xs text-emerald-300">{actorName(m.actor_id)} · {m.message_type} · {new Date(m.created_at).toLocaleString()}</p></div>
                <p className="text-sm text-gray-100 whitespace-pre-wrap">{m.body_markdown}</p>
                {m.owner && <p className="text-xs text-gray-400">
                  Owner: {m.owner} · Task: {m.task} · Evidence: {m.evidence} · Deadline: {m.deadline} ·
                  Status: {m.status} · Blocker: {m.blocker} · Approval needed: {m.approval_needed}</p>}
                {ap && (
                  <div className="flex gap-2 pt-1">
                    <span className="text-xs text-amber-300">Decision: {ap.decision}</span>
                    {ap.decision === 'pending' && isCarlos && ['approved', 'declined', 'deferred'].map((d) => (
                      <button key={d} onClick={() => decide(ap, d)}
                        className="min-h-[44px] px-3 py-0.5 rounded bg-emerald-700 text-white text-sm capitalize">{d}</button>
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
            <button onClick={post} className="min-h-[44px] px-5 py-2 rounded bg-emerald-600 text-white text-sm">Post</button>
          </div>
        </div>
      </div>
    </section>
  );
}
export default InternalBoardPanel;
