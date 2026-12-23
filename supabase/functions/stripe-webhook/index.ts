import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import Stripe from 'https://esm.sh/stripe@14.0.0'
import { corsHeaders } from '../_shared/cors.ts'
import { serverConfig, validateRequiredSecrets } from '../_shared/serverConfig.ts'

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

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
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
        await handlePaymentSuccess(event.data.object as Stripe.PaymentIntent)
        break

      case 'payment_intent.payment_failed':
        await handlePaymentFailure(event.data.object as Stripe.PaymentIntent)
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

async function handlePaymentSuccess(paymentIntent: Stripe.PaymentIntent) {
  await supabase.from('payments').update({
    status: 'completed',
    updated_at: new Date().toISOString()
  }).eq('stripe_payment_intent_id', paymentIntent.id)
}

async function handlePaymentFailure(paymentIntent: Stripe.PaymentIntent) {
  await supabase.from('payments').update({
    status: 'failed',
    updated_at: new Date().toISOString()
  }).eq('stripe_payment_intent_id', paymentIntent.id)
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
}

