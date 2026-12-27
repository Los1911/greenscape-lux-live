import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { GOOGLE_REVIEW_URL } from '@/lib/googleReview';

export function ReviewReferralPrompt() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [job, setJob] = useState<any>(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return;
    (async () => {
      const { data } = await supabase.from('jobs')
        .select('id,display_id,service_name,service_type,status,payment_status,completed_at,created_at,is_test_data,review_submitted')
        .or(`client_user_id.eq.${user.id},user_id.eq.${user.id}`)
        .eq('status', 'completed').eq('payment_status', 'paid')
        .order('created_at', { ascending: false }).limit(5);
      const found = (data || []).find((j: any) => j.is_test_data !== true && !j.review_submitted && !localStorage.getItem(`gsl-review-referral-${j.id}`));
      setJob(found || null);
    })();
  }, [user]);

  if (!job) return null;
  const dismiss = () => { localStorage.setItem(`gsl-review-referral-${job.id}`, '1'); setJob(null); };
  const submit = async () => {
    if (!rating) { setError('Tap a star rating first.'); return; }
    setBusy(true); setError('');
    const { data, error } = await supabase.rpc('gsl_submit_job_review', { p_job_id: job.id, p_rating: rating, p_comment: comment || null });
    setBusy(false);
    if (error) { setError(error.message); return; }
    if (data?.status === 'submitted' || data?.status === 'already_reviewed') setDone(true);
  };

  return (
    <section className="mx-4 mt-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 sm:mx-6 lg:mx-8" aria-label="Review and referral">
      <h2 className="font-bold text-emerald-200">How did we do?</h2>
      <p className="mt-1 text-sm text-emerald-100/80">Your {job.service_name || job.service_type || 'service'} is complete. Rate this job here, or leave a Google review to help neighbors trust GreenScape Lux.</p>
      {done ? (
        <p className="mt-3 text-sm font-semibold text-emerald-200">Thank you. Your review was saved.</p>
      ) : (
        <>
          <div className="mt-3 flex gap-1" role="radiogroup" aria-label="Star rating">
            {[1, 2, 3, 4, 5].map(n => (
              <button key={n} type="button" aria-label={`${n} stars`} onClick={() => setRating(n)} className={`text-3xl leading-none ${n <= rating ? 'text-emerald-400' : 'text-emerald-100/30'}`}>★</button>
            ))}
          </div>
          <textarea value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} rows={3}
            placeholder="What should neighbors know?" className="mt-3 w-full rounded-xl border border-emerald-500/30 bg-black/40 p-3 text-sm text-white placeholder:text-emerald-100/40" />
          {error && <p className="mt-2 text-sm text-red-300">{error}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button disabled={busy} className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-black disabled:opacity-60" onClick={submit}>{busy ? 'Saving' : 'Rate this job'}</button>
            <a href={GOOGLE_REVIEW_URL} target="_blank" rel="noreferrer" className="rounded-lg border border-emerald-500/50 px-4 py-2 text-sm font-semibold text-emerald-200">Leave a Google review</a>
          </div>
        </>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="rounded-lg border border-emerald-500/40 px-4 py-2 text-sm text-emerald-200" onClick={() => navigate('/client-dashboard/rewards')}>Open Rewards and referral code</button>
        <a href="mailto:support.team@greenscapelux.com?subject=Tell%20us%20what%20went%20wrong" className="rounded-lg border border-white/20 px-4 py-2 text-sm text-gray-200">Tell us what went wrong</a>
        <button className="rounded-lg px-4 py-2 text-sm text-emerald-100/70" onClick={dismiss}>Not now</button>
      </div>
    </section>
  );
}
