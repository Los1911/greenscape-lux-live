import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { dashboardRouter } from '@/utils/intelligentDashboardRouter';

/**
 * SignedInLaneCTA (Dec 23, 2026, Carlos-reported defect): public lane pages
 * (/professionals, /partners) showed their join / create-account card even
 * to users who were already signed in, and never routed them anywhere.
 *
 * Behaviour:
 * - Signed out: renders `children` (the existing public join card) unchanged.
 * - Signed in, role unresolved: renders nothing yet, so a signed-in user
 *   never flashes a "create your account" card.
 * - Signed in with the matching lane role (or admin): a "Go to your
 *   dashboard" card for that lane.
 * - Signed in with a different role: no create-account ask for a lane the
 *   account cannot use; the card links to the user's own dashboard.
 *
 * Role resolution and the role -> route map are the app's existing ones
 * (AuthContext + dashboardRouter.getDashboardRoute). No second role system.
 * No hard redirect: signed-in users may still read the public page.
 */

const surface =
  'bg-gradient-to-br from-teal-950/60 via-emerald-950/40 to-slate-950/60 border border-teal-400/25 rounded-2xl backdrop-blur shadow-[0_0_40px_rgba(20,184,166,0.08)]';
const primary =
  'inline-flex min-h-[52px] flex-1 items-center justify-center bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-lg rounded-full px-6 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black';
const outline =
  'inline-flex min-h-[52px] flex-1 items-center justify-center border-2 border-emerald-400 text-emerald-300 hover:bg-emerald-500/10 font-bold text-lg rounded-full px-6 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black';

export function dashboardRouteForRole(role: string): string {
  // AuthContext resolves conference-room-only users to this role; the
  // shared route map has no entry for it, so keep the same special case
  // SimpleProtectedRoute uses.
  if (role === 'conference_room') return '/conference-room';
  return dashboardRouter.getDashboardRoute(role);
}

const LANE_LABEL: Record<'landscaper' | 'partner', string> = {
  landscaper: 'landscaper',
  partner: 'Realtor & PM',
};

export default function SignedInLaneCTA({
  lane,
  children,
}: {
  lane: 'landscaper' | 'partner';
  children: React.ReactNode;
}) {
  const { user, role, roleResolved } = useAuth();

  if (!user) return <>{children}</>;
  if (!roleResolved || !role) return null;

  const ownRoute = dashboardRouteForRole(role);
  const laneRoute = dashboardRouter.getDashboardRoute(lane);
  const isAdmin = role === 'admin';
  const matchesLane = role === lane || isAdmin;

  if (matchesLane) {
    return (
      <section aria-label="Your dashboard" className={`mt-5 ${surface} p-5 sm:p-6 text-center`}>
        <h2 className="text-2xl font-bold text-white mb-2">You are already signed in</h2>
        <p className="text-slate-300 mb-5">
          {isAdmin
            ? `Signed in as ${user.email}. Your admin dashboard has the full picture, and the ${LANE_LABEL[lane]} dashboard is one tap away.`
            : `Signed in as ${user.email}. No need to create an account, you already have one. Head to your dashboard to pick up where you left off.`}
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link className={primary} to={ownRoute}>
            Go to your dashboard
          </Link>
          {isAdmin && laneRoute !== ownRoute && (
            <Link className={outline} to={laneRoute}>
              Open the {LANE_LABEL[lane]} dashboard
            </Link>
          )}
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Your dashboard" className={`mt-5 ${surface} p-5 sm:p-6 text-center`}>
      <h2 className="text-2xl font-bold text-white mb-2">You are signed in with a different account</h2>
      <p className="text-slate-300 mb-5">
        This page is for {lane === 'landscaper' ? 'landscapers' : 'realtors and property managers'}, and your
        account ({user.email}) does not use this lane. Your own dashboard is ready instead.
      </p>
      <div className="flex flex-col sm:flex-row gap-3 justify-center">
        <Link className={primary} to={ownRoute}>
          Go to your dashboard
        </Link>
      </div>
    </section>
  );
}
