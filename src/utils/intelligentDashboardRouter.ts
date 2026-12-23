import { supabase } from '@/lib/supabase';
import { NavigateFunction } from 'react-router-dom';

// Admin email allowlist - users with these emails get admin access
const ADMIN_EMAILS = [
  'admin.1@greenscapelux.com',
  'cmatthews@greenscapelux.com',
  'bgreen@greenscapelux.com'
];

export interface UserRoleInfo {
  role: string | null;
  isAuthenticated: boolean;
  loading: boolean;
  error?: string;
}

/**
 * Intelligent Dashboard Router
 *
 * AUTHORITATIVE ROLE RESOLUTION (admin FIRST, Dec 14, 2026):
 * 1. Admin email allowlist -> "admin"
 * 2. profiles.role === 'admin' -> "admin" (wins over landscaper record)
 * 3. Landscapers record exists -> "landscaper"
 * 4. Otherwise -> "client"
 */
export class IntelligentDashboardRouter {
  private static instance: IntelligentDashboardRouter;
  private roleCache = new Map<string, { role: string; timestamp: number }>();
  private readonly CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

  static getInstance(): IntelligentDashboardRouter {
    if (!IntelligentDashboardRouter.instance) {
      IntelligentDashboardRouter.instance = new IntelligentDashboardRouter();
    }
    return IntelligentDashboardRouter.instance;
  }

  /**
   * Get user role information with AUTHORITATIVE landscaper-first resolution
   */
  async getUserRoleInfo(): Promise<UserRoleInfo> {
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) {
        console.error('Auth error in getUserRoleInfo:', authError);
        return { role: null, isAuthenticated: false, loading: false, error: authError.message };
      }
      if (!user) {
        return { role: null, isAuthenticated: false, loading: false };
      }

      // Admin allowlist wins, and bypasses any cached landscaper role
      if (user.email && ADMIN_EMAILS.includes(user.email)) {
        this.cacheRole(user.id, 'admin');
        return { role: 'admin', isAuthenticated: true, loading: false };
      }

      const cached = this.roleCache.get(user.id);
      if (cached && Date.now() - cached.timestamp < this.CACHE_DURATION) {
        return { role: cached.role, isAuthenticated: true, loading: false };
      }

      const { data: profileData, error: profileError } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();

      if (!profileError && profileData?.role === 'admin') {
        this.cacheRole(user.id, 'admin');
        return { role: 'admin', isAuthenticated: true, loading: false };
      }

      const { data: landscaperRecord, error: landscaperError } = await supabase
        .from('landscapers')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle();

      if (landscaperRecord && !landscaperError) {
        this.cacheRole(user.id, 'landscaper');
        return { role: 'landscaper', isAuthenticated: true, loading: false };
      }
      const { data: partnerRecord } = await supabase.from('partner_profiles').select('id,status').eq('id', user.id).maybeSingle();
      if (partnerRecord && partnerRecord.status !== 'suspended') {
        this.cacheRole(user.id, 'partner');
        return { role: 'partner', isAuthenticated: true, loading: false };
      }
      if (user.user_metadata?.role === 'partner') {
        this.cacheRole(user.id, 'partner');
        return { role: 'partner', isAuthenticated: true, loading: false };
      }

      if (profileError) {
        console.error('Profile query error:', profileError.message);
        this.cacheRole(user.id, 'client');
        return { role: 'client', isAuthenticated: true, loading: false, error: profileError.message };
      }

      const resolvedRole = 'client';
      console.log('Final Resolved Role:', resolvedRole);
      this.cacheRole(user.id, resolvedRole);
      
