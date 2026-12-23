import React, { createContext, useContext, useEffect, useState, useRef, useCallback } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { globalLogout } from '../utils/globalLogout';
import { syncUserProfile } from '../utils/profileSync';
import { SESSION_RECOVERED_EVENT } from '../utils/sessionRecovery';
import { ensureUserRecords } from '../lib/ensureUserRecords';
import { 
  isRecoverySession, 
  setRecoveryIntent,
  hasRecoveryIntent,
  detectRecoveryIntentFromUrl,
  clearPasswordResetFlag 
} from '../utils/passwordResetGuard';


const log = (area: string, msg: string, data?: any) => {
  const ts = new Date().toISOString().split('T')[1];
  console.log(`[${ts}][AUTH_CTX:${area}] ${msg}`, data !== undefined ? data : '');
};

// Admin email allowlist - users with these emails get admin access
export const CONFERENCE_ROOM_EMAILS = [
  'dot@agents.greenscapelux.com',
  'astra@agents.greenscapelux.com',
  'muse@agents.greenscapelux.com',
];
export const isConferenceRoomOnlyUser = (user: User) =>
  user.user_metadata?.gsl_access === 'conference_room_only' ||
  (!!user.email && CONFERENCE_ROOM_EMAILS.includes(user.email.toLowerCase()));

const ADMIN_EMAILS = [
  'admin.1@greenscapelux.com',
  'cmatthews@greenscapelux.com',
  'bgreen@greenscapelux.com'
];





interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  role: string | null;
  roleResolved: boolean;
  signOut: () => Promise<void>;
  refreshUserRole: () => Promise<void>;
}


const AuthContext = createContext<AuthContextType>({
  user: null, session: null, loading: true, role: null, roleResolved: false,
  signOut: async () => {}, refreshUserRole: async () => {},
});


