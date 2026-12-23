// Guest partner photo upload helper (Fix-all C preview, Dec 22, 2026).
// Calls the upload-partner-photos edge function after a successful
// gsl_partner_quote_request. Failure is non-fatal: the request stands and
// the caller surfaces a warning so photos are never silently lost.
import { supabase } from './supabase';

export async function uploadPartnerPhotos(email: string, files: File[]): Promise<{ ok: boolean; uploaded: number; error?: string }> {
  if (!files.length) return { ok: true, uploaded: 0 };
  try {
    const base = (import.meta as any).env?.VITE_SUPABASE_URL as string | undefined;
    if (!base) return { ok: false, uploaded: 0, error: 'Upload not configured' };
    const form = new FormData();
    form.append('email', email);
    for (const f of files.slice(0, 6)) form.append('photos', f);
    const { data: { session } } = await supabase.auth.getSession();
    const anon = (import.meta as any).env?.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
    const res = await fetch(`${base}/functions/v1/upload-partner-photos`, {
      method: 'POST',
      headers: { ...(anon ? { apikey: anon } : {}), ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) return { ok: false, uploaded: data?.uploaded ?? 0, error: data?.error || 'Upload failed' };
    return { ok: true, uploaded: data.uploaded ?? files.length };
  } catch {
    return { ok: false, uploaded: 0, error: 'Upload failed' };
  }
}
