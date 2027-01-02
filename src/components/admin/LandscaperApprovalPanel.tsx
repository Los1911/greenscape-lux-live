import React, { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { LandscaperApprovalToggle } from '@/components/admin/LandscaperApprovalToggle';
import { AlertTriangle, CheckCircle, XCircle, FileText, Shield, RefreshCw, MapPin, Ban, Target } from 'lucide-react';
import { approvalBlockers } from '@/lib/vendorTrades';
import { VENDOR_AGREEMENT_VERSION } from '@/lib/vendorTerms';
import { dispatchBlockers } from '@/lib/dispatchReadiness';
import { deriveOperatorState, operatorStateSummary, type OperatorState, type SettlementMode } from '@/lib/operatorStates';
import {
  PAYOUT_OVERRIDE_LANDSCAPER_ID,
  isPayoutOverrideActive,
  isPayoutOverrideExpired,
} from '@/lib/payoutOverride';
import { formatOverrideDate } from '@/lib/onboardingChecklist';

interface WorkArea {
  id: string;
  zip_code: string;
  radius_miles: number;
  is_temporary: boolean;
  auto_added: boolean;
}

interface ExcludedArea {
  id: string;
  zip_code: string;
  reason: string | null;
}

interface Landscaper {
  id: string;
  user_id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  business_name: string;
  approved: boolean;
  documents_uploaded: boolean;
  insurance_file: string;
  license_file: string;
  approval_date: string;
  created_at: string;
  blockers: string[];
  dispatch_blockers: string[];
  /** Derived operator state (step 3): seated / verified / dispatch_ready. */
  operator_state: OperatorState;
  settlement_mode: SettlementMode;
  /** Set only when settlement_mode is 'manual_override'. */
  override_expires_at: string | null;
  operator_state_summary: string;
  specialties?: string[];
  weekly_capacity?: number | null;
  /** The landscaper record's own email (override identity), distinct from the profile email above. */
  landscaper_email?: string;
  payout_override?: boolean | null;
  payout_override_expires_at?: string | null;
  welcome_ref?: string;
  vendor_terms_accepted?: boolean;
  vendor_terms_accepted_at?: string;
  work_areas?: WorkArea[];
  excluded_areas?: ExcludedArea[];
}

export function LandscaperApprovalPanel() {
  const { user, loading: authLoading } = useAuth();
  const [landscapers, setLandscapers] = useState<Landscaper[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Wait for auth to resolve before fetching data
    if (authLoading) return;
    if (!user) return;
    
    fetchLandscapers();
  }, [authLoading, user]);

  const fetchLandscapers = async () => {
    try {
      setError(null);
      
      // First, get landscaper records with their actual columns
      // NOTE: license_number column does not exist in the database - do not include it
      let { data: landscaperData, error: landscaperError } = await supabase.from('landscapers')
        .select('id, user_id, email, business_name, approved, insurance_verified, insurance_file, insurance_expiration, insurance_expiry_date, license_file, license_number, license_expiration, certifications, specialties, welcome_ref, trades, service_zip_codes, weekly_capacity, available, stripe_payouts_enabled, connect_payouts_enabled, stripe_connect_id, payout_override, payout_override_expires_at, terms_accepted_at, created_at, updated_at').order('created_at', { ascending: false });
      if (landscaperError) {
        // Fallback on ANY schema error so the list never blanks on a missing column
        ({ data: landscaperData, error: landscaperError } = await supabase.from('landscapers').select('id, user_id, business_name, approved, insurance_verified, stripe_connect_id, created_at, updated_at').order('created_at', { ascending: false }) as any);
      }

      console.log('[LandscaperApprovalPanel] Fetched landscapers:', landscaperData?.length || 0);

      if (landscaperError) throw landscaperError;
      
      if (!landscaperData || landscaperData.length === 0) {
        setLandscapers([]);
        setLoading(false);
        return;
      }

      // Get landscaper IDs for work area queries
      const landscaperIds = landscaperData.map(l => l.id);

      // Get user_ids to fetch profile data
      const userIds = landscaperData.map(l => l.user_id).filter(Boolean);
      
      // Fetch profile data, work areas, and excluded areas in parallel
      const [profileResult, workAreasResult, excludedAreasResult, termsResult] = await Promise.all([
        supabase
          .from('profiles')
          .select('user_id, first_name, last_name, email, phone')
          .in('user_id', userIds),
        supabase
          .from('landscaper_work_areas')
          .select('id, landscaper_id, zip_code, radius_miles, is_temporary, auto_added')
          .in('landscaper_id', landscaperIds),
        supabase
          .from('landscaper_excluded_areas')
          .select('id, landscaper_id, zip_code, reason')
          .in('landscaper_id', landscaperIds),
        supabase.from('vendor_terms_acceptances').select('user_id, agreement_version, signer_name, accepted_at').eq('agreement_version', VENDOR_AGREEMENT_VERSION).in('user_id', userIds)
      ]);

      if (profileResult.error) {
        console.error('Error fetching profiles:', profileResult.error);
      }

      // Create maps for efficient lookup
      const profileMap = new Map(
        (profileResult.data || []).map(p => [p.user_id, p])
      );
      
      const workAreasMap = new Map<string, WorkArea[]>();
      (workAreasResult.data || []).forEach(wa => {
        const existing = workAreasMap.get(wa.landscaper_id) || [];
        existing.push({
          id: wa.id,
          zip_code: wa.zip_code,
          radius_miles: wa.radius_miles,
          is_temporary: wa.is_temporary,
          auto_added: wa.auto_added
        });
        workAreasMap.set(wa.landscaper_id, existing);
      });
      
      const termsMap = new Map<string, any>((termsResult.data || []).map((t:any)=>[t.user_id,t]));
      const excludedAreasMap = new Map<string, ExcludedArea[]>();
      (excludedAreasResult.data || []).forEach(ea => {
        const existing = excludedAreasMap.get(ea.landscaper_id) || [];
        existing.push({
          id: ea.id,
          zip_code: ea.zip_code,
          reason: ea.reason
        });
        excludedAreasMap.set(ea.landscaper_id, existing);
      });

      // Combine landscaper and profile data
      const combinedData: Landscaper[] = landscaperData.map(l => {
        const profile = profileMap.get(l.user_id) || {};
        // Derived operator state from the same record the dispatch mirror
        // reads (the select above already carries every field
        // deriveOperatorState needs, incl. terms_accepted_at and the
        // payout override columns).
        const derivedState = deriveOperatorState({...(l as any), record_email: (l as any).email || null, agreement_accepted: termsMap.has(l.user_id), service_areas: (workAreasMap.get(l.id)||[]).map((w:any)=>w.zip_code)});
        return {
          id: l.id,
          user_id: l.user_id,
          first_name: (profile as any).first_name || '',
          last_name: (profile as any).last_name || '',
          email: (profile as any).email || '',
          phone: (profile as any).phone || '',
          business_name: l.business_name || '',
          approved: l.approved || false,
          documents_uploaded: !!(l.insurance_verified),
          insurance_file: l.insurance_verified ? 'verified' : '',
          license_file: (l as any).certifications || '',
          specialties: (l as any).specialties || [],
          weekly_capacity: (l as any).weekly_capacity ?? null,
          landscaper_email: (l as any).email || '',
          payout_override: (l as any).payout_override ?? null,
          payout_override_expires_at: (l as any).payout_override_expires_at ?? null,
          welcome_ref: (l as any).welcome_ref || '',
          vendor_terms_accepted: termsMap.has(l.user_id),
          vendor_terms_accepted_at: termsMap.get(l.user_id)?.accepted_at || '',
          blockers: approvalBlockers({...(l as any), vendor_terms_accepted: termsMap.has(l.user_id)}),
          dispatch_blockers: dispatchBlockers({...(l as any), record_email: (l as any).email || null, agreement_accepted: termsMap.has(l.user_id), service_areas: (workAreasMap.get(l.id)||[]).map((w:any)=>w.zip_code)}),
          operator_state: derivedState.state,
          settlement_mode: derivedState.settlement_mode,
          override_expires_at: derivedState.override_expires_at,
          operator_state_summary: operatorStateSummary(derivedState),
          approval_date: l.updated_at || '',
          created_at: l.created_at || '',
          work_areas: workAreasMap.get(l.id) || [],
          excluded_areas: excludedAreasMap.get(l.id) || []
        };
      });

      setLandscapers(combinedData);
    } catch (err) {
      console.error('Error fetching landscapers:', err);
      setError('Failed to load landscapers');
    } finally {
      setLoading(false);
    }
  };




  const toggleApproval = async (landscaperId: string, currentStatus: boolean) => {
    try {
      const { data: user } = await supabase.auth.getUser();
      if (!user.user) return;

      const newStatus = !currentStatus;
      const action = newStatus ? 'approved' : 'denied';
      
      // Update landscaper approval status using correct column name
      const { error: updateError } = await supabase
        .from('landscapers')
        .update({
          approved: newStatus,
          updated_at: new Date().toISOString()
        })
        .eq('id', landscaperId);

      if (updateError) throw updateError;


      // Log approval action (wrapped in try-catch in case table doesn't exist)
      try {
        await supabase
          .from('approval_logs')
          .insert({
            landscaper_id: landscaperId,
            admin_id: user.user.id,
            action,
            reason: `Admin ${action} landscaper via dashboard`
          });
      } catch (logError) {
        console.warn('Could not log approval action:', logError);
      }

      // Refresh data
      fetchLandscapers();
    } catch (error) {
      console.error('Error updating approval:', error);
    }
  };
  const handleApprovalChange = (landscaperId: string, approved: boolean) => {
    setLandscapers(prev => 
      prev.map(l => 
        l.id === landscaperId 
          ? { ...l, approved, approval_date: approved ? new Date().toISOString() : '' }
          : l
      )
    );
  };
  // Auth loading guard
  if (authLoading) {
    return (
      <div className="flex items-center justify-center p-8">
        <RefreshCw className="h-6 w-6 text-emerald-400 animate-spin" />
      </div>
    );
  }

  // Error state
  if (error) {
    return (
      <div className="p-4 text-center">
        <p className="text-red-400 mb-2">{error}</p>
        <Button onClick={fetchLandscapers} variant="outline" size="sm">
          <RefreshCw className="h-4 w-4 mr-2" />
          Retry
        </Button>
      </div>
    );
  }

  // Data loading state
  if (loading) {
    return <div className="p-4 text-white">Loading landscapers...</div>;
  }



  return (
    <div className="space-y-4 sm:space-y-6 w-full min-w-0">

      {/* Header — stacked on mobile */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <Shield className="h-5 w-5 sm:h-6 sm:w-6 text-green-400 shrink-0" />
        <h2 className="text-lg sm:text-xl lg:text-2xl font-bold text-white">
          Landscaper Approval System
        </h2>
        <span className="text-xs text-emerald-300/50">
          {landscapers.length} landscaper{landscapers.length !== 1 ? 's' : ''}
        </span>
      </div>

      <Card className="bg-black/40 border-emerald-500/25"><CardContent className="p-4 text-sm text-gray-300 break-words whitespace-normal min-w-0"><strong className="text-white">Operator screening checklist:</strong> business + trades + areas/capacity, Stripe payouts, verified insurance/license for gated trades, vendor agreement accepted, first 2 jobs reviewed. Dispatch-ready: {landscapers.filter(l=>l.dispatch_blockers.length===0).length} · Not dispatch-ready: {landscapers.filter(l=>l.dispatch_blockers.length>0).length} · Approved: {landscapers.filter(l=>l.approved).length}</CardContent></Card>
      {/* Landscaper cards — stacked vertically */}
      <div className="grid gap-3 sm:gap-4">
        {landscapers.map((landscaper) => (
          <div key={landscaper.id} className="space-y-1 min-w-0 max-w-full">
          <LandscaperApprovalToggle
            landscaper={{
              id: landscaper.id,
              first_name: landscaper.first_name,
              last_name: landscaper.last_name,
              email: landscaper.email,
              approved: landscaper.approved,
              insurance_file: landscaper.insurance_file,
              license_file: landscaper.license_file,
              documents_uploaded: landscaper.documents_uploaded,
              blockers: landscaper.blockers,
              specialties: landscaper.specialties,
              vendor_terms_accepted: landscaper.vendor_terms_accepted,
              vendor_terms_accepted_at: landscaper.vendor_terms_accepted_at,
            }}
            onApprovalChange={handleApprovalChange}
          />
          <p className={(landscaper.dispatch_blockers.length===0 ? 'text-xs text-emerald-300 px-1' : 'text-xs text-amber-300 px-1') + ' break-words whitespace-normal max-w-full min-w-0'}>
            {landscaper.dispatch_blockers.length===0 ? 'Dispatch-ready' : `Not dispatch-ready: ${landscaper.dispatch_blockers.join(', ')}`}
          </p>
          <p className="text-xs text-gray-300 px-1 break-words whitespace-normal max-w-full min-w-0">
            Operator state: {landscaper.operator_state_summary}
          </p>
          {landscaper.id === PAYOUT_OVERRIDE_LANDSCAPER_ID && isPayoutOverrideActive({ email: landscaper.landscaper_email, payout_override: landscaper.payout_override, payout_override_expires_at: landscaper.payout_override_expires_at }) ? (
            <p className="px-1">
              <span className="inline-block text-[10px] font-bold tracking-wide uppercase px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-300">
                Payout override — manual settlement until {landscaper.payout_override_expires_at ? formatOverrideDate(landscaper.payout_override_expires_at) : ''}
              </span>
            </p>
          ) : null}
          {landscaper.id === PAYOUT_OVERRIDE_LANDSCAPER_ID && isPayoutOverrideExpired({ email: landscaper.landscaper_email, payout_override: landscaper.payout_override, payout_override_expires_at: landscaper.payout_override_expires_at }) ? (
            <p className="px-1">
              <span className="inline-block text-[10px] font-bold tracking-wide uppercase px-1.5 py-0.5 rounded bg-red-500/15 border border-red-400/50 text-red-300">
                Payout override expired {landscaper.payout_override_expires_at ? formatOverrideDate(landscaper.payout_override_expires_at) : ''}
              </span>
            </p>
          ) : null}
          <p className="text-xs text-gray-400 px-1">Weekly capacity: {landscaper.weekly_capacity && landscaper.weekly_capacity > 0 ? `${landscaper.weekly_capacity} jobs/week` : 'Not set'}</p>
          {landscaper.welcome_ref ? <p className="text-xs text-gray-400 px-1">Welcome ref: {landscaper.welcome_ref}</p> : null}
          </div>
        ))}

        {landscapers.length === 0 && (
          <Card className="bg-black/40 border-green-500/25">
            <CardContent className="p-4 sm:p-6">
              <div className="text-center text-gray-400 text-sm sm:text-base">
                No landscapers found. New signups will appear here for approval.
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

