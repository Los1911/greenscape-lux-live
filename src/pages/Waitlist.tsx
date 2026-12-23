import React, { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import SiteChrome from '@/components/SiteChrome';
import WaitlistForm, { type WaitlistLane } from '@/components/WaitlistForm';
import { trackAnalyticsEvent } from '@/lib/analytics';

const surface =
  'bg-gradient-to-br from-teal-950/60 via-emerald-950/40 to-slate-950/60 border border-teal-400/25 rounded-2xl backdrop-blur shadow-[0_0_40px_rgba(20,184,166,0.08)]';

export default function Waitlist() {
  const [params] = useSearchParams();
  const initialLane: WaitlistLane = params.get('lane') === 'operator' ? 'operator' : 'homeowner';

  useEffect(() => {
    trackAnalyticsEvent('waitlist_page_view', { source: 'waitlist', lane: initialLane });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <SiteChrome>
      <div className="py-5 px-4 sm:py-10 sm:px-6">
        <div className="max-w-3xl mx-auto">
          <div className="text-center mb-8">
            <p className="text-emerald-400 font-semibold tracking-wide uppercase text-sm mb-3">GreenScape Lux Waitlist</p>
            <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold text-white mb-3">
              Want GreenScape Lux in your city?
            </h1>
            <p className="text-slate-300 text-base sm:text-lg">
              We launch city by city. Charlotte is live first. Tell us where you are, and we will open new cities where
              the waitlist is strongest. Joining the waitlist is not a booking and promises no service date.
            </p>
          </div>

          <div className="grid md:grid-cols-2 gap-4 mb-8">
            <div className={`${surface} p-5`}>
              <h2 className="text-xl font-bold text-white mb-2">Homeowners</h2>
              <p className="text-slate-300 text-sm">
                Join your city list and we will email you if your city opens. When a city launches, service works the
                same way it does in Charlotte: send photos, get a clear price, prepay, and receive before and after
                proof photos.
              </p>
            </div>
            <div className={`${surface} p-5`}>
              <h2 className="text-xl font-bold text-white mb-2">Operators</h2>
              <p className="text-slate-300 text-sm">
                Landscapers and outdoor pros: join your city list and we will email you if your city opens. Dispatch in
                any city requires the same checks as Charlotte: agreement, payout setup, insurance and license checks
                for your trade, confirmed areas, and capacity. No job volume is promised.
              </p>
            </div>
          </div>

          <section aria-label="Join the waitlist" className={`${surface} p-5 sm:p-6 mb-8`}>
            <WaitlistForm initialLane={initialLane} />
          </section>

          <p className="text-center text-slate-300">Which city should GreenScape Lux open next?</p>
        </div>
      </div>
    </SiteChrome>
  );
}
