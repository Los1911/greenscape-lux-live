import React from 'react';
import Header from './Header';
import Footer from './Footer';

interface SiteChromeProps {
  children: React.ReactNode;
}

const SiteChrome: React.FC<SiteChromeProps> = ({ children }) => {
  return (
    <div
      className="bg-gradient-to-b from-[#04140f] via-[#03201c] to-[#020d12] flex flex-col relative overflow-hidden w-full"
      style={{
        minHeight: '100dvh',
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* Decorative background — absolute inset-0, z-0, pointer-events-none */}
      <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-teal-400/25 rounded-full blur-3xl animate-pulse" />
        <div className="absolute bottom-1/4 right-1/4 w-80 h-80 bg-cyan-400/15 rounded-full blur-3xl animate-pulse" style={{ animationDelay: '2s' }} />
        <div className="absolute inset-0 bg-gradient-to-br from-teal-800/15 via-transparent to-cyan-900/15" />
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
