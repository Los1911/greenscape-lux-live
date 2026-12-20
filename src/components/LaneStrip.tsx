import React from 'react';
import { Link } from 'react-router-dom';
import { trackAnalyticsEvent } from '@/lib/analytics';

const lanes = [
  {
    id: 'homeowner',
    question: 'Homeowner?',
    copy: 'Does your yard need help? Send photos and get a clear price before work begins.',
    cta: 'Get my quote',
    to: '/get-quote',
  },
  {
    id: 'partner',
    question: 'Realtor or property manager?',
    copy: 'Need a property ready before photos, tenants, or closing? Create a partner account, sign in, or request a quote by ZIP.',
    cta: 'Partner account, sign in, and quotes',
    to: '/partners',
  },
  {
    id: 'landscaper',
    question: 'Landscaper?',
    copy: 'Want to do the work? See how pros join and what paperwork is checked before dispatch.',
    cta: 'Join as a pro',
    to: '/professionals',
  },
] as const;

const LaneStrip: React.FC = () => (
  <section aria-label="Choose your lane" className="relative z-10 px-4 pb-12">
    <div className="mx-auto max-w-5xl">
      <h2 className="mb-5 text-center text-2xl font-bold text-white md:text-3xl">
        Which lane fits you?
      </h2>
      <div className="grid gap-4 md:grid-cols-3">
        {lanes.map((lane) => (
          <Link
            key={lane.id}
            to={lane.to}
            onClick={() => trackAnalyticsEvent('lane_click', { lane: lane.id, source: 'landing' })}
            className="group flex min-h-[44px] flex-col rounded-2xl border border-emerald-500/20 bg-black/70 p-6 text-left backdrop-blur transition-colors hover:border-emerald-400/60 hover:bg-emerald-950/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
          >
            <span className="text-xl font-bold text-emerald-400">{lane.question}</span>
            <span className="mt-2 flex-1 text-sm leading-relaxed text-slate-300">{lane.copy}</span>
            <span className="mt-4 inline-flex min-h-[44px] items-center font-semibold text-white underline decoration-emerald-400 underline-offset-4 group-hover:text-emerald-300">
              {lane.cta}
            </span>
          </Link>
        ))}
      </div>
      <p className="mt-5 text-center text-sm text-slate-400">
        Coverage is confirmed by ZIP code before a quote is approved. Which property should we look at first?
      </p>
    </div>
  </section>
);

export default LaneStrip;
