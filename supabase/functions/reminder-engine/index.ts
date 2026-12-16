import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// ═══════════════════════════════════════════════════════════════════════
// REMINDER ENGINE (additive) — customer milestone reminders, hourly cron.
//
//   Phase 1: Quote follow-up  — 24h and 72h after pricing, expires at 14 days
//   Phase 2: Service reminder — 24h before the scheduled service
//   Phase 3: Day-of reminder  — morning of the service (8 AM–noon Eastern)
//
// IDEMPOTENCY (layered):
//   1. Atomic claim: UPDATE jobs SET <flag>=now() WHERE id=X AND <flag> IS NULL
//      — a reminder is processed at most once, even across concurrent runs.
//   2. send-sms idempotency key (event_type:job_id:phone) — permanent SMS dedup.
//   3. notifications.dedup_key unique constraint — permanent in-app dedup.
//   RETRY SAFETY: if EVERY attempted channel fails, the claim is released so
//   the next hourly run retries; channels that succeeded stay deduped by
//   layers 2/3, so retries can never double-notify a customer.
//
// NON-GOALS honored: no job lifecycle, pricing, quote, Stripe, auth, or
// existing notification/template changes. This engine only READS jobs and
// WRITES its own three reminder columns (+ its own notifications rows).
// ═══════════════════════════════════════════════════════════════════════

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const supabaseUrl = Deno.env.get('SUPABASE_URL');
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const supabase = createClient(supabaseUrl, serviceKey);

const SITE_URL = 'https://greenscapelux.com';
const HOUR_MS = 3600000;
const QUOTE_FOLLOWUP_AFTER_MS = 24 * HOUR_MS;   // send 24h after priced_at
const QUOTE_FOLLOWUP_MAX_AGE_MS = 14 * 86400000; // quotes expire at 14 days
const DAY_OF_WINDOW_START_ET = 8;               // "Good morning" sends only 8 AM–11:59 AM ET
const DAY_OF_WINDOW_END_ET = 12;                // (customer-local approximated as US Eastern)
const BATCH_LIMIT = 100;

// Same secure deep link used by every existing customer notification
// (job_priced / job_started / job_completed). Unauthenticated taps route
// through the existing login flow which preserves ?redirect=.
function clientJobLink(jobId) {
  return jobId ? SITE_URL + '/client-dashboard/jobs?job_id=' + jobId : SITE_URL + '/client-dashboard/jobs';
}

// ── Eastern-time helpers (customer-local approximation; DST-safe via Intl) ──
function etNowParts() {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date())) {
    parts[p.type] = p.value;
  }
  return { date: parts.year + '-' + parts.month + '-' + parts.day, hour: parseInt(parts.hour, 10) };
}
function etDateOf(ts) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(ts)) {
    parts[p.type] = p.value;
  }
  return parts.year + '-' + parts.month + '-' + parts.day;
}
function etDisplayDate(ts) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(ts);
  } catch (_) { return ts.toISOString().slice(0, 10); }
}

// Service reminders use only the confirmed scheduled_date (timestamptz).
function effectiveServiceTs(job) {
  if (!job.scheduled_date) return null;
  const t = new Date(job.scheduled_date);
  return !isNaN(t.getTime()) ? t : null;
}
function serviceDateET(job) {
  if (!job.scheduled_date) return null;
  const t = new Date(job.scheduled_date);
  return !isNaN(t.getTime()) ? etDateOf(t) : null;
}

