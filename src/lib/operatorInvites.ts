import { supabase } from './supabase';
import { normalizeReferralCode, referralLinkPath } from './referralRewards';
import { importLinkPath } from './clientSource';
import { firstNameOf, type LandscaperInvite } from './landscaperInvites';

/**
 * Operator dashboard invite tools (Carlos, Jan 1, 2027 spec; confirmed
 * Jan 2, 2027).
 *
 * What Phase 1 attribution already supports, verified against the tree:
 *   - referral_codes gives every signed in user one stable code through
 *     gsl_ensure_referral_code, with no role restriction.
 *   - Client import does NOT ride the referral link. Under the Jan 2,
 *     2027 source rules (src/lib/clientSource.ts), an import signup must
 *     write no referral attribution and no referral rewards, so the
 *     import link carries its own import parameter and is claimed through
 *     gsl_claim_import_attribution, which matches the client against the
 *     operator frozen filed list and decides source by first touch.
 *   - Referral attribution is claimed for client accounts only
 *     (ReferralAttributionClaimer). A fellow operator who joins is tracked
 *     through landscaper_invites instead, matched by email or phone in
 *     gsl_refresh_landscaper_invites. Creating those invites was admin
 *     only, so the additive migration 20270102_operator_invites.sql adds
 *     operator scoped create and list functions over the same table.
 *
 * Copy rule for user facing strings in this feature: no hyphenated
 * compound words and no em dashes. Rephrase instead.
 */

export type OperatorInviteTools = {
  referral_code: string;
  sender_name: string;
  client_import_link_path: string;
  operator_invite_link_path: string;
  invites: LandscaperInvite[];
  total: number;
  signed_up: number;
  onboarded: number;
  /** True when the operator invite migration has not shipped yet. */
  trackingPending: boolean;
};

/** Signup path for inviting a fellow operator, carrying the sender code. */
export function operatorInviteLinkPath(code: string): string {
  const normalized = normalizeReferralCode(code);
  if (!normalized) return '/portal-login?mode=signup&role=landscaper';
  return `/portal-login?mode=signup&role=landscaper&ref=${encodeURIComponent(normalized)}`;
}

export function buildFullLink(path: string, origin?: string): string {
  const base =
    origin ||
    (typeof window !== 'undefined' ? window.location.origin : 'https://greenscapelux.com');
  return `${base}${path}`;
}

/**
 * Client import link. Deliberately not the referral link: clients on the
 * operator frozen filed list who join through it are recorded as imports
 * with no referral rewards for anyone (Jan 2, 2027 rule 3). Clients who
 * are not on the filed list, or who arrived earlier through any other
 * channel, stay platform sourced (rule 2).
 */
export function buildClientImportLink(code: string, origin?: string): string {
  const normalized = normalizeReferralCode(code);
  if (!normalized) return '';
  return buildFullLink(importLinkPath(normalized), origin);
}

export function buildOperatorInviteLink(code: string, origin?: string): string {
  return buildFullLink(operatorInviteLinkPath(code), origin);
}

export function buildOperatorInviteTextMessage(args: {
  inviteeName: string;
  senderName: string;
  inviteLink: string;
}): string {
  const inviteeFirst = firstNameOf(args.inviteeName);
  const senderFirst = firstNameOf(args.senderName);
  return (
    `Hi ${inviteeFirst}, this is ${args.senderName} with GreenScape Lux. ` +
    'I work jobs through the platform and I am inviting you to join as an operator too. ' +
    `You can create your operator account here: ${args.inviteLink} ` +
    'Paperwork is checked before dispatch, and our team will walk you through setup. ' +
    `Thanks, ${senderFirst}`
  );
}

export function buildClientImportTextMessage(args: {
  senderName: string;
  importLink: string;
}): string {
  const senderFirst = firstNameOf(args.senderName);
  return (
    `Hi, this is ${args.senderName} with GreenScape Lux. ` +
    'I am moving my bookings onto the GreenScape Lux app so everything stays in one place. ' +
    `You can create your account here: ${args.importLink} ` +
    'Joining through this link ties your account to me, so I stay your operator. ' +
    `Thanks, ${senderFirst}`
  );
}

export async function loadOperatorInviteTools(): Promise<OperatorInviteTools> {
  const { data, error } = await supabase.rpc('gsl_my_operator_invites');
  if (!error && data) {
    const tools = data as OperatorInviteTools;
    return { ...tools, trackingPending: false };
  }

  // Fallback for the window before the operator invite migration ships:
  // the links still work because they rest on Phase 1 referral codes and
  // the landscaper invite table matching. Only invite tracking waits.
  const { data: code, error: codeError } = await supabase.rpc('gsl_ensure_referral_code');
  if (codeError) throw codeError;
  const referralCode = String(code || '');
  return {
    referral_code: referralCode,
    sender_name: '',
    client_import_link_path: importLinkPath(referralCode),
    operator_invite_link_path: operatorInviteLinkPath(referralCode),
    invites: [],
    total: 0,
    signed_up: 0,
    onboarded: 0,
    trackingPending: true,
  };
}