export const useAuth = () => useContext(AuthContext);
export const useAuthContext = useAuth;

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [userRole, setUserRole] = useState<string | null>(() => {
    try { return sessionStorage.getItem('user_role'); } catch { return null; }
  });
  const [roleResolved, setRoleResolved] = useState(false);

  
  const processingRef = useRef(false);
  const lastProcessedSessionRef = useRef<string | null>(null);
  const loadingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const mountedRef = useRef(true);
  const initialLoadDoneRef = useRef(false);

  /**
   * AUTHORITATIVE ROLE RESOLUTION
   *
   * Priority order (admin FIRST, Dec 14, 2026):
   * 1. Admin email allowlist -> return "admin" immediately
   * 2. profiles.role === 'admin' -> return "admin"
   *    (an admin may also have a landscapers record; admin wins)
   * 3. Landscapers record exists -> return "landscaper"
   * 4. Otherwise -> return "client"
   *
   * Previously landscapers were checked first, so any admin who also
   * had a landscaper record was routed to the landscaper dashboard.
   */
  const getUserRole = useCallback(async (user: User): Promise<string | null> => {
    try {
      log('ROLE', '=== AUTHORITATIVE ROLE RESOLUTION ===');
      log('ROLE', `User ID: ${user.id}, Email: ${user.email}`);

      // STEP 0: Board-only agent logins never become client/landscaper/admin.
      if (isConferenceRoomOnlyUser(user)) return 'conference_room';

      // STEP 1: Admin allowlist wins over every other role
      if (user.email && ADMIN_EMAILS.includes(user.email)) {
        log('ROLE', `Admin allowlist match for ${user.email} - returning admin role`);
        return 'admin';
      }

      // STEP 2: Profile admin wins over a landscaper record
      const { data: profileData, error: profileError } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();

      log('ROLE', `Profile check: role=${profileData?.role || 'none'}, error=${profileError?.message || 'none'}`);

      if (!profileError && profileData?.role === 'admin') {
        log('ROLE', 'Profile role is admin - returning admin role');
        return 'admin';
      }

      // STEP 3: Landscaper record
      const { data: landscaperRecord, error: landscaperError } = await supabase
        .from('landscapers')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle();

      log('ROLE', `Landscaper check: found=${!!landscaperRecord}, error=${landscaperError?.message || 'none'}`);

      if (landscaperRecord && !landscaperError) {
        log('ROLE', 'Landscaper record found - returning landscaper role');
        return 'landscaper';
      }

      const { data: partnerRecord, error: partnerError } = await supabase
        .from('partner_profiles')
        .select('id,status')
        .eq('id', user.id)
        .maybeSingle();
      if (partnerRecord && !partnerError && partnerRecord.status !== 'suspended') {
        log('ROLE', 'Partner profile found - returning partner role');
        return 'partner';
      }
      // Suspension wins over metadata: a suspended partner never resolves as partner.
      if (partnerRecord?.status === 'suspended') return 'client';
      if (user.user_metadata?.role === 'partner') return 'partner';

      if (profileError) {
        log('ROLE', `Profile query error, no landscaper record: ${profileError.message}`);
      }

      log('ROLE', 'Final Resolved Role: client');
      return 'client';
    } catch (error) {
      log('ROLE', `Exception in getUserRole: ${error}`);
      return 'client';
    }
  }, []);

  const refreshUserRole = useCallback(async () => {
    if (!user) return;
    log('ROLE', 'Refreshing user role...');
    const role = await getUserRole(user);
    setUserRole(role);
    setRoleResolved(true);

    try { sessionStorage.setItem('user_role', role || ''); } catch {}
    log('ROLE', `Role refreshed: ${role}`);
  }, [user, getUserRole]);

  const signOut = useCallback(async () => {
    log('SIGNOUT', 'Delegating to globalLogout');
    await globalLogout('/portal-login');
  }, []);

  // Handle session recovery events from sessionRecovery.ts
  useEffect(() => {
    const handleSessionRecovered = async (event: CustomEvent) => {
      log('RECOVERY', 'Session recovered event received', event.detail);
      
      try {
        const { data: { session: currentSession } } = await supabase.auth.getSession();
        if (currentSession && mountedRef.current) {
          setSession(currentSession);
          setUser(currentSession.user);
          setLoading(false);
          
          // Always refresh role on session recovery to ensure authoritative resolution
          const role = await getUserRole(currentSession.user);
          if (mountedRef.current) {
            setUserRole(role);
            setRoleResolved(true);

            try { sessionStorage.setItem('user_role', role || ''); } catch {}
          }
        }
      } catch (err) {
        log('RECOVERY', 'Error during recovery:', err);
        if (mountedRef.current) setLoading(false);
      }
    };

    window.addEventListener(SESSION_RECOVERED_EVENT, handleSessionRecovered as EventListener);
    return () => {
      window.removeEventListener(SESSION_RECOVERED_EVENT, handleSessionRecovered as EventListener);
    };
  }, [getUserRole]);

  useEffect(() => {
    mountedRef.current = true;
    log('INIT', '=== AuthProvider MOUNTING ===');

    // SAFETY TIMEOUT: Force loading=false after 5s to prevent white screen
    loadingTimeoutRef.current = setTimeout(() => {
      if (mountedRef.current && loading) {
        log('TIMEOUT', '⚠️ SAFETY TIMEOUT - forcing loading=false after 5s');
        setLoading(false);
      }
    }, 5000);

    const processSession = async (event: string, sess: Session | null) => {
      if (!mountedRef.current) return;
      
      const sessionId = sess?.access_token?.slice(-10) || 'none';
      log('PROCESS', `Event: ${event}, sessionId: ${sessionId}`);
      
      // Skip duplicate processing
      if (sess && lastProcessedSessionRef.current === sessionId && event !== 'SIGNED_OUT') {
        log('PROCESS', 'SKIP - Already processed this session');
        if (mountedRef.current) setLoading(false);
        return;
      }
      
       try {
        setRoleResolved(false);

        setSession(sess);
        setUser(sess?.user || null);
        
        if (sess?.user) {
          lastProcessedSessionRef.current = sessionId;
          
          // PASSWORD RESET GUARD: Log recovery session detection
          // NOTE: We do NOT set recovery intent here - that is only set from URL parameters
          // The guard requires BOTH recovery_sent_at AND recovery_intent (from URL) to trigger
          if (isRecoverySession(sess)) {
            log('RECOVERY', '🔒 Recovery session detected (recovery_sent_at present)');
            // Recovery intent is set by URL detection in landing/reset pages, not here
          }

          // ============================================================
          // ============================================================
          // STEP 1: ENSURE USER RECORDS EXIST *BEFORE* ROLE RESOLUTION
          // This guarantees the landscapers/clients row is present so
          // getUserRole() finds it on the very first login after signup.
          //
          // FIX (2026-03-18): Pass the ACTUAL user_metadata role to
          // ensureUserRecords instead of collapsing admin → client via
          // a ternary.  Previously the ternary
          //   `userMetaRole === 'landscaper' ? 'landscaper' : 'client'`
          // always sent 'client' for admins, which could cause the RPC
          // to overwrite profiles.role from 'admin' to 'client'.
          // ensureUserRecords already has its own admin-email override,
          // but passing the correct role from metadata is the right
          // thing to do for admins whose email is NOT in the hardcoded
          // allowlist.
          // ============================================================
          const userMetaRole = sess.user.user_metadata?.role as string || 'client';
          // Board-only logins must not auto-create profile/client records.
          if (isConferenceRoomOnlyUser(sess.user)) {
            const role = 'conference_room';
            if (mountedRef.current) {
              setUserRole(role); setRoleResolved(true);
              try { sessionStorage.setItem('user_role', role); } catch {}
              setLoading(false);
            }
            return;
          }
          try {
            const ensureResult = await ensureUserRecords({ 
              role: (userMetaRole === 'landscaper' || userMetaRole === 'admin' || userMetaRole === 'partner')
                ? userMetaRole as 'landscaper' | 'admin' | 'partner'
                : 'client',
              firstName: sess.user.user_metadata?.first_name,
              lastName: sess.user.user_metadata?.last_name,
              phone: sess.user.user_metadata?.phone
            });
            if (ensureResult.success) {
              log('ENSURE', `✅ User records ensured: users=${ensureResult.usersCreated}, clients=${ensureResult.clientsCreated}, landscapers=${ensureResult.landscapersCreated}`);
            } else {
              log('ENSURE', `⚠️ User records ensure failed: ${ensureResult.error}`);
            }
          } catch (ensureErr) {
            log('ENSURE', `❌ User records ensure exception: ${ensureErr}`);
          }


          // ============================================================
          // STEP 2: AUTHORITATIVE ROLE RESOLUTION
          // Now that records are guaranteed to exist, resolve the role.
          // ============================================================

          // Always resolve authoritatively. The sessionStorage cache is
          // NOT keyed by user, so a cached 'landscaper' from a previous
          // account in the same browser must never override this
          // account's admin role (Dec 14, 2026 login routing fix).
          const role = await getUserRole(sess.user);
          if (mountedRef.current) {
            setUserRole(role);
            setRoleResolved(true);
            try { sessionStorage.setItem('user_role', role || ''); } catch {}
            setLoading(false);
          }

          // Background sync - don't block loading
          syncUserProfile(sess.user.id, sess.user.email || '').catch(() => {});
          


        } else {
          // User signed out - clear password reset flags
          clearPasswordResetFlag();
          setUserRole(null);
          setRoleResolved(true);

          lastProcessedSessionRef.current = null;
          try { sessionStorage.removeItem('user_role'); } catch {}
          if (mountedRef.current) setLoading(false);
        }
      } catch (err) {
        log('PROCESS', 'Error processing session:', err);
        if (mountedRef.current) setLoading(false);
      }
    };


    // Set up auth state change listener
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      log('AUTH_CHANGE', `Event: ${event}`);
      if (initialLoadDoneRef.current || event !== 'INITIAL_SESSION') {
        processSession(event, session);
      }
    });

    // Initial session fetch - this is the primary way to get session on refresh
    const initializeAuth = async () => {
      try {
        log('INIT', 'Fetching initial session...');
        const { data: { session }, error } = await supabase.auth.getSession();
        
        if (error) {
          log('INIT', 'Session fetch error:', error.message);
        }
        
        initialLoadDoneRef.current = true;
        await processSession('INITIAL_SESSION', session);
      } catch (err) {
        log('INIT', 'Unexpected error:', err);
        if (mountedRef.current) setLoading(false);
      }
    };

    initializeAuth();

    return () => {
      mountedRef.current = false;
      subscription.unsubscribe();
      if (loadingTimeoutRef.current) clearTimeout(loadingTimeoutRef.current);
    };
  }, [getUserRole]);

  // Extra safety: If we have a user but loading is stuck, force it off
  useEffect(() => {
    if (user && loading) {
      const timer = setTimeout(() => {
        if (mountedRef.current && loading) {
          log('SAFETY', 'User exists but loading stuck - forcing off');
          setLoading(false);
        }
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [user, loading]);

  return (
    <AuthContext.Provider value={{ user, session, loading, role: userRole, roleResolved, signOut, refreshUserRole }}>

      {children}
    </AuthContext.Provider>
  );
};
