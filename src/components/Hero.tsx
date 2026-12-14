import React from 'react';
import { Button } from '@/components/ui/button';
import { useNavigate } from 'react-router-dom';

const Hero: React.FC = () => {
  const navigate = useNavigate();
  return (
    <section className="flex flex-col items-center justify-center text-center px-4 relative z-10 pt-16 pb-12">
      <div className="mb-8 relative">
        <div className="absolute inset-0 rounded-full bg-emerald-500/30 blur-3xl animate-pulse scale-150"></div>
        <img
          src="https://d64gsuwffb70l.cloudfront.net/68366206d4e44998c9b3046b_1753839626505_2eaea86f.png"
          alt="GreenScape Lux Logo"
          className="relative z-10 mx-auto w-32 h-32 md:w-40 md:h-40 drop-shadow-[0_0_20px_rgba(34,197,94,0.5)]"
        />
      </div>
      <h1 className="text-4xl md:text-6xl font-extrabold text-white mb-4">Landscaping, Made Simple.</h1>
      <p className="text-lg md:text-xl text-gray-300 mb-8 max-w-2xl leading-relaxed">
        GreenScape Lux connects homeowners with trusted local landscaping professionals for reliable, high-quality service — without the hassle.
      </p>
      <div className="flex flex-col sm:flex-row gap-4">
        <Button onClick={() => navigate('/get-quote')} className="bg-emerald-500 hover:bg-emerald-600 text-black px-8 py-4 font-bold rounded-full text-lg">
          Request My Estimate
        </Button>
        <Button onClick={() => navigate('/portal-login')} variant="outline" className="bg-transparent border-2 border-emerald-500 text-emerald-500 hover:bg-emerald-500 hover:text-black px-8 py-4 font-bold rounded-full text-lg">
          Sign In
        </Button>
      </div>
      <a href="mailto:support@greenscapelux.com?subject=Report%20an%20issue" className="mt-6 text-sm text-gray-400 hover:text-emerald-400 underline underline-offset-4">
        Report an issue
      </a>
    </section>
  );
};
export default Hero;
