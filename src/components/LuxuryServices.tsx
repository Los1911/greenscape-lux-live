import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';

const steps = [
  { number: 1, title: 'Request a Quote', text: 'Tell us about your property and the services you need.' },
  { number: 2, title: 'Professional Review', text: 'We review your property and prepare a tailored estimate.' },
  { number: 3, title: 'Service & Payment', text: 'Approve your estimate, get matched with a vetted professional, and pay securely.' },
];
const why = [
  { title: 'Vetted Local Professionals', text: 'Trusted local landscapers, matched to your property and needs.' },
  { title: 'Clear, Upfront Pricing', text: 'Know what you are paying for before work begins.' },
  { title: 'Reliable Scheduling', text: 'Clear communication and dependable service windows.' },
  { title: 'Quality Guarantee', text: 'Work reviewed for quality, with support if something is not right.' },
];
const services = ['Lawn Mowing & Maintenance','Mulch Installation','Hedge & Shrub Trimming','Leaf Removal & Yard Cleanup','Aeration & Overseeding','Seasonal Services'];

const LuxuryServices: React.FC = () => {
  const navigate = useNavigate();
  const cta = (
    <button onClick={() => navigate('/get-quote')} className="bg-emerald-500 hover:bg-emerald-600 text-black font-semibold px-8 py-3 rounded-full text-lg">
      Request My Estimate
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
                  <h3 className="text-white font-semibold mb-2">{s.title}</h3>
                  <p className="text-gray-300 text-sm leading-relaxed">{s.text}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
        <div>
          <h2 className="text-2xl md:text-4xl font-bold text-center mb-8 text-white">Why Choose GreenScape Lux?</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
            <img src="https://d64gsuwffb70l.cloudfront.net/68366206d4e44998c9b3046b_1753842719826_a8c02e0b.png" alt="GreenScape Lux" className="mx-auto w-56 h-56 md:w-72 md:h-72" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {why.map(w => (
                <Card key={w.title} className="bg-gray-900/60 border-0 ring-1 ring-emerald-500/20 rounded-2xl">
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
        <div className="text-center space-y-3">
          <h2 className="text-2xl md:text-4xl font-bold text-white">Now Serving Charlotte, NC</h2>
          <p className="text-gray-300">Expanding soon to additional markets.</p>
          <div className="pt-2">{cta}</div>
        </div>
        <div className="text-center space-y-4 pb-4">
          <h2 className="text-2xl md:text-4xl font-bold text-white">Ready to Get Started?</h2>
          {cta}
        </div>
      </div>
    </section>
  );
};
export default LuxuryServices;
