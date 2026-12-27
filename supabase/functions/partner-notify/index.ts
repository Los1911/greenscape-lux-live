// partner-notify (preview only, Dec 20, 2026): drains
// public.partner_notification_outbox rows enqueued by the partner P0 RPCs.
//
// Channels:
//   admin_email / email -> Resend HTTPS API (RESEND_API_KEY from env, same
//     pattern as create-quote-and-job-public sendLifecycleEmail; the repo
//     unified-email function only handles stripe_connect_status today, so
//     it is not reused here).
//   sms -> existing send-sms Edge Function (same payload pattern as
//     create-quote-and-job-public / reminder-engine fireSMS), and only
//     after re-checking sms_consent + phone on the partner request.
//
// Auth: service-role bearer (scheduler/internal) OR an admin user JWT
// (same admin check as partner-invite). Partners/clients/landscapers/anon
// cannot trigger sends. No keys are hardcoded; every secret comes from env.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders } from '../_shared/cors.ts';

const ADMIN_EMAILS = ['admin.1@greenscapelux.com', 'cmatthews@greenscapelux.com', 'bgreen@greenscapelux.com'];
const MAX_BATCH = 25;
const MAX_ATTEMPTS = 5;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

const escapeHtml = (s: string) => s
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

type OutboxRow = {
  id: string;
  partner_profile_id: string | null;
  partner_quote_request_id: string | null;
  event_type: string;
  channel: 'admin_email' | 'email' | 'sms';
  recipient: string | null;
  subject: string | null;
  body: string;
  payload: Record<string, unknown> | null;
  status: string;
  attempts: number;
};

function emailHtml(row: OutboxRow): string {
  const body = escapeHtml(row.body).replaceAll('\n', '<br>');
  const link = typeof row.payload?.payment_link === 'string' ? row.payload.payment_link : '';
  // Only Stripe HTTPS links recorded by gsl_admin_record_partner_payment
  // are rendered as a button; anything else stays plain text.
  const button = /^https:\/\/(buy\.stripe\.com|checkout\.stripe\.com)\//.test(link)
    ? `<p style="margin:20px 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#059669;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600">Pay securely with Stripe</a></p>`
    : '';
  return '<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">'
    + '<div style="background:linear-gradient(135deg,#065f46,#047857);padding:24px;text-align:center">'
    + '<h1 style="color:#fff;margin:0;font-size:24px">GreenScape Lux</h1></div>'
    + `<div style="padding:24px"><p style="color:#1f2937;line-height:1.6">${body}</p>${button}`
    + '<p style="color:#6b7280;font-size:14px">Questions? Reply to this email or visit greenscapelux.com/partners.</p></div>'
    + '<div style="background:#f9fafb;padding:16px;text-align:center;border-top:1px solid #e5e7eb">'
    + '<p style="color:#9ca3af;font-size:12px;margin:0">GreenScape Lux · Charlotte partners</p></div></div>';
}

