import React, { useState, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardHeader } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Shield, X, AlertCircle, Info } from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { ensureClientProfile } from '@/lib/clients';
import { ensureLandscaperProfile } from '@/lib/landscaperProfile';
import { EDGE_FN_PARTNER_SIGNUP, EDGE_FN_LANDSCAPER_SIGNUP } from '@/lib/edgeFns';

import { useAuth } from '@/contexts/AuthContext';
import AnimatedBackground from '@/components/AnimatedBackground';
import HomeButton from '@/components/HomeButton';
import { handleUnifiedPasswordReset, getPasswordResetUrl } from '@/utils/unifiedPasswordResetHandler';
import { clearPasswordResetFlag, clearRecoveryIntent } from '@/utils/passwordResetGuard';
import SocialAuthButtons, { LuxAuthDivider } from './SocialAuthButtons';
import { PasswordVisibilityToggle } from '@/components/ui/password-toggle';
import { 
  handleSignupError, 
  handleLoginError, 
  handlePasswordResetError,
  isEmailInCooldown,
  generateTestEmailAlias
} from '@/lib/authErrorHandler';
import { useOAuthLayoutFix } from '@/hooks/useOAuthLayoutFix';
import {
  capturePendingReferralCode,
  claimPendingReferralAttribution,
  readPendingReferralCode,
} from '@/lib/referralRewards';
import { capturePendingImportCode } from '@/lib/clientSource';

const isDev = import.meta.env.DEV || import.meta.env.MODE === 'development';

const log = (area: string, msg: string, data?: any) => {
  if (!isDev) return;
  const ts = new Date().toISOString().split('T')[1];
  console.log(`[${ts}][PORTAL:${area}] ${msg}`, data !== undefined ? data : '');
};

