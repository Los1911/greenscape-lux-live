import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import Stripe from 'https://esm.sh/stripe@14.0.0'
import { corsHeaders } from '../_shared/cors.ts'
import { serverConfig, validateRequiredSecrets } from '../_shared/serverConfig.ts'
import {
  dedupKeyForPaymentEvent,
  formatCents,
  formatDollars,
  paymentEmailSubject,
  planPaymentNotification,
  type PaymentNotifyKind,
} from '../_shared/paymentNotify.ts'
import { isTestJobRecord } from '../_shared/jobMessageNotify.ts'
import {
  paymentFailedTemplate,
  paymentReceivedTemplate,
} from '../_shared/emailTemplates.ts'

validateRequiredSecrets(['stripeSecretKey', 'supabaseServiceRoleKey', 'stripeWebhookSecret'])

const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const stripeDebug = Deno.env.get('STRIPE_DEBUG')

const stripe = new Stripe(serverConfig.stripeSecretKey, { apiVersion: '2023-10-16' })
const supabase = createClient(supabaseUrl, serverConfig.supabaseServiceRoleKey)

async function logEdgeError(error: any) {
  try {
    await supabase.from('edge_function_errors').insert({
      function_name: 'stripe-webhook',
      error_message: String(error?.message || error).slice(0, 1000),
      error_stack: error?.stack ? String(error.stack).slice(0, 4000) : null,
    })
  } catch (e) {
    console.error('edge_function_errors insert failed:', e)
  }
}

// ═══════════════════════════════════════════════════════════════════════
// PAYMENT NOTIFICATIONS (Dec 26, 2026 — silent-failure audit fix).
//
// Before this, the webhook flipped payment state and notified NOBODY:
// no confirmation on success, no warning on failure. Now, on a
// successful payment the client gets a confirmation email, and on a
// failed payment the client gets a "payment failed — here's how to
// fix it" email PLUS the existing send-payment-followup nudge (which
// previously only fired if the client happened to open My Jobs).
//
// Idempotency: the notify step claims a row in
// webhook_notification_log (unique (kind, dedup_key)) BEFORE sending;
// a redelivered event hits the claim and skips. Keys come from
// _shared/paymentNotify.ts (received → payment intent id, so
// checkout.session.completed and payment_intent.succeeded for the same
// payment can never double-email; failed → event id, so an exact
// redelivery never double-emails). A failed SEND deletes the claim so
// a later redelivery can retry.
//
// Sender standard (PR #91, address rule Dec 27, 2026): From
// noreply@greenscapelux.com (client-facing), reply_to
// support@greenscapelux.com — customer support is support@'s job;
// support.team@ is operator-facing only. Test jobs never
// email (planner rule, codebase convention).
//
// TEST MODE: a POST whose Authorization is exactly the service role
// key and whose JSON body is {mode:'test', notify:{kind, job_id, …}}
// runs ONLY the notify step with every send redirected to
// cmatthews@greenscapelux.com under a [TEST] subject prefix. This is
// the same service-key gate job-message-notify uses; it never touches
// Stripe signature handling for real events.
// ═══════════════════════════════════════════════════════════════════════

const TEST_EMAIL = 'cmatthews@greenscapelux.com'
const FROM_NO_REPLY = 'GreenScape Lux <noreply@greenscapelux.com>'
const REPLY_TO = 'support@greenscapelux.com'
const SITE_URL = 'https://greenscapelux.com'

interface PaymentJobFacts {
  id: string
  display_id: string | null
  customer_name: string | null
  client_email: string | null
  client_id: string | null
  client_user_id: string | null
  user_id: string | null
  service_name: string | null
  service_type: string | null
  is_test_data: boolean | null
  price: number | null
}

async function loadJobFacts(jobId: string): Promise<PaymentJobFacts | null> {
  const { data } = await supabase
    .from('jobs')
    .select('id, display_id, customer_name, client_email, client_id, client_user_id, user_id, service_name, service_type, is_test_data, price')
    .eq('id', jobId)
    .maybeSingle()
  return (data as PaymentJobFacts | null) ?? null
}

