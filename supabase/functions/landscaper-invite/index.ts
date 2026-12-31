import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders } from '../_shared/cors.ts';

// Sends the admin landscaper invite email for one row in landscaper_invites
// (queued build item 15, approved Dec 31, 2026). The invite row is created
// first by the gsl_create_landscaper_invite RPC, which stamps the sender
// identity and referral code. This function only sends the email for that
// row and stamps email_sent_at. Phone invites never pass through here: the
// dashboard hands the inviter a ready written message and a tap to text
// link so the text goes out from their own phone.
//
// Sender standard (PR #96): operator facing mail sends from
// support.team@greenscapelux.com with replies back to the same team inbox.
// Copy follows the house rule: no hyphens and no em dashes anywhere.

const ADMIN_EMAILS = [
  'admin.1@greenscapelux.com',
  'cmatthews@greenscapelux.com',
  'bgreen@greenscapelux.com',
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function firstName(fullName: string): string {
  return (fullName || '').trim().split(/\s+/)[0] || 'A friend';
}

function inviteEmailHtml(args: {
  inviteeName: string;
  senderName: string;
  inviteLink: string;
}): string {
  const invitee = escapeHtml(args.inviteeName);
  const sender = escapeHtml(args.senderName);
  const senderFirst = escapeHtml(firstName(args.senderName));
  const link = escapeHtml(args.inviteLink);
  return `
  <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
    <div style="text-align: center; margin-bottom: 30px;">
      <h1 style="color: #059669; margin: 0;">GreenScape Lux</h1>
      <p style="color: #666; margin-top: 5px;">Landscaper Invitation</p>
    </div>

    <div style="background: linear-gradient(135deg, #059669 0%, #047857 100%); color: white; padding: 30px; border-radius: 12px; margin-bottom: 30px;">
      <h2 style="margin: 0 0 10px 0; font-size: 24px;">You are invited to join GreenScape Lux</h2>
      <p style="margin: 0; font-size: 16px; opacity: 0.95;">Hi ${invitee}, ${sender} invited you to join the platform.</p>
    </div>

    <div style="background: #f9fafb; padding: 25px; border-radius: 8px; border-left: 4px solid #059669; margin-bottom: 25px;">
      <p style="margin: 0 0 15px 0; color: #1f2937; font-size: 15px; line-height: 1.6;">
        GreenScape Lux connects Charlotte area homeowners with local landscapers
        for lawn care and yard work. Clients book and pay in the app, and
        landscapers get matched with jobs near them.
      </p>
      <p style="margin: 0; color: #1f2937; font-size: 15px; line-height: 1.6;">
        Because you join through this invite, our team can see that
        ${senderFirst} brought you in.
      </p>
    </div>

    <div style="background: #eff6ff; padding: 20px; border-radius: 8px; margin-bottom: 25px;">
      <h3 style="margin: 0 0 15px 0; color: #1e40af;">Getting started takes a few minutes</h3>
      <ul style="margin: 0; padding-left: 20px; color: #1f2937;">
        <li style="margin-bottom: 8px;">Tap the button below and create your account.</li>
        <li style="margin-bottom: 8px;">Tell us about your business and the work you do.</li>
        <li style="margin-bottom: 8px;">Finish your profile so we can match you with jobs near you.</li>
      </ul>
    </div>

    <div style="text-align: center; margin: 30px 0;">
      <a href="${link}" style="display: inline-block; background: #059669; color: white; padding: 14px 32px; text-decoration: none; border-radius: 8px; font-weight: 600;">
        Join GreenScape Lux
      </a>
    </div>

    <div style="border-top: 2px solid #e5e7eb; padding-top: 20px; margin-top: 30px; color: #6b7280; font-size: 14px;">
      <p style="margin: 0 0 10px 0;">Questions? Reply to this email and the GreenScape Lux team will help.</p>
      <p style="margin: 0;">You received this email because ${sender} invited you to GreenScape Lux. If this was not meant for you, you can ignore it.</p>
    </div>
  </div>`;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const resendKey = Deno.env.get('RESEND_API_KEY') || '';
  if (!url || !serviceKey || !anonKey || !resendKey) {
    return json({ error: 'Landscaper invite is not configured' }, 503);
  }

  const authHeader = req.headers.get('Authorization') || '';
  const callerClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: userError,
  } = await callerClient.auth.getUser();
  if (userError || !user) return json({ error: 'Authentication required' }, 401);

  const admin = createClient(url, serviceKey);
  let isAdmin = Boolean(user.email && ADMIN_EMAILS.includes(user.email.toLowerCase()));
  if (!isAdmin) {
    const { data: profile } = await admin
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    isAdmin = profile?.role === 'admin';
  }
  if (!isAdmin) return json({ error: 'Admin access required' }, 403);

  const { invite_id } = await req.json().catch(() => ({}));
  if (!invite_id) return json({ error: 'invite_id required' }, 400);

  const { data: invite, error } = await admin
    .from('landscaper_invites')
    .select('id, sender_user_id, sender_name, referral_code, invitee_name, invitee_email, email_sent_at')
    .eq('id', invite_id)
    .maybeSingle();
  if (error || !invite) return json({ error: 'Invite not found' }, 404);
  if (!invite.invitee_email) {
    return json({ error: 'This invite has no email address. Use the text message option instead.' }, 400);
  }

  const site = Deno.env.get('SITE_URL') || 'https://greenscapelux.com';
  const inviteLink = `${site}/portal-login?mode=signup&ref=${encodeURIComponent(invite.referral_code)}`;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${resendKey}`,
    },
    body: JSON.stringify({
      from: 'GreenScape Lux <support.team@greenscapelux.com>',
      reply_to: 'support.team@greenscapelux.com',
      to: [invite.invitee_email],
      subject: `${invite.sender_name} invited you to join GreenScape Lux`,
      html: inviteEmailHtml({
        inviteeName: invite.invitee_name,
        senderName: invite.sender_name,
        inviteLink,
      }),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return json({ error: data?.message || 'Email failed to send' }, 502);
  }

  if (!invite.email_sent_at) {
    await admin
      .from('landscaper_invites')
      .update({ email_sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', invite.id);
  }

  return json({ success: true, emailId: data?.id || null });
});
