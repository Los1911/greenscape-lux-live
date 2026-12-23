import React from 'react';

const surface =
  'bg-gradient-to-br from-teal-950/60 via-emerald-950/40 to-slate-950/60 border border-teal-400/25 rounded-2xl backdrop-blur shadow-[0_0_40px_rgba(20,184,166,0.08)]';
const primary =
  'inline-flex min-h-[52px] flex-1 items-center justify-center bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-lg rounded-full px-6 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black';
const outline =
  'inline-flex min-h-[52px] flex-1 items-center justify-center border-2 border-emerald-400 text-emerald-300 hover:bg-emerald-500/10 font-bold text-lg rounded-full px-6 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black';

/**
 * Homepage nationwide waitlist section (Dec 23, 2026). Charlotte stays the
 * only city GreenScape Lux sells in. Every other city is waitlist capture
 * only, and the copy says so plainly.
 */
const WaitlistCTA: React.FC = () => (
  <section aria-label="Waitlist for other cities" className="px-4 sm:px-6 pb-10">
    <div className={`max-w-3xl mx-auto ${surface} p-5 sm:p-6 text-center`}>
      <h2 className="text-2xl font-bold text-white mb-2">Outside Charlotte?</h2>
      <p className="text-slate-300 mb-5">
        We launch city by city. Charlotte is live first. Joining the waitlist is not a booking and promises no service date. Homeowners and operators can join their city list, and we open new cities where the waitlist is
        strongest.
      </p>
      <div className="flex flex-col sm:flex-row gap-3 justify-center">
        <a className={primary} href="/waitlist?lane=homeowner">Homeowner waitlist</a>
        <a className={outline} href="/waitlist?lane=operator">Operator waitlist</a>
      </div>
      <p className="text-slate-400 text-sm mt-4">Which city should we open next?</p>
    </div>
  </section>
);

export default WaitlistCTA;