function serviceNameOf(job) {
  return job.service_name || job.service_type
    || (Array.isArray(job.selected_services) && job.selected_services.length > 0 ? job.selected_services.join(', ') : null)
    || 'Landscaping Service';
}
function priceDisplayOf(job) {
  const n = Number(job.price ?? job.admin_price);
  return Number.isFinite(n) && n > 0 ? '$' + n.toFixed(2) : null;
}
function addressOf(job) {
  if (job.service_address && job.service_address.trim()) return job.service_address.trim();
  const parts = [job.property_address, job.property_city, job.property_state, job.property_zip].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

// ── Atomic claim / release (idempotency core) ──────────────────────────
async function claimReminder(jobId, column) {
  const patch = {}; patch[column] = new Date().toISOString();
  const { data, error } = await supabase.from('jobs').update(patch).eq('id', jobId).is(column, null).select('id');
  if (error) { console.error('[reminder-engine] claim err', column, jobId, error.message); return false; }
  return !!(data && data.length > 0);
}
async function releaseClaim(jobId, column) {
  const patch = {}; patch[column] = null;
  const { error } = await supabase.from('jobs').update(patch).eq('id', jobId);
  if (error) console.error('[reminder-engine] release err', column, jobId, error.message);
}

// ── Customer contact resolution (mirrors notify-job-event chain) ───────
async function resolveCustomer(job) {
  let email = (job.client_email || '').trim() || null;
  let phone = (job.customer_phone || '').trim(); phone = phone.length >= 7 ? phone : null;
  let name = (job.customer_name || '').trim() || null;
  const uid = job.user_id || job.client_user_id || null;

  if ((!email || !phone) && uid) {
    try {
      const { data } = await supabase.from('users').select('email, phone').eq('id', uid).maybeSingle();
      if (data) {
        if (!email && data.email) email = data.email.trim() || null;
        if (!phone && data.phone && data.phone.trim().length >= 7) phone = data.phone.trim();
      }
    } catch (_) {}
  }
  if (!phone && uid) {
    try {
      const { data } = await supabase.from('clients').select('phone').eq('user_id', uid).maybeSingle();
      if (data?.phone && data.phone.trim().length >= 7) phone = data.phone.trim();
    } catch (_) {}
  }
  if ((!email || !phone || !name) && job.quote_request_id) {
    try {
      const { data: qr } = await supabase.from('quote_requests').select('email, phone, name').eq('id', job.quote_request_id).maybeSingle();
      if (qr) {
        if (!email && qr.email) email = qr.email.trim() || null;
        if (!phone && qr.phone && qr.phone.trim().length >= 7) phone = qr.phone.trim();
        if (!name && qr.name) name = qr.name.trim() || null;
      }
    } catch (_) {}
  }
  return { email, phone, name: name || 'there', uid };
}

async function landscaperNameFor(job) {
  try {
    if (job.landscaper_id) {
      const { data } = await supabase.from('landscapers').select('business_name, first_name, last_name').eq('id', job.landscaper_id).maybeSingle();
      if (data) return data.business_name || [data.first_name, data.last_name].filter(Boolean).join(' ') || null;
    }
    if (job.assigned_to) {
      const { data } = await supabase.from('landscapers').select('business_name, first_name, last_name').eq('user_id', job.assigned_to).maybeSingle();
      if (data) return data.business_name || [data.first_name, data.last_name].filter(Boolean).join(' ') || null;
    }
  } catch (_) {}
  return null;
}

// Respect existing per-user email preference (appointment_reminder) for
// service reminders. Quote follow-ups are transactional and always sent.
async function appointmentEmailDisabled(uid) {
  if (!uid) return false;
  try {
    const { data } = await supabase.from('email_preferences').select('enabled').eq('user_id', uid).eq('type', 'appointment_reminder').maybeSingle();
    return !!(data && data.enabled === false);
  } catch (_) { return false; }
}

// ── Delivery channels (reuse existing engine: notifications / unified-email / send-sms) ──
async function insertNotification(userId, title, message, type, metadata, link, dedupKey) {
  try {
    const row = { user_id: userId, role: 'client', title, message, type, read: false, metadata: metadata || {}, link: link || null, dedup_key: dedupKey };
    const { error } = await supabase.from('notifications').insert(row);
    if (error) {
      if (error.code === '23505') return true; // already delivered previously — treat as success
      console.error('[reminder-engine] notif err:', error.message);
      return false;
    }
    return true;
  } catch (e) { console.error('[reminder-engine] notif exception:', e.message); return false; }
}

async function fireEmail(to, variant, data) {
  if (!to || !to.includes('@')) return { attempted: false, sent: false };
  try {
    const r = await fetch(supabaseUrl + '/functions/v1/unified-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + serviceKey, 'apikey': serviceKey },
      body: JSON.stringify({ type: 'customer_reminder', to, data: { variant, ...data } }),
    });
    const d = await r.json().catch(() => ({}));
    return { attempted: true, sent: r.ok && !!d.success };
  } catch (e) {
    console.error('[reminder-engine] email err:', e.message);
    return { attempted: true, sent: false };
  }
}

