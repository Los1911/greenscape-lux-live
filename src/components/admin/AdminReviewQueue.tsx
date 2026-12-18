import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

type Review = { id: string; rating: number; comment: string | null; service_name: string | null; is_approved: boolean; created_at: string };

export function AdminReviewQueue() {
  const [rows, setRows] = useState<Review[]>([]);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('gsl_admin_reviews');
    if (error) { setMsg(error.message); return; }
    setRows(Array.isArray(data) ? data : []);
  }, []);
  useEffect(() => { load(); }, [load]);
  const moderate = async (id: string, approved: boolean) => {
    const { error } = await supabase.rpc('gsl_admin_moderate_review', { p_review_id: id, p_approved: approved });
    setMsg(error ? error.message : approved ? 'Review approved for landing.' : 'Review hidden from landing.');
    load();
  };
  return (
    <section className="rounded-2xl border border-emerald-500/20 bg-black/40 p-4">
      <h2 className="font-bold text-emerald-300">Client reviews</h2>
      <p className="text-sm text-emerald-100/60">Approve verified job reviews before they show on the landing page.</p>
      {msg && <p className="mt-2 text-sm text-emerald-200">{msg}</p>}
      {rows.length === 0 ? <p className="mt-3 text-sm text-gray-400">No reviews yet.</p> : rows.map(r => (
        <div key={r.id} className="mt-3 rounded-xl border border-white/10 p-3">
          <div className="text-emerald-400">{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)} <span className="text-xs text-gray-400">{r.service_name || 'Service'} · {r.is_approved ? 'Live' : 'Pending'}</span></div>
          {r.comment && <p className="mt-1 text-sm text-gray-200">{r.comment}</p>}
          <div className="mt-2 flex gap-2">
            <button className="rounded-lg bg-emerald-500 px-3 py-1 text-sm font-semibold text-black" onClick={() => moderate(r.id, true)}>Approve</button>
            <button className="rounded-lg border border-white/20 px-3 py-1 text-sm text-gray-200" onClick={() => moderate(r.id, false)}>Hide</button>
          </div>
        </div>
      ))}
    </section>
  );
}
