import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Loader2, Lock, MessageSquare, RefreshCw, Share2, UserPlus, Users } from 'lucide-react';
import {
  buildClientImportLink,
  buildClientImportTextMessage,
  buildFullLink,
  buildOperatorInviteLink,
  buildOperatorInviteTextMessage,
  createMyOperatorInvite,
  loadOperatorInviteTools,
  type OperatorInviteTools as OperatorInviteToolsData,
} from '@/lib/operatorInvites';
import {
  buildSmsHref,
  inviteStatusLabel,
  validateLandscaperInvite,
} from '@/lib/landscaperInvites';
import { OperatorImportList } from './OperatorImportList';

/**
 * Invite tools on the operator dashboard (Carlos, Jan 1, 2027 spec;
 * confirmed Jan 2, 2027).
 *
 * Two tools, both resting on Phase 1 referral codes:
 *   - Client import: the operator own shareable signup link. Clients who
 *     join through it are attributed to the operator in
 *     referral_attributions by the existing Phase 1 claim flow.
 *   - Operator referral: a shareable operator signup link, plus a named
 *     invite form tracked in landscaper_invites through the operator
 *     scoped functions in migration 20270102_operator_invites.sql.
 *
 * Platform email sending stays admin side. Here the operator gets a ready
 * written message, a copy button, and a tap to text link, the same pattern
 * the admin invite tool uses for phone invites.
 */
