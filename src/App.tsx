import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import ScrollToTop from './components/ScrollToTop';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AnalyticsProvider } from './components/Analytics';
import { VersionChecker } from './components/VersionChecker';
import { supabase } from './lib/supabase';

// =============================================================================
// LOADING FALLBACK
// =============================================================================
const LoadingFallback = () => (
  <div className="min-h-screen bg-gradient-to-br from-gray-950 via-gray-900 to-black flex items-center justify-center">
    <div className="text-center space-y-4">
      <div className="w-12 h-12 border-4 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin mx-auto" />
      <p className="text-gray-400 text-sm">Loading...</p>
    </div>
  </div>
);

// =============================================================================
// MARKETING PAGES
// =============================================================================
import AboutUs from './pages/AboutUs';
import GreenScapeLuxLanding from './pages/GreenScapeLuxLanding';
import Professionals from './pages/Professionals';
import TermsOfService from './pages/TermsOfService';
import PrivacyPolicy from './pages/PrivacyPolicy';
import RefundPolicy from './pages/RefundPolicy';
import VendorAgreement from './pages/VendorAgreement';
import SmsConsent from './pages/SmsConsent';
import GreenscapeWeekly from './pages/GreenscapeWeekly';
import Waitlist from './pages/Waitlist';
import Partners from './pages/Partners';
import PartnerDashboard from './pages/PartnerDashboard';

// =============================================================================
// QUOTES
// =============================================================================
import GetQuoteEnhanced from './pages/GetQuoteEnhanced';
import ThankYou from './pages/ThankYou';
import ClientQuoteForm from './pages/ClientQuoteForm';

// =============================================================================
// AUTH
// =============================================================================
import PortalLogin from './pages/portal-login';
import ResetPassword from './pages/ResetPassword';
import AdminLogin from './pages/AdminLogin';

// =============================================================================
// DASHBOARDS
// =============================================================================
import ClientDashboardV2 from './pages/ClientDashboardV2';
import LandscaperDashboardV2 from './pages/LandscaperDashboardV2';
import AdminDashboard from './pages/AdminDashboard';

// =============================================================================
// ADMIN CONSOLE (single route, state-based section rendering)
// =============================================================================
import { AdminLayout } from './components/admin/layout/AdminLayout';



// =============================================================================
// JOBS
// =============================================================================
import LandscaperJobs from './pages/LandscaperJobs';
import NewRequests from './pages/NewRequests';
import JobComplete from './pages/JobComplete';
import LandscaperProfile from './pages/LandscaperProfile';

// =============================================================================
// ADMIN TOOLS
// =============================================================================
import AdminPanel from './pages/AdminPanel'; // preserved — not deleted
import BusinessAutomation from './pages/BusinessAutomation';
import NotificationDashboard from './pages/NotificationDashboard';
import AIQuoteDashboard from './pages/AIQuoteDashboard';
import PriceAnalyticsDashboard from './pages/analytics/PriceAnalyticsDashboard';


// =============================================================================
// CLIENT
// =============================================================================
import ClientHistory from './pages/ClientHistory';
import ClientProfile from './pages/ClientProfile';
import BillingHistory from './pages/BillingHistory';
import SubscriptionDashboard from './pages/SubscriptionDashboard';
import Chat from './pages/Chat';
import { MessagingNotificationProvider } from './components/messaging/MessagingNotificationProvider';
import { ReferralAttributionClaimer } from './components/referrals/ReferralAttributionClaimer';
import { AdminMessageViewer } from './components/admin/AdminMessageViewer';

// =============================================================================
// PAYMENTS
// =============================================================================
import PaymentOverview from './pages/payments/PaymentOverview';
import PaymentMethods from './pages/payments/PaymentMethods';
import PaymentSubscriptions from './pages/payments/PaymentSubscriptions';
import PaymentSecurity from './pages/payments/PaymentSecurity';

// =============================================================================
// MISC
// =============================================================================
import SearchPage from './pages/SearchPage';
import NotFound from './pages/NotFound';
import EnvironmentStatus from './pages/EnvironmentStatus';

