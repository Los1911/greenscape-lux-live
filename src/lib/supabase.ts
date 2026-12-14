import { createClient, SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

// Missing Supabase env must NOT throw at import time: this module is imported
// by App/AuthContext before React renders, so a top-level throw produces a
// blank (black) screen on every route. Instead, record what is missing, log a
// clear console error, and let main.tsx render a visible configuration error.
export const supabaseMissingEnv: string[] = [
  ...(!supabaseUrl ? ['VITE_SUPABASE_URL'] : []),
  ...(!publishableKey ? ['VITE_SUPABASE_PUBLISHABLE_KEY'] : []),
];

export const isSupabaseConfigured = (): boolean => supabaseMissingEnv.length === 0;

if (!isSupabaseConfigured()) {
  console.error(
    '[GSL CONFIG] Missing required environment variable(s): ' +
      supabaseMissingEnv.join(', ') +
      '. The app cannot connect to Supabase. Check Vercel environment variable scoping for this deployment/branch.'
  );
}

// Create Supabase client using publishable key ONLY. When unconfigured, use an
// inert placeholder client so imports and rendering succeed; main.tsx shows a
// configuration error screen instead of the app in that case.
export const supabase: SupabaseClient = createClient(
  supabaseUrl || 'https://placeholder.invalid',
  publishableKey || 'placeholder-publishable-key',
  {
    auth: {
      flowType: 'pkce',
      persistSession: isSupabaseConfigured(),
      autoRefreshToken: isSupabaseConfigured(),
      detectSessionInUrl: isSupabaseConfigured(),
      storageKey: 'greenscape-lux-auth',
      storage:
        typeof window !== 'undefined' ? window.localStorage : undefined,
    },
    global: {
      headers: {
        'x-application-name': 'greenscape-lux',
      },
    },
  }
);

// Helpers (safe, no secrets)
export const getCurrentSession = async () => {
  if (!isSupabaseConfigured()) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    console.error('Error getting session:', error.message);
    return null;
  }
  return data.session;
};

export const getCurrentUser = async () => {
  if (!isSupabaseConfigured()) return null;
  const { data, error } = await supabase.auth.getUser();
  if (error) {
    console.error('Error getting user:', error.message);
    return null;
  }
  return data.user;
};

// Helper to get the publishable/anon key for direct fetch calls to edge functions.
// Returns '' (with a clear console error) instead of throwing when unconfigured,
// so a missing key degrades the calling feature rather than crashing the app.
export const getSupabaseAnonKeyForFetch = (): string => {
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!key) {
    console.error('[GSL CONFIG] Missing VITE_SUPABASE_PUBLISHABLE_KEY; edge function calls will fail.');
    return '';
  }
  return key;
};
