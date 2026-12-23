import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders } from '../_shared/cors.ts';

const ADMIN_EMAILS = ['admin.1@greenscapelux.com','cmatthews@greenscapelux.com','bgreen@greenscapelux.com'];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

// Preview only: deploy in staging first. Sends an invite/recovery email only
// after an admin marks the first partner job approved. Never returns a link
// or password to the browser.
serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const url = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  if (!url || !serviceKey || !anonKey) return json({ error: 'Partner invite is not configured' }, 503);

  const authHeader = req.headers.get('Authorization') || '';
  const callerClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
  const { data: { user }, error: userError } = await callerClient.auth.getUser();
  if (userError || !user) return json({ error: 'Authentication required' }, 401);

  const admin = createClient(url, serviceKey);
  let isAdmin = Boolean(user.email && ADMIN_EMAILS.includes(user.email.toLowerCase()));
  if (!isAdmin) {
    const { data: profile } = await admin.from('profiles').select('role').eq('id', user.id).maybeSingle();
    isAdmin = profile?.role === 'admin';
  }
  if (!isAdmin) return json({ error: 'Admin access required' }, 403);

  const { partner_profile_id } = await req.json().catch(() => ({}));
  if (!partner_profile_id) return json({ error: 'partner_profile_id required' }, 400);
  const { data: partner, error } = await admin.from('partner_profiles')
    .select('id,email,status,invite_status,first_approved_job_at')
    .eq('id', partner_profile_id).maybeSingle();
  if (error || !partner) return json({ error: 'Partner profile not found' }, 404);
  if (!partner.first_approved_job_at || partner.status !== 'approved') {
    return json({ error: 'Invite opens after the first approved partner job' }, 409);
  }

  const site = Deno.env.get('SITE_URL') || 'https://greenscapelux.com';
  const redirectTo = `${site}/partner-dashboard`;
  // Existing auth user: recovery email lets them set/confirm a password.
  // Supabase sends the email; no link or credential is returned here.
  const { error: resetError } = await admin.auth.resetPasswordForEmail(partner.email, { redirectTo });
  if (resetError) return json({ error: resetError.message }, 400);
  await admin.from('partner_profiles').update({
    invite_status: 'invited', invited_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).eq('id', partner.id);
  return json({ success: true, message: 'Partner invite email sent. They set their own password through the secure email link.' });
});
