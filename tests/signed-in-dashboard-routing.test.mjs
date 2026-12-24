import assert from 'node:assert'; import { readFileSync, existsSync } from 'node:fs';
const r = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// Signed-in dashboard routing (Dec 23, 2026, Carlos-reported defect):
// a signed-in user on public pages saw join/create-account CTAs and was
// never routed to their dashboard; only the header showed an email chip.

// 1. Shared signed-in lane CTA exists and reuses the app's existing role
//    resolution (AuthContext) and route map (dashboardRouter) - no second
//    role system.
assert(existsSync(new URL('../src/components/SignedInLaneCTA.tsx', import.meta.url)), 'SignedInLaneCTA missing');
const cta = r('src/components/SignedInLaneCTA.tsx');
assert(cta.includes("from '@/contexts/AuthContext'") && cta.includes('useAuth'), 'CTA must use AuthContext role');
assert(cta.includes('dashboardRouter.getDashboardRoute'), 'CTA must reuse dashboardRouter route map');
assert(cta.includes("role === 'conference_room'") && cta.includes("'/conference-room'"), 'conference_room special case missing');

// 2. Signed-out experience unchanged: CTA renders children when no user,
//    and never flashes a join card while the role is resolving.
assert(cta.includes('if (!user) return <>{children}</>'), 'signed-out must render the public card');
assert(cta.includes('if (!roleResolved || !role) return null'), 'unresolved role must not render the join card');

// 3. Matching role and different role both end at a dashboard, and the
//    different-role card never asks for a new account.
assert(cta.includes('Go to your dashboard'), 'dashboard CTA copy missing');
assert(cta.includes('You are already signed in'), 'matching-role card copy missing');
assert(cta.includes('You are signed in with a different account'), 'different-role card copy missing');
const diffCard = cta.slice(cta.indexOf('You are signed in with a different account'));
assert(!diffCard.includes('portal-login'), 'different-role card must not link to signup/sign-in');

// 4. No hard redirect of public pages.
assert(!cta.includes('Navigate') && !cta.includes('window.location'), 'CTA must not hard-redirect');

// 5. Both lane pages mount the component around their existing join card.
const pros = r('src/pages/Professionals.tsx');
assert(pros.includes('<SignedInLaneCTA lane="landscaper">') && pros.includes('Ready to join the bench?'), 'Professionals join card not wrapped');
const partners = r('src/pages/Partners.tsx');
assert(partners.includes('<SignedInLaneCTA lane="partner">') && partners.includes('Realtor or property manager?'), 'Partners account card not wrapped');

// 6. Header email chip routes to the role dashboard; account menu (portal
//    switching / logout) stays available on its own control.
const menu = r('src/components/AuthMenu.tsx');
assert(menu.includes('goToMyDashboard') && menu.includes('dashboardRouteForRole(authRole)'), 'chip must route via the shared role map');
assert(menu.includes('dashboardRouter.navigateToRoleDashboard'), 'chip must fall back to the authoritative router while role resolves');
assert(menu.includes('aria-label="Account menu"') && menu.includes('Logout'), 'account menu / logout must remain');

// 7. Mobile/tablet rules (Dec 22, 2026): 44px+ targets on the new controls.
assert(menu.includes('min-h-[44px]') && menu.includes('min-w-[44px]'), 'chip/menu targets must be 44px+');
assert(cta.includes('min-h-[52px]'), 'dashboard CTA buttons must be 52px like the join buttons they replace');

// 8. Visual lock: card fill stays teal/emerald, same surface as the join cards.
assert(cta.includes('from-teal-950'), 'card fill must stay teal/emerald per visual lock');

console.log('signed-in-dashboard-routing: all assertions passed');
