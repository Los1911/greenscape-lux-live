import React from 'react';
import Header from './Header';
import Footer from './Footer';

interface SiteChromeProps {
  children: React.ReactNode;
}

const SiteChrome: React.FC<SiteChromeProps> = ({ children }) => {
  return (
    <div
      className="bg-black flex flex-col relative overflow-hidden w-full"
      style={{
        minHeight: '100dvh',
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* Decorative background — absolute inset-0, z-0, pointer-events-none */}
      <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 left-1/4 w-[36rem] h-72 bg-emerald-500/15 rounded-[100%] blur-3xl animate-pulse" />
        <div className="absolute bottom-1/4 right-1/4 w-[30rem] h-60 bg-emerald-400/10 rounded-[100%] blur-3xl animate-pulse" style={{ animationDelay: '2s' }} />
        <div className="absolute inset-0 bg-gradient-to-br from-emerald-900/5 via-transparent to-emerald-800/5" />
      </div>

      <Header />
      
      <main className="flex-1 relative z-10">
        <div className="container mx-auto px-4 py-8">
          {children}
        </div>
      </main>
      
      <Footer />
    </div>
  );
};

export default SiteChrome;
