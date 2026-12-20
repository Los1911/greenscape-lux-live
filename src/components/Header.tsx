import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import Logo from './Logo';
import AuthMenu from '@/components/AuthMenu';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { supabase } from '@/lib/supabase';
import { trackAnalyticsEvent } from '@/lib/analytics';

const focusRing =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black';

const Header = ({ showNavigation = true }: { showNavigation?: boolean }) => {
  const [user, setUser] = useState<any>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

  return (
    <header
      className="site-header sticky top-0 z-40 border-b border-emerald-500/20 bg-black/90 backdrop-blur"
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
    >
      <div className="container mx-auto px-3 sm:px-4">
        <div className="flex min-h-[60px] items-center justify-between gap-2 py-2">
          <Link
            to="/"
            aria-label="GreenScape Lux home"
            className={`flex min-h-[44px] min-w-0 shrink items-center rounded-full pr-1 ${focusRing}`}
          >
            <Logo size="small" className="h-10 w-10 shrink-0 sm:h-12 sm:w-12" />
            <span className="ml-2 hidden truncate text-xl font-bold text-white md:inline">
              GreenScape Lux
            </span>
          </Link>

          {showNavigation && (
            <nav aria-label="Primary" className="flex shrink-0 items-center gap-1 sm:gap-2">
              {/* Realtors & PMs pill stays visible on mobile, no hamburger. */}
              <Link
                to="/partners"
                aria-label="Realtors and Property Managers"
                onClick={() => trackAnalyticsEvent('partner_cta_click', { source: 'header' })}
                className={`inline-flex min-h-[44px] items-center rounded-full border border-emerald-400/60 bg-emerald-500/10 px-3 text-sm font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 hover:text-emerald-200 sm:px-4 sm:text-base ${focusRing}`}
              >
                Realtors &amp; PMs
              </Link>
              <Link
                to="/professionals"
                onClick={() => trackAnalyticsEvent('lane_click', { lane: 'landscaper', source: 'header' })}
                className={`${user ? 'hidden sm:inline-flex' : 'inline-flex'} min-h-[44px] items-center rounded-full px-3 text-sm font-semibold text-slate-200 transition-colors hover:text-emerald-300 sm:px-4 sm:text-base ${focusRing}`}
              >
                Landscapers
              </Link>
              {!user && (
                <Link
                  to="/portal-login"
                  className={`inline-flex min-h-[44px] items-center rounded-full px-2 text-sm text-slate-400 transition-colors hover:text-slate-200 sm:px-3 ${focusRing}`}
                >
                  Sign In
                </Link>
              )}
            </nav>
          )}

          {user && (
            <div className="flex shrink-0 items-center gap-2 sm:gap-4">
              <div className="relative rounded-lg border border-emerald-500/20 bg-black/70 p-1">
                <NotificationBell />
              </div>
              <AuthMenu />
            </div>
          )}
        </div>
      </div>
    </header>
  );
};

export default Header;