async function fireSMS(to, message, eventType, jobId, uid) {
  if (!to || to.trim().length < 7) return { attempted: false, sent: false };
  try {
    const r = await fetch(supabaseUrl + '/functions/v1/send-sms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + serviceKey, 'apikey': serviceKey },
      body: JSON.stringify({ to: to.trim(), message, event_type: eventType, job_id: jobId, recipient_user_id: uid || null, recipient_role: 'client' }),
    });
    const d = await r.json().catch(() => ({}));
    // duplicate=true means a prior run already delivered — count as sent.
    return { attempted: true, sent: !!d.success };
  } catch (e) {
    console.error('[reminder-engine] sms err:', e.message);
    return { attempted: true, sent: false };
  }
}

function isJobDead(job) {
  return job.is_archived === true || job.is_stale === true || job.hidden_from_dashboard === true
    || !!job.cancelled_at || !!job.completed_at || !!job.quote_expired_at || job.is_test_data === true
    || /^TEST\b/i.test(job.customer_name || '');
}

const JOB_COLUMNS = 'id, display_id, status, service_name, service_type, selected_services, price, admin_price, '
  + 'user_id, client_user_id, client_email, customer_name, customer_phone, quote_request_id, '
  + 'scheduled_date, preferred_date, service_address, property_address, property_city, property_state, property_zip, '
  + 'landscaper_id, assigned_to, priced_at, accepted_at, rejected_at, cancelled_at, completed_at, '
  + 'is_archived, is_stale, hidden_from_dashboard, '
  + 'quote_reminder_sent_at, quote_reminder_72h_sent_at, quote_expired_at, is_test_data, service_reminder_24h_sent_at, service_reminder_dayof_sent_at';

// ═══ PHASE 1: Quote follow-up (24h after pricing, still pending) ═══════
async function runQuoteFollowups(hours = 24, column = 'quote_reminder_sent_at', eventType = 'quote_reminder') {
  const summary = { scanned: 0, sent: 0, skipped_no_contact: 0, retry_released: 0, errors: [] };
  const now = Date.now();
  const cutoffNewest = new Date(now - hours * HOUR_MS).toISOString();
  const cutoffOldest = new Date(now - QUOTE_FOLLOWUP_MAX_AGE_MS).toISOString();

  const { data: jobs, error } = await supabase
    .from('jobs')
    .select(JOB_COLUMNS)
    .in('status', ['priced', 'quoted'])
    .is(column, null)
    .not('priced_at', 'is', null)
    .lte('priced_at', cutoffNewest)
    .gte('priced_at', cutoffOldest)
    .is('accepted_at', null)
    .is('rejected_at', null)
    .is('cancelled_at', null)
    .limit(BATCH_LIMIT);

  if (error) { summary.errors.push('query: ' + error.message); return summary; }

  for (const job of jobs || []) {
    summary.scanned++;
    try {
      if (isJobDead(job)) continue; // expired / archived / stale quotes never get reminders

      // Atomic claim — concurrent runs / retries can never double-process.
      const claimed = await claimReminder(job.id, column);
      if (!claimed) continue;

      const { email, phone, name, uid } = await resolveCustomer(job);
      if (!email && !phone && !uid) { summary.skipped_no_contact++; continue; } // keep claim: nothing to deliver, ever

      const serviceName = serviceNameOf(job);
      const priceDisplay = priceDisplayOf(job);
      const link = clientJobLink(job.id);

      if (uid) {
        await insertNotification(
          uid, 'Your Quote is Still Waiting',
          'Your personalized landscaping quote for ' + serviceName + (priceDisplay ? ' (' + priceDisplay + ')' : '') + ' is ready and waiting for your review. View it to approve, ask questions, or decline at any time.',
          eventType, { job_id: job.id, price: priceDisplay }, '/client-dashboard/jobs?job_id=' + job.id,
          uid + ':' + eventType + ':' + job.id
        );
      }

      const emailRes = await fireEmail(email, 'quote_followup', {
        customerName: name, serviceName, priceDisplay, actionUrl: link, jobId: job.id,
      });

      const smsBody = 'GreenScape Lux 🌿 Reminder: your personalized landscaping quote is ready and still waiting for your review.'
        + '\n\n' + serviceName + (priceDisplay ? ': ' + priceDisplay : '')
        + '\n\nView your quote to approve, ask questions, or decline:\n' + link;
      const smsRes = await fireSMS(phone, smsBody, eventType, job.id, uid);

      // Retry safety: release the claim ONLY if every attempted channel failed.
      // Succeeded channels stay permanently deduped (sms idempotency / notif dedup_key).
      const attempted = (emailRes.attempted ? 1 : 0) + (smsRes.attempted ? 1 : 0);
      const delivered = (emailRes.sent ? 1 : 0) + (smsRes.sent ? 1 : 0);
      if (attempted > 0 && delivered === 0) {
        await releaseClaim(job.id, column);
        summary.retry_released++;
        continue;
      }

      summary.sent++;
      console.log('[reminder-engine] quote_followup job=' + job.id + ' email=' + emailRes.sent + ' sms=' + smsRes.sent);
    } catch (e) {
      summary.errors.push(job.id + ': ' + (e.message || 'unknown'));
    }
  }
  return summary;
}