const UnifiedPortalAuth: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { role: userRole, loading: authLoading, roleResolved, user, signOut } = useAuth();

  const [activeTab, setActiveTab] = useState<'login' | 'signup'>('login');
  const [roleIntent, setRoleIntent] = useState<'client' | 'landscaper' | 'partner'>('client');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [socialAuthError, setSocialAuthError] = useState('');
  const [formData, setFormData] = useState({
    email: '', password: '', confirmPassword: '',
    firstName: '', lastName: '', phone: '', company: '', partnerType: 'Realtor'
  });
  const redirectAttemptedRef = useRef(false);
  // Fresh sign in or sign up in this visit navigates straight to the
  // dashboard as before. A session that already existed when the portal
  // opened gets the notice below instead of a silent bounce.
  const freshAuthRef = useRef(false);
  const [existingSession, setExistingSession] = useState<{
    email: string;
    role: string;
    path: string;
  } | null>(null);
  // Show/hide password toggles (Dec 22, 2026): one per password field so
  // Carlos can verify what a password manager actually filled in.
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  
  // Forgot password state
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotMessage, setForgotMessage] = useState('');
  const [forgotError, setForgotError] = useState('');
  const [forgotErrorCode, setForgotErrorCode] = useState<string | null>(null);

  // Force layout recalculation after OAuth redirect (fixes iOS Safari viewport issues)
  const { layoutReady } = useOAuthLayoutFix();


  // Referral links land on signup as a client and preserve attribution
  // through email confirmation or OAuth via local storage + auth metadata.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const referralCode = capturePendingReferralCode(params.get('ref'));
    const importCode = capturePendingImportCode(params.get('import'));
    const roleParam = params.get('role');
    if (roleParam === 'partner' || roleParam === 'landscaper' || roleParam === 'client') {
      setRoleIntent(roleParam);
      if (params.get('mode') === 'signup') setActiveTab('signup');
    } else if (params.get('mode') === 'signup' || referralCode || importCode) {
      setActiveTab('signup');
      setRoleIntent('client');
    }
  }, [location.search]);

  // Check for error passed from OAuth callback
  useEffect(() => {
    const state = location.state as { error?: string } | null;
    if (state?.error) {
      setSocialAuthError(state.error);
      window.history.replaceState({}, document.title);
    }
  }, [location.state]);

  // Clear password reset flags on login page load
  useEffect(() => {
    log('INIT', 'Login page loaded - clearing password reset flags and recovery intent');
    clearPasswordResetFlag();
    clearRecoveryIntent();
  }, []);
  // Primary redirect: Monitor auth context for role changes
  useEffect(() => {
    log('AUTH_WATCH', 'Context changed', {
      userRole,
      authLoading,
      roleResolved,
      hasUser: !!user
    });

    if (!roleResolved) return;

    if (userRole && !authLoading && !redirectAttemptedRef.current) {
      redirectAttemptedRef.current = true;

      const path =
        userRole === 'admin' && roleIntent === 'partner'
          ? '/partner-dashboard'
          : userRole === 'admin'
          ? '/admin-dashboard'
          : userRole === 'landscaper'
          ? '/landscaper-dashboard'
          : userRole === 'partner'
          ? '/partner-dashboard'
          : '/client-dashboard';

      if (freshAuthRef.current) {
        log('AUTH_WATCH', '✅ Final role detected, navigating to:', path);
        navigate(path, { replace: true });
        return;
      }

      log('AUTH_WATCH', 'Existing session found, showing notice instead of a silent bounce:', path);
      setExistingSession({ email: user?.email || 'your account', role: userRole, path });
    }
  }, [userRole, authLoading, roleResolved, user, navigate, roleIntent]);


  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData(prev => ({ ...prev, [e.target.name]: e.target.value }));
    if (socialAuthError) setSocialAuthError('');
    // Clear error messages when user starts typing
    if (message && !message.includes('check') && !message.includes('successful')) {
      setMessage('');
      setErrorCode(null);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    freshAuthRef.current = true;
    log('LOGIN', '=== LOGIN ATTEMPT ===');
    log('LOGIN', 'Email:', formData.email);
    
    setLoading(true);
    setMessage('');
    setErrorCode(null);
    setSocialAuthError('');
    redirectAttemptedRef.current = false;
    
    try {
      log('LOGIN', 'Calling signInWithPassword...');
      const { data, error } = await supabase.auth.signInWithPassword({
        email: formData.email, password: formData.password
      });
      
      log('LOGIN', 'Response:', { hasUser: !!data.user, error: error?.message });
      
      if (error) {
        const { message: errorMsg, parsed } = handleLoginError(error);
        setMessage(errorMsg);
        setErrorCode(parsed.code);
        return;
      }
      
      if (data.user) {
        log('LOGIN', '✅ SUCCESS - User:', data.user.email);
        log('LOGIN', 'Metadata role:', data.user.user_metadata?.role);
        setMessage('Login successful! Redirecting...');
      }
    } catch (error: any) {
      log('LOGIN', '❌ UNEXPECTED ERROR:', error.message);
      const { message: errorMsg, parsed } = handleLoginError(error);
      setMessage(errorMsg);
      setErrorCode(parsed.code);
    } finally {
      setLoading(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    freshAuthRef.current = true;
    setLoading(true);
    setMessage('');
    setErrorCode(null);
    setSocialAuthError('');
    
    // Validate passwords match
    if (formData.password !== formData.confirmPassword) {
      setMessage('Passwords do not match');
      setErrorCode('validation_failed');
      setLoading(false);
      return;
    }
    
    // Check dev mode email cooldown
    const cooldownCheck = isEmailInCooldown(formData.email);
    if (cooldownCheck.inCooldown) {
      const alias = generateTestEmailAlias(formData.email);
      setMessage(`[DEV] This email was recently deleted. Wait ${cooldownCheck.remainingMinutes} min or use: ${alias}`);
      setErrorCode('email_cooldown');
      setLoading(false);
      return;
    }
    
    try {
      log('SIGNUP', '=== SIGNUP ATTEMPT ===');
      log('SIGNUP', 'Email:', formData.email, 'Role:', roleIntent);
      
      const { data, error } = await supabase.auth.signUp({
        email: formData.email, password: formData.password,
        options: { 
          data: { 
            role: roleIntent,
            first_name: formData.firstName,
            last_name: formData.lastName,
            phone: formData.phone,
            company: roleIntent === 'partner' ? formData.company : null,
            partner_type: roleIntent === 'partner' ? formData.partnerType : null,
            referral_code: roleIntent === 'client' ? readPendingReferralCode() : null
          } 
        }
      });
      
      if (error) {
        const { message: errorMsg, parsed } = handleSignupError(formData.email, error);
        setMessage(errorMsg);
        setErrorCode(parsed.code);
        return;
      }

      // Partner welcome email (Dec 25, 2026): fire and forget, mirroring the
      // landscaper welcome flow. Sent once at account creation, whether or
      // not email confirmation is still pending, and never blocks signup.
      if (roleIntent === 'partner' && data.user) {
        void supabase.functions.invoke(EDGE_FN_PARTNER_SIGNUP, {
          body: {
            email: formData.email,
            first_name: formData.firstName,
            last_name: formData.lastName,
            company: formData.company || null,
            // Chosen on this same signup form and stored on the partner
            // profile by gsl_ensure_partner_profile, so the welcome can be
            // catered to the type in this single send (Dec 25, 2026).
            partner_type: formData.partnerType || null,
          },
        }).then(({ error: welcomeError }) => {
          if (welcomeError) log('SIGNUP', 'Partner welcome email failed:', welcomeError.message);
        }).catch((welcomeErr: any) => {
          log('SIGNUP', 'Partner welcome email failed:', welcomeErr?.message);
        });
      }

      // Landscaper welcome email (Dec 25, 2026): fire and forget, mirroring
      // the partner welcome flow above. Sent once at account creation,
      // whether or not email confirmation is still pending, and never
      // blocks signup. Trade is not known yet at this point, so this send
      // uses the generic template; the trade-catered version fires when the
      // operator first saves trades in the Professional Setup wizard.
      if (roleIntent === 'landscaper' && data.user) {
        void supabase.functions.invoke(EDGE_FN_LANDSCAPER_SIGNUP, {
          body: {
            email: formData.email,
            first_name: formData.firstName,
            last_name: formData.lastName,
          },
        }).then(({ error: welcomeError }) => {
          if (welcomeError) log('SIGNUP', 'Landscaper welcome email failed:', welcomeError.message);
        }).catch((welcomeErr: any) => {
          log('SIGNUP', 'Landscaper welcome email failed:', welcomeErr?.message);
        });
      }

      // Email-confirmation signups return a user without an active session.
      // Auth triggers create their initial records, so authenticated profile RPCs
      // must wait until the user verifies their email and signs in.
      if (data.user && data.session) {
        if (roleIntent === 'client') {
          await ensureClientProfile({
            first_name: formData.firstName, last_name: formData.lastName,
            email: formData.email, phone: formData.phone
          });
          await claimPendingReferralAttribution();
        } else if (roleIntent === 'partner') {
          const { error: partnerError } = await supabase.rpc('gsl_ensure_partner_profile', {
            p_full_name: `${formData.firstName} ${formData.lastName}`.trim(),
            p_company: formData.company || null,
            p_partner_type: formData.partnerType,
            p_phone: formData.phone || null,
          });
          if (partnerError) log('SIGNUP', 'Partner profile deferred until email verification:', partnerError.message);
        } else if (roleIntent === 'landscaper') {
          // Import is at top of file — create landscaper record immediately
          // so role resolution finds it on first login
          try {
            await ensureLandscaperProfile({
              first_name: formData.firstName,
              last_name: formData.lastName,
              email: formData.email,
              phone: formData.phone
            });
            log('SIGNUP', '✅ Landscaper profile created');
          } catch (lpErr: any) {
            log('SIGNUP', '⚠️ Landscaper profile creation deferred:', lpErr.message);
            // Non-fatal: ensureUserRecords RPC will retry on first login
          }
        }
      } else if (data.user) {
        log('SIGNUP', 'Account created without a session; awaiting email confirmation');
      }

      
      log('SIGNUP', '✅ SUCCESS - Check email for verification');
      setMessage('Please check your email to verify your account');
    } catch (error: any) {
      log('SIGNUP', '❌ UNEXPECTED ERROR:', error.message);
      const { message: errorMsg, parsed } = handleSignupError(formData.email, error);
      setMessage(errorMsg);
      setErrorCode(parsed.code);
    } finally {
      setLoading(false);
    }
  };

  // Handle forgot password submission
  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmail) return;

    setForgotLoading(true);
    setForgotError('');
    setForgotErrorCode(null);
    setForgotMessage('');

    try {
      log('FORGOT_PASSWORD', 'Requesting reset for:', forgotEmail);
      
      const result = await handleUnifiedPasswordReset(forgotEmail, getPasswordResetUrl());
      
      if (!result.success) {
        const { message: errorMsg, parsed } = handlePasswordResetError(result.error || 'Failed to send reset email');
        setForgotError(errorMsg);
        setForgotErrorCode(parsed.code);
        return;
      }
      
      log('FORGOT_PASSWORD', '✅ Reset email sent successfully');
      setForgotMessage('Password reset email sent! Please check your inbox.');
      
      // Auto-close after success
      setTimeout(() => {
        setShowForgotPassword(false);
        setForgotEmail('');
        setForgotMessage('');
      }, 4000);
    } catch (err: any) {
      log('FORGOT_PASSWORD', '❌ ERROR:', err.message);
      const { message: errorMsg, parsed } = handlePasswordResetError(err);
      setForgotError(errorMsg);
      setForgotErrorCode(parsed.code);
    } finally {
      setForgotLoading(false);
    }
  };

  const handleSocialAuthError = (error: string) => {
    setSocialAuthError(error);
    setMessage('');
  };

  const handleSocialAuthLoading = (isLoading: boolean) => {
    if (isLoading) {
      freshAuthRef.current = true;
      setSocialAuthError('');
      setMessage('');
    }
  };

  // Determine if message is success or error
  const isSuccess = message.includes('check') || message.includes('successful');
  const isError = !isSuccess && message.length > 0;

  // Login and signup feedback renders inside each tab, right by its own
  // button, so a result is visible without scrolling on a phone.
  const renderAuthFeedback = () => {
    if (!message && !socialAuthError) return null;
    return (
      <div className="mt-4">
        {socialAuthError && (
          <div className="flex items-start gap-2 text-sm text-red-400 bg-red-900/20 p-3 rounded-lg mb-2">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>{socialAuthError}</span>
          </div>
        )}
        {message && (
          <div className={`flex items-start gap-2 text-sm ${isSuccess ? 'text-emerald-400 bg-emerald-900/20' : 'text-red-400 bg-red-900/20'} p-3 rounded-lg`}>
            {isError ? <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /> : <Info className="w-4 h-4 mt-0.5 flex-shrink-0" />}
            <div className="flex-1">
              <span>{message}</span>
              {isDev && errorCode && isError && (
                <div className="mt-1 text-xs text-gray-500 font-mono">
                  Error Code: {errorCode}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const handleContinueToDashboard = () => {
    if (!existingSession) return;
    const path = existingSession.path;
    setExistingSession(null);
    navigate(path, { replace: true });
  };

  const handleSignOutAndStay = async () => {
    setExistingSession(null);
    redirectAttemptedRef.current = false;
    await signOut();
  };

  // Forgot Password Modal/Form
  const renderForgotPasswordForm = () => (
    <div 
      className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center px-4"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <div className="bg-gray-900 border border-emerald-500/30 rounded-2xl p-6 w-full max-w-md mx-auto relative">
        <button 
          onClick={() => {
            setShowForgotPassword(false);
            setForgotEmail('');
            setForgotMessage('');
            setForgotError('');
            setForgotErrorCode(null);
          }}
          className="absolute top-4 right-4 text-gray-400 hover:text-white"
        >
          <X className="w-5 h-5" />
        </button>
        
        <h2 className="text-xl font-bold text-emerald-400 mb-2">Reset Password</h2>
        <p className="text-gray-400 text-sm mb-6">
          Enter your email address and we'll send you a link to reset your password.
        </p>
        
        <form onSubmit={handleForgotPassword} className="space-y-4">
          <Input
            type="email"
            placeholder="Enter your email"
            value={forgotEmail}
            onChange={(e) => setForgotEmail(e.target.value)}
            required
            className="bg-gray-800/50 border-emerald-500/30 text-white"
          />
          
          <div className="flex gap-2">
            <Button 
              type="submit" 
              disabled={forgotLoading} 
              className="flex-1 bg-gradient-to-r from-emerald-500 to-emerald-400 text-black font-semibold"
            >
              {forgotLoading ? 'Sending...' : 'Send Reset Link'}
            </Button>
            <Button 
              type="button" 
              variant="outline" 
              onClick={() => {
                setShowForgotPassword(false);
                setForgotEmail('');
                setForgotMessage('');
                setForgotError('');
                setForgotErrorCode(null);
              }}
              className="border-emerald-500/30 text-emerald-400"
            >
              Cancel
            </Button>
          </div>
          
          {forgotMessage && (
            <div className="flex items-start gap-2 text-emerald-400 text-sm bg-emerald-900/20 p-3 rounded-lg">
              <Info className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>{forgotMessage}</span>
            </div>
          )}
          {forgotError && (
            <div className="flex items-start gap-2 text-red-400 text-sm bg-red-900/20 p-3 rounded-lg">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <div className="flex-1">
                <span>{forgotError}</span>
                {isDev && forgotErrorCode && (
                  <div className="mt-1 text-xs text-gray-500 font-mono">
                    Error Code: {forgotErrorCode}
                  </div>
                )}
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );

  return (
    <div 
      className="bg-black relative flex flex-col w-full"
      style={{
        /* 100dvh handles iOS Safari dynamic address bar; fallback to 100vh via CSS */
        minHeight: '100dvh',
        /* Safe area insets for notch/dynamic island devices */
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
        /**
         * SAFARI COMPOSITING FIX:
         * - `isolation: isolate` creates a stacking context WITHOUT triggering
         *   a compositing layer (unlike opacity < 1 or will-change).
         * - This ensures all children (background z-0, content z-10) are
         *   composited within this single stacking context.
         * - Removed: opacity: 0.99 + transition: opacity (was creating a
         *   GPU compositing layer that caused Safari to mis-order child layers,
         *   allowing the diagonal gradient to render above the card).
         * - overflow: hidden is moved to the AnimatedBackground container only,
         *   NOT on this root div, to avoid clip-context + stacking-context
         *   interaction bugs in WebKit.
         */
        isolation: 'isolate' as any,
      }}
    >
      {/* Decorative background — absolute inset-0 z-0 pointer-events-none
          overflow-hidden is scoped HERE, not on the root div, to prevent
          Safari clip-context/stacking-context interaction bugs */}
      <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
        <AnimatedBackground />
      </div>
      
      {/* Forgot Password Modal */}
      {showForgotPassword && renderForgotPasswordForm()}
      
      {/* Main content — relative z-10, flexbox centered
          transform: translateZ(0) forces this onto its own compositing layer
          so Safari's GPU correctly paints it above the z-0 background */}
      <div 
        className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 py-6"
        style={{
          paddingTop: 'max(1.5rem, env(safe-area-inset-top))',
          paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))',
          transform: 'translateZ(0)',
        }}
      >
        {/* Login card container — w-full max-w-md mx-auto */}
        <div className="w-full max-w-md mx-auto">
          <div className="mb-6"><HomeButton /></div>

          <div className="text-center mb-8">
            <div className="flex justify-center mb-4">
              <div className="p-4 rounded-full bg-emerald-500/20 border border-emerald-500/30">
                <Shield className="w-8 h-8 text-emerald-400" />
              </div>
            </div>
            <h1 className="text-3xl font-bold text-emerald-400 mb-2">GreenScape Lux Portal</h1>
            <p className="text-gray-300">{roleIntent === 'partner' ? 'Account for realtors and property managers' : roleIntent === 'landscaper' ? 'Landscaper account' : roleIntent === 'client' ? 'Homeowner account' : 'Secure access'}</p>
            {roleIntent === 'partner' && <p className="text-emerald-300 text-sm mt-2">Create your account or sign in. After sign in you go to Your Properties.</p>}
            {roleIntent === 'landscaper' && <p className="text-emerald-300 text-sm mt-2">Create your landscaper account or sign in. Paperwork is checked before dispatch.</p>}
          </div>
          {/* Login Card — COMPOSITING-SAFE for all iPhones:
              - isolation: isolate → creates stacking context so internal semi-transparent
                children (inputs bg-gray-800/50, TabsList) composite against this card's
                opaque bg-gray-900, NOT against the global AnimatedBackground.
              - transform: translateZ(0) → promotes to own GPU compositing layer so
                Safari correctly paints it above the z-0 background layer.
              - !bg-gray-900 → fully opaque (#111827), overrides bg-card from Card base.
              - relative z-10 → ensures CSS stacking order above background.
              No decorative overlays inside (removed in prior fix). */}
          {existingSession && (
            <div
              className="relative z-10 mb-4 rounded-2xl border border-emerald-500/30 bg-gray-900 p-4 text-left"
              role="status"
              aria-label="Already signed in"
            >
              <p className="font-semibold text-white">You are already signed in</p>
              <p className="mt-1 text-sm text-gray-300">
                Signed in as {existingSession.email} with the {existingSession.role} role. Continue to
                that dashboard, or sign out and stay here to sign in as a different account.
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <Button
                  type="button"
                  onClick={handleContinueToDashboard}
                  className="min-h-[44px] flex-1 bg-gradient-to-r from-emerald-500 to-emerald-400 text-black font-semibold"
                >
                  Continue to my dashboard
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleSignOutAndStay()}
                  className="min-h-[44px] flex-1 border-emerald-500/30 text-emerald-400"
                >
                  Sign out and stay here
                </Button>
              </div>
            </div>
          )}
          <Card
            className="relative z-10 !bg-gray-900 border-emerald-500/30 shadow-lg shadow-emerald-500/5 w-full"
            style={{
              isolation: 'isolate' as any,
              transform: 'translateZ(0)',
            }}
          >


            <CardHeader className="relative pb-2">
              <Tabs value={activeTab} onValueChange={(v: any) => setActiveTab(v)}>
                <TabsList className="flex flex-row w-full bg-gray-800/50">

                  <TabsTrigger value="login">Login</TabsTrigger>
                  <TabsTrigger value="signup">Sign Up</TabsTrigger>
                </TabsList>
                
                <TabsContent value="login" className="mt-6">
                  <form onSubmit={handleLogin} className="space-y-4">
                    <Input 
                      type="email" 
                      name="email" 
                      placeholder="Email" 
                      value={formData.email} 
                      onChange={handleInputChange} 
                      required 
                      className="bg-gray-800/50 border-emerald-500/30 text-white" 
                    />
                    <div className="relative">
                      <Input
                        type={showLoginPassword ? 'text' : 'password'}
                        name="password"
                        placeholder="Password"
                        value={formData.password}
                        onChange={handleInputChange}
                        required
                        autoComplete="current-password"
                        className="bg-gray-800/50 border-emerald-500/30 text-white pr-12"
                      />
                      <PasswordVisibilityToggle show={showLoginPassword} onToggle={() => setShowLoginPassword(v => !v)} />
                    </div>
                    <Button
                      type="submit"
                      disabled={loading}
                      className="w-full bg-gradient-to-r from-emerald-500 to-emerald-400 text-black font-semibold"
                    >
                      {loading ? 'Signing In...' : 'Sign in'}
                    </Button>
                    {renderAuthFeedback()}
                  </form>
                  
                  <div className="mt-4 text-center">
                    <button 
                      type="button" 
                      onClick={() => setShowForgotPassword(true)} 
                      className="text-emerald-400 hover:text-emerald-300 text-sm transition-colors border-0 outline-none focus:outline-none rounded"
                      style={{ 
                        WebkitTapHighlightColor: 'transparent',
                        border: 'none',
                        background: 'transparent'
                      }}
                    >
                      Forgot password?
                    </button>
                  </div>

                  <LuxAuthDivider />
                  
                  <SocialAuthButtons 
                    variant="lux"
                    roleIntent={roleIntent}
                    onError={handleSocialAuthError}
                    onLoading={handleSocialAuthLoading}
                    disabled={loading}
                  />
                </TabsContent>
                
                <TabsContent value="signup" className="mt-6">
                  {/* Role Selection */}
                  <div className="mb-4">
                    <label className="text-sm text-gray-300 mb-2 block">I am a:</label>
                    <div className="grid grid-cols-2 gap-2">
                      <Button 
                        type="button" 
                        variant={roleIntent === 'client' ? 'default' : 'outline'} 
                        onClick={() => setRoleIntent('client')} 
                        className={roleIntent === 'client' ? 'bg-emerald-500 text-black' : 'border-emerald-500/30 text-emerald-400'}
                      >
                        Homeowner
                      </Button>
                      <Button 
                        type="button" 
                        variant={roleIntent === 'landscaper' ? 'default' : 'outline'} 
                        onClick={() => setRoleIntent('landscaper')} 
                        className={roleIntent === 'landscaper' ? 'bg-emerald-500 text-black' : 'border-emerald-500/30 text-emerald-400'}
                      >
                        Landscaper
                      </Button>
                      <Button
                        type="button"
                        variant={roleIntent === 'partner' ? 'default' : 'outline'}
                        onClick={() => setRoleIntent('partner')}
                        className={`col-span-2 ${roleIntent === 'partner' ? 'bg-emerald-500 text-black' : 'border-emerald-500/30 text-emerald-400'}`}
                      >
                        Realtor or PM
                      </Button>
                    </div>
                    {roleIntent === 'partner' && (
                      <p className="text-xs text-gray-400 mt-2">Create your account now. Requests sent with this email appear in Your Properties once verified.</p>
                    )}
                  </div>
                  
                  <form onSubmit={handleSignUp} className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                      <Input 
                        type="text" 
                        name="firstName" 
                        placeholder="First Name" 
                        value={formData.firstName} 
                        onChange={handleInputChange} 
                        required 
                        className="bg-gray-800/50 border-emerald-500/30 text-white" 
                      />
                      <Input 
                        type="text" 
                        name="lastName" 
                        placeholder="Last Name" 
                        value={formData.lastName} 
                        onChange={handleInputChange} 
                        required 
                        className="bg-gray-800/50 border-emerald-500/30 text-white" 
                      />
                    </div>
                    {roleIntent === 'partner' && (<>
                      <Input type="text" name="company" placeholder="Company / brokerage" value={formData.company} onChange={handleInputChange} className="bg-gray-800/50 border-emerald-500/30 text-white" />
                      <select name="partnerType" value={formData.partnerType} onChange={(e)=>setFormData(prev=>({...prev,partnerType:e.target.value}))} className="w-full rounded-md bg-gray-800/50 border border-emerald-500/30 px-3 py-2 text-white">
                        {['Realtor','Property manager','HOA / community manager','Landlord / investor','Other'].map(r=><option key={r}>{r}</option>)}
                      </select>
                    </>)}
                    <Input 
                      type="email" 
                      name="email" 
                      placeholder="Email" 
                      value={formData.email} 
                      onChange={handleInputChange} 
                      required 
                      className="bg-gray-800/50 border-emerald-500/30 text-white" 
                    />
                    <Input 
                      type="tel" 
                      name="phone" 
                      placeholder="Phone" 
                      value={formData.phone} 
                      onChange={handleInputChange} 
                      className="bg-gray-800/50 border-emerald-500/30 text-white" 
                    />
                    <div className="relative">
                      <Input
                        type={showSignupPassword ? 'text' : 'password'}
                        name="password"
                        placeholder="Password"
                        value={formData.password}
                        onChange={handleInputChange}
                        required
                        autoComplete="new-password"
                        className="bg-gray-800/50 border-emerald-500/30 text-white pr-12"
                      />
                      <PasswordVisibilityToggle show={showSignupPassword} onToggle={() => setShowSignupPassword(v => !v)} />
                    </div>
                    <div className="relative">
                      <Input
                        type={showConfirmPassword ? 'text' : 'password'}
                        name="confirmPassword"
                        placeholder="Confirm Password"
                        value={formData.confirmPassword}
                        onChange={handleInputChange}
                        required
                        autoComplete="new-password"
                        className="bg-gray-800/50 border-emerald-500/30 text-white pr-12"
                      />
                      <PasswordVisibilityToggle show={showConfirmPassword} onToggle={() => setShowConfirmPassword(v => !v)} />
                    </div>
                    <Button 
                      type="submit" 
                      disabled={loading} 
                      className="w-full bg-gradient-to-r from-emerald-500 to-emerald-400 text-black font-semibold"
                    >
                      {loading ? 'Creating...' : 'Create Account'}
                    </Button>
                    {renderAuthFeedback()}
                  </form>
                  
                  <LuxAuthDivider />
                  
                  <SocialAuthButtons 
                    variant="lux"
                    roleIntent={roleIntent}
                    onError={handleSocialAuthError}
                    onLoading={handleSocialAuthLoading}
                    disabled={loading}
                  />
                </TabsContent>
              </Tabs>
            </CardHeader>
            
          </Card>
          
          <p className="text-center text-gray-500 text-xs mt-4">
            By continuing, you agree to our{' '}
            <a href="/terms" className="text-emerald-400 hover:underline" style={{ WebkitTapHighlightColor: 'transparent' }}>Terms of Service</a>
            {' '}and{' '}
            <a href="/privacy" className="text-emerald-400 hover:underline" style={{ WebkitTapHighlightColor: 'transparent' }}>Privacy Policy</a>
          </p>
        </div>
      </div>
    </div>
  );
};

export default UnifiedPortalAuth;
