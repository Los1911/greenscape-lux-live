import React from 'react';
import Header from './Header';
import Footer from './Footer';
import AnimatedBackground from './AnimatedBackground';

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
      <AnimatedBackground />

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