export type ImportListEntryInput = {
  client_name: string;
  client_phone: string;
  service_address: string;
};

export type ImportListEntry = ImportListEntryInput & {
  id: string;
  addition_kind: 'filing' | 'admin';
  matched_user_id: string | null;
  matched_at: string | null;
  created_at: string;
};

export type MyImportList = {
  status: 'not_filed' | 'locked';
  filed_at: string | null;
  locked_at: string | null;
  entries: ImportListEntry[];
  total: number;
  matched: number;
  /** True when the import list migration has not shipped yet. */
  trackingPending?: boolean;
};

export function validateImportListEntry(entry: ImportListEntryInput): string | null {
  if (!(entry.client_name || '').trim()) return 'Add the client name.';
  if ((entry.client_phone || '').replace(/\D/g, '').length < 10) {
    return 'Add a full phone number for each client.';
  }
  if (!(entry.service_address || '').trim()) return 'Add the service address.';
  return null;
}

export async function loadMyImportList(): Promise<MyImportList> {
  const { data, error } = await supabase.rpc('gsl_my_import_list');
  if (error) {
    return { status: 'not_filed', filed_at: null, locked_at: null, entries: [], total: 0, matched: 0, trackingPending: true };
  }
  return data as MyImportList;
}

/** Files the one time frozen list. The server locks it on first filing. */
export async function fileMyImportList(
  entries: ImportListEntryInput[],
): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.rpc('gsl_file_my_import_list', {
    p_entries: entries.map((entry) => ({
      client_name: entry.client_name.trim(),
      client_phone: entry.client_phone.trim(),
      service_address: entry.service_address.trim(),
    })),
  });
  if (error) throw error;
  return (data || {}) as Record<string, unknown>;
}

export type ImportAdditionRequest = {
  id: string;
  client_name: string;
  client_phone: string;
  service_address: string;
  reason: string | null;
  status: 'pending' | 'approved' | 'denied';
  requested_at: string;
  decided_at: string | null;
  decision_note: string | null;
};

export type AdminImportAdditionRequest = ImportAdditionRequest & {
  operator_user_id: string;
  operator_name: string;
  decided_by_name: string | null;
};

export type ImportListEvent = {
  id: string;
  operator_user_id: string;
  event_type: string;
  detail: Record<string, unknown> | null;
  created_at: string;
};

/** Operator side of the exception path: a request, never a self serve add. */
export async function requestMyImportAddition(input: ImportListEntryInput & { reason: string }): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.rpc('gsl_request_my_import_addition', {
    p_client_name: input.client_name.trim(),
    p_client_phone: input.client_phone.trim(),
    p_service_address: input.service_address.trim(),
    p_reason: input.reason.trim() || null,
  });
  if (error) throw error;
  return (data || {}) as Record<string, unknown>;
}

export async function loadMyImportAdditionRequests(): Promise<ImportAdditionRequest[]> {
  const { data, error } = await supabase.rpc('gsl_my_import_addition_requests');
  if (error) return [];
  return ((data as { requests?: ImportAdditionRequest[] })?.requests || []) as ImportAdditionRequest[];
}

export async function loadAdminImportAdditionRequests(): Promise<{
  requests: AdminImportAdditionRequest[];
  log: ImportListEvent[];
} | null> {
  const { data, error } = await supabase.rpc('gsl_admin_import_addition_requests');
  if (error) return null;
  return data as { requests: AdminImportAdditionRequest[]; log: ImportListEvent[] };
}

export async function decideImportAddition(
  requestId: string,
  approve: boolean,
  note: string,
): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.rpc('gsl_admin_decide_import_addition', {
    p_request_id: requestId,
    p_approve: approve,
    p_note: note.trim() || null,
  });
  if (error) throw error;
  return (data || {}) as Record<string, unknown>;
}

export async function createMyOperatorInvite(input: {
  name: string;
  email: string;
  phone: string;
}): Promise<{ invite: LandscaperInvite; referral_code: string; sender_name: string }> {
  const { data, error } = await supabase.rpc('gsl_create_my_operator_invite', {
    p_invitee_name: input.name.trim(),
    p_invitee_email: input.email.trim() || null,
    p_invitee_phone: input.phone.trim() || null,
  });
  if (error) throw error;
  return data as { invite: LandscaperInvite; referral_code: string; sender_name: string };
}
