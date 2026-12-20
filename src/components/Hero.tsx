import React from 'react';
import { Button } from '@/components/ui/button';
import { useNavigate } from 'react-router-dom';

const Hero: React.FC = () => {
  const navigate = useNavigate();
  return (
    <section className="flex flex-col items-center justify-center text-center px-4 relative z-10 pt-10 pb-12">
      <div className="mb-5 relative">
        <img
          src="https://d64gsuwffb70l.cloudfront.net/68366206d4e44998c9b3046b_1753839626505_2eaea86f.png"
          alt="GreenScape Lux Logo"
          className="relative z-10 mx-auto w-20 h-20 md:w-24 md:h-24 drop-shadow-[0_0_20px_rgba(34,197,94,0.5)]"
        />
      </div>
      <h1 className="text-4xl md:text-6xl font-extrabold text-white md:text-emerald-400 mb-4">Does your Charlotte yard need help?</h1>
      <p className="text-lg md:text-xl text-gray-300 mb-6 max-w-2xl leading-relaxed">
        Send photos, get a clear price before work begins, prepay securely, and receive before and after proof photos.
      </p>
      <div className="flex flex-col sm:flex-row gap-3 items-center">
        <Button onClick={() => navigate('/get-quote')} className="bg-emerald-500 hover:bg-emerald-600 text-black px-8 py-4 font-bold rounded-full text-lg">
          Send Photos for My Quote
        </Button>
        <a href="tel:+19807463836" className="text-emerald-400 hover:text-emerald-300 font-semibold underline underline-offset-4">
          Call or text 980-746-3836
        </a>
      </div>
      <p className="mt-5 text-sm md:text-base text-gray-300">
        Charlotte local <span aria-hidden="true">•</span> Clear price first <span aria-hidden="true">•</span> Proof photos <span aria-hidden="true">•</span> Start with 300 points
      </p>
      <button onClick={() => navigate('/portal-login')} className="mt-4 text-sm text-gray-400 hover:text-emerald-400 underline underline-offset-4">
        Sign In
      </button>
      <button onClick={() => navigate('/partners')} className="mt-2 text-sm text-emerald-400 hover:text-emerald-300 font-semibold underline underline-offset-4">
        Manage properties or list homes? Partner quotes
      </button>
    </section>
  );
};
export default Hero;
