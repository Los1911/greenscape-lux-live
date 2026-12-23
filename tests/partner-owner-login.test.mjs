import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(p, 'utf8');
const route = read('src/components/auth/SimpleProtectedRoute.tsx');
const auth = read('src/components/auth/UnifiedPortalAuth.tsx');
const dash = read('src/pages/PartnerDashboard.tsx');
const partners = read('src/pages/Partners.tsx');

// Owner (admin) login may view Your Properties; no other cross-role access.
assert.ok(route.includes("const isOwnerPartnerPreview = requiredRole === 'partner' && role === 'admin';"));
assert.ok(route.includes('!isOwnerPartnerPreview'));
assert.ok(route.includes("cachedRole === 'admin' && requiredRole === 'partner'"));

// Admin arriving through the Realtors & PM sign-in lands on Your Properties.
assert.ok(auth.includes("userRole === 'admin' && roleIntent === 'partner'"));
assert.ok(auth.includes("? '/partner-dashboard'"));

// Dashboard shows an honest owner preview instead of an error, and stays
// scoped to the signed-in account's own requests.
assert.ok(dash.includes('Owner preview: you are signed in with your GreenScape Lux admin login.'));
assert.ok(dash.includes(".eq('partner_profile_id', user.id)"));
assert.ok(dash.includes('<h1 className="text-4xl md:text-5xl font-bold text-white mb-4">Your Properties</h1>'));

// Clear sign-in path from the Realtors & PM page.
assert.ok(partners.includes('href="/portal-login?role=partner">Sign in</a>'));
assert.ok(partners.includes('href="/partner-dashboard">Go to your properties</a>'));

console.log('partner-owner-login tests passed');
