import { supabase } from './supabase';
import { referralLinkPath } from './referralRewards';

/**
 * Admin landscaper invites (queued build item 15, approved Dec 31, 2026).
 *
 * One Send Invite tool at the top level of the admin dashboard. An admin
 * invites a landscaper by name plus email and/or phone. The invite carries
 * the sender referral code from Referral Phase 1, so a signup through the
 * link attributes to the sender. Email sends from the system through the
 * landscaper invite edge function. Phone invites never send from the
 * platform: this module builds a ready written message and a tap to text
 * link so the inviter sends it from their own phone.
 *
 * Copy rule for everything user facing in this feature: no hyphens and no
 * em dashes. Rephrase compounds instead.
 */

export type LandscaperInviteStatus = 'sent' | 'signed_up' | 'onboarded';

export type LandscaperInvite = {
  id: string;
  sender_user_id: string;
  sender_name: string;
  referral_code: string;
  invitee_name: string;
  invitee_email: string | null;
  invitee_phone: string | null;
  email_sent_at: string | null;
  status: LandscaperInviteStatus;
  signed_up_at: string | null;
  onboarded_at: string | null;
  created_at: string;
};

export type CreateLandscaperInviteResult = {
  invite: LandscaperInvite;
  referral_code: string;
  sender_name: string;
  invite_link_path: string;
};

export type AdminLandscaperInvites = {
  invites: LandscaperInvite[];
  total: number;
  signed_up: number;
  onboarded: number;
};

export type LandscaperInviteFormInput = {
  name: string;
  email: string;
  phone: string;
};

export function firstNameOf(fullName: string | null | undefined): string {
  const first = (fullName || '').trim().split(/\s+/)[0];
  return first || 'there';
}

/**
 * Returns a plain language problem with the form, or null when the form is
 * ready to send. The server repeats these checks inside the create RPC.
 */
export function validateLandscaperInvite(input: LandscaperInviteFormInput): string | null {
  const name = (input.name || '').trim();
  const email = (input.email || '').trim();
  const phone = (input.phone || '').trim();
  if (!name) return 'Add the name of the landscaper you are inviting.';
  if (!email && !phone) return 'Add an email address or a phone number.';
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return 'That email address looks incomplete.';
  }
  if (phone && phone.replace(/\D/g, '').length < 10) {
    return 'That phone number looks too short.';
  }
  return null;
}

export function buildInviteLink(code: string, origin?: string): string {
  const base =
    origin ||
    (typeof window !== 'undefined' ? window.location.origin : 'https://greenscapelux.com');
  return `${base}${referralLinkPath(code)}`;
}

export function buildInviteTextMessage(args: {
  inviteeName: string;
  senderName: string;
  inviteLink: string;
}): string {
  const inviteeFirst = firstNameOf(args.inviteeName);
  const senderFirst = firstNameOf(args.senderName);
  return (
    `Hi ${inviteeFirst}, this is ${args.senderName} with GreenScape Lux. ` +
    'We are bringing more landscapers onto the platform for Charlotte area work, ' +
    `and I wanted to invite you personally. You can join here: ${args.inviteLink} ` +
    'Create your account and finish your profile so our team can match you with jobs. ' +
    `Thanks, ${senderFirst}`
  );
}

export function buildSmsHref(phone: string, message: string): string {
  const cleaned = (phone || '').replace(/[^\d+]/g, '');
  return `sms:${cleaned}?&body=${encodeURIComponent(message)}`;
}

export function inviteStatusLabel(status: string): string {
  if (status === 'signed_up') return 'Signed up';
  if (status === 'onboarded') return 'Onboarded';
  return 'Sent';
}

export function inviteChannelLabel(invite: LandscaperInvite): string {
  if (invite.email_sent_at) return 'Email sent';
  if (invite.invitee_email) return 'Email ready';
  return 'Text message';
}

export async function createLandscaperInvite(
  input: LandscaperInviteFormInput,
): Promise<CreateLandscaperInviteResult> {
  const { data, error } = await supabase.rpc('gsl_create_landscaper_invite', {
    p_invitee_name: input.name.trim(),
    p_invitee_email: input.email.trim() || null,
    p_invitee_phone: input.phone.trim() || null,
  });
  if (error) throw error;
  return data as CreateLandscaperInviteResult;
}

export async function sendLandscaperInviteEmail(
  inviteId: string,
): Promise<{ success: boolean; emailId: string | null }> {
  const { data, error } = await supabase.functions.invoke('landscaper-invite', {
    body: { invite_id: inviteId },
  });
  if (error) {
    let message = error.message || 'Email failed to send';
    try {
      const context = (error as { context?: Response }).context;
      if (context && typeof context.json === 'function') {
        const body = await context.json();
        if (body?.error) message = String(body.error);
      }
    } catch {
      // Keep the original message when the error body cannot be read.
    }
    throw new Error(message);
  }
  return data as { success: boolean; emailId: string | null };
}

export async function loadAdminLandscaperInvites(): Promise<AdminLandscaperInvites> {
  const { data, error } = await supabase.rpc('gsl_admin_landscaper_invites');
  if (error) throw error;
  return data as AdminLandscaperInvites;
}
