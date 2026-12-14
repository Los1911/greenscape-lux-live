// Upload quote property photos after the quote itself is created.
// Graceful by design: any failure returns { ok:false } and the quote stands;
// caller tells the user photos did not attach. Never throws.
export async function uploadQuotePhotos(opts: {
  supabaseUrl: string; anonKey: string; quoteId: string; jobId?: string; email: string;
  files: File[];
}): Promise<{ ok: boolean; uploaded: number; error?: string }> {
  const { supabaseUrl, anonKey, quoteId, jobId, email, files } = opts;
  if (!files.length) return { ok: true, uploaded: 0 };
  if (!quoteId && !jobId) return { ok: false, uploaded: 0, error: 'No quote id returned' };
  try {
    const form = new FormData();
    form.append('quote_id', quoteId);
    if (jobId) form.append('job_id', jobId);
    form.append('email', email);
    files.slice(0, 6).forEach(f => form.append('photos', f));
    const res = await fetch(`${supabaseUrl}/functions/v1/upload-quote-photos`, {
      method: 'POST',
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success)
      return { ok: false, uploaded: data.uploaded?.length ?? 0, error: data.error || `Upload failed (${res.status})` };
    return { ok: true, uploaded: data.uploaded ?? files.length };
  } catch (e: any) {
    return { ok: false, uploaded: 0, error: e?.message || 'Network error' };
  }
}
