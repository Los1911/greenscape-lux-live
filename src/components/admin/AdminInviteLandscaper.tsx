import React, { useState } from 'react';
import { Check, Copy, Loader2, Mail, MessageSquare, UserPlus, X } from 'lucide-react';
import {
  buildInviteLink,
  buildInviteTextMessage,
  buildSmsHref,
  createLandscaperInvite,
  firstNameOf,
  sendLandscaperInviteEmail,
  validateLandscaperInvite,
  type CreateLandscaperInviteResult,
} from '@/lib/landscaperInvites';

/**
 * Send Invite tool for the admin dashboard (queued build item 15, approved
 * Dec 31, 2026). Rendered at the top of the admin console so it is visible
 * the moment an admin signs in, on every section, with no navigation.
 *
 * Email invites send from the system through the landscaper invite edge
 * function. Phone invites never send from the platform: after the invite
 * is created, this panel shows a ready written message with a copy button
 * and a tap to text action so the inviter sends it from their own phone.
 * All copy follows the house rule: no hyphens and no em dashes.
 */

type EmailState =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'sent' }
  | { kind: 'failed'; reason: string }
  | { kind: 'not_applicable' };

export function AdminInviteLandscaper() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateLandscaperInviteResult | null>(null);
  const [inviteLink, setInviteLink] = useState('');
  const [textMessage, setTextMessage] = useState('');
  const [emailState, setEmailState] = useState<EmailState>({ kind: 'idle' });
  const [copied, setCopied] = useState(false);

  const reset = () => {
    setName('');
    setEmail('');
    setPhone('');
    setError(null);
    setResult(null);
    setInviteLink('');
    setTextMessage('');
    setEmailState({ kind: 'idle' });
    setCopied(false);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const problem = validateLandscaperInvite({ name, email, phone });
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await createLandscaperInvite({ name, email, phone });
      const link = buildInviteLink(created.referral_code);
      setResult(created);
      setInviteLink(link);
      setTextMessage(
        buildInviteTextMessage({
          inviteeName: created.invite.invitee_name,
          senderName: created.sender_name,
          inviteLink: link,
        }),
      );
      if (created.invite.invitee_email) {
        setEmailState({ kind: 'sending' });
        try {
          await sendLandscaperInviteEmail(created.invite.id);
          setEmailState({ kind: 'sent' });
        } catch (err: any) {
          setEmailState({
            kind: 'failed',
            reason: err?.message || 'The email service did not answer.',
          });
        }
      } else {
        setEmailState({ kind: 'not_applicable' });
      }
    } catch (err: any) {
      setError(err?.message || 'The invite could not be created. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(textMessage);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('Copy did not work on this device. Press and hold the message to copy it by hand.');
    }
  };

  const inputClass =
    'w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2.5 text-sm text-white placeholder:text-gray-500 focus:border-emerald-400/60 focus:outline-none';

  return (
    <section
      data-testid="admin-invite-landscaper"
      className="border-b border-emerald-500/15 bg-gray-950 px-4 py-3 sm:px-6"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="flex min-w-0 items-center gap-2 text-sm text-gray-300">
          <UserPlus className="h-4 w-4 flex-shrink-0 text-emerald-300" />
          <span>Know a landscaper who should be getting work through GreenScape Lux?</span>
        </p>
        {!open && (
          <button
            type="button"
            data-testid="invite-landscaper-button"
            onClick={() => setOpen(true)}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-emerald-400"
          >
            <UserPlus className="h-4 w-4" /> Invite a Landscaper
          </button>
        )}
      </div>

      {open && !result && (
        <form onSubmit={handleSubmit} className="mt-4 max-w-2xl space-y-3">
          <p className="text-sm text-gray-400">
            Add a name plus an email address, a phone number, or both. Email invites send from
            the system right away. For phone numbers, you get a ready written message to send
            from your own phone.
          </p>
          <div>
            <label htmlFor="invite-name" className="mb-1 block text-xs font-medium text-gray-400">
              Landscaper name
            </label>
            <input
              id="invite-name"
              data-testid="invite-name-input"
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Example: Drew Lewis"
              autoComplete="off"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="invite-email" className="mb-1 block text-xs font-medium text-gray-400">
                Email address
              </label>
              <input
                id="invite-email"
                data-testid="invite-email-input"
                type="email"
                className={inputClass}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                autoComplete="off"
              />
            </div>
            <div>
              <label htmlFor="invite-phone" className="mb-1 block text-xs font-medium text-gray-400">
                Phone number
              </label>
              <input
                id="invite-phone"
                data-testid="invite-phone-input"
                type="tel"
                className={inputClass}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="(704) 555 0134"
                autoComplete="off"
              />
            </div>
          </div>
          {error && (
            <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-3 text-sm text-amber-100">
              {error}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              data-testid="invite-create-button"
              disabled={busy}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-emerald-400 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
              Create the invite
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-white/15 px-4 py-2 text-sm text-gray-300 hover:bg-white/5"
            >
              <X className="h-4 w-4" /> Close
            </button>
          </div>
        </form>
      )}

      {open && result && (
        <div className="mt-4 max-w-2xl space-y-3" data-testid="invite-result">
          {emailState.kind === 'sending' && (
            <p className="flex items-center gap-2 text-sm text-gray-300">
              <Loader2 className="h-4 w-4 animate-spin" /> Sending the email now...
            </p>
          )}
          {emailState.kind === 'sent' && (
            <p className="flex items-center gap-2 text-sm text-emerald-300">
              <Check className="h-4 w-4" /> Email sent to {result.invite.invitee_email}.
            </p>
          )}
          {emailState.kind === 'failed' && (
            <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-3 text-sm text-amber-100">
              The email did not send. {emailState.reason} You can still send the message below
              from your own phone.
            </div>
          )}
          {emailState.kind === 'not_applicable' && (
            <p className="text-sm text-gray-300">
              This invite has no email address. Send the message below from your own phone.
            </p>
          )}
          {error && (
            <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-3 text-sm text-amber-100">
              {error}
            </div>
          )}

          <div>
            <p className="mb-1 text-xs font-medium text-gray-400">Invite link for {result.invite.invitee_name}</p>
            <p className="break-all rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-emerald-200">
              {inviteLink}
            </p>
          </div>

          <div>
            <p className="mb-1 text-xs font-medium text-gray-400">Ready to send text message</p>
            <p className="whitespace-pre-wrap rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-gray-200">
              {textMessage}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-emerald-500/30 px-4 py-2 text-sm text-emerald-300 hover:bg-emerald-500/10"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? 'Copied' : 'Copy message'}
              </button>
              {result.invite.invitee_phone && (
                <a
                  href={buildSmsHref(result.invite.invitee_phone, textMessage)}
                  className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-white/15 px-4 py-2 text-sm text-gray-200 hover:bg-white/5"
                >
                  <MessageSquare className="h-4 w-4" /> Text it from your phone
                </a>
              )}
            </div>
          </div>

          <p className="text-xs text-gray-500">
            Track this invite in Referral Overview. Its status moves to Signed up and then
            Onboarded on its own as {firstNameOf(result.invite.invitee_name)} joins.
          </p>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={reset}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-emerald-400"
            >
              <UserPlus className="h-4 w-4" /> Invite another landscaper
            </button>
            <button
              type="button"
              onClick={() => {
                reset();
                setOpen(false);
              }}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-white/15 px-4 py-2 text-sm text-gray-300 hover:bg-white/5"
            >
              <X className="h-4 w-4" /> Close
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export default AdminInviteLandscaper;
