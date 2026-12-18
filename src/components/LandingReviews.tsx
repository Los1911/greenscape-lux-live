import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { GOOGLE_REVIEW_URL } from '@/lib/googleReview';

type Review = { rating: number; comment: string | null; service_name: string | null; created_at: string };

export function LandingReviews() {
  const [reviews, setReviews] = useState<Review[]>([]);
  useEffect(() => {
    (async () => {
      const { data } = await supabase.rpc('gsl_public_reviews', { p_limit: 6 });
      setReviews(Array.isArray(data) ? data : []);
    })();
  }, []);
  return (
    <div className="text-center">
      <h2 className="text-2xl md:text-4xl font-bold mb-3 text-white">What Charlotte clients say?</h2>
      {reviews.length === 0 ? (
        <div className="mx-auto max-w-2xl rounded-2xl bg-gray-900/60 ring-1 ring-emerald-500/20 p-6">
          <p className="text-gray-200">Real reviews from completed, paid jobs will show here.</p>
          <p className="mt-2 text-sm text-gray-400">No fake stars. Every review shown is tied to a verified GreenScape Lux job.</p>
          <a href={GOOGLE_REVIEW_URL} target="_blank" rel="noreferrer" className="mt-4 inline-block rounded-full border border-emerald-500/50 px-5 py-2 font-semibold text-emerald-300">Review us on Google</a>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-left">
            {reviews.map((r, i) => (
              <article key={i} className="rounded-2xl bg-gray-900/60 ring-1 ring-emerald-500/20 p-5">
                <div className="text-emerald-400" aria-label={`${r.rating} out of 5 stars`}>{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</div>
                {r.comment && <p className="mt-2 text-gray-200 text-sm leading-relaxed">{r.comment}</p>}
                <p className="mt-3 text-xs text-gray-400">{r.service_name || 'Yard service'} · Verified completed job</p>
              </article>
            ))}
          </div>
          <a href={GOOGLE_REVIEW_URL} target="_blank" rel="noreferrer" className="mt-5 inline-block rounded-full border border-emerald-500/50 px-5 py-2 font-semibold text-emerald-300">Review us on Google</a>
        </>
      )}
    </div>
  );
}
