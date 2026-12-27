import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-application-name",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS"
};
// ── DIAGNOSTIC: enriched DB error thrower ──────────────────────────────
// Every users/clients/quotes/jobs DB operation must check its returned
// error and throw it via this helper so the top-level catch can log the
// exact failing operation + Postgres error code/details/hint.
function dbThrow(op, error) {
  const err = new Error('[' + op + '] ' + (error?.message || 'unknown DB error'));
  err.dbOp = op;
  err.code = error?.code ?? null;
  err.details = error?.details ?? null;
  err.hint = error?.hint ?? null;
  throw err;
}
// ── FIX: split submitted full name into first_name / last_name ─────────
// public.users and public.clients have first_name/last_name columns only
// (no full_name column). Writes must use the real schema.
function splitName(name) {
  const trimmed = (name || '').trim().replace(/\s+/g, ' ');
  if (!trimmed) return {
    first_name: null,
    last_name: null
  };
  const idx = trimmed.indexOf(' ');
  if (idx === -1) return {
    first_name: trimmed,
    last_name: null
  };
  return {
    first_name: trimmed.slice(0, idx),
    last_name: trimmed.slice(idx + 1)
  };
}
/* ═══════════════════════════════════════════════════════════════════════
   LOCATION INTEGRITY: US ADDRESS PARSER
   ───────────────────────────────────────────────────────────────────────
   The request form collects ONE free-text address field. Previously the
   whole string was written to jobs.service_address and property_city /
   property_state / property_zip were left NULL. geocode-job-address then
   had nothing to anchor the street name to, so a bare line like
   "529 Winston St." geocoded to Winston St in ARLINGTON, TEXAS instead of
   Charlotte, NC (job GLX-J2243).

   This parser splits the submitted string into its civic components so
   the geocoder always receives a complete, locality-anchored address.
   It is intentionally conservative: anything it cannot confidently
   identify is left NULL rather than guessed.
   ═══════════════════════════════════════════════════════════════════════ */ const US_STATES = {
  AL: 'AL',
  ALABAMA: 'AL',
  AK: 'AK',
  ALASKA: 'AK',
  AZ: 'AZ',
  ARIZONA: 'AZ',
  AR: 'AR',
  ARKANSAS: 'AR',
  CA: 'CA',
  CALIFORNIA: 'CA',
  CO: 'CO',
  COLORADO: 'CO',
  CT: 'CT',
  CONNECTICUT: 'CT',
  DE: 'DE',
  DELAWARE: 'DE',
  FL: 'FL',
  FLORIDA: 'FL',
  GA: 'GA',
  GEORGIA: 'GA',
  HI: 'HI',
  HAWAII: 'HI',
  ID: 'ID',
  IDAHO: 'ID',
  IL: 'IL',
  ILLINOIS: 'IL',
  IN: 'IN',
  INDIANA: 'IN',
  IA: 'IA',
  IOWA: 'IA',
  KS: 'KS',
  KANSAS: 'KS',
  KY: 'KY',
  KENTUCKY: 'KY',
  LA: 'LA',
  LOUISIANA: 'LA',
  ME: 'ME',
  MAINE: 'ME',
  MD: 'MD',
  MARYLAND: 'MD',
  MA: 'MA',
  MASSACHUSETTS: 'MA',
  MI: 'MI',
  MICHIGAN: 'MI',
  MN: 'MN',
  MINNESOTA: 'MN',
  MS: 'MS',
  MISSISSIPPI: 'MS',
  MO: 'MO',
  MISSOURI: 'MO',
  MT: 'MT',
  MONTANA: 'MT',
  NE: 'NE',
  NEBRASKA: 'NE',
  NV: 'NV',
  NEVADA: 'NV',
  NH: 'NH',
  NJ: 'NJ',
  NM: 'NM',
  'NEW MEXICO': 'NM',
  NY: 'NY',
  'NEW YORK': 'NY',
  NC: 'NC',
  'NORTH CAROLINA': 'NC',
  ND: 'ND',
  'NORTH DAKOTA': 'ND',
  OH: 'OH',
  OHIO: 'OH',
  OK: 'OK',
  OKLAHOMA: 'OK',
  OR: 'OR',
  OREGON: 'OR',
  PA: 'PA',
  PENNSYLVANIA: 'PA',
  RI: 'RI',
  SC: 'SC',
  'SOUTH CAROLINA': 'SC',
  SD: 'SD',
  'SOUTH DAKOTA': 'SD',
  TN: 'TN',
  TENNESSEE: 'TN',
  TX: 'TX',
  TEXAS: 'TX',
  UT: 'UT',
  UTAH: 'UT',
  VT: 'VT',
  VERMONT: 'VT',
  VA: 'VA',
  VIRGINIA: 'VA',
  WA: 'WA',
  WASHINGTON: 'WA',
  WV: 'WV',
  'WEST VIRGINIA': 'WV',
  WI: 'WI',
  WISCONSIN: 'WI',
  WY: 'WY',
  WYOMING: 'WY',
  DC: 'DC',
  'NEW HAMPSHIRE': 'NH',
  'NEW JERSEY': 'NJ',
  'RHODE ISLAND': 'RI'
};
function parseUsAddress(raw) {
  const empty = {
    property_address: null,
    property_city: null,
    property_state: null,
    property_zip: null
  };
  if (!raw || typeof raw !== 'string') return empty;
  let work = raw.trim().replace(/\s+/g, ' ');
  if (!work) return empty;
  // Strip a trailing country token so it never pollutes the city slot.
  work = work.replace(/,?\s*(USA|U\.S\.A\.|United States)\s*$/i, '').trim();
  let zip = null;
  let state = null;
  let city = null;
  // 1. ZIP — always the trailing 5 (or ZIP+4) digit token.
  const zipMatch = work.match(/\b(\d{5}(?:-\d{4})?)\s*$/);
  if (zipMatch) {
    zip = zipMatch[1];
    work = work.slice(0, zipMatch.index).trim().replace(/,\s*$/, '');
  }
  // 2. STATE — the trailing token, either a 2-letter code or a full name.
  const stateMatch = work.match(/(?:,\s*|\s+)([A-Za-z]{2}|[A-Za-z]{3,}(?:\s+[A-Za-z]+)?)\s*$/);
  if (stateMatch) {
    const candidate = stateMatch[1].toUpperCase().trim();
    if (US_STATES[candidate]) {
      state = US_STATES[candidate];
      work = work.slice(0, stateMatch.index).trim().replace(/,\s*$/, '');
    }
  }
  // 3. CITY — the last comma-separated segment of what remains.
  //    Only trust it when the address was actually comma-delimited; a
  //    space-only string like "529 Winston St." must NOT donate "St." as a city.
  const segments = work.split(',').map((s)=>s.trim()).filter(Boolean);
  if (segments.length >= 2) {
    city = segments.pop();
    work = segments.join(', ');
  }
  const street = work.replace(/,\s*$/, '').trim();
  return {
    property_address: street || raw.trim() || null,
    property_city: city || null,
    property_state: state || null,
    property_zip: zip || null
  };
}
// Returns { ok, id, error } so callers can log/surface the Resend
// provider response and send ID.
async function sendLifecycleEmail(to, subj, html, evt, jid) {
  const k = Deno.env.get('RESEND_API_KEY');
  if (!k || !to) {
    const reason = !k ? 'RESEND_API_KEY not configured' : 'No recipient';
    console.error('[email] skipped:', evt, reason);
    return {
      ok: false,
      id: null,
      error: reason
    };
  }
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + k,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: 'GreenScape Lux <noreply@greenscapelux.com>',
        // Address rule (Dec 27, 2026): this helper's only send is the
        // customer quote confirmation below, so replies route to
        // customer support (support@), never the operator inbox.
        reply_to: 'support@greenscapelux.com',
        to: [
          to
        ],
        subject: subj,
        html
      })
    });
    const d = await r.json();
    if (r.ok) {
      console.log("[email] sent:", evt, d.id, '->', to);
      return {
        ok: true,
        id: d.id ?? null,
        error: null
      };
    }
    console.error("[email] fail:", evt, JSON.stringify(d));
    return {
      ok: false,
      id: null,
      error: JSON.stringify(d)
    };
  } catch (e) {
    console.error("[email] err:", evt, e.message);
    return {
      ok: false,
      id: null,
      error: e.message
    };
  }
}
function wrap(inner) {
  return '<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto"><div style="background:linear-gradient(135deg,#065f46,#047857);padding:24px;text-align:center"><h1 style="color:#fff;margin:0;font-size:24px">GreenScape Lux</h1></div><div style="padding:24px">' + inner + '</div><div style="background:#f9fafb;padding:16px;text-align:center;border-top:1px solid #e5e7eb"><p style="color:#9ca3af;font-size:12px;margin:0">GreenScape Lux</p></div></div>';
}
async function triggerGeocode(jobId, su, sk) {
  try {
    await fetch(su + '/functions/v1/geocode-job-address', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + sk,
        'apikey': sk
      },
      body: JSON.stringify({
        jobId,
        source: 'quote-public'
      })
    });
  } catch (e) {
    console.error('[geocode]', e.message);
  }
}
async function fireSMS(su, sk, p) {
  if (!p.to || p.to.trim().length < 7) return;
  try {
    await fetch(su + '/functions/v1/send-sms', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + sk,
        'apikey': sk
      },
      body: JSON.stringify(p)
    });
  } catch (e) {
    console.error('[sms]', e.message);
  }
}
async function fireNotify(su, sk, payload) {
  try {
    await fetch(su + '/functions/v1/notify-job-event', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + sk,
        'apikey': sk
      },
      body: JSON.stringify(payload)
    });
  } catch (e) {
    console.error('[notify]', e.message);
  }
}
async function fireAdminAlert(su, sk, body) {
  try {
    await fetch(su + '/functions/v1/notify-admin-activity', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + sk,
        'apikey': sk
      },
      body: JSON.stringify(body)
    });
  } catch (e) {
    console.error('[admin-alert]', e.message);
  }
}
async function ensureUser(sb, email, name, phone) {
  const em = email.trim().toLowerCase();
  // Lookup in public.users — check returned error (diagnostic requirement)
  {
    const { data, error } = await sb.from('users').select('id').eq('email', em).maybeSingle();
    if (error) {
      console.error('[ensureUser] users lookup error:', JSON.stringify({
        message: error.message,
        code: error.code,
        details: error.details,
        hint: error.hint
      }));
      dbThrow('users_lookup', error);
    }
    if (data?.id) return {
      userId: data.id,
      isNewUser: false,
      error: null,
      welcomeEmail: null
    };
  }
  // Lookup in public.clients — check returned error (diagnostic requirement)
  {
    const { data, error } = await sb.from('clients').select('user_id').eq('email', em).maybeSingle();
    if (error) {
      console.error('[ensureUser] clients lookup error:', JSON.stringify({
        message: error.message,
        code: error.code,
        details: error.details,
        hint: error.hint
      }));
      dbThrow('clients_lookup', error);
    }
    if (data?.user_id) return {
      userId: data.user_id,
      isNewUser: false,
      error: null,
      welcomeEmail: null
    };
  }
  try {
    const pw = 'GSL_' + crypto.randomUUID().replace(/-/g, '').substring(0, 16) + '!';
    const { data: nu, error: ce } = await sb.auth.admin.createUser({
      email: em,
      password: pw,
      email_confirm: true,
      user_metadata: {
        full_name: name.trim(),
        phone: phone || null,
        role: 'client',
        created_via: 'quote_submission'
      }
    });
    if (ce) {
      if (ce.message?.includes('already') || ce.message?.includes('exists')) {
        const { data: { users } } = await sb.auth.admin.listUsers({
          filter: em
        });
        const f = users?.find((u)=>u.email === em);
        if (f) return {
          userId: f.id,
          isNewUser: false,
          error: null,
          welcomeEmail: null
        };
      }
      return {
        userId: null,
        isNewUser: false,
        error: ce.message,
        welcomeEmail: null
      };
    }
    if (!nu?.user?.id) return {
      userId: null,
      isNewUser: false,
      error: 'No ID',
      welcomeEmail: null
    };
    const uid = nu.user.id;
    // FIX: neither public.users nor public.clients has a full_name column.
    // Split into first_name / last_name and write only existing columns.
    const { first_name, last_name } = splitName(name);
    // TEMP CHECKPOINT: public.users upsert
    console.log('[quote] CHECKPOINT before users upsert', uid);
    const { error: ue } = await sb.from('users').upsert({
      id: uid,
      email: em,
      role: 'client',
      first_name,
      last_name,
      phone: phone || null,
      created_at: new Date().toISOString()
    }, {
      onConflict: 'id'
    });
    if (ue) {
      console.error('[quote] users upsert FAIL', JSON.stringify({
        message: ue.message,
        code: ue.code,
        details: ue.details,
        hint: ue.hint
      }));
      dbThrow('users_upsert', ue);
    }
    console.log('[quote] CHECKPOINT after users upsert OK');
    // TEMP CHECKPOINT: public.clients upsert
    // FIX: an auth trigger pre-creates the clients row with user_id = NULL,
    // so onConflict 'user_id' never matches and the insert collides with the
    // clients_email_key unique index (23505). Upserting on 'email' updates
    // the trigger-created row and fills in user_id + name + phone.
    console.log('[quote] CHECKPOINT before clients upsert', uid);
    const { error: cle } = await sb.from('clients').upsert({
      user_id: uid,
      email: em,
      first_name,
      last_name,
      phone: phone || null,
      created_at: new Date().toISOString()
    }, {
      onConflict: 'email'
    });
    if (cle) {
      console.error('[quote] clients upsert FAIL', JSON.stringify({
        message: cle.message,
        code: cle.code,
        details: cle.details,
        hint: cle.hint
      }));
      dbThrow('clients_upsert', cle);
    }
    console.log('[quote] CHECKPOINT after clients upsert OK');
    // ── ACCOUNT_CREATED password setup (new auth users ONLY) ────────────
    // SCANNER-RESISTANT OTP FLOW:
    // supabase.auth.resetPasswordForEmail() triggers Supabase's built-in
    // branded "Reset Password" email. With the dashboard template using
    // {{ .Token }} instead of {{ .ConfirmationURL }}, the email contains a
    // 6-digit recovery code the customer enters at
    // https://greenscapelux.com/reset-password — no one-time link exists in
    // the email, so corporate email scanners (e.g. Carnival's) cannot
    // consume the token by prefetching URLs.
    // NOTE: auth.admin.generateLink() is intentionally NOT used — it only
    // generates a link/OTP for custom delivery and does NOT send email.
    // The previous custom ACCOUNT_CREATED link email is intentionally
    // removed (single setup email only).
    let welcomeEmail = null;
    try {
      const { error: otpErr } = await sb.auth.resetPasswordForEmail(em);
      if (otpErr) {
        console.error('[email] ACCOUNT_CREATED setup OTP send FAILED:', JSON.stringify({
          message: otpErr.message,
          status: otpErr.status ?? null,
          code: otpErr.code ?? null
        }));
        welcomeEmail = {
          recipient: em,
          sent: false,
          method: 'supabase_recovery_otp',
          error: otpErr.message
        };
      } else {
        console.log('[email] ACCOUNT_CREATED setup OTP sent (Supabase recovery email) ->', em);
        welcomeEmail = {
          recipient: em,
          sent: true,
          method: 'supabase_recovery_otp',
          error: null
        };
      }
    } catch (oe) {
      console.error('[email] ACCOUNT_CREATED setup OTP error:', oe.message);
      welcomeEmail = {
        recipient: em,
        sent: false,
        method: 'supabase_recovery_otp',
        error: oe.message
      };
    }
    console.log('[email] ACCOUNT_CREATED result:', JSON.stringify(welcomeEmail));
    return {
      userId: uid,
      isNewUser: true,
      error: null,
      welcomeEmail
    };
  } catch (e) {
    // DIAGNOSTIC: DB operation errors must surface to the top-level catch
    // instead of being swallowed into the guest fallback.
    if (e.dbOp) throw e;
    return {
      userId: null,
      isNewUser: false,
      error: e.message,
      welcomeEmail: null
    };
  }
}
Deno.serve(async (req)=>{
  if (req.method === 'OPTIONS') return new Response('ok', {
    headers: corsHeaders
  });
  const t0 = Date.now();
  try {
    const SU = Deno.env.get('SUPABASE_URL');
    const SK = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!SU || !SK) return new Response(JSON.stringify({
      error: 'Config'
    }), {
      status: 500,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json'
      }
    });
    const sb = createClient(SU, SK);
    let body;
    try {
      body = await req.json();
    } catch (_) {
      return new Response(JSON.stringify({
        error: 'Bad body'
      }), {
        status: 400,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    const { name, email, phone, property_address, property_size, service_type, service_frequency, preferred_date, services, comments, internal_estimate, user_id: pid, photo_urls, sms_consent, sms_consent_at, sms_consent_version } = body;
    // ── SOURCE ATTRIBUTION (Dec 26, 2026) ──────────────────────────────
    // First-touch UTMs/referrer captured on landing + the optional
    // self-reported heard_from answer. All optional: a missing or
    // malformed value stores NULL and never blocks a quote. Values are
    // length-capped plain strings; `source` is the derived channel label
    // computed by the client (src/lib/sourceAttribution.ts) and is only
    // accepted when it is one of the known labels.
    const capStr = (v: unknown, max: number): string | null =>
      typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
    const SOURCE_LABELS = ['facebook', 'instagram', 'google', 'nextdoor', 'partner', 'referral', 'direct', 'other'];
    const HEARD_FROM_VALUES = ['google_search', 'facebook', 'instagram', 'nextdoor', 'friend_neighbor', 'realtor_pm', 'saw_yard', 'other'];
    const attribution = {
      utm_source: capStr(body.utm_source, 200),
      utm_medium: capStr(body.utm_medium, 200),
      utm_campaign: capStr(body.utm_campaign, 200),
      referrer: capStr(body.referrer, 500),
      landing_page: capStr(body.landing_page, 500),
      source: typeof body.source === 'string' && SOURCE_LABELS.includes(body.source) ? body.source : null,
      heard_from: typeof body.heard_from === 'string' && HEARD_FROM_VALUES.includes(body.heard_from) ? body.heard_from : null
    };
    // SMS consent evidence (PR #40 checkbox). Only an explicit true counts.
    // Timestamp: client submit time when sane, else server time. Version:
    // disclosure version shown at collection, defaulting to current.
    const smsConsent = sms_consent === true;
    const smsConsentVersion = typeof sms_consent_version === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(sms_consent_version) ? sms_consent_version : '2026-12-16-v1';
    let smsConsentAt = null;
    if (smsConsent) {
      const parsed = typeof sms_consent_at === 'string' ? Date.parse(sms_consent_at) : NaN;
      const nowMs = Date.now();
      smsConsentAt = Number.isFinite(parsed) && parsed <= nowMs + 5 * 60 * 1000 && parsed >= nowMs - 24 * 60 * 60 * 1000 ? new Date(parsed).toISOString() : new Date(nowMs).toISOString();
    }
    if (!name?.trim()) return new Response(JSON.stringify({
      error: 'Name required'
    }), {
      status: 400,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json'
      }
    });
    if (!email?.trim()) return new Response(JSON.stringify({
      error: 'Email required'
    }), {
      status: 400,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json'
      }
    });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return new Response(JSON.stringify({
      error: 'Bad email'
    }), {
      status: 400,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json'
      }
    });
    const isGuest = !pid;
    let uid = pid || null;
    let isNew = false;
    let needsLink = false;
    let welcomeEmailResult = null;
    console.log('[quote] START', isGuest ? 'GUEST' : 'AUTH', email.trim().toLowerCase());
    // ── LOCATION INTEGRITY: split the submitted address into components ─
    // Written to the job so geocode-job-address receives a complete,
    // locality-anchored address instead of a bare street line.
    const addr = parseUsAddress(property_address);
    console.log('[quote] ADDRESS PARSED', JSON.stringify({
      raw: property_address || null,
      street: addr.property_address,
      city: addr.property_city,
      state: addr.property_state,
      zip: addr.property_zip,
      geocodable: Boolean(addr.property_address && (addr.property_zip || addr.property_city && addr.property_state))
    }));
    // ── Customer Submission Photos ─────────────────────────────────────
    // Optional array of public storage URLs uploaded by the customer from
    // the request form (job-photos bucket, submissions/ prefix). Validated
    // and capped here; attached to job_photos AFTER the job row exists.
    const validPhotoUrls = Array.isArray(photo_urls) ? photo_urls.filter((u)=>typeof u === 'string' && /^https:\/\//.test(u) && u.length < 1000).slice(0, 8) : [];
    if (!uid) {
      const r = await ensureUser(sb, email, name, phone);
      if (r.userId) {
        uid = r.userId;
        isNew = r.isNewUser;
        welcomeEmailResult = r.welcomeEmail;
      } else {
        needsLink = true;
        console.warn('[quote] guest fallback:', r.error);
      }
    }
    // TEMP CHECKPOINT: ensureUser complete
    console.log('[quote] CHECKPOINT ensureUser complete', JSON.stringify({
      uid: uid || 'null',
      isNew,
      needsLink
    }));
    const qid = 'QR-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9).toUpperCase();
    // TEMP CHECKPOINT: quotes insert
    console.log('[quote] CHECKPOINT before quote insert', qid);
    const { data: qr, error: qe } = await sb.from('quotes').insert({
      quote_id: qid,
      customer_name: name.trim(),
      customer_email: email.trim().toLowerCase(),
      location: property_address || null,
      address: property_address || null,
      service_type: services?.length > 0 ? services[0] : service_type || 'General Inquiry',
      services: services || [],
      preferred_date: preferred_date || null,
      notes: comments || null,
      status: 'pending',
      user_id: uid,
      property_type: property_size || null,
      estimated_price: internal_estimate?.totalEstimate || null,
      breakdown: internal_estimate ? {
        base: internal_estimate.basePrice,
        services: internal_estimate.serviceBreakdown,
        adjustments: internal_estimate.adjustments,
        total: internal_estimate.totalEstimate
      } : null,
      needs_user_link: needsLink,
      sms_consent: smsConsent,
      sms_consent_at: smsConsentAt,
      sms_consent_version: smsConsentVersion,
      // Source attribution (Dec 26, 2026)
      utm_source: attribution.utm_source,
      utm_medium: attribution.utm_medium,
      utm_campaign: attribution.utm_campaign,
      referrer: attribution.referrer,
      landing_page: attribution.landing_page,
      source: attribution.source,
      heard_from: attribution.heard_from
    }).select().single();
    if (qe) {
      console.error('[quote] QUOTE INSERT FAIL', JSON.stringify({
        message: qe.message,
        code: qe.code,
        details: qe.details,
        hint: qe.hint
      }));
      dbThrow('quotes_insert', qe);
    }
    console.log('[quote] CHECKPOINT after quote insert OK', qr?.id);
    let jr = null;
    let jc = false;
    if (uid) {
      const sn = services?.length > 0 ? services.join(', ') : 'Estimate Request';
      // ── RECURRING SERVICE FIX ────────────────────────────────────────
      const isRecurring = service_type === 'ongoing';
      // TEMP CHECKPOINT: jobs insert
      console.log('[quote] CHECKPOINT before job insert', JSON.stringify({
        uid,
        qid
      }));
      const { data, error: je } = await sb.from('jobs').insert({
        customer_name: name.trim(),
        client_email: email.trim().toLowerCase(),
        customer_phone: phone || null,
        // service_address keeps the exact string the customer typed
        // (unchanged behaviour — all existing display code reads this).
        service_address: property_address || null,
        // LOCATION INTEGRITY: structured civic components so the geocoder
        // can anchor the street line to the correct city/state/ZIP.
        property_address: addr.property_address,
        property_city: addr.property_city,
        property_state: addr.property_state,
        property_zip: addr.property_zip,
        service_type: service_type || 'estimate_request',
        service_name: sn,
        selected_services: services || [],
        preferred_date: preferred_date || null,
        // ── RECURRING SERVICE FIX ──────────────────────────────────────
        is_recurring: isRecurring,
        recurring_frequency: isRecurring ? service_frequency || null : null,
        recurring_requested_at: isRecurring ? new Date().toISOString() : null,
        notes: [
          comments,
          property_size ? 'Size: ' + property_size : null,
          service_frequency ? 'Freq: ' + service_frequency : null,
          'Quote: ' + qid
        ].filter(Boolean).join('\n'),
        status: 'pending',
        user_id: uid,
        client_user_id: uid,
        client_id: uid,
        is_available: true,
        price: internal_estimate?.totalEstimate || null,
        payout_status: 'not_ready',
        payment_status: 'unpaid',
        sms_consent: smsConsent,
        sms_consent_at: smsConsentAt,
        sms_consent_version: smsConsentVersion,
        // Source attribution carried through quote -> job (Dec 26, 2026)
        utm_source: attribution.utm_source,
        utm_medium: attribution.utm_medium,
        utm_campaign: attribution.utm_campaign,
        referrer: attribution.referrer,
        landing_page: attribution.landing_page,
        source: attribution.source,
        heard_from: attribution.heard_from
      }).select().single();
      if (je) {
        console.error('[quote] JOB INSERT FAIL', JSON.stringify({
          message: je.message,
          code: je.code,
          details: je.details,
          hint: je.hint
        }));
        dbThrow('jobs_insert', je);
      }
      console.log('[quote] CHECKPOINT after job insert OK', data?.id);
      jr = data;
      jc = true;
      if (data?.id) {
        const { error: lue } = await sb.from('quotes').update({
          job_id: data.id
        }).eq('id', qr.id);
        if (lue) {
          console.error('[quote] QUOTE LINK UPDATE FAIL', JSON.stringify({
            message: lue.message,
            code: lue.code,
            details: lue.details,
            hint: lue.hint
          }));
          dbThrow('quotes_link_update', lue);
        }
        if (property_address) triggerGeocode(data.id, SU, SK).catch(()=>{});
      }
    }
    // ── Attach Customer Submission Photos ──────────────────────────────
    // Inserted with service role (bypasses RLS) as type='submission'.
    // If no job row exists (rare guest fallback), the URLs are preserved
    // on the quote notes so they're never lost.
    let photosAttached = 0;
    if (validPhotoUrls.length > 0) {
      if (jr?.id) {
        const now = new Date().toISOString();
        const rows = validPhotoUrls.map((u, i)=>({
            job_id: jr.id,
            file_url: u,
            type: 'submission',
            uploaded_by: uid || null,
            uploaded_at: now,
            sort_order: i,
            metadata: {
              source: 'customer_submission'
            }
          }));
        const { error: pe } = await sb.from('job_photos').insert(rows);
        if (pe) {
          console.error('[quote] PHOTOS FAIL', pe.message);
        } else {
          photosAttached = rows.length;
          console.log('[quote] PHOTOS ATTACHED', photosAttached);
        }
      } else {
        const mergedNotes = [
          comments || null,
          'Customer submission photos:',
          ...validPhotoUrls
        ].filter(Boolean).join('\n');
        const { error: ne } = await sb.from('quotes').update({
          notes: mergedNotes
        }).eq('id', qr.id);
        if (ne) {
          console.error('[quote] PHOTOS NOTES UPDATE FAIL', JSON.stringify({
            message: ne.message,
            code: ne.code,
            details: ne.details,
            hint: ne.hint
          }));
          dbThrow('quotes_notes_update', ne);
        }
        console.log('[quote] PHOTOS SAVED TO QUOTE NOTES (no job row)');
      }
    }
    const ds = services?.length > 0 ? services.join(', ') : service_type || 'General Inquiry';
    const da = property_address || 'Not provided';
    const ce = email.trim().toLowerCase();
    const jid = jr?.id || null;
    // Single customer quote confirmation (the unified-email quote_confirmation
    // path no longer emails the customer — admin copy only).
    sendLifecycleEmail(ce, 'Your GreenScape Lux quote request', wrap('<h2 style="color:#1f2937">Quote Request Received</h2><p>Hello ' + name.trim() + ', your request has been received.</p><div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:20px;margin:16px 0"><p style="margin:0 0 8px"><strong>Service:</strong><br/>' + ds + '</p><p style="margin:0"><strong>Address:</strong><br/>' + da + '</p>' + (photosAttached > 0 ? '<p style="margin:8px 0 0"><strong>Photos received:</strong> ' + photosAttached + '</p>' : '') + '</div>' + (isNew ? '<p style="color:#1e40af;font-size:14px">An account was created for you. Check your email for a 6-digit password setup code, then enter it at greenscapelux.com/reset-password to activate your account.</p>' : '') + (!uid ? '<p style="color:#92400e;font-size:14px">Create an account at greenscapelux.com to track your request.</p>' : '') + '<p>Thank you for choosing GreenScape Lux.</p>'), 'QUOTE_SUBMITTED', jid).catch(()=>{});
    // ── Customer confirmation SMS (branded + actionable) ───────────────
    // UX: every SMS must include a meaningful next action. The message
    // carries the human-readable request ID (jobs.display_id GLX-J####,
    // falling back to the quote reference) and a deep link into the
    // customer's dashboard jobs view. Unauthenticated taps route through
    // the existing login flow (SimpleProtectedRoute preserves the
    // destination as ?redirect= and UnifiedPortalAuth returns the user
    // to this exact page after sign-in). No new pages / routes created.
    if (smsConsent && phone?.trim().length >= 7 && jid) {
      const requestRef = jr?.display_id || qid;
      const requestLink = 'https://greenscapelux.com/client-dashboard/jobs?job_id=' + jid;
      const confirmSms = 'GreenScape Lux 🌿 Your request has been received!\n\n' + 'Request ID: ' + requestRef + '\n\n' + "We're reviewing your request and will notify you as soon as your quote is ready.\n\n" + 'View your request:\n' + requestLink;
      fireSMS(SU, SK, {
        to: phone.trim(),
        message: confirmSms,
        event_type: 'job_created',
        job_id: jid,
        recipient_user_id: uid,
        recipient_role: 'client'
      }).catch(()=>{});
    }
    fireNotify(SU, SK, {
      event: jc ? 'job_created' : 'quote_submitted',
      job_id: jid,
      title: jc ? 'New Job' : 'New Guest Quote',
      message: name.trim() + ' - ' + ds + (isGuest ? ' [GUEST]' : '') + (!jc ? ' [QUOTE ONLY]' : '') + (photosAttached > 0 ? ' [' + photosAttached + ' PHOTOS]' : ''),
      metadata: {
        customer_name: name.trim(),
        customer_email: ce,
        service: ds,
        quote_id: qid,
        user_id: uid,
        is_guest: isGuest,
        job_created: jc,
        photos_attached: photosAttached
      },
      link: '/admin/jobs'
    }).catch(()=>{});
    if (isNew) {
      fireAdminAlert(SU, SK, {
        event_type: 'customer_signup',
        related_user_id: uid,
        payload: {
          customer_name: name.trim(),
          customer_email: ce,
          phone: phone || null,
          created_via: 'quote_submission',
          created_at: new Date().toISOString()
        }
      }).catch(()=>{});
    }
    fireAdminAlert(SU, SK, {
      event_type: 'quote_request',
      job_id: jid,
      related_user_id: uid,
      payload: {
        customer_name: name.trim(),
        customer_email: ce,
        phone: phone || null,
        service_type: ds,
        address: da,
        yard_size: property_size || null,
        requested_date: preferred_date || null,
        is_guest: isGuest,
        quote_id: qid,
        job_created: jc,
        photos_attached: photosAttached
      }
    }).catch(()=>{});
    console.log('[quote] SUCCESS', JSON.stringify({
      qid,
      jid: jid || 'none',
      jc,
      uid: uid || 'null',
      isGuest,
      photos: photosAttached,
      welcomeEmailSent: welcomeEmailResult?.sent ?? null,
      ms: Date.now() - t0
    }));
    return new Response(JSON.stringify({
      success: true,
      quoteId: qid,
      quoteDbId: qr.id,
      jobId: jid,
      jobCreated: jc,
      userId: uid,
      isNewUser: isNew,
      isGuest,
      needsUserLink: needsLink,
      photosAttached,
      smsConsent,
      smsConsentAt,
      smsConsentVersion,
      welcomeEmail: welcomeEmailResult,
      message: jc ? 'Estimate request submitted' : 'Quote submitted successfully'
    }), {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json'
      }
    });
  } catch (e) {
    // ── DIAGNOSTIC top-level catch ──────────────────────────────────────
    // Logs full error context (message, name, stack, Postgres code,
    // details, hint, failing operation) and returns it in the response
    // body so the frontend can surface the real failure.
    const diag = {
      message: e?.message ?? null,
      name: e?.name ?? null,
      stack: e?.stack ?? null,
      code: e?.code ?? null,
      details: e?.details ?? null,
      hint: e?.hint ?? null,
      op: e?.dbOp ?? null,
      ms: Date.now() - t0
    };
    console.error('[quote] FATAL', JSON.stringify(diag));
    return new Response(JSON.stringify({
      error: e?.message ?? 'Unknown error',
      name: diag.name,
      code: diag.code,
      details: diag.details,
      hint: diag.hint,
      op: diag.op,
      stack: diag.stack
    }), {
      status: 500,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json'
      }
    });
  }
});