// ═══ Shared candidate fetch for service reminders (phases 2 + 3) ═══════
async function fetchServiceCandidates() {
  const now = Date.now();
  const winStart = new Date(now - 24 * HOUR_MS).toISOString();
  const winEnd = new Date(now + 30 * HOUR_MS).toISOString();

  const { data, error } = await supabase
    .from('jobs')
    .select(JOB_COLUMNS)
    .in('status', ['assigned', 'scheduled'])
    .is('cancelled_at', null)
    .is('completed_at', null)
    .not('scheduled_date', 'is', null)
    .gte('scheduled_date', winStart)
    .lte('scheduled_date', winEnd)
    .limit(BATCH_LIMIT);

  if (error) throw new Error('service candidates query: ' + error.message);
  return (data || []).filter((j) => !isJobDead(j));
}

async function sendServiceReminder(job, variant, summary) {
  const column = variant === 'service_24h' ? 'service_reminder_24h_sent_at' : 'service_reminder_dayof_sent_at';
  const eventType = variant === 'service_24h' ? 'service_reminder_24h' : 'service_reminder_dayof';
  const scheduledTs = effectiveServiceTs(job);
  if (!scheduledTs) {
    summary.skipped_missing_schedule_date++;
    return;
  }

  const claimed = await claimReminder(job.id, column);
  if (!claimed) return;

  const { email, phone, name, uid } = await resolveCustomer(job);
  if (!email && !phone && !uid) { summary.skipped_no_contact++; return; }

  const serviceName = serviceNameOf(job);
  const serviceDate = etDisplayDate(scheduledTs);
  const address = addressOf(job);
  const landscaperName = await landscaperNameFor(job);
  const link = clientJobLink(job.id);

  if (uid) {
    const title = variant === 'service_24h' ? 'Your Service is Tomorrow' : "Today's Your Service Day";
    const msg = variant === 'service_24h'
      ? 'Your ' + serviceName + ' service is scheduled for tomorrow (' + serviceDate + ')' + (address ? ' at ' + address : '') + ". We'll notify you again once your landscaper is on the way."
      : 'Good morning! Your ' + serviceName + ' service is scheduled for today' + (address ? ' at ' + address : '') + ". You'll receive another update when work begins.";
    await insertNotification(uid, title, msg, eventType, { job_id: job.id, service_date: serviceDate }, '/client-dashboard/jobs?job_id=' + job.id, uid + ':' + eventType + ':' + job.id);
  }

  // Email — honors the existing appointment_reminder preference when the
  // customer has an account; guest customers always receive it.
  let emailRes = { attempted: false, sent: false };
  const emailOff = await appointmentEmailDisabled(uid);
  if (!emailOff) {
    emailRes = await fireEmail(email, variant, {
      customerName: name, serviceName, serviceDate, serviceAddress: address, landscaperName, actionUrl: link, jobId: job.id,
    });
  }

  const smsBody = variant === 'service_24h'
    ? 'Reminder: Your GreenScape Lux service is scheduled for tomorrow.\n\nWe\'ll notify you again once your landscaper is on the way.\n\nView details:\n' + link
    : 'Good morning!\n\nYour GreenScape Lux service is scheduled for today.\n\nYou\'ll receive another update when work begins.\n\nTrack your service:\n' + link;
  const smsRes = await fireSMS(phone, smsBody, eventType, job.id, uid);

  const attempted = (emailRes.attempted ? 1 : 0) + (smsRes.attempted ? 1 : 0);
  const delivered = (emailRes.sent ? 1 : 0) + (smsRes.sent ? 1 : 0);
  if (attempted > 0 && delivered === 0) {
    await releaseClaim(job.id, column);
    summary.retry_released++;
    return;
  }

  summary.sent++;
  console.log('[reminder-engine] ' + variant + ' job=' + job.id + ' email=' + emailRes.sent + ' sms=' + smsRes.sent);
}

