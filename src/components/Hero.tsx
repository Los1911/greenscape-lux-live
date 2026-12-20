import React from 'react';
import { Button } from '@/components/ui/button';
import { useNavigate } from 'react-router-dom';
import Logo from './Logo';
import { trackAnalyticsEvent } from '@/lib/analytics';

const focusRing =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black';

const Hero: React.FC = () => {
  const navigate = useNavigate();
  return (
    <section className="relative z-10 flex flex-col items-center justify-center px-4 pb-10 pt-10 text-center">
      <div className="mb-5 scale-125 md:scale-150" aria-hidden="true">
        <Logo size="small" />
      </div>
      <h1 className="mb-4 text-4xl font-extrabold text-white md:text-6xl md:text-emerald-400">
        Does your Charlotte yard need help?
      </h1>
      <p className="mb-6 max-w-2xl text-lg leading-relaxed text-slate-300 md:text-xl">
        Send photos, get a clear price before work begins, prepay securely, and receive before and after proof photos.
      </p>
      <div className="flex w-full max-w-xl flex-col items-stretch justify-center gap-3 sm:w-auto sm:flex-row sm:items-center">
        <Button
          onClick={() => {
            trackAnalyticsEvent('hero_quote_click', { source: 'hero' });
            navigate('/get-quote');
          }}
          className={`min-h-[52px] rounded-full bg-emerald-500 px-8 py-4 text-lg font-bold text-black hover:bg-emerald-400 ${focusRing}`}
        >
          Send Photos for My Quote
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            trackAnalyticsEvent('partner_cta_click', { source: 'hero' });
            navigate('/partners');
          }}
          className={`min-h-[52px] rounded-full border-emerald-400/70 bg-transparent px-8 py-4 text-lg font-bold text-emerald-300 hover:bg-emerald-500/10 hover:text-emerald-200 ${focusRing}`}
        >
          Partner quotes
        </Button>
      </div>
      <a
        href="tel:+19807463836"
        className={`mt-3 inline-flex min-h-[44px] items-center rounded-full px-3 font-semibold text-emerald-400 underline underline-offset-4 hover:text-emerald-300 ${focusRing}`}
      >
        Call or text 980-746-3836
      </a>
      <p className="mt-3 text-sm text-slate-300 md:text-base">
        Charlotte local <span aria-hidden="true">•</span> Clear price first <span aria-hidden="true">•</span> Proof photos <span aria-hidden="true">•</span> Start with 300 points
      </p>
    </section>
  );
};
export default Hero;
