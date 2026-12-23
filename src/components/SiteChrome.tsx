import React from 'react';
import Header from './Header';
import Footer from './Footer';
import AnimatedBackground from './AnimatedBackground';

interface SiteChromeProps {
  children: React.ReactNode;
  /**
   * 'site' (default): public pages, renders the marketing Header + Footer.
   * 'dashboard': authenticated dashboards (landscaper, partner). Dashboards
   * carry their own chrome (title, tabs, logout), so the public marketing
   * header/nav and footer must NOT render there (lane leak, Dec 22, 2026).
   */
  variant?: 'site' | 'dashboard';
}

const SiteChrome: React.FC<SiteChromeProps> = ({ children, variant = 'site' }) => {
  const isDashboard = variant === 'dashboard';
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

      {!isDashboard && <Header />}
      
      <main className="flex-1 relative z-10">
        {isDashboard ? (
          children
        ) : (
          <div className="container mx-auto px-4 py-8">
            {children}
          </div>
        )}
      </main>
      
      {!isDashboard && <Footer />}
    </div>
  );
};

export default SiteChrome;