// ═══ PHASE 2: 24 hours before scheduled service ════════════════════════
async function runServiceReminders24h(candidates) {
  const summary = { scanned: 0, sent: 0, skipped_no_contact: 0, retry_released: 0, skipped_missing_schedule_date: 0, errors: [] };
  const now = Date.now();
  for (const job of candidates) {
    if (job.service_reminder_24h_sent_at) continue;
    const ts = effectiveServiceTs(job);
    if (!ts) continue;
    const ms = ts.getTime() - now;
    if (ms <= 0 || ms > 24 * HOUR_MS) continue; // strictly within the next 24h
    summary.scanned++;
    try { await sendServiceReminder(job, 'service_24h', summary); }
    catch (e) { summary.errors.push(job.id + ': ' + (e.message || 'unknown')); }
  }
  return summary;
}

// ═══ PHASE 3: Morning of service (8 AM–noon Eastern window) ════════════
// The "Good morning" message only makes sense in the morning. If every
// hourly run in the window fails (extended outage), the reminder is skipped
// for that day rather than sent nonsensically in the evening.
async function runServiceRemindersDayOf(candidates) {
  const summary = { scanned: 0, sent: 0, skipped_no_contact: 0, retry_released: 0, skipped_missing_schedule_date: 0, errors: [], outside_morning_window: false };
  const et = etNowParts();
  if (et.hour < DAY_OF_WINDOW_START_ET || et.hour >= DAY_OF_WINDOW_END_ET) {
    summary.outside_morning_window = true;
    return summary;
  }
  for (const job of candidates) {
    if (job.service_reminder_dayof_sent_at) continue;
    const sd = serviceDateET(job);
    if (!sd || sd !== et.date) continue; // service day (ET) must be today
    summary.scanned++;
    try { await sendServiceReminder(job, 'service_dayof', summary); }
    catch (e) { summary.errors.push(job.id + ': ' + (e.message || 'unknown')); }
  }
  return summary;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const result = { success: true, ran_at: new Date().toISOString(), quote_followups: null, service_24h: null, service_dayof: null };

  // Each phase is isolated — one failing phase never blocks the others.
  try { result.quote_followups = await runQuoteFollowups(24, 'quote_reminder_sent_at', 'quote_reminder'); result.quote_followups_72h = await runQuoteFollowups(72, 'quote_reminder_72h_sent_at', 'quote_reminder_72h'); }
  catch (e) { result.quote_followups = { error: e.message || 'failed' }; console.error('[reminder-engine] phase1 crash:', e); }

  let candidates = [];
  try { candidates = await fetchServiceCandidates(); }
  catch (e) {
    result.service_24h = { error: e.message || 'failed' };
    result.service_dayof = { error: e.message || 'failed' };
    console.error('[reminder-engine] candidate fetch crash:', e);
  }

  if (Array.isArray(candidates) && result.service_24h === null) {
    try { result.service_24h = await runServiceReminders24h(candidates); }
    catch (e) { result.service_24h = { error: e.message || 'failed' }; console.error('[reminder-engine] phase2 crash:', e); }
    try { result.service_dayof = await runServiceRemindersDayOf(candidates); }
    catch (e) { result.service_dayof = { error: e.message || 'failed' }; console.error('[reminder-engine] phase3 crash:', e); }
  }

  console.log('[reminder-engine] run complete', JSON.stringify(result));
  return new Response(JSON.stringify(result), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
});