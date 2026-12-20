import { supabase } from '@/lib/supabase';

// Admin email allowlist - users with these emails get admin access
const ADMIN_EMAILS = [
  'admin.1@greenscapelux.com',
  'cmatthews@greenscapelux.com',
  'bgreen@greenscapelux.com'
];

export interface UserRoles {
  hasClient: boolean;
  hasPro: boolean;
  role: string | null;
  loading: boolean;
}

/**
 * AUTHORITATIVE ROLE RESOLUTION (admin FIRST, Dec 14, 2026):
 * 1. Admin email allowlist -> "admin"
 * 2. profiles.role === 'admin' -> "admin" (wins over landscaper record)
 * 3. Landscapers record exists -> "landscaper"
 * 4. Otherwise -> "client"
 */
export async function getUserRoles(): Promise<UserRoles> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return { hasClient: false, hasPro: false, role: null, loading: false };
    }

    if (user.email && ADMIN_EMAILS.includes(user.email)) {
      return { hasClient: false, hasPro: false, role: 'admin', loading: false };
    }

    const { data: profileData, error: profileError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    if (!profileError && profileData?.role === 'admin') {
      return { hasClient: false, hasPro: false, role: 'admin', loading: false };
    }

    const { data: landscaperRecord, error: landscaperError } = await supabase
      .from('landscapers')
      .select('id')
      .eq('user_id', user.id)
      .maybeSingle();

    if (landscaperRecord && !landscaperError) {
      return { hasClient: false, hasPro: true, role: 'landscaper', loading: false };
    }
    const { data: partnerRecord } = await supabase.from('partner_profiles').select('id,status').eq('id', user.id).maybeSingle();
    if ((partnerRecord && partnerRecord.status !== 'suspended') || user.user_metadata?.role === 'partner') {
      return { hasClient: false, hasPro: false, role: 'partner', loading: false };
    }

    if (profileError) {
      console.error('Profile query error:', profileError.message);
    }

    const resolvedRole = 'client';
    if (import.meta.env.DEV) {
      console.log('Final Resolved Role:', resolvedRole);
    }

    return { 
      hasClient: resolvedRole === 'client', 
      hasPro: resolvedRole === 'landscaper', 
      role: resolvedRole, 
      loading: false 
    };

  } catch (error) {
    console.error('❌ Exception in getUserRoles:', error);
    // Return client as safe fallback on exception
    return { hasClient: true, hasPro: false, role: 'client', loading: false };
  }
}

/**
 * Navigate to appropriate dashboard after login
 * Uses authoritative role resolution
 */
export async function navigateToRoleDashboard(navigate: (path: string, options?: any) => void) {
  const { role, loading } = await getUserRoles();
  
  if (loading) {
    console.log('⏳ Role still loading - not navigating yet');
    return;
  }
  
  if (role === 'admin') {
    console.log('🚀 Navigating to Admin Dashboard');
    navigate('/admin-dashboard', { replace: true });
  } else if (role === 'landscaper') {
    console.log('🚀 Navigating to Landscaper Dashboard');
    navigate('/landscaper-dashboard', { replace: true });
  } else if (role === 'partner') {
    navigate('/partner-dashboard', { replace: true });
  } else if (role === 'client') {
    console.log('🚀 Navigating to Client Dashboard');
    navigate('/client-dashboard', { replace: true });
  } else {
    console.error('❌ No valid role found - defaulting to client dashboard');
    navigate('/client-dashboard', { replace: true });
  }
}
