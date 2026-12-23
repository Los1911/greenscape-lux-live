import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import Logo from './Logo';
import AuthMenu from '@/components/AuthMenu';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { supabase } from '@/lib/supabase';
import { trackAnalyticsEvent } from '@/lib/analytics';

const focusRing =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black';

const Header = ({ showNavigation = true }: { showNavigation?: boolean }) => {
  const [user, setUser] = useState<any>(null);
  const { pathname } = useLocation();
  // Authenticated dashboards have their own chrome. The public lane nav
  // (Realtors & PMs / Landscapers) must never leak onto them.
  const isDashboardRoute = /^(\/landscaper-dashboard|\/client-dashboard|\/partner-dashboard|\/admin-dashboard|\/admin|\/conference-room)(\/|$)/.test(pathname);
  const showLaneNav = showNavigation && !isDashboardRoute;
  const partnersActive = pathname === '/partners' || pathname === '/realtors-property-managers';
  const landscapersActive = pathname === '/professionals';
  const navClass = (active: boolean) => active
    ? 'border border-emerald-400/60 bg-emerald-500/10 font-semibold text-emerald-300'
    : 'border border-transparent font-semibold text-slate-200 hover:text-emerald-300';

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
      className="site-header relative z-40 sm:sticky sm:top-0 border-b border-emerald-500/20 bg-black/90 backdrop-blur"
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
    >
      <div className="container mx-auto px-3 sm:px-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 sm:min-h-[60px] sm:flex-nowrap sm:justify-between">
          <Link
            to="/"
            aria-label="GreenScape Lux home"
            className={`mr-auto flex min-h-[44px] shrink-0 items-center rounded-full pr-1 ${focusRing}`}
          >
            <Logo size="small" className="h-10 w-10 sm:h-12 sm:w-12" />
            <span className="ml-2 whitespace-nowrap text-lg font-bold tracking-tight text-white sm:text-xl">
              GreenScape Lux
            </span>
          </Link>

          {showLaneNav && !user && (
            <Link to="/portal-login" className={`inline-flex min-h-[44px] shrink-0 items-center rounded-full px-2 text-sm text-slate-400 transition-colors hover:text-slate-200 sm:hidden ${focusRing}`}>
              Sign In
            </Link>
          )}
          {showLaneNav && (
            <nav aria-label="Primary" className="order-3 flex w-full items-center justify-center gap-1 border-t border-emerald-500/10 pt-1 sm:order-none sm:w-auto sm:justify-end sm:border-0 sm:pt-0 sm:gap-2">
              {/* Realtors & PMs pill stays visible on mobile, no hamburger. */}
              <Link
                to="/partners"
                aria-label="Realtors and Property Managers"
                aria-current={partnersActive ? 'page' : undefined}
                onClick={() => trackAnalyticsEvent('partner_cta_click', { source: 'header' })}
                className={`inline-flex min-h-[44px] items-center rounded-full px-3 text-sm transition-colors hover:bg-emerald-500/20 sm:px-4 sm:text-base ${navClass(partnersActive)} ${focusRing}`}
              >
                Realtors &amp; PMs
              </Link>
              <Link
                to="/professionals"
                aria-current={landscapersActive ? 'page' : undefined}
                onClick={() => trackAnalyticsEvent('lane_click', { lane: 'landscaper', source: 'header' })}
                className={`inline-flex min-h-[44px] items-center rounded-full px-3 text-sm transition-colors hover:bg-emerald-500/20 sm:px-4 sm:text-base ${navClass(landscapersActive)} ${focusRing}`}
              >
                Landscapers
              </Link>
              {!user && (
                <Link
                  to="/portal-login"
                  className={`hidden min-h-[44px] items-center rounded-full px-2 text-sm text-slate-400 transition-colors hover:text-slate-200 sm:inline-flex sm:px-3 ${focusRing}`}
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