async function sendResendEmail(
  apiKey: string, from: string, to: string, subject: string, html: string,
): Promise<{ ok: boolean; error: string | null }> {
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, reply_to: 'support.team@greenscapelux.com', to: [to], subject, html }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: `Resend ${r.status}: ${d?.message || 'send failed'}` };
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Resend request failed' };
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const resendKey = Deno.env.get('RESEND_API_KEY') || '';
  if (!url || !serviceKey || !anonKey) return json({ error: 'Partner notify is not configured' }, 503);

  // Auth: internal service-role caller, or admin user (partner-invite pattern).
  const authHeader = req.headers.get('Authorization') || '';
  const bearer = authHeader.replace(/^Bearer\s+/i, '');
  const admin = createClient(url, serviceKey);
  let authorized = bearer === serviceKey;
  if (!authorized) {
    const callerClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: userError } = await callerClient.auth.getUser();
    if (userError || !user) return json({ error: 'Authentication required' }, 401);
    authorized = Boolean(user.email && ADMIN_EMAILS.includes(user.email.toLowerCase()));
    if (!authorized) {
      const { data: profile } = await admin.from('profiles').select('role').eq('id', user.id).maybeSingle();
      authorized = profile?.role === 'admin';
    }
    if (!authorized) return json({ error: 'Admin access required' }, 403);
  }

  const body = await req.json().catch(() => ({}));
  const limit = Math.min(Math.max(Number(body?.limit) || 10, 1), MAX_BATCH);
  const outboxId = typeof body?.outbox_id === 'string' ? body.outbox_id : null;

  let query = admin.from('partner_notification_outbox')
    .select('id,partner_profile_id,partner_quote_request_id,event_type,channel,recipient,subject,body,payload,status,attempts')
    .in('status', ['pending', 'failed'])
    .lt('attempts', MAX_ATTEMPTS)
    .lte('scheduled_at', new Date().toISOString())
    .order('created_at', { ascending: true })
    .limit(limit);
  if (outboxId) query = query.eq('id', outboxId);
  const { data: rows, error: rowsError } = await query;
  if (rowsError) return json({ error: rowsError.message }, 500);

  const from = Deno.env.get('PARTNER_NOTIFY_FROM') || 'GreenScape Lux <support.team@greenscapelux.com>';
  const adminRecipient = Deno.env.get('PARTNER_ADMIN_EMAIL') || 'admin.1@greenscapelux.com';
  const results: Array<{ id: string; channel: string; status: string }> = [];

  for (const row of (rows || []) as OutboxRow[]) {
    // Optimistic claim: only one drainer wins a row.
    const { data: claimed } = await admin.from('partner_notification_outbox')
      .update({ status: 'sending', attempts: row.attempts + 1, updated_at: new Date().toISOString() })
      .eq('id', row.id).in('status', ['pending', 'failed'])
      .select('id').maybeSingle();
    if (!claimed) continue;

    let status: 'sent' | 'failed' | 'skipped' = 'failed';
    let lastError: string | null = null;

    if (row.channel === 'sms') {
      // Consent is re-checked at send time against the request of record;
      // the outbox row alone never authorizes a text.
      const { data: request } = row.partner_quote_request_id
        ? await admin.from('partner_quote_requests')
            .select('phone,sms_consent,job_id').eq('id', row.partner_quote_request_id).maybeSingle()
        : { data: null };
      if (!request || request.sms_consent !== true || !request.phone) {
        status = 'skipped';
        lastError = 'sms_consent is not true or no phone on partner request';
      } else {
        try {
          const r = await fetch(`${url}/functions/v1/send-sms`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${serviceKey}`,
              apikey: serviceKey,
            },
            body: JSON.stringify({
              to: String(request.phone).trim(),
              message: row.body,
              event_type: row.event_type,
              job_id: request.job_id || null,
              recipient_user_id: row.partner_profile_id,
              recipient_role: 'partner',
            }),
          });
          const d = await r.json().catch(() => ({}));
          if (r.ok && d?.success !== false) status = 'sent';
          else lastError = `send-sms ${r.status}: ${d?.error || 'send failed'}`;
        } catch (e) {
          lastError = e instanceof Error ? e.message : 'send-sms request failed';
        }
      }
    } else {
      const to = row.channel === 'admin_email' ? (row.recipient || adminRecipient) : row.recipient;
      if (!resendKey) {
        lastError = 'RESEND_API_KEY not configured';
      } else if (!to || !to.includes('@')) {
        status = 'skipped';
        lastError = 'No email recipient on outbox row';
      } else {
        const sent = await sendResendEmail(
          resendKey, from, to,
          row.subject || 'GreenScape Lux partner update', emailHtml(row));
        status = sent.ok ? 'sent' : 'failed';
        lastError = sent.error;
      }
    }

    await admin.from('partner_notification_outbox').update({
      status,
      last_error: lastError,
      sent_at: status === 'sent' ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    }).eq('id', row.id);
    results.push({ id: row.id, channel: row.channel, status });
  }

  return json({
    success: true,
    processed: results.length,
    sent: results.filter((r) => r.status === 'sent').length,
    failed: results.filter((r) => r.status === 'failed').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    results,
  });
});