// =============================================================================
// ROUTING HELPERS
// =============================================================================
import SimpleProtectedRoute from './components/auth/SimpleProtectedRoute';
import { ConferenceRoomLogin, ConferenceRoomPage } from './pages/ConferenceRoom';
import { FeatureGatedRoute } from './components/routing/FeatureGatedRoute';
import RoleRouter from './router/RoleRouter';

// =============================================================================
// SETUP
// =============================================================================
import { SetupWizard } from './components/setup/SetupWizard';
import { ProductionStatus } from './components/setup/ProductionStatus';
import { ClientOnboardingRedirect } from './components/onboarding/ClientOnboardingRedirect';

const SignupRedirect: React.FC = () => {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const ref = params.get('ref');
  const target = ref
    ? `/portal-login?mode=signup&ref=${encodeURIComponent(ref)}`
    : '/portal-login?mode=signup';
  return <Navigate to={target} replace />;
};

// =============================================================================
// APP
// =============================================================================
const App: React.FC = () => {
  React.useEffect(() => {
    console.log('🚀 [App] Application initialized');
    console.log('🚀 [App] Supabase ready:', !!supabase);
  }, []);

  return (
    <ErrorBoundary>
      <Router>
        <AnalyticsProvider>
        <MessagingNotificationProvider>
          <VersionChecker />
          <ScrollToTop />
          <ReferralAttributionClaimer />

          <Routes>
            {/* MARKETING */}
            <Route path="/" element={<GreenScapeLuxLanding />} />
            <Route path="/about" element={<AboutUs />} />
            <Route path="/professionals" element={<Professionals />} />
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route path="/terms" element={<TermsOfService />} />
            <Route path="/refund" element={<RefundPolicy />} />
            <Route path="/vendor-agreement" element={<VendorAgreement />} />
            <Route path="/sms-consent" element={<SmsConsent />} />
            <Route path="/greenscape-weekly" element={<GreenscapeWeekly />} />
            <Route path="/waitlist" element={<Waitlist />} />
            <Route path="/landscaper-weekly" element={<Navigate to="/greenscape-weekly" replace />} />
            <Route path="/partners" element={<Partners />} />
            <Route path="/realtors-property-managers" element={<Navigate to="/partners" replace />} />
            <Route path="/partner-dashboard" element={<SimpleProtectedRoute requiredRole="partner"><PartnerDashboard /></SimpleProtectedRoute>} />

            {/* ROLE REDIRECT */}
            <Route path="/get-started" element={<RoleRouter />} />

            {/* LOGIN */}
            <Route path="/portal-login" element={<PortalLogin />} />
            <Route path="/login" element={<Navigate to="/portal-login" replace />} />
            <Route path="/signup" element={<SignupRedirect />} />
            <Route path="/admin-login" element={<AdminLogin />} />
            <Route path="/conference-room-login" element={<ConferenceRoomLogin />} />
            <Route path="/conference-room" element={<SimpleProtectedRoute allowedRoles={['conference_room','admin']}><ConferenceRoomPage /></SimpleProtectedRoute>} />

            {/* QUOTES */}
            <Route path="/get-quote" element={<GetQuoteEnhanced />} />
            <Route path="/admin/messages" element={<SimpleProtectedRoute requiredRole="admin"><AdminMessageViewer /></SimpleProtectedRoute>} />
            <Route path="/thank-you" element={<ThankYou />} />
            <Route
              path="/client-quote"
              element={
                <SimpleProtectedRoute requiredRole="client">
                  <ClientOnboardingRedirect>
                    <ClientQuoteForm />
                  </ClientOnboardingRedirect>
                </SimpleProtectedRoute>
              }
            />

            {/* PASSWORD RESET */}
            <Route path="/reset-password" element={<ResetPassword />} />

            {/* DASHBOARDS */}
            <Route
              path="/client-dashboard/*"
              element={
                <SimpleProtectedRoute requiredRole="client">
                  <ClientDashboardV2 />
                </SimpleProtectedRoute>
              }
            />
            <Route
              path="/landscaper-dashboard/*"
              element={
                <SimpleProtectedRoute requiredRole="landscaper">
                  <LandscaperDashboardV2 />
                </SimpleProtectedRoute>
              }
            />
            <Route
              path="/admin-dashboard"
              element={
                <SimpleProtectedRoute requiredRole="admin">
                  <AdminDashboard />
                </SimpleProtectedRoute>
              }
            />

            {/* ADMIN CONSOLE (single route, state-based section rendering) */}
            <Route
              path="/admin"
              element={
                <SimpleProtectedRoute requiredRole="admin">
                  <AdminLayout />
                </SimpleProtectedRoute>
              }
            />




            {/* JOBS */}
            <Route
              path="/landscaper-jobs"
              element={
                <SimpleProtectedRoute requiredRole="landscaper">
                  <LandscaperJobs />
                </SimpleProtectedRoute>
              }
            />
            <Route
              path="/new-requests"
              element={
                <SimpleProtectedRoute requiredRole="landscaper">
                  <NewRequests />
                </SimpleProtectedRoute>
              }
            />
            <Route
              path="/job-complete/:jobId"
              element={
                <SimpleProtectedRoute requiredRole="landscaper">
                  <JobComplete />
                </SimpleProtectedRoute>
              }
            />

            {/* ADMIN TOOLS */}
            <Route
              path="/business-automation"
              element={
                <SimpleProtectedRoute requiredRole="admin">
                  <BusinessAutomation />
                </SimpleProtectedRoute>
              }
            />
            <Route
              path="/notifications"
              element={
                <SimpleProtectedRoute requiredRole="admin">
                  <NotificationDashboard />
                </SimpleProtectedRoute>
              }
            />
            <Route
              path="/ai-quotes"
              element={
                <SimpleProtectedRoute requiredRole="admin">
                  <AIQuoteDashboard />
                </SimpleProtectedRoute>
              }
            />
            <Route
              path="/analytics/pricing"
              element={
                <SimpleProtectedRoute requiredRole="admin">
                  <PriceAnalyticsDashboard />
                </SimpleProtectedRoute>
              }
            />

            {/* CLIENT */}
            <Route
              path="/profile"
              element={
                <SimpleProtectedRoute requiredRole="client">
                  <ClientOnboardingRedirect>
                    <ClientProfile />
                  </ClientOnboardingRedirect>
                </SimpleProtectedRoute>
              }
            />
            <Route
              path="/client-history"
              element={
                <SimpleProtectedRoute requiredRole="client">
                  <ClientOnboardingRedirect>
                    <ClientHistory />
                  </ClientOnboardingRedirect>
                </SimpleProtectedRoute>
              }
            />
            <Route
              path="/billing/history"
              element={
                <SimpleProtectedRoute requiredRole="client">
                  <ClientOnboardingRedirect>
                    <BillingHistory />
                  </ClientOnboardingRedirect>
                </SimpleProtectedRoute>
              }
            />
            <Route
              path="/subscriptions"
              element={
                <SimpleProtectedRoute requiredRole="client">
                  <ClientOnboardingRedirect>
                    <SubscriptionDashboard />
                  </ClientOnboardingRedirect>
                </SimpleProtectedRoute>
              }
            />
            <Route
              path="/chat"
              element={
                <SimpleProtectedRoute requiredRole="client">
                  <ClientOnboardingRedirect>
                    <Chat />
                  </ClientOnboardingRedirect>
                </SimpleProtectedRoute>
              }
            />

            {/* PAYMENTS */}
            <Route
              path="/payments/overview"
              element={
                <SimpleProtectedRoute requiredRole="client">
                  <ClientOnboardingRedirect>
                    <PaymentOverview />
                  </ClientOnboardingRedirect>
                </SimpleProtectedRoute>
              }
            />

            {/* SETUP / DEBUG — admin-only (Fix-all C, Dec 22, 2026): these pages
                expose environment/config diagnostics, so they sit behind the
                same admin role gate as /admin-dashboard. Unauthenticated and
                non-admin users are redirected by SimpleProtectedRoute. */}
            <Route path="/setup" element={<SimpleProtectedRoute requiredRole="admin"><SetupWizard onComplete={() => (window.location.href = '/')} /></SimpleProtectedRoute>} />
            <Route path="/status" element={<SimpleProtectedRoute requiredRole="admin"><ProductionStatus /></SimpleProtectedRoute>} />


            {/* SEARCH */}
            <Route path="/search" element={<SearchPage />} />

            {/* FALLBACK */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </MessagingNotificationProvider>
        </AnalyticsProvider>
      </Router>
    </ErrorBoundary>
  );
};

export default App;