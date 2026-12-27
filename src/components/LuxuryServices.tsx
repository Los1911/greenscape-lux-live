import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { LandingReviews } from '@/components/LandingReviews';

const steps = [
  { number: 1, title: 'Request a Quote', dTitle: 'Tell Us What You Need', text: 'Tell us about your property and the services you need.', dText: 'Share your property details and the services you are looking for.' },
  { number: 2, title: 'Professional Review', dTitle: 'Review Your Estimate', text: 'We review your property and prepare a tailored estimate.', dText: 'We review your request and send a clear, tailored estimate.' },
  { number: 3, title: 'Service & Payment', dTitle: 'Get It Done', text: 'Approve your estimate, prepay securely, and a local operator handles the work with proof photos.', dText: 'Approve the estimate, prepay securely, and a local operator handles the work with proof photos.' },
];
const why = [
  { title: 'Local Operators', text: 'Charlotte area operators matched to your property, scope, and service area.' },
  { title: 'Clear, Upfront Pricing', text: 'Know what you are paying for before work begins.' },
  { title: 'Clear Scheduling Updates', text: 'We coordinate scheduling and keep you updated before work begins.' },
  { title: 'Proof Photos and Support', text: 'Before and after photos on completed work, with support if something is not right.' },
];
const services = ['Lawn Mowing & Maintenance','Mulch Installation','Hedge & Shrub Trimming','Leaf Removal & Yard Cleanup','Aeration & Overseeding','Seasonal Services'];

const LuxuryServices: React.FC = () => {
  const navigate = useNavigate();
  const cta = (
    <button onClick={() => navigate('/get-quote')} className="bg-emerald-500 hover:bg-emerald-600 text-black font-semibold px-8 py-3 rounded-full text-lg">
      Send Photos for My Quote
    </button>
  );
  return (
    <section className="py-8 px-4 relative z-10">
      <div className="max-w-5xl mx-auto space-y-16">
        <div>
          <h2 className="text-2xl md:text-4xl font-bold text-center mb-8 text-white">How GreenScape Lux Works</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {steps.map(s => (
              <Card key={s.number} className="bg-gray-900/60 border-0 ring-1 ring-emerald-500/20 rounded-2xl">
                <CardContent className="p-6 text-center">
                  <div className="mx-auto mb-3 w-12 h-12 rounded-full ring-1 ring-emerald-500/50 flex items-center justify-center text-emerald-400 text-xl">{s.number}</div>
                  <h3 className="text-white font-semibold mb-2"><span className="md:hidden">{s.title}</span><span className="hidden md:inline">{s.dTitle}</span></h3>
                  <p className="text-gray-300 text-sm leading-relaxed"><span className="md:hidden">{s.text}</span><span className="hidden md:inline">{s.dText}</span></p>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
        <div>
          <h2 className="text-2xl md:text-4xl font-bold text-center mb-8 text-white"><span className="md:hidden">Why Choose GreenScape Lux?</span><span className="hidden md:inline">Why GreenScape Lux?</span></h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
            <img src="https://d64gsuwffb70l.cloudfront.net/68366206d4e44998c9b3046b_1753842719826_a8c02e0b.png" alt="GreenScape Lux" className="mx-auto w-56 h-56 md:w-72 md:h-72" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {why.map((w, i) => (
                <Card key={w.title} className={`bg-gray-900/60 border-0 ring-1 ring-emerald-500/20 rounded-2xl ${i === 3 ? 'md:hidden' : ''}`}>
                  <CardContent className="p-5">
                    <h3 className="text-emerald-400 font-semibold mb-2">{w.title}</h3>
                    <p className="text-gray-300 text-sm leading-relaxed">{w.text}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </div>
        <div className="text-center">
          <h2 className="text-2xl md:text-4xl font-bold mb-6 text-white">Services We Handle</h2>
          <ul className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 max-w-3xl mx-auto text-left">
            {services.map(s => <li key={s} className="text-gray-200 bg-gray-900/60 ring-1 ring-emerald-500/20 rounded-xl px-4 py-3"><span className="text-emerald-400 mr-2">•</span>{s}</li>)}
          </ul>
        </div>
        <LandingReviews />
        <div className="text-center space-y-3">
          <h2 className="text-2xl md:text-4xl font-bold text-white"><span className="md:hidden">Now Serving Charlotte, NC</span><span className="hidden md:inline">Now serving Charlotte and surrounding areas</span></h2>
          <p className="text-gray-300 md:hidden">Expanding soon to additional markets.</p>
          <div className="pt-2">{cta}</div>
        </div>
        <div className="text-center space-y-4 pb-4">
          <h2 className="text-2xl md:text-4xl font-bold text-white"><span className="md:hidden">Ready to Get Started?</span><span className="hidden md:inline">Ready to Take Care of Your Property?</span></h2>
          {cta}
        </div>
      </div>
    <footer className="text-center pt-4 pb-8"><a href="mailto:support.team@greenscapelux.com?subject=Report%20an%20issue" className="text-sm text-gray-400 hover:text-emerald-400 underline underline-offset-4">Report an issue</a></footer>
    </section>
  );
};
export default LuxuryServices;
