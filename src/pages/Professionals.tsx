import React, { useEffect } from 'react';
import SiteChrome from '@/components/SiteChrome';
import SignedInLaneCTA from '@/components/SignedInLaneCTA';
import { trackAnalyticsEvent } from '@/lib/analytics';

const surface = 'bg-gradient-to-br from-teal-950/60 via-emerald-950/40 to-slate-950/60 border border-teal-400/25 rounded-2xl backdrop-blur shadow-[0_0_40px_rgba(20,184,166,0.08)]';
const primary = 'inline-flex min-h-[52px] flex-1 items-center justify-center bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-lg rounded-full px-6 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black';
const outline = 'inline-flex min-h-[52px] flex-1 items-center justify-center border-2 border-emerald-400 text-emerald-300 hover:bg-emerald-500/10 font-bold text-lg rounded-full px-6 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black';

const steps = [
  ['Create your landscaper account', 'Tell us your trade, service ZIPs, and weekly capacity. No volume is promised.'],
  ['Paperwork checked before dispatch', 'Vendor agreement, insurance certificate where your trade requires it, license where required, and Stripe payouts must be verified first.'],
  ['Accept prepaid, scoped jobs', 'Clients prepay before scheduling. You see clear scope and price before you accept, then send before and after proof photos.'],
] as const;

const trades = ['Lawn care', 'Mulch and pine straw', 'Hedges', 'Leaf cleanup', 'Sod', 'Pressure washing', 'Trash-out and cleanout', 'Recurring property care'];

export default function Professionals() {
  useEffect(() => { trackAnalyticsEvent('lane_click', { lane: 'landscaper', source: 'join_page' }); }, []);
  return (
    <SiteChrome>
      <div className="py-5 px-4 sm:py-10 sm:px-6">
        <div className="max-w-3xl mx-auto">
          <div className="text-center mb-8">
                  <p className="text-emerald-400 font-semibold tracking-wide uppercase text-sm mb-3">GreenScape Lux for Landscapers</p>
            <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold text-white mb-3">Charlotte landscaper looking for prepaid jobs?</h1>
            <p className="text-slate-300 text-base sm:text-lg">Join the GreenScape Lux bench. Prepaid jobs, clear scope, payout after proof. Coverage and capacity are confirmed by ZIP before any job is offered.</p>
            <SignedInLaneCTA lane="landscaper">
              <section aria-label="Landscaper account" className={`mt-5 ${surface} p-5 sm:p-6 text-center`}>
                <h2 className="text-2xl font-bold text-white mb-2">Ready to join the bench?</h2>
                <p className="text-slate-300 mb-5">Create your landscaper account, or sign in if you already have one. Paperwork is checked before dispatch, and no job volume is promised.</p>
                <div className="flex flex-col sm:flex-row gap-3 justify-center">
                  <a className={primary} href="/portal-login?mode=signup&role=landscaper">Create landscaper account</a>
                  <a className={outline} href="/portal-login?role=landscaper">Sign in</a>
                </div>
                <p className="text-slate-400 text-sm mt-3">Prefer to talk first? Call or text 980-746-3836.</p>
              </section>
            </SignedInLaneCTA>
          </div>
          <div className="grid md:grid-cols-3 gap-4 mb-8">
            {steps.map(([title, body], i) => (
              <div key={title} className={`${surface} p-5`}>
              <p className="text-emerald-400 font-bold mb-2">{i + 1}. {title}</p>
                <p className="text-slate-300 text-sm">{body}</p>
              </div>
            ))}
          </div>
          <div className={`${surface} p-6 mb-8`}>
            <h2 className="text-2xl font-bold text-white mb-3">Which trades fit your crew?</h2>
            <ul className="grid sm:grid-cols-2 gap-2 text-slate-300">
              {trades.map((t) => <li key={t}><span className="text-emerald-400 mr-2" aria-hidden="true">•</span>{t}</li>)}
            </ul>
          </div>
          <p className="text-center text-slate-300">What ZIPs does your crew already cover?</p>
        </div>
      </div>
    </SiteChrome>
  );
}