export function OperatorInviteTools() {
  const [tools, setTools] = useState<OperatorInviteToolsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastInviteMessage, setLastInviteMessage] = useState('');
  const [lastInvitePhone, setLastInvitePhone] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setTools(await loadOperatorInviteTools());
    } catch (err: any) {
      setError(err?.message || 'Invite tools are not available yet.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      setCopied('');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-10 text-emerald-300">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (error || !tools) {
    return (
      <div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-950/30 p-4 text-sm text-amber-100">
        {error || 'Invite tools are not available yet.'}
      </div>
    );
  }

  const importLink = buildClientImportLink(tools.referral_code);
  const operatorLink = tools.trackingPending
    ? buildOperatorInviteLink(tools.referral_code)
    : buildFullLink(tools.operator_invite_link_path);
  const importMessage = buildClientImportTextMessage({
    senderName: tools.sender_name || 'your operator',
    importLink,
  });

  const submitInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    const problem = validateLandscaperInvite({ name, email, phone });
    if (problem) {
      setFormError(problem);
      return;
    }
    if (tools.trackingPending) {
      setFormError(
        'Invite tracking is not live yet. Share your operator invite link above for now.',
      );
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const created = await createMyOperatorInvite({ name, email, phone });
      const link = buildOperatorInviteLink(created.referral_code);
      setLastInviteMessage(
        buildOperatorInviteTextMessage({
          inviteeName: created.invite.invitee_name,
          senderName: created.sender_name,
          inviteLink: link,
        }),
      );
      setLastInvitePhone(created.invite.invitee_phone || '');
      setName('');
      setEmail('');
      setPhone('');
      await load();
    } catch (err: any) {
      setFormError(err?.message || 'That invite could not be saved. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const linkRow = (label: string, link: string, copyLabel: string) => (
    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
      <input
        readOnly
        value={link}
        aria-label={label}
        className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-sm text-gray-200"
      />
      <button
        type="button"
        onClick={() => void copyText(copyLabel, link)}
        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
      >
        <Copy className="h-4 w-4" /> Copy link
      </button>
    </div>
  );

  return (
    <div className="space-y-5 pb-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-emerald-100">Invite tools</h2>
          <p className="mt-1 max-w-2xl text-sm text-emerald-200/70">
            Bring your own clients onto the app and invite fellow operators to join. Both tools
            use your personal code <span className="font-semibold text-emerald-300">{tools.referral_code}</span>,
            so joins through your links are tied to you.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-emerald-500/30 px-3 py-2 text-sm text-emerald-300 hover:bg-emerald-500/10"
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </header>

      {tools.trackingPending && (
        <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-4 text-sm text-amber-100">
          Your links work today. Invite tracking turns on once the operator invite update ships.
        </div>
      )}
      {copied && <p className="text-sm text-emerald-300">{copied} copied</p>}

      <section className="rounded-xl border border-emerald-500/25 bg-black/40 p-4 sm:p-5">
        <h3 className="flex items-center gap-2 font-semibold text-emerald-100">
          <Share2 className="h-5 w-5 text-emerald-300" /> Bring your clients
        </h3>
        <p className="mt-1 text-sm text-emerald-200/70">
          File your list first, in the section below. Then share this link with the clients on
          that filed list. When a listed client creates an account through it, the account is
          recorded as your import. Clients who are not on your filed list, and clients who
          joined GreenScape Lux before your list was filed, count as platform clients. Import
          signups earn no referral rewards for anyone, and that is by design: import work and
          referral rewards never stack on the same person.
        </p>
        {linkRow('Your client import link', importLink, 'Client import link')}
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void copyText('Client message', importMessage)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-emerald-500/30 px-4 py-2 text-sm text-emerald-200 hover:bg-emerald-500/10"
          >
            <Copy className="h-4 w-4" /> Copy a ready message
          </button>
          <a
            href={buildSmsHref('', importMessage)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-emerald-500/30 px-4 py-2 text-sm text-emerald-200 hover:bg-emerald-500/10"
          >
            <MessageSquare className="h-4 w-4" /> Text it from your phone
          </a>
        </div>
      </section>

      <section className="rounded-xl border border-emerald-500/25 bg-black/40 p-4 sm:p-5">
        <h3 className="flex items-center gap-2 font-semibold text-emerald-100">
          <Lock className="h-5 w-5 text-emerald-300" /> Your filed import list
        </h3>
        <div className="mt-2">
          <OperatorImportList />
        </div>
      </section>

      <section className="rounded-xl border border-emerald-500/25 bg-black/40 p-4 sm:p-5">
        <h3 className="flex items-center gap-2 font-semibold text-emerald-100">
          <Users className="h-5 w-5 text-emerald-300" /> Invite an operator
        </h3>
        <p className="mt-1 text-sm text-emerald-200/70">
          Share this link with a fellow operator, or add their name and contact below so the
          invite is tracked by name.
        </p>
        {linkRow('Your operator invite link', operatorLink, 'Operator invite link')}

        <form onSubmit={(event) => void submitInvite(event)} className="mt-4 grid gap-3 sm:grid-cols-3">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Operator name"
            aria-label="Operator name"
            className="min-h-[44px] rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-sm text-gray-200"
          />
          <input
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="Email address"
            aria-label="Email address"
            className="min-h-[44px] rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-sm text-gray-200"
          />
          <input
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="Phone number"
            aria-label="Phone number"
            className="min-h-[44px] rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-sm text-gray-200"
          />
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
              Save invite
            </button>
            {formError && <p className="mt-2 text-sm text-red-300">{formError}</p>}
          </div>
        </form>

        {lastInviteMessage && (
          <div className="mt-4 rounded-lg border border-emerald-500/20 bg-emerald-950/20 p-3">
            <p className="text-sm text-emerald-100">{lastInviteMessage}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copyText('Invite message', lastInviteMessage)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-emerald-500/30 px-4 py-2 text-sm text-emerald-200 hover:bg-emerald-500/10"
              >
                <Copy className="h-4 w-4" /> Copy message
              </button>
              {lastInvitePhone && (
                <a
                  href={buildSmsHref(lastInvitePhone, lastInviteMessage)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-emerald-500/30 px-4 py-2 text-sm text-emerald-200 hover:bg-emerald-500/10"
                >
                  <MessageSquare className="h-4 w-4" /> Text it from your phone
                </a>
              )}
            </div>
          </div>
        )}

        <div className="mt-4 space-y-2">
          <p className="text-sm text-emerald-200/70">
            {tools.total} invite{tools.total === 1 ? '' : 's'} sent · {tools.signed_up} signed up ·{' '}
            {tools.onboarded} onboarded
          </p>
          {tools.invites.map((invite) => (
            <div
              key={invite.id}
              className="flex items-center justify-between gap-3 border-b border-white/5 pb-2 text-sm"
            >
              <span className="font-medium text-emerald-50">{invite.invitee_name}</span>
              <span className="text-emerald-200/60">{inviteStatusLabel(invite.status)}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export default OperatorInviteTools;