/** Resolve the job for a payment intent: payments row first, then the jobs table's own PI columns. */
async function resolveJobForPaymentIntent(paymentIntentId: string): Promise<{ job: PaymentJobFacts | null; paymentAmount: number | null }> {
  const { data: payment } = await supabase
    .from('payments')
    .select('job_id, amount')
    .eq('stripe_payment_intent_id', paymentIntentId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (payment?.job_id) {
    return { job: await loadJobFacts(payment.job_id), paymentAmount: payment.amount ?? null }
  }
  const { data: jobRow } = await supabase
    .from('jobs')
    .select('id')
    .or(`stripe_payment_intent_id.eq.${paymentIntentId},payment_intent_id.eq.${paymentIntentId}`)
    .limit(1)
    .maybeSingle()
  if (jobRow?.id) return { job: await loadJobFacts(jobRow.id), paymentAmount: null }
  return { job: null, paymentAmount: null }
}

async function resolveRecipientEmail(job: PaymentJobFacts): Promise<string | null> {
  if (job.client_email) return job.client_email
  const clientUserId = job.client_id || job.client_user_id || job.user_id
  if (!clientUserId) return null
  const { data: profile } = await supabase
    .from('profiles')
    .select('email')
    .eq('id', clientUserId)
    .maybeSingle()
  if (profile?.email) return profile.email as string
  try {
    const { data } = await supabase.auth.admin.getUserById(clientUserId)
    return data?.user?.email ?? null
  } catch {
    return null
  }
}

interface NotifyPaymentArgs {
  kind: PaymentNotifyKind
  eventId?: string | null
  paymentIntentId?: string | null
  sessionId?: string | null
  job: PaymentJobFacts
  amountDisplay: string | null
  test: boolean
}

async function notifyPayment(args: NotifyPaymentArgs) {
  const { kind, job, test } = args
  const jobRef = job.display_id || String(job.id).slice(0, 8)
  const serviceLabel = job.service_name || job.service_type || null
  const recipient = await resolveRecipientEmail(job)
  const plan = planPaymentNotification({
    kind,
    recipientEmail: recipient,
    isTestJob: isTestJobRecord(job),
  })

  const record: Record<string, unknown> = {
    kind,
    test,
    job_id: job.id,
    job_ref: jobRef,
    plan,
    intended_to: recipient,
    sent: false,
  }
  if (!plan.send) return record
  if (!recipient) return record

  const dedupKey = test
    ? `test:${kind}:${job.id}:${Date.now()}`
    : dedupKeyForPaymentEvent(kind, {
        eventId: args.eventId,
        paymentIntentId: args.paymentIntentId,
        sessionId: args.sessionId,
        jobId: job.id,
      })
  record.dedup_key = dedupKey

  // Claim BEFORE sending (exactly-once per dedup key). Test mode claims
  // under a unique key so it never blocks a real send.
  const { data: claim, error: claimError } = await supabase
    .from('webhook_notification_log')
    .insert({
      kind,
      dedup_key: dedupKey,
      job_id: job.id,
      event_id: args.eventId ?? null,
      intended_recipient: recipient,
      status: 'claimed',
    })
    .select('id')
    .single()
  if (claimError) {
    if ((claimError as { code?: string }).code === '23505') {
      record.reason = 'duplicate'
      return record
    }
    console.error('[stripe-webhook] notification claim failed:', claimError.message)
    record.reason = 'claim_failed'
    record.error = claimError.message
    return record
  }

  const to = test ? TEST_EMAIL : recipient
  const subjectBase = paymentEmailSubject(kind, jobRef)
  const subject = test ? `[TEST] ${subjectBase}` : subjectBase
  const templateArgs = {
    name: job.customer_name || 'there',
    jobRef,
    serviceLabel,
    amountDisplay: args.amountDisplay,
    dashboardUrl: `${SITE_URL}/client-dashboard/jobs`,
  }
  const html = kind === 'payment_received'
    ? paymentReceivedTemplate(templateArgs)
    : paymentFailedTemplate(templateArgs)

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${serverConfig.resendApiKey}`,
      },
      body: JSON.stringify({
        from: FROM_NO_REPLY,
        reply_to: REPLY_TO,
        to: [to],
        subject,
        html,
      }),
    })
    const resData = await res.json().catch(() => ({} as Record<string, unknown>))
    if (!res.ok) throw new Error((resData as { message?: string })?.message || `Resend HTTP ${res.status}`)
    record.sent = true
    record.sent_to = to
    record.subject = subject
    record.resend_id = (resData as { id?: string })?.id
    await supabase
      .from('webhook_notification_log')
      .update({ status: test ? 'test_sent' : 'sent', sent_to: to, resend_id: record.resend_id as string })
      .eq('id', claim.id)
  } catch (e) {
    // Release the claim so a redelivery can retry the send.
    await supabase.from('webhook_notification_log').delete().eq('id', claim.id)
    record.reason = 'send_failed'
    record.error = String((e as Error)?.message || e)
    console.error('[stripe-webhook] payment notification send failed:', record.error)
    return record
  }

  // Payment failed: also fire the existing follow-up nudge from here
  // (it previously ran only when the client opened My Jobs). It has
  // its own already-paid guard and 30-minute dedup window. Real events
  // only — test mode never triggers it.
  if (kind === 'payment_failed' && !test) {
    try {
      const r = await fetch(`${supabaseUrl}/functions/v1/send-payment-followup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${serverConfig.supabaseServiceRoleKey}`,
          'apikey': serverConfig.supabaseServiceRoleKey,
        },
        body: JSON.stringify({ job_id: job.id }),
      })
      record.followup_status = r.status
    } catch (e) {
      record.followup_error = String((e as Error)?.message || e)
      console.error('[stripe-webhook] send-payment-followup invoke failed:', record.followup_error)
    }
  }

  return record
}

async function handleTestNotify(notify: Record<string, unknown>) {
  const kind = notify.kind as PaymentNotifyKind
  const jobId = notify.job_id as string
  if (kind !== 'payment_received' && kind !== 'payment_failed') {
    return new Response(JSON.stringify({ ok: false, error: 'notify.kind must be payment_received or payment_failed' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  if (!jobId) {
    return new Response(JSON.stringify({ ok: false, error: 'notify.job_id is required' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  const job = await loadJobFacts(jobId)
  if (!job) {
    return new Response(JSON.stringify({ ok: false, error: `job not found: ${jobId}` }), {
      status: 404,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  const amountDisplay =
    formatCents(typeof notify.amount_cents === 'number' ? notify.amount_cents : null) ||
    formatDollars(job.price)
  const record = await notifyPayment({
    kind,
    eventId: 'evt_gsl_test_notify',
    paymentIntentId: (notify.payment_intent_id as string) || null,
    sessionId: null,
    job,
    amountDisplay,
    test: true,
  })
  return new Response(JSON.stringify({ ok: true, test: true, notify: record }), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  // TEST-MODE NOTIFY HOOK — service-role callers only (same gate as
  // job-message-notify). Runs the notify step alone, sends locked to
  // the test inbox. Real Stripe events never carry this body shape and
  // still go through full signature verification below.
  if ((req.headers.get('Authorization') || '') === `Bearer ${serverConfig.supabaseServiceRoleKey}`) {
    const peek = await req.clone().json().catch(() => null) as Record<string, unknown> | null
    if (peek && peek.mode === 'test' && peek.notify && typeof peek.notify === 'object') {
      try {
        return await handleTestNotify(peek.notify as Record<string, unknown>)
      } catch (e) {
        return new Response(JSON.stringify({ ok: false, error: String((e as Error)?.message || e) }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
    }
  }

  let logRowId: string | null = null
  let eventId: string | null = null
  let eventType: string | null = null

  try {
    let event: Stripe.Event

    if (stripeDebug === '1') {
      console.log('🟢 [DEBUG] Debug mode enabled')
      const payload = await req.json()
      event = payload
    } else {
      const signature = req.headers.get('stripe-signature')
      const body = await req.text()

      if (!signature) throw new Error('Missing Stripe signature')

      // Async variant required: the sync constructEvent throws
      // "SubtleCryptoProvider cannot be used in a synchronous context"
      // in the Deno edge runtime (verified live Dec 22, 2026).
      event = await stripe.webhooks.constructEventAsync(body, signature, serverConfig.stripeWebhookSecret)
      console.log('🔔 Verified Event:', event.type)
    }

    eventId = event.id
    eventType = event.type
    // webhook_logs has a `data` jsonb column (no `payload` column). Capture
    // the row id and the insert error; never fail the webhook over logging.
    const { data: logRow, error: logError } = await supabase.from('webhook_logs').insert({
      event_id: event.id,
      event_type: event.type,
      status: 'received',
      data: event
    }).select('id').single()
    if (logError) {
      console.error('webhook_logs insert failed:', logError.message)
    } else {
      logRowId = logRow?.id ?? null
    }

    switch (event.type) {
      case 'payment_intent.succeeded':
        await handlePaymentSuccess(event.data.object as Stripe.PaymentIntent, event.id)
        break

      case 'payment_intent.payment_failed':
        await handlePaymentFailure(event.data.object as Stripe.PaymentIntent, event.id)
        break

      case 'charge.refunded':
        await handleChargeRefunded(event.data.object as Stripe.Charge)
        break

      case 'customer.subscription.updated':
        await handleSubscriptionUpdate(event.data.object as Stripe.Subscription)
        break

      case 'account.updated':
        await handleAccountUpdated(event.data.object as Stripe.Account)
        break

      case 'checkout.session.completed':
        await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session)
        break

      default:
        console.log(`⚠️ Unhandled event type: ${event.type}`)
    }

    if (logRowId) {
      const { error: updError } = await supabase.from('webhook_logs').update({
        status: 'processed',
        processed_at: new Date().toISOString()
      }).eq('id', logRowId)
      if (updError) console.error('webhook_logs processed update failed:', updError.message)
    }

    return new Response(JSON.stringify({ received: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })

  } catch (error) {
    // Log the failure for real: update the received row when we have one,
    // otherwise insert an error row, and write edge error telemetry.
    const message = String((error as any)?.message || error).slice(0, 1000)
    try {
      if (logRowId) {
        await supabase.from('webhook_logs').update({
          status: 'error',
          error_message: message
        }).eq('id', logRowId)
      } else {
        // event_id/event_type are NOT NULL: use placeholders when the
        // failure happened before an event could be parsed.
        await supabase.from('webhook_logs').insert({
          event_id: eventId || `unparsed-${Date.now()}`,
          event_type: eventType || 'unparsed',
          status: 'error',
          error_message: message,
          data: {}
        })
      }
    } catch (e) {
      console.error('webhook_logs error write failed:', e)
    }
    await logEdgeError(error)
    return new Response(JSON.stringify({ error: error.message }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  }
})

async function handlePaymentSuccess(paymentIntent: Stripe.PaymentIntent, eventId?: string) {
  await supabase.from('payments').update({
    status: 'completed',
    updated_at: new Date().toISOString()
  }).eq('stripe_payment_intent_id', paymentIntent.id)

  // NOTIFY (Dec 26, 2026): the client gets a payment confirmation.
  // Best-effort — a notification failure must never fail the webhook.
  try {
    const { job, paymentAmount } = await resolveJobForPaymentIntent(paymentIntent.id)
    if (job) {
      await notifyPayment({
        kind: 'payment_received',
        eventId: eventId ?? null,
        paymentIntentId: paymentIntent.id,
        sessionId: null,
        job,
        amountDisplay:
          formatCents(paymentIntent.amount_received ?? paymentIntent.amount) ||
          formatDollars(paymentAmount) ||
          formatDollars(job.price),
        test: false,
      })
    } else {
      console.log('[stripe-webhook] payment success: no job resolved for PI', paymentIntent.id)
    }
  } catch (e) {
    console.error('[stripe-webhook] payment-received notify failed:', e)
  }
}

async function handlePaymentFailure(paymentIntent: Stripe.PaymentIntent, eventId?: string) {
  await supabase.from('payments').update({
    status: 'failed',
    updated_at: new Date().toISOString()
  }).eq('stripe_payment_intent_id', paymentIntent.id)

  // NOTIFY (Dec 26, 2026): the client hears their payment failed and
  // how to fix it, and send-payment-followup fires from here instead of
  // only when the client happens to open My Jobs. Best-effort.
  try {
    const { job, paymentAmount } = await resolveJobForPaymentIntent(paymentIntent.id)
    if (job) {
      await notifyPayment({
        kind: 'payment_failed',
        eventId: eventId ?? null,
        paymentIntentId: paymentIntent.id,
        sessionId: null,
        job,
        amountDisplay:
          formatCents(paymentIntent.amount) ||
          formatDollars(paymentAmount) ||
          formatDollars(job.price),
        test: false,
      })
    } else {
      console.log('[stripe-webhook] payment failure: no job resolved for PI', paymentIntent.id)
    }
  } catch (e) {
    console.error('[stripe-webhook] payment-failed notify failed:', e)
  }
}

async function handleChargeRefunded(charge: Stripe.Charge) {
  console.log('💰 Processing refund for charge:', charge.id)
  await supabase.from('payments').update({
    status: 'refunded',
    updated_at: new Date().toISOString()
  }).eq('stripe_charge_id', charge.id)
}

async function handleSubscriptionUpdate(subscription: Stripe.Subscription) {
  await supabase.from('subscriptions').upsert({
    stripe_subscription_id: subscription.id,
    status: subscription.status,
    updated_at: new Date().toISOString()
  })
}

async function handleAccountUpdated(account: Stripe.Account) {
  console.log('🔄 Stripe Connect account updated:', account.id)

  const { data: landscaper } = await supabase
    .from('landscapers')
    .select('id, user_id')
    .eq('stripe_connect_id', account.id)
    .single()

  if (!landscaper) {
    console.log('⚠️ No landscaper found for account:', account.id)
    return
  }

  const charges_enabled = account.charges_enabled || false
  const payouts_enabled = account.payouts_enabled || false
  const details_submitted = account.details_submitted || false

  let verification_status = 'pending'
  if (charges_enabled && payouts_enabled && details_submitted) {
    verification_status = 'verified'
  } else if (account.requirements?.currently_due && account.requirements.currently_due.length > 0) {
    verification_status = 'requires_action'
  }

  await supabase
    .from('landscapers')
    .update({
      stripe_charges_enabled: charges_enabled,
      stripe_payouts_enabled: payouts_enabled,
      stripe_details_submitted: details_submitted,
      verification_status,
      updated_at: new Date().toISOString()
    })
    .eq('id', landscaper.id)

  console.log('✅ Updated landscaper status:', verification_status)
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  console.log('💳 Checkout session completed:', session.id)

  const jobId = session.metadata?.job_id

  if (!jobId) {
    console.log('⚠️ No job_id found in session metadata')
    return
  }

  // LIFECYCLE FIX: Set status to 'scheduled' (NOT 'assigned').
  // The job becomes 'assigned' only when a landscaper explicitly accepts it.
  // Flow: payment → scheduled → (landscaper accepts) → assigned → active → completed
  //
  // SCHEMA ALIGNMENT: jobs table uses 'payout_status', NOT 'payment_status'
  // 'payment_status' column does NOT exist on the jobs table.
  // Set payout_status to 'pending' = client payment received, awaiting admin review for payout.
  // payout_status lifecycle: not_ready → pending → ready → held → paid
  await supabase
    .from('jobs')
    .update({
      status: 'scheduled',
      stripe_session_id: session.id,
      payout_status: 'pending',
      updated_at: new Date().toISOString()
    })
    .eq('id', jobId)

  console.log('✅ Job marked scheduled after payment:', jobId)

  // NOTIFY (Dec 26, 2026): payment confirmation email. Deduped against
  // payment_intent.succeeded by payment intent id — whichever event
  // arrives first sends, the other skips. Best-effort.
  try {
    const job = await loadJobFacts(jobId)
    if (job) {
      await notifyPayment({
        kind: 'payment_received',
        paymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : null,
        sessionId: session.id,
        job,
        amountDisplay: formatCents(session.amount_total) || formatDollars(job.price),
        test: false,
      })
    }
  } catch (e) {
    console.error('[stripe-webhook] checkout payment-received notify failed:', e)
  }
}