      return { role: resolvedRole, isAuthenticated: true, loading: false };

    } catch (error) {
      console.error('❌ Exception in getUserRoleInfo:', error);
      return { role: null, isAuthenticated: false, loading: false, error: String(error) };
    }
  }

  /**
   * Cache user role with timestamp
   */
  private cacheRole(userId: string, role: string): void {
    this.roleCache.set(userId, { role, timestamp: Date.now() });
  }

  /**
   * Clear role cache for a specific user or all users
   */
  clearRoleCache(userId?: string): void {
    if (userId) {
      this.roleCache.delete(userId);
    } else {
      this.roleCache.clear();
    }
    console.log('🗑️ Role cache cleared', userId ? `for user ${userId}` : 'for all users');
  }

  /**
   * Get the appropriate dashboard route for a given role
   */
  getDashboardRoute(role: string): string {
    const routeMap: Record<string, string> = {
      'admin': '/admin-dashboard',
      'landscaper': '/landscaper-dashboard',
      'partner': '/partner-dashboard',
      'client': '/client-dashboard'
    };

    return routeMap[role] || '/client-dashboard';
  }

  /**
   * Navigate to role-specific dashboard with loading state handling
   */
  async navigateToRoleDashboard(
    navigate: NavigateFunction, 
    options: { 
      replace?: boolean;
      fallbackRoute?: string;
      onLoading?: () => void;
      onError?: (error: string) => void;
    } = {}
  ): Promise<void> {
    const { replace = true, fallbackRoute = '/login', onLoading, onError } = options;

    try {
      if (onLoading) onLoading();

      const roleInfo = await this.getUserRoleInfo();

      if (roleInfo.loading) {
        console.log('⏳ Role still loading, waiting...');
        return;
      }

      if (!roleInfo.isAuthenticated) {
        console.log('❌ User not authenticated, redirecting to login');
        navigate(fallbackRoute, { replace });
        return;
      }

      if (roleInfo.error && onError) {
        onError(roleInfo.error);
      }

      // Only navigate if we have a valid role - don't default to client
      if (!roleInfo.role) {
        console.error('❌ No valid role found, cannot navigate to dashboard');
        if (onError) onError('No valid role found');
        navigate(fallbackRoute, { replace });
        return;
      }

      const dashboardRoute = this.getDashboardRoute(roleInfo.role);
      console.log('🚀 Navigating to dashboard:', dashboardRoute);
      navigate(dashboardRoute, { replace });

    } catch (error) {
      console.error('❌ Exception in navigateToRoleDashboard:', error);
      if (onError) onError(String(error));
      navigate(fallbackRoute, { replace });
    }
  }

  /**
   * Check if user has access to a specific route based on their role
   */
  async hasRouteAccess(routePath: string): Promise<boolean> {
    const roleInfo = await this.getUserRoleInfo();
    
    if (!roleInfo.isAuthenticated) {
      return false;
    }

    const role = roleInfo.role;
    
    // Define route access rules
    const accessRules: Record<string, string[]> = {
      '/admin-dashboard': ['admin'],
      '/admin': ['admin'],
      '/landscaper-dashboard': ['landscaper'],
      '/landscaper-profile': ['landscaper'],
      '/landscaper-jobs': ['landscaper'],
      '/landscaper-earnings': ['landscaper'],
      '/landscaper-payouts': ['landscaper'],
      '/partner-dashboard': ['partner'],
      '/client-dashboard': ['client'],
      '/client-profile': ['client'],
      '/dashboard': ['client']
    };

    // Check if route requires specific role
    for (const [route, allowedRoles] of Object.entries(accessRules)) {
      if (routePath.startsWith(route)) {
        return allowedRoles.includes(role || '');
      }
    }

    // Default to allowing access if no specific rules
    return true;
  }

  /**
   * Auto-redirect from generic dashboard routes to role-specific ones
   */
  async handleGenericDashboardRedirect(
    currentPath: string, 
    navigate: NavigateFunction
  ): Promise<void> {
    const genericRoutes = ['/dashboard', '/'];
    
    if (!genericRoutes.some(route => currentPath === route)) {
      return;
    }

    console.log('🔄 Generic dashboard route detected, auto-redirecting...');
    await this.navigateToRoleDashboard(navigate);
  }
}

// Export singleton instance
export const dashboardRouter = IntelligentDashboardRouter.getInstance();

// Convenience hooks and utilities
export const useDashboardRouter = () => {
  return {
    getUserRoleInfo: () => dashboardRouter.getUserRoleInfo(),
    navigateToRoleDashboard: (navigate: NavigateFunction, options?: any) => 
      dashboardRouter.navigateToRoleDashboard(navigate, options),
    hasRouteAccess: (routePath: string) => dashboardRouter.hasRouteAccess(routePath),
    clearCache: (userId?: string) => dashboardRouter.clearRoleCache(userId)
  };
};
