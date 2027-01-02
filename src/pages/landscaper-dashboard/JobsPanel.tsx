import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useSupabaseClient } from '@/lib/ConfigContext';
import { useAuth } from '@/contexts/AuthContext';
import { waitForSupabaseSession } from '@/lib/supabaseHydration';
import { startJob } from "@/lib/startJob";
import { declineJobOffer } from "@/lib/jobOffers";
import { completeJob } from "@/lib/completeJob";
import { useRealtimePatch, patchArray } from '@/hooks/useRealtimePatch';
import { GeofenceTracker } from '@/components/landscaper/GeofenceTracker';
import { BidSuggestionCard } from '@/components/landscaper/BidSuggestionCard';
import { StructuredJobMessaging } from '@/components/messaging/StructuredJobMessaging';
import CameraCapture from '@/components/mobile/CameraCapture';
import { useMobile } from '@/hooks/use-mobile';
import { compressImage } from '@/utils/imageCompression';
import { PHOTO_CONFIG, JobPhoto } from '@/types/jobPhoto';
import { JOBS_COLUMNS, LANDSCAPERS_COLUMNS, safeString, safeNumber, safeBoolean } from '@/lib/databaseSchema';
import { isRealJob, isTestJob } from '@/lib/metrics';
import { invokeJobExecution } from '@/lib/edgeFunctionClient';





import { 
  RefreshCw, CheckCircle, XCircle, MapPin, Calendar, DollarSign, User, Play, 
  AlertTriangle, Lock, Shield, EyeOff, ChevronDown, ChevronUp, MessageSquare, 
  Camera, PlusCircle, ImageIcon, Ban, Upload, X, Loader2, Check, Send, Info
} from 'lucide-react';


import { useToast } from '@/hooks/use-toast';
import { 
  jobRequiresInsurance, 
  landscaperHasVerifiedInsurance,
  canLandscaperAcceptJob,
  INSURANCE_REQUIRED_ERROR 
} from '@/lib/insuranceRequirements';
import { InsuranceRequiredBadge, InsuranceRequiredBanner, LockedJobOverlay } from '@/components/landscaper/InsuranceRequiredBadge';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  loadWorkAreaPreferences,
  filterJobsByWorkArea,
  autoAddWorkAreaFromJob,
  WorkAreaPreferences as WorkAreaPrefsType
} from '@/lib/workAreaPreferences';
import { isLandscaperAvailable, UNAVAILABLE_ERROR_MESSAGE } from '@/lib/landscaperAvailability';
import { vendorCanDoJob, tradeLabels, tradeChecklist, addonsForJob, isPriceLocked, priceLockReason } from '@/lib/vendorTrades';
import { ConfirmActionDialog, PendingConfirm } from '@/components/shared/ConfirmActionDialog';

function normalizeJobData(rawJob: Record<string, unknown>) {
  const adminPrice = safeNumber(rawJob, 'admin_price');
  const regularPrice = safeNumber(rawJob, 'price');
  const payoutAmount = safeNumber(rawJob, 'payout_amount');

  // Parse selected_services - could be JSON string or array
  let selectedServices: string[] = [];
  const rawServices = rawJob['selected_services'];

  if (Array.isArray(rawServices)) {
    selectedServices = rawServices;
  } else if (typeof rawServices === 'string' && rawServices.startsWith('[')) {
    try {
      selectedServices = JSON.parse(rawServices);
    } catch {
      // ignore parse failure
    }
  }

  // STATUS NORMALIZATION: Map legacy 'in_progress' to canonical 'active'
  let normalizedStatus = safeString(rawJob, 'status', 'pending');
  if (normalizedStatus === 'in_progress') {
    normalizedStatus = 'active';
  }

  return {
    ...rawJob,
    id: safeString(rawJob, 'id'),
    status: normalizedStatus,
    service_type:
      safeString(rawJob, 'service_type') ||
      safeString(rawJob, 'service_name'),
    service_name:
      safeString(rawJob, 'service_name') ||
      safeString(rawJob, 'service_type'),
    service_address:
      safeString(rawJob, 'service_address') ||
      safeString(rawJob, 'property_address'),

    // Price hierarchy: admin_price > price (kept for BidSuggestionCard & internal logic)
    price: adminPrice || regularPrice,
    admin_price: adminPrice,

    // Payout amount: what the landscaper actually earns (set by Stripe webhook)
    payout_amount: payoutAmount,

    is_available: safeBoolean(rawJob, 'is_available'),
    created_at: safeString(rawJob, 'created_at'),

    selected_services: selectedServices,
    preferred_date: safeString(rawJob, 'preferred_date'),
    started_at: safeString(rawJob, 'started_at'),
    landscaper_id: safeString(rawJob, 'landscaper_id'),
    payout_status: safeString(rawJob, 'payout_status'),
    // SCHEMA ALIGNMENT: 'payment_status' does NOT exist on jobs table — removed
  };

}


function Panel({ children }: { children: React.ReactNode }) {
  return (
    <section className="bg-black/60 backdrop-blur border border-emerald-500/25 rounded-2xl ring-1 ring-emerald-500/20 shadow-[0_0_25px_-10px_rgba(52,211,153,0.25)] p-4 sm:p-6 lg:p-8">
      {children}
    </section>
  );
}

export default function JobsPanel() {
  const supabase = useSupabaseClient();
  const { user, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [jobs, setJobs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'available' | 'assigned' | 'active' | 'completed'>('all');

  const [landscaperProfile, setLandscaperProfile] = useState<any>(null);
  const [hasInsurance, setHasInsurance] = useState(false);
  const [workAreaPrefs, setWorkAreaPrefs] = useState<WorkAreaPrefsType>({ requestedAreas: [], excludedAreas: [] });
  const [hiddenJobCount, setHiddenJobCount] = useState(0);

  // ── REJECT JOB MODAL STATE ──
  const [rejectModalJobId, setRejectModalJobId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectNotes, setRejectNotes] = useState('');
  const [rejectLoading, setRejectLoading] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm>(null);

  // Load landscaper profile including insurance status - use explicit columns
  // Load landscaper profile including insurance + availability status
  // AVAILABILITY ENFORCEMENT: The `available` column (boolean, default true)
  // controls whether this landscaper can view marketplace jobs and accept new work.
  const loadLandscaperProfile = async (userId: string) => {
    try {
      const { data } = await supabase
        .from('landscapers')
        .select('*') // tolerates pre-migration schema; specialties/insurance fields used when present
        .eq('user_id', userId)
        .maybeSingle();
      return data;
    } catch (error) {
      console.warn('[JobsPanel] Error loading landscaper profile:', error);
      return null;
    }
  };


  const loadJobs = useCallback(async () => {
    try {
      setLoading(true);
      setError(null); // Reset error state on retry
      await waitForSupabaseSession();
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser?.id) {
        throw new Error('Not authenticated');
      }
      
      // Load landscaper profile with insurance status
      const profile = await loadLandscaperProfile(authUser.id);
      setLandscaperProfile(profile);
      setHasInsurance(landscaperHasVerifiedInsurance(profile || {}));

      // Load work area preferences
      if (profile?.id) {
        const prefs = await loadWorkAreaPreferences(profile.id);
        setWorkAreaPrefs(prefs);
      }

      // ── QUERY 1: My Jobs (assigned_to = auth.uid) ──
      // assigned_to is the ONLY authoritative ownership field.
      // No OR logic. No landscaper_id in ownership filtering.
      const { data: myJobsData, error: myJobsError } = await supabase
        .from('jobs')
        .select(JOBS_COLUMNS.landscaperView + ',admin_price,admin_notes,priced_at')
        .eq('assigned_to', authUser.id)
        .order('updated_at', { ascending: false });

      if (myJobsError) {
        console.error('[JobsPanel] My Jobs fetch error:', myJobsError);
        throw new Error('Failed to load your jobs from server');
      }

      // ── QUERY 2: Marketplace (unassigned, available jobs) ──
      // Both assigned_to AND landscaper_id must be null.
      const { data: marketplaceData, error: marketplaceError } = await supabase
        .from('jobs')
        .select(JOBS_COLUMNS.landscaperView + ',admin_price,admin_notes,priced_at')
        .in('status', ['available', 'priced', 'scheduled'])
        .is('assigned_to', null)
        .is('landscaper_id', null)
        .eq('is_available', true)
        .order('created_at', { ascending: true });

      if (marketplaceError) {
        console.error('[JobsPanel] Marketplace fetch error:', marketplaceError);
        throw new Error('Failed to load available jobs from server');
      }

      // ── MERGE: Deduplicate by id (my jobs take priority) ──
      const myJobsMap = new Map((myJobsData || []).map(j => [j.id, j]));
      for (const mj of (marketplaceData || [])) {
        if (!myJobsMap.has(mj.id)) {
          myJobsMap.set(mj.id, mj);
        }
      }
      const jobsData = Array.from(myJobsMap.values());


      
      // Normalize jobs to handle missing columns safely
      const normalizedJobs = (jobsData || []).map(job => normalizeJobData(job as Record<string, unknown>));
      setJobs(normalizedJobs);
    } catch (err: any) {
      console.error('[JobsPanel] Error loading jobs:', err);
      setError(err?.message || 'Unable to load jobs. Please try again.');
      // Don't show toast on error - we'll show inline error UI instead
    } finally {
      setLoading(false);
    }
  }, [supabase]);


  // ── Realtime: patch jobs array in-place (no loading toggle, no remount) ──
  const jobsSubs = useMemo(() => {
    if (!user?.id) return [];
    // OWNERSHIP MODEL: assigned_to is the ONLY authoritative ownership filter.
    // No landscaper_id subscription. No wildcard INSERT subscription.
    // This eliminates realtime double-fire risk.
    return [
      { table: 'jobs', event: '*' as const, filter: `assigned_to=eq.${user.id}` },
    ];
  }, [user?.id]);



  useRealtimePatch({
    channelName: `landscaper-jobs-panel-${user?.id || 'anon'}`,
    subscriptions: jobsSubs,
    enabled: !!user?.id && !authLoading,
    onEvent: (eventType, table, newRow, oldRow) => {
      if (table !== 'jobs') return;
      const normalized = normalizeJobData(newRow as Record<string, unknown>);
      if (eventType === 'INSERT') {
        setJobs(prev => {
          if (prev.some(j => j.id === normalized.id)) return prev;
          return [normalized, ...prev];
        });
      } else if (eventType === 'UPDATE') {
        setJobs(prev => prev.map(j => j.id === normalized.id ? { ...j, ...normalized } : j));
      } else if (eventType === 'DELETE') {
        const deletedId = oldRow?.id || newRow?.id;
        if (deletedId) setJobs(prev => prev.filter(j => j.id !== deletedId));
      }
    },
  });

  // Initial data load - call loadJobs when auth is ready
  useEffect(() => {
    if (authLoading) return;
    if (!user?.id) return;
    loadJobs();
  }, [authLoading, user?.id, loadJobs]);



  // ── BUCKET HELPERS ──
  // These define the four tab buckets without introducing new statuses.
  // Admin-assigned jobs: status='scheduled', landscaper_id=auth.uid()
  // Self-accepted jobs:  status='assigned', assigned_to=auth.uid()

  const isAssignedToMe = useCallback((job: any) => {
    const myId = user?.id;
    if (!myId) return false;
    // OWNERSHIP MODEL: assigned_to is the ONLY authoritative ownership field.
    // A job is "assigned to me" if assigned_to matches AND status is pre-active.
    return (job.assigned_to === myId) && ['assigned', 'scheduled'].includes(job.status);
  }, [user?.id]);


  const isAvailableJob = useCallback((job: any) => {
    // Available = in an open status AND not claimed by anyone
    const OPEN_STATUSES = ['available', 'scheduled', 'priced'];
    // Test jobs never enter the real marketplace.
    return OPEN_STATUSES.includes(job?.status) && !job.landscaper_id && !job.assigned_to && !isTestJob(job);
  }, []);

  const isActiveJob = useCallback((job: any) => job?.status === 'active', []);

  const isCompletedJob = useCallback((job: any) =>
    ['completed_pending_review', 'completed'].includes(job?.status), []);

  const getTabCount = useCallback((key: string) => {
    if (key === 'all') return jobs.length;
    if (key === 'available') return jobs.filter(isAvailableJob).length;
    if (key === 'assigned') return jobs.filter(isAssignedToMe).length;
    if (key === 'active') return jobs.filter(isActiveJob).length;
    if (key === 'completed') return jobs.filter(isCompletedJob).length;
    return jobs.filter(j => j?.status === key).length;
  }, [jobs, isAvailableJob, isAssignedToMe, isActiveJob, isCompletedJob]);

  const filteredJobs = useMemo(() => {
    return (jobs ?? []).filter(job => {
      if (filter === 'all') return true;
      if (filter === 'available') return isAvailableJob(job);
      if (filter === 'assigned') return isAssignedToMe(job);
      if (filter === 'active') return isActiveJob(job);
      if (filter === 'completed') return isCompletedJob(job);
      return job?.status === filter;
    });
  }, [jobs, filter, isAvailableJob, isAssignedToMe, isActiveJob, isCompletedJob]);





  const handleAcceptJob = async (jobId: string, bidAmount?: number) => {
    const job = jobs.find(j => j.id === jobId);
    if (!job) return;

    // AVAILABILITY GATE: Block job acceptance if landscaper is unavailable.
    // Uses centralized check from landscaperAvailability.ts
    if (!isLandscaperAvailable(landscaperProfile)) {
      toast({
        title: "Unavailable",
        description: UNAVAILABLE_ERROR_MESSAGE,
        variant: "destructive"
      });
      return;
    }

    // Specialty + insurance/license gate (vendor trades)
    const gate = vendorCanDoJob(landscaperProfile || {}, job);
    if (!gate.canAccept) { toast({ title: 'Not eligible for this job', description: gate.reason || 'Trade or insurance gate', variant: 'destructive' }); return; }
    // Frontend check for insurance requirement
    const { canAccept, reason } = canLandscaperAcceptJob(job, landscaperProfile || {});
    if (!canAccept) {
      toast({
        title: "Insurance Required",
        description: reason || INSURANCE_REQUIRED_ERROR,
        variant: "destructive"
      });
      return;
    }


    try {
      setActionLoading(jobId);
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser?.id) {
        toast({ title: "Error", description: "Not authenticated", variant: "destructive" });
        return;
      }

      // Get landscaper profile for email
      const profile = landscaperProfile || await loadLandscaperProfile(authUser.id);
      if (!profile) {
        toast({ title: "Error", description: "Landscaper profile not found", variant: "destructive" });
        return;
      }

      // Backend validation - call edge function to verify insurance
      const { data: validationResult, error: validationError } = await supabase.functions.invoke(
        'validate-job-acceptance',
        { body: { jobId, landscaperId: authUser.id } }
      );

      if (validationError) {
        console.error('[JobsPanel] Validation error:', validationError);
        throw new Error('Failed to validate job acceptance');
      }

      if (!validationResult?.success) {
        throw new Error(validationResult?.error || INSURANCE_REQUIRED_ERROR);
      }

      // Build update payload with ALL required fields
      // Job status becomes "assigned" - NOT "active"

      // Tracking will NOT start until landscaper arrives onsite
      const updatePayload: Record<string, any> = {
        status: 'assigned', // IMPORTANT: Only "assigned", not "active"

        is_available: false,
        assigned_to: authUser.id,
        landscaper_id: profile.id,
      };

      // Optional fields
      if (profile.email) {
        updatePayload.landscaper_email = profile.email;
      }

      // If bid amount provided, update price only
      // REMOVED: updatePayload.amount = bidAmount (42703 — 'amount' column does not exist in jobs table)
      // PRICE LOCK: a bid never overwrites a priced/paid job.
      if (bidAmount && !isPriceLocked(job)) {
        updatePayload.price = bidAmount;
      }


      console.log('[JobsPanel] Accept Job - Final Update Payload:', {
        jobId,
        updatePayload,
        authUserId: authUser.id,
        landscaperProfileId: profile.id,
      });

      // LIFECYCLE GUARD: Only update if assigned_to IS NULL (prevents race condition / double-assignment)
      const { data, error } = await supabase
        .from('jobs')
        .update(updatePayload)
        .eq('id', jobId)
        .is('assigned_to', null)
        .select();


      console.log('[JobsPanel] Accept Job - Supabase Response:', {
        success: !error,
        data,
        error,
        jobId,
      });

      if (error) throw error;

      // OPTIMISTIC UI UPDATE: Update local state immediately
      setJobs(prev => prev.map(job => 
        job.id === jobId 
          ? { ...job, ...updatePayload }
          : job
      ));

      // Auto-add job's ZIP code as a temporary work area for the day
      // This enables batching nearby jobs without additional setup
      if (job.service_address && profile.id) {
        autoAddWorkAreaFromJob(profile.id, job.service_address)
          .then(result => {
            if (result.success) {
              console.log('[JobsPanel] Auto-added work area for job ZIP');
            }
          })
          .catch(err => console.warn('[JobsPanel] Failed to auto-add work area:', err));
      }

      toast({
        title: "Job Accepted!",
        description: "Drive to the job site to begin. Tracking starts automatically when you arrive.",
      });

      // Background refresh (non-blocking) - don't await
      loadJobs().catch(err => console.warn('[JobsPanel] Background refresh failed:', err));
    } catch (error: any) {
      console.error('[JobsPanel] Error accepting job:', error);
      toast({
        title: "Error",
        description: error.message || "Failed to accept job",
        variant: "destructive"
      });
    } finally {
      setActionLoading(null);
    }
  };





  const handleDeclineJob = async (jobId: string) => {
    try {
      setActionLoading(jobId);
      // Record the decline in the database first (gsl_decline_job_offer via
      // src/lib/jobOffers.ts): the job_assignments 'declined' row is what
      // keeps this job from being offered to this landscaper again. Only
      // hide the job locally after the write lands, so a failed write never
      // reads as a recorded decline. The job stays available for others.
      const profile = landscaperProfile || await loadLandscaperProfile((await supabase.auth.getUser()).data.user?.id ?? '');
      if (!profile?.id) throw new Error('Landscaper profile not loaded');
      await declineJobOffer(jobId, profile.id);
      toast({
        title: "Job Declined",
        description: "The job remains available for other landscapers.",
      });
      setJobs(prev => prev.filter(j => j.id !== jobId));
    } catch (error) {
      console.error('Error declining job:', error);
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to decline job",
        variant: "destructive"
      });
    } finally {
      setActionLoading(null);
    }
  };


  // Complete job - Uses edge function for server-side validation
  // V1: Requires at least 1 before and 1 after photo
  // V1: Sets status to 'completed_pending_review' for admin approval
  const handleCompleteJob = async (
  jobId: string,
  completionMethod: 'gps_verified' | 'manual_override' = 'manual_override'
) => {
  try {
    setActionLoading(jobId);

    console.log('[JobsPanel] Attempting job completion:', { jobId, completionMethod });

    const data = await completeJob(jobId, completionMethod);
    const result = { job: data };

    // SUCCESS
    setJobs(prev =>
      prev.map(job =>
        job.id === jobId
          ? {
              ...job,
              status: 'completed_pending_review',
              completed_at: result.job.completed_at,
              completion_method: completionMethod
            }
          : job
      )
    );

    toast({
      title: "Job Submitted for Review!",
      description: "Your work has been submitted. An admin will review and approve shortly."
    });

    loadJobs().catch(err =>
      console.warn('[JobsPanel] Background refresh failed:', err)
    );

  } catch (err: any) {
    console.error('[JobsPanel] Completion crash:', err);

    toast({
      title: "Job Completion Failed",
      description: err?.message || "Unexpected error occurred",
      variant: "destructive"
    });
  } finally {
    setActionLoading(null);
  }
};





  // ── START JOB ──
  // Handles BOTH admin-assigned (status='scheduled', landscaper_id=uid)
  // AND self-accepted (status='assigned', assigned_to=uid) jobs.
  // Transitions to status='active' with started_at timestamp.
  // SAFE: No payment/payout/webhook side effects on 'active'.
  const handleStartJob = async (jobId: string) => {
    try {
      setActionLoading(jobId);

      // LIFECYCLE ENFORCEMENT: Pre-flight status check
      // Only 'assigned' or 'scheduled' jobs can be started
      const job = jobs.find(j => j.id === jobId);
      if (job && !['assigned', 'scheduled'].includes(job.status)) {
        toast({
          title: "Cannot Start Job",
          description: `Job status is "${job.status}". Only assigned or scheduled jobs can be started.`,
          variant: "destructive"
        });
        setActionLoading(null);
        return;
      }

      // Server-validated start (RPC). Direct UPDATE matched 0 rows under
      // RLS / assignment-column mismatch and failed silently.
      const { startedAt } = await startJob(jobId);

      // OPTIMISTIC UI UPDATE: Move job from Assigned → Active instantly
      setJobs(prev => prev.map(job =>
        job.id === jobId
          ? {
              ...job,
              status: 'active',
              started_at: startedAt,
              start_method: 'manual_override'
            }
          : job
      ));

      toast({
        title: "Job Started!",
        description: "You can now work on this job. Mark as complete when finished.",
      });

      // NON-BLOCKING background refresh
      loadJobs().catch(err => {
        console.warn('[JobsPanel] Background refresh after start failed:', err);
      });

    } catch (error: any) {
      console.error('Error starting job:', error);
      toast({
        title: "Could not start job",
        description: error?.message || "Failed to start job",
        variant: "destructive"
      });
    } finally {
      setActionLoading(null);
    }
  };

  // Legacy alias — kept so any existing callers still work
  const handleManualStartJob = handleStartJob;
  const requestAcceptJob = (jobId: string, bidAmount?: number) => setPendingConfirm({ title: 'Accept this job?', description: 'You will be assigned to this job and the client will be notified.', actionLabel: 'Accept Job', onConfirm: () => handleAcceptJob(jobId, bidAmount) });
  const requestStartJob = (jobId: string) => setPendingConfirm({ title: 'Start this job?', description: 'This marks the job active now. Manual start is recorded if you are outside the property geofence.', actionLabel: 'Start Job', onConfirm: () => handleStartJob(jobId) });
  const requestCompleteJob = (jobId: string, method?: 'gps_verified' | 'manual_override') => setPendingConfirm({ title: 'Complete this job?', description: 'This submits the job for review. Make sure before and after photos are uploaded.', actionLabel: 'Complete Job', onConfirm: () => handleCompleteJob(jobId, method) });


  // Callback when a job is auto-started via geofencing
  const handleJobAutoStarted = useCallback(() => {
    console.log('[JobsPanel] Job auto-started via geofencing, reloading jobs');
    loadJobs();
  }, [loadJobs]);

  // ── REJECT JOB (pre-start) ──
  // Opens the reject modal. Actual submission handled by handleConfirmReject.
  const handleOpenRejectModal = (jobId: string) => {
    setRejectModalJobId(jobId);
    setRejectReason('');
    setRejectNotes('');
  };

  // ── CONFIRM REJECT ──
  // Calls job-execution edge function with action='reject'.
  // Server validates: status must be 'scheduled' or 'assigned', user must be assigned.
  // Result: job → status='priced', landscaper_id=null, assigned_to=null, is_available=true.
  // The 'priced' status places the job in the admin "Needs Landscaper" bucket
  // where it can be immediately reassigned (LandscaperAssignmentDropdown accepts 'priced').
  // SAFETY: Does NOT modify payment_status, payout_status, or payout_amount.

  const handleConfirmReject = async () => {
    if (!rejectModalJobId || !rejectReason) return;

    const fullReason = rejectNotes.trim()
      ? `${rejectReason}: ${rejectNotes.trim()}`
      : rejectReason;

    try {
      setRejectLoading(true);

      const { data, error: fnErr } = await invokeJobExecution({
        action: 'reject',
        jobId: rejectModalJobId,
        reason: fullReason,
      });

      if (fnErr) {
        toast({
          title: 'Reject Failed',
          description: fnErr,
          variant: 'destructive',
        });
        return;
      }

      // Remove job from local state immediately (it's no longer assigned to us)
      setJobs(prev => prev.filter(j => j.id !== rejectModalJobId));

      toast({
        title: 'Job Rejected',
        description: 'The job has been returned to the available queue.',
      });

      // Close modal
      setRejectModalJobId(null);
      setRejectReason('');
      setRejectNotes('');

      // Background refresh
      loadJobs().catch(err => console.warn('[JobsPanel] Background refresh after reject failed:', err));
    } catch (err: any) {
      console.error('[JobsPanel] Reject error:', err);
      toast({
        title: 'Error',
        description: err?.message || 'Failed to reject job',
        variant: 'destructive',
      });
    } finally {
      setRejectLoading(false);
    }
  };


  // Auth loading guard
  if (authLoading) {
    return (
      <div className="min-h-[400px] flex items-center justify-center">
        <RefreshCw className="h-8 w-8 text-emerald-400 animate-spin" />
      </div>
    );
  }

  // Loading state - shows spinner while fetching
  if (loading) {
    return (
      <div className="py-6 sm:py-8">

        <Panel>
          <div className="flex flex-col items-center justify-center py-12 space-y-4">
            <RefreshCw className="h-8 w-8 text-emerald-400 animate-spin" />
            <p className="text-emerald-300/70 text-sm">Loading jobs...</p>
          </div>
        </Panel>
      </div>
    );
  }

  // Error state - shows friendly message with retry button
  if (error) {
    return (
      <div className="py-6 sm:py-8">

        <Panel>
          <div className="flex flex-col items-center justify-center py-12 space-y-4">
            <div className="w-12 h-12 rounded-full bg-red-500/20 flex items-center justify-center">
              <AlertTriangle className="h-6 w-6 text-red-400" />
            </div>
            <div className="text-center space-y-2">
              <h3 className="text-lg font-semibold text-emerald-300">Unable to Load Jobs</h3>
              <p className="text-emerald-300/70 text-sm max-w-md">
                We couldn't load your jobs right now. This might be a temporary issue.
              </p>
            </div>
            <button
              onClick={() => loadJobs()}
              className="flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-medium transition-all"
            >
              <RefreshCw className="w-4 h-4" />
              Try Again
            </button>
            {/* Debug info for console - not shown to user */}
            {console.warn('[JobsPanel] Error displayed to user:', error)}
          </div>
        </Panel>
      </div>
    );
  }




  // ── SECTION BUCKETS ──

  // Filter available jobs by work area preferences
  // Available = open status AND not claimed by anyone (neither landscaper_id nor assigned_to)
  const allAvailableJobs = jobs.filter(j => isAvailableJob(j));

  // Apply work area filtering
  const { visibleJobs: workAreaVisibleJobs, hiddenJobs: workAreaHiddenJobs } = filterJobsByWorkArea(
    allAvailableJobs,
    workAreaPrefs
  );
  
  const workAreaHiddenCount = workAreaHiddenJobs.length;
  // Specialty filter: only jobs this vendor signed up for (unknown-service jobs stay visible, accept gate still applies)
  const availableJobs = workAreaVisibleJobs.filter(job => vendorCanDoJob(landscaperProfile || {}, job).canAccept || !tradeLabels(job).length);
  const specialtyHiddenCount = workAreaVisibleJobs.length - availableJobs.length;
  
  // Separate jobs into accessible and insurance-locked
  const accessibleAvailableJobs = availableJobs.filter(job => !jobRequiresInsurance(job) || hasInsurance);
  const lockedAvailableJobs = availableJobs.filter(job => jobRequiresInsurance(job) && !hasInsurance);
  const hasLockedJobs = lockedAvailableJobs.length > 0;

  // My Jobs: Scheduled (assigned/scheduled) and In Progress (active)
  const myScheduledJobs = jobs.filter(j => isAssignedToMe(j));
  const myActiveJobs = jobs.filter(j => isActiveJob(j) && j.assigned_to === user?.id);
  const myJobsCount = myScheduledJobs.length + myActiveJobs.length;

  // Completed Jobs: last 10 shown; badge counts real completed only.
  const completedRealCount = jobs.filter(j => isCompletedJob(j) && isRealJob(j) && j.assigned_to === user?.id).length;
  const myRealJobsCount = jobs.filter(j => isRealJob(j) && j.assigned_to === user?.id).length;
  const completedJobs = jobs
    .filter(j => isCompletedJob(j))
    .sort((a, b) => {
      const dateA = a.completed_at || a.updated_at || a.created_at || '';
      const dateB = b.completed_at || b.updated_at || b.created_at || '';
      return new Date(dateB).getTime() - new Date(dateA).getTime();
    })
    .slice(0, 10);

  return (
    <div className="py-4 sm:py-6 space-y-6">

      {/* ── PAGE HEADER ── */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">Jobs</h1>
          <p className="text-sm text-emerald-300/60 mt-1">
            {myRealJobsCount} my jobs &middot; {myActiveJobs.filter(isRealJob).length} active &middot; {myScheduledJobs.filter(isRealJob).length} scheduled &middot; {completedRealCount} completed (test jobs excluded)
          </p>
        </div>
        <button
          onClick={() => loadJobs()}
          disabled={loading}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-sm font-medium transition-all disabled:opacity-50"
          title="Refresh jobs"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>

      {/* ── NOTICES ── */}
      {workAreaHiddenCount > 0 && (
        <div className="flex items-center gap-3 p-4 bg-blue-500/10 border border-blue-500/30 rounded-xl">
          <EyeOff className="w-5 h-5 text-blue-400 flex-shrink-0" />
          <div className="text-sm text-blue-300">
            <span className="font-medium">{workAreaHiddenCount} job{workAreaHiddenCount !== 1 ? 's' : ''}</span> hidden based on your work area preferences.
            <a href="/landscaper-dashboard/profile" className="ml-2 underline hover:text-blue-200">
              Manage preferences
            </a>
          </div>
        </div>
      )}

      {specialtyHiddenCount > 0 && (
        <div className="flex items-center gap-3 p-4 bg-blue-500/10 border border-blue-500/30 rounded-xl">
          <EyeOff className="w-5 h-5 text-blue-400 flex-shrink-0" />
          <div className="text-sm text-blue-300">{specialtyHiddenCount} job{specialtyHiddenCount !== 1 ? 's' : ''} hidden outside your signed-up trades or insurance/license gates.</div>
        </div>
      )}
      {hasLockedJobs && (
        <InsuranceRequiredBanner 
          onUploadClick={() => {
            window.location.href = '/landscaper/profile?tab=documents';
          }}
        />
      )}


      {/* ════════════════════════════════════════════════════════════════
          SECTION 1: AVAILABLE JOBS
          ════════════════════════════════════════════════════════════════ */}
      <section className="bg-black/60 backdrop-blur border border-emerald-500/25 rounded-2xl ring-1 ring-emerald-500/20 shadow-[0_0_25px_-10px_rgba(52,211,153,0.25)] overflow-hidden">
        {/* Section Header */}
        <div className="px-5 py-4 sm:px-6 border-b border-emerald-500/15 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-3 h-3 bg-green-400 rounded-full animate-pulse" />
            <h2 className="text-lg font-bold text-white">Available Jobs</h2>
            <span className="px-2.5 py-1 rounded-full bg-green-500/20 text-green-300 text-xs font-semibold">
              {availableJobs.length}
            </span>
          </div>
        </div>

        <div className="p-4 sm:p-6">
          {availableJobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 space-y-3">
              <div className="w-14 h-14 rounded-full bg-emerald-500/10 flex items-center justify-center">
                <MapPin className="h-7 w-7 text-emerald-400/40" />
              </div>
              <h4 className="text-base font-medium text-emerald-300/80">No Available Jobs</h4>
              <p className="text-emerald-300/50 text-sm text-center max-w-xs">
                No jobs are available right now. Check back soon or expand your work areas.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {accessibleAvailableJobs.map((job) => (
                <AvailableJobCard 
                  key={job.id} 
                  job={job} 
                  onAccept={requestAcceptJob}
                  onDecline={handleDeclineJob}
                  isLoading={actionLoading === job.id}
                  requiresInsurance={jobRequiresInsurance(job)}
                  isLocked={false}
                />
              ))}
              {lockedAvailableJobs.map((job) => (
                <AvailableJobCard 
                  key={job.id} 
                  job={job} 
                  onAccept={requestAcceptJob}
                  onDecline={handleDeclineJob}
                  isLoading={actionLoading === job.id}
                  requiresInsurance={true}
                  isLocked={true}
                />
              ))}
            </div>
          )}
        </div>
      </section>


      {/* ════════════════════════════════════════════════════════════════
          SECTION 2: MY JOBS (Scheduled + In Progress)
          ════════════════════════════════════════════════════════════════ */}
      <section className="bg-black/60 backdrop-blur border border-emerald-500/25 rounded-2xl ring-1 ring-emerald-500/20 shadow-[0_0_25px_-10px_rgba(52,211,153,0.25)] overflow-hidden">
        {/* Section Header */}
        <div className="px-5 py-4 sm:px-6 border-b border-emerald-500/15 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-3 h-3 bg-blue-400 rounded-full" />
            <h2 className="text-lg font-bold text-white">My Jobs</h2>
            <span className="px-2.5 py-1 rounded-full bg-blue-500/20 text-blue-300 text-xs font-semibold">
              {myJobsCount}
            </span>
          </div>
        </div>

        <div className="p-4 sm:p-6 space-y-6">

          {/* ── IN PROGRESS sub-section ── */}
          {myActiveJobs.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 bg-yellow-400 rounded-full animate-pulse shadow-[0_0_6px_rgba(234,179,8,0.5)]" />
                <h3 className="text-sm font-semibold text-yellow-200 uppercase tracking-wider">In Progress</h3>
                <span className="px-2 py-0.5 rounded-full bg-yellow-500/20 text-yellow-300 text-xs font-medium">
                  {myActiveJobs.length}
                </span>
              </div>
              <div className="space-y-4">
                {myActiveJobs.map((job) => (
                  <JobCard 
                    key={job.id} 
                    job={job} 
                    onAccept={requestAcceptJob}
                    onComplete={requestCompleteJob}
                    onManualStart={requestStartJob}
                    onJobAutoStarted={handleJobAutoStarted}
                    onReject={handleOpenRejectModal}
                    isLoading={actionLoading === job.id}
                    isMyJob={true}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Divider between active and scheduled */}
          {myActiveJobs.length > 0 && myScheduledJobs.length > 0 && (
            <div className="border-t border-emerald-500/15" />
          )}

          {/* ── SCHEDULED sub-section ── */}
          {myScheduledJobs.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 bg-blue-400 rounded-full" />
                <h3 className="text-sm font-semibold text-blue-200 uppercase tracking-wider">Scheduled</h3>
                <span className="px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 text-xs font-medium">
                  {myScheduledJobs.length}
                </span>
              </div>
              <div className="space-y-4">
                {myScheduledJobs.map((job) => (
                  <JobCard 
                    key={job.id} 
                    job={job} 
                    onAccept={requestAcceptJob}
                    onComplete={requestCompleteJob}
                    onManualStart={requestStartJob}
                    onJobAutoStarted={handleJobAutoStarted}
                    onReject={handleOpenRejectModal}
                    isLoading={actionLoading === job.id}
                    isMyJob={true}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Empty state for My Jobs */}
          {myJobsCount === 0 && (
            <div className="flex flex-col items-center justify-center py-10 space-y-3">
              <div className="w-14 h-14 rounded-full bg-blue-500/10 flex items-center justify-center">
                <Calendar className="h-7 w-7 text-blue-400/40" />
              </div>
              <h4 className="text-base font-medium text-emerald-300/80">No Active or Scheduled Jobs</h4>
              <p className="text-emerald-300/50 text-sm text-center max-w-xs">
                Accept available jobs above to get started. Jobs you accept will appear here.
              </p>
            </div>
          )}


          {/* Empty state for My Jobs */}
          {myJobsCount === 0 && (
            <div className="flex flex-col items-center justify-center py-10 space-y-3">
              <div className="w-14 h-14 rounded-full bg-blue-500/10 flex items-center justify-center">
                <Calendar className="h-7 w-7 text-blue-400/40" />
              </div>
              <h4 className="text-base font-medium text-emerald-300/80">No Active or Scheduled Jobs</h4>
              <p className="text-emerald-300/50 text-sm text-center max-w-xs">
                Accept available jobs above to get started. Jobs you accept will appear here.
              </p>
            </div>
          )}
        </div>
      </section>


      {/* ════════════════════════════════════════════════════════════════
          SECTION 3: COMPLETED JOBS (Last 10)
          ════════════════════════════════════════════════════════════════ */}
      <section className="bg-black/60 backdrop-blur border border-emerald-500/25 rounded-2xl ring-1 ring-emerald-500/20 shadow-[0_0_25px_-10px_rgba(52,211,153,0.25)] overflow-hidden">
        {/* Section Header */}
        <div className="px-5 py-4 sm:px-6 border-b border-emerald-500/15 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-3 h-3 bg-emerald-400 rounded-full" />
            <h2 className="text-lg font-bold text-white">Completed</h2>
            <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-semibold">
              {completedRealCount}
            </span>
          </div>
        </div>

        <div className="p-4 sm:p-6">
          {completedJobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 space-y-3">
              <div className="w-14 h-14 rounded-full bg-emerald-500/10 flex items-center justify-center">
                <CheckCircle className="h-7 w-7 text-emerald-400/40" />
              </div>
              <h4 className="text-base font-medium text-emerald-300/80">No Completed Jobs Yet</h4>
              <p className="text-emerald-300/50 text-sm text-center max-w-xs">
                Complete jobs to build your history and earn payouts.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {completedJobs.map((job) => {
                const completionDate = job.completed_at || job.updated_at;
                const payoutAmt = typeof job.payout_amount === 'number' && job.payout_amount > 0 ? job.payout_amount : null;
                const isPendingReview = job.status === 'completed_pending_review';

                return (
                  <div
                    key={job.id}
                    className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 p-4 rounded-xl bg-black/40 border border-emerald-500/15 hover:border-emerald-500/30 transition-colors"
                  >
                    {/* Status indicator */}
                    <div className="flex-shrink-0">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                        isPendingReview 
                          ? 'bg-amber-500/15 border border-amber-500/30' 
                          : 'bg-emerald-500/15 border border-emerald-500/30'
                      }`}>
                        <CheckCircle className={`w-5 h-5 ${isPendingReview ? 'text-amber-400' : 'text-emerald-400'}`} />
                      </div>
                    </div>

                    {/* Job info */}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-semibold text-emerald-200 truncate">
                          {job.service_type || job.service_name || 'Service'}
                        </h4>
                        {isPendingReview && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 text-[11px] font-medium">
                            Pending Review
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-emerald-300/50">
                        <MapPin className="w-3 h-3 flex-shrink-0" />
                        <span className="truncate">{job.service_address || 'No address'}</span>
                      </div>
                      {completionDate && (
                        <div className="flex items-center gap-1.5 text-xs text-emerald-300/40">
                          <Calendar className="w-3 h-3 flex-shrink-0" />
                          <span>{new Date(completionDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                        </div>
                      )}
                    </div>

                    {/* Payout */}
                    <div className="flex-shrink-0 text-right sm:text-right">
                      {payoutAmt ? (
                        <div>
                          <p className="text-lg font-bold text-emerald-400">${payoutAmt.toFixed(2)}</p>
                          <p className="text-[11px] text-emerald-300/40">Payout</p>
                        </div>
                      ) : (
                        <div>
                          <p className="text-sm text-gray-500 italic">Pending</p>
                          <p className="text-[11px] text-emerald-300/40">Payout</p>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Show count indicator if there are more */}
              {jobs.filter(isCompletedJob).length > 10 && (
                <p className="text-center text-xs text-emerald-300/40 pt-2">
                  Showing last 10 of {jobs.filter(isCompletedJob).length} completed jobs
                </p>
              )}
            </div>
          )}
        </div>
      </section>


      <ConfirmActionDialog pending={pendingConfirm} onClose={() => setPendingConfirm(null)} />
      {/* ════════════════════════════════════════════════════════════════
          REJECT JOB MODAL
          ════════════════════════════════════════════════════════════════ */}
      {rejectModalJobId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => {
              if (!rejectLoading) {
                setRejectModalJobId(null);
                setRejectReason('');
                setRejectNotes('');
              }
            }}
          />

          {/* Modal Card */}
          <div className="relative w-full max-w-md bg-slate-900 border border-red-500/30 rounded-2xl shadow-2xl shadow-red-500/10 overflow-hidden">
            {/* Header */}
            <div className="px-6 py-4 border-b border-red-500/20 bg-red-500/5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-500/20 flex items-center justify-center">
                  <XCircle className="w-5 h-5 text-red-400" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-white">Reject Job</h3>
                  <p className="text-xs text-red-300/70">This job will be returned to the available queue</p>
                </div>
              </div>
            </div>

            {/* Body */}
            <div className="px-6 py-5 space-y-4">
              {/* Reason Select (required) */}
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1.5">
                  Reason <span className="text-red-400">*</span>
                </label>
                <select
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  disabled={rejectLoading}
                  className="w-full px-3 py-2.5 rounded-xl bg-black/40 border border-red-500/30 text-sm text-white focus:outline-none focus:border-red-500/60 focus:ring-1 focus:ring-red-500/30 disabled:opacity-50"
                >
                  <option value="">Select a reason...</option>
                  <option value="Schedule conflict">Schedule conflict</option>
                  <option value="Too far">Too far</option>
                  <option value="Job not suitable">Job not suitable</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              {/* Notes Textarea (optional) */}
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1.5">
                  Additional Notes <span className="text-gray-500 text-xs">(optional)</span>
                </label>
                <textarea
                  value={rejectNotes}
                  onChange={(e) => setRejectNotes(e.target.value)}
                  disabled={rejectLoading}
                  placeholder="Any additional context..."
                  rows={3}
                  className="w-full px-3 py-2.5 rounded-xl bg-black/40 border border-red-500/30 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-red-500/60 focus:ring-1 focus:ring-red-500/30 resize-none disabled:opacity-50"
                />
              </div>

              {/* Info notice */}
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-500/5 border border-blue-500/20">
                <Info className="w-4 h-4 text-blue-400 flex-shrink-0 mt-0.5" />
                <p className="text-xs text-blue-300/70">
                  The job will be unassigned from you and returned to the marketplace. No payment or payout changes will occur.
                </p>
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-slate-700/50 bg-black/20 flex gap-3">
              <button
                onClick={() => {
                  setRejectModalJobId(null);
                  setRejectReason('');
                  setRejectNotes('');
                }}
                disabled={rejectLoading}
                className="flex-1 px-4 py-2.5 rounded-xl border border-slate-600 text-slate-300 text-sm font-medium hover:bg-slate-800 transition-all disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmReject}
                disabled={rejectLoading || !rejectReason}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 text-sm font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {rejectLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <XCircle className="w-4 h-4" />
                )}
                {rejectLoading ? 'Rejecting...' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}




// Available Job Card Component with insurance gating
function AvailableJobCard({ job, onAccept, onDecline, isLoading, requiresInsurance, isLocked }: { 
  job: any; 
  onAccept: (id: string, amount?: number) => void;
  onDecline: (id: string) => void;
  isLoading: boolean;
  requiresInsurance: boolean;
  isLocked: boolean;
}) {
  return (
    <div className={`relative bg-gradient-to-r from-emerald-500/10 to-transparent border rounded-xl p-5 space-y-4 transition-all ${
      isLocked 
        ? 'border-amber-500/30 opacity-75' 
        : 'border-emerald-500/30'
    }`}>
      {/* Locked overlay */}
      {isLocked && <LockedJobOverlay />}

      <div className="flex flex-col sm:flex-row justify-between gap-4">
        <div className="flex-1 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2 py-1 rounded-lg bg-green-500/20 text-green-300 text-xs font-medium">
              Available
            </span>
            {requiresInsurance && (
              <InsuranceRequiredBadge variant="badge" />
            )}
            {tradeLabels(job).map(l => <span key={l} className="px-2 py-1 rounded-lg bg-emerald-500/20 text-emerald-200 text-xs font-medium">{l}</span>)}
            {isPriceLocked(job) && <span className="px-2 py-1 rounded-lg bg-amber-500/20 text-amber-200 text-xs font-medium">{priceLockReason(job)}</span>}
          </div>
          <h4 className="text-lg font-semibold text-emerald-300">{job?.service_type || job?.service_name || 'Service'}</h4>
          <div className="flex items-center gap-2 text-sm text-emerald-300/70">
            <MapPin className="w-4 h-4" />
            <span>{job?.service_address || 'No address provided'}</span>
          </div>

          <div className="flex flex-wrap gap-4 text-sm pt-2">
            {job?.preferred_date && (
              <div className="flex items-center gap-1 text-emerald-300/70">
                <Calendar className="w-4 h-4" />
                <span>{new Date(job.preferred_date).toLocaleDateString()}</span>
              </div>
            )}
            <div className="flex items-center gap-1 text-emerald-400 font-semibold">
              <DollarSign className="w-4 h-4" />
              {typeof job?.payout_amount === 'number' && job.payout_amount > 0 ? (
                <span>${job.payout_amount.toFixed(2)}</span>
              ) : (
                <span className="text-gray-500 italic font-normal">Earnings pending</span>
              )}
              <span className="text-emerald-300/40 text-xs ml-1 font-normal">Your Earnings</span>
            </div>
          </div>


        </div>
      </div>

      <ul className="text-sm text-emerald-300/70 list-disc pl-5 space-y-1">{tradeChecklist(job).map(step => <li key={step}>{step}</li>)}</ul>
      {/* Bid Suggestion - only show for accessible, unlocked-price jobs */}
      {!isLocked && !isPriceLocked(job) && (
        <BidSuggestionCard 
          jobId={job.id} 
          quoteRequestId={job.quote_request_id || job.id} 
          currentPrice={job.price} 
          onBidAccept={(amt: number) => onAccept(job.id, amt)} 
        />
      )}

      {/* Action Buttons */}
      <div className="flex gap-3 pt-2">
        {isLocked ? (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  disabled
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gray-700 text-gray-500 font-medium cursor-not-allowed"
                >
                  <Lock className="w-4 h-4" />
                  Insurance Required
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" className="bg-gray-900 border-amber-500/30 text-amber-200">
                <p className="flex items-center gap-2">
                  <Shield className="w-4 h-4" />
                  Verify your insurance to unlock this job
                </p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : (
          <>
            <button
              onClick={() => onAccept(job.id)}
              disabled={isLoading}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLoading ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle className="w-4 h-4" />
              )}
              Accept Job
            </button>
            <button
              onClick={() => onDecline(job.id)}
              disabled={isLoading}
              className="px-4 py-3 rounded-xl bg-gray-700 hover:bg-gray-600 text-gray-300 font-medium transition-all disabled:opacity-50"
            >
              <XCircle className="w-4 h-4" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}


// Job Card Component for assigned/active/completed jobs
// Enhanced with: scope visibility, price fix, photo guardrails, active banner

function JobCard({ job, onAccept, onComplete, onManualStart, onJobAutoStarted, onReject, isLoading, isMyJob }: { 
  job: any; 
  onAccept: (id: string, amount?: number) => void;
  onComplete: (id: string, method?: 'gps_verified' | 'manual_override') => void;
  onManualStart: (id: string) => void;
  onJobAutoStarted: () => void;
  onReject?: (jobId: string) => void;
  isLoading: boolean;
  isMyJob: boolean;
}) {

  const supabase = useSupabaseClient();
  const [landscaperId, setLandscaperId] = useState('');
  const [gpsUnavailable, setGpsUnavailable] = useState(false);
  const [isInsideGeofence, setIsInsideGeofence] = useState(false);
  const [scopeExpanded, setScopeExpanded] = useState(false);
  const [photoCounts, setPhotoCounts] = useState<{ before: number; after: number }>({ before: 0, after: 0 });
  const [photoCountsLoaded, setPhotoCountsLoaded] = useState(false);


  useEffect(() => {
    supabase.auth.getUser().then(({ data }: any) => { 
      if (data?.user?.id) setLandscaperId(data.user.id); 
    });
  }, [supabase]);

  // Fetch photo counts for active jobs (needed for completion guardrail)
  useEffect(() => {
    if (job?.status === 'active' && isMyJob && job?.id) {
      supabase
        .from('job_photos')
        .select('id, type')
        .eq('job_id', job.id)
        .then(({ data }) => {
          const photos = data || [];
          setPhotoCounts({
            before: photos.filter((p: any) => p.type === 'before').length,
            after: photos.filter((p: any) => p.type === 'after').length,
          });
          setPhotoCountsLoaded(true);
        })
        .catch(() => setPhotoCountsLoaded(true));
    }
  }, [job?.status, job?.id, isMyJob, supabase]);
  useEffect(() => {
  const refreshCounts = () => {
    if (job?.status === 'active' && isMyJob && job?.id) {
      supabase
        .from('job_photos')
        .select('id, type')
        .eq('job_id', job.id)
        .then(({ data }) => {
          const photos = data || [];
          setPhotoCounts({
            before: photos.filter((p: any) => p.type === 'before').length,
            after: photos.filter((p: any) => p.type === 'after').length,
          });
        });
    }
  };

  window.addEventListener('job-photos-updated', refreshCounts);

  return () => {
    window.removeEventListener('job-photos-updated', refreshCounts);
  };
}, [job?.id, job?.status, isMyJob, supabase]);

  // Check GPS availability on mount
  useEffect(() => {
    if (!navigator.geolocation) {
      setGpsUnavailable(true);
      return;
    }
    const timeoutId = setTimeout(() => setGpsUnavailable(true), 5000);
    navigator.geolocation.getCurrentPosition(
      () => { clearTimeout(timeoutId); setGpsUnavailable(false); },
      () => { clearTimeout(timeoutId); setGpsUnavailable(true); },
      { timeout: 5000, maximumAge: 60000 }
    );
    return () => clearTimeout(timeoutId);
  }, []);

  // Derive payout amount - what the landscaper earns (set by Stripe webhook)
  const payoutAmount = typeof job?.payout_amount === 'number' && job.payout_amount > 0 ? job.payout_amount : null;

  const isActive = job?.status === 'active';
  const canComplete = photoCounts.before > 0 && photoCounts.after > 0;
  const selectedServices: string[] = Array.isArray(job?.selected_services) ? job.selected_services : [];
  // NOTE: 'comments' and 'estimated_duration' do NOT exist on the jobs table (42703)
  const hasScope = selectedServices.length > 0;


  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'available':
        return <span className="px-2.5 py-1 rounded-lg bg-green-500/20 text-green-300 text-xs font-medium">Available</span>;
      case 'scheduled':
        return <span className="px-2.5 py-1 rounded-lg bg-cyan-500/20 text-cyan-300 text-xs font-medium">Scheduled</span>;
      case 'assigned':
        return <span className="px-2.5 py-1 rounded-lg bg-blue-500/20 text-blue-300 text-xs font-medium">Assigned</span>;
      case 'active':
        return <span className="px-2.5 py-1 rounded-lg bg-yellow-500/30 text-yellow-200 text-xs font-bold border border-yellow-500/40 animate-pulse">ACTIVE - In Progress</span>;
      case 'completed_pending_review':
        return <span className="px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-300 text-xs font-medium">Pending Review</span>;
      case 'completed':
        return <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 text-xs font-medium">Completed</span>;
      default:
        return <span className="px-2.5 py-1 rounded-lg bg-gray-500/20 text-gray-300 text-xs">{status}</span>;
    }
  };

  return (
    <div className={`border rounded-xl overflow-hidden transition-all ${
      isActive 
        ? 'bg-gradient-to-br from-yellow-500/5 via-black/40 to-yellow-500/5 border-yellow-500/40 ring-1 ring-yellow-500/20 shadow-[0_0_20px_-8px_rgba(234,179,8,0.3)]' 
        : 'bg-black/40 border-emerald-500/25'
    }`}>
      {/* ── ACTIVE JOB BANNER ── */}
      {isActive && isMyJob && (
        <div className="px-4 py-2.5 bg-gradient-to-r from-yellow-500/20 via-amber-500/15 to-yellow-500/20 border-b border-yellow-500/30 flex items-center gap-3">
          <div className="w-2.5 h-2.5 bg-yellow-400 rounded-full animate-pulse shadow-[0_0_8px_rgba(234,179,8,0.6)]" />
          <span className="text-sm font-bold text-yellow-200 tracking-wide">JOB IN PROGRESS</span>
          {job?.started_at && (
            <span className="text-xs text-yellow-300/60 ml-auto">
              Started {new Date(job.started_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </div>
      )}

      <div className="p-5 space-y-4">
        {/* Header Row: Status + Badges */}
        <div className="flex flex-col sm:flex-row justify-between gap-3">
          <div className="flex-1 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              {getStatusBadge(job?.status)}
              {isMyJob && <span className="px-2 py-1 rounded-lg bg-purple-500/20 text-purple-300 text-xs">My Job</span>}
              {gpsUnavailable && ['assigned', 'scheduled'].includes(job?.status) && isMyJob && (

                <span className="px-2 py-1 rounded-lg bg-orange-500/20 text-orange-300 text-xs flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  GPS Unavailable
                </span>
              )}
            </div>

            {/* Service Type */}
            <h4 className="text-lg font-semibold text-emerald-300">{job?.service_type || job?.service_name || 'Service'}</h4>
            
            {/* Address */}
            <div className="flex items-center gap-2 text-sm text-emerald-300/70">
              <MapPin className="w-4 h-4 flex-shrink-0" />
              <span>{job?.service_address || 'No address'}</span>
            </div>

            {/* Key Details Row: Date + Price */}
            <div className="flex flex-wrap gap-4 text-sm pt-1">
              {job?.preferred_date && (
                <div className="flex items-center gap-1.5 text-emerald-300/70">
                  <Calendar className="w-4 h-4" />
                  <span>{new Date(job.preferred_date).toLocaleDateString()}</span>
                </div>
              )}

              {/* ── PAYOUT AMOUNT DISPLAY ── */}
              {/* Landscapers see payout_amount (their earnings), not the client-facing price */}
              <div className="flex items-center gap-1.5">
                <DollarSign className="w-4 h-4 text-emerald-400" />
                {payoutAmount ? (
                  <span className="text-emerald-400 font-bold text-base">${payoutAmount.toFixed(2)}</span>
                ) : (
                  <span className="text-gray-500 italic text-sm">Earnings pending</span>
                )}
                <span className="text-emerald-300/40 text-xs ml-1">Your Earnings</span>
              </div>

            </div>

            {/* Client Email */}
            {job?.client_email && (
              <div className="flex items-center gap-2 text-sm text-gray-400">
                <User className="w-4 h-4" />
                <span>{job.client_email}</span>
              </div>
            )}
          </div>
        </div>

        {/* ── JOB SCOPE SECTION (Expandable) ── */}
        {hasScope && (
          <div className="border border-emerald-500/15 rounded-lg overflow-hidden">
            <button
              onClick={() => setScopeExpanded(!scopeExpanded)}
              className="w-full flex items-center justify-between px-4 py-2.5 bg-emerald-500/5 hover:bg-emerald-500/10 transition-colors"
            >
              <span className="text-xs font-medium text-emerald-300/80 flex items-center gap-2">
                <Info className="w-3.5 h-3.5" />
                Job Scope Details
                {selectedServices.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px]">{selectedServices.length} services</span>
                )}
              </span>
              {scopeExpanded ? <ChevronUp className="w-4 h-4 text-emerald-400/60" /> : <ChevronDown className="w-4 h-4 text-emerald-400/60" />}
            </button>
            {scopeExpanded && (
              <div className="px-4 py-3 space-y-3 bg-black/20">
                {/* Selected Services Breakdown */}
                {selectedServices.length > 0 && (
                  <div>
                    <p className="text-xs text-gray-500 mb-1.5">Selected Services</p>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedServices.map((svc, idx) => (
                        <span key={idx} className="px-2 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-300">
                          {svc}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {/* NOTE: 'comments' and 'estimated_duration' columns do NOT exist on the jobs table (42703).
                   Client notes live on quote_requests. Do not render them from jobs. */}

                {/* Customer Name */}
                {job?.customer_name && (
                  <div className="flex items-center gap-2">
                    <p className="text-xs text-gray-500">Client:</p>
                    <span className="text-sm text-emerald-300">{job.customer_name}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Geofence tracker for scheduled/assigned/active jobs */}
        {['assigned', 'scheduled', 'active'].includes(job?.status) && landscaperId && isMyJob && job?.id && !gpsUnavailable && (

          <GeofenceTracker 
            jobId={job.id} 
            landscaperId={landscaperId} 
            jobStatus={job.status}
            onJobStarted={onJobAutoStarted}
            onGeofenceStatusChange={setIsInsideGeofence}
          />
        )}

        {/* ── ARRIVAL-GATED START JOB BUTTON ──
            Shows for assigned AND scheduled (admin-assigned) jobs.
            
            Three modes:
            A) GPS unavailable → manual start allowed (no geofence gating)
            B) GPS available, outside geofence → button disabled + "Arrive at property" msg
            C) GPS available, inside geofence → button enabled + "Arrival verified" msg
        */}
        {['assigned', 'scheduled'].includes(job?.status) && isMyJob && (

          <div className="space-y-3">
            {/* ── MODE A: GPS unavailable — allow manual start ── */}
            {gpsUnavailable && (
              <>
                <div className="p-3 bg-orange-500/10 border border-orange-500/30 rounded-lg">
                  <div className="flex items-center gap-2 text-orange-300 text-sm">
                    <AlertTriangle className="w-4 h-4" />
                    <span>GPS unavailable. You can start the job manually.</span>
                  </div>
                </div>
                <button
                  onClick={() => onManualStart(job.id)}
                  disabled={isLoading}
                  className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-blue-500 hover:bg-blue-400 text-white font-medium transition-all disabled:opacity-50"
                >
                  {isLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                  Start Job (Manual)
                </button>
              </>
            )}

            {/* ── MODE B: GPS available, OUTSIDE geofence — button disabled ── */}
            {!gpsUnavailable && !isInsideGeofence && (
              <>
                <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                  <div className="flex items-center gap-2 text-amber-300 text-sm">
                    <MapPin className="w-4 h-4" />
                    <span>Arrive at property to start job</span>
                  </div>
                </div>
                <button
                  onClick={() => onManualStart(job.id)}
                  disabled={isLoading}
                  className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-blue-500 hover:bg-blue-400 text-white font-medium transition-all disabled:opacity-50"
                >
                  {isLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                  Start Job (Manual Override)
                </button>
                <p className="text-center text-xs text-emerald-300/50">
                  Or wait for GPS auto-start when you arrive onsite
                </p>
              </>
            )}

            {/* ── MODE C: GPS available, INSIDE geofence — button enabled ── */}
            {!gpsUnavailable && isInsideGeofence && (
              <>
                <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg">
                  <div className="flex items-center gap-2 text-emerald-300 text-sm">
                    <CheckCircle className="w-4 h-4" />
                    <span className="font-medium">Arrival verified</span>
                  </div>
                </div>
                <button
                  onClick={() => onManualStart(job.id)}
                  disabled={isLoading}
                  className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-blue-500 hover:bg-blue-400 text-white font-medium transition-all disabled:opacity-50"
                >
                  {isLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                  Start Job Now
                </button>
              </>
            )}

            {/* ── REJECT JOB BUTTON ── */}
            {/* Shows alongside Start Job for scheduled/assigned jobs only (NOT active/completed) */}
            {onReject && (
              <button
                onClick={() => onReject(job.id)}
                disabled={isLoading}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-red-300 font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <XCircle className="w-4 h-4" />
                Reject Job
              </button>
            )}
          </div>
        )}



        {/* Job Actions Panel - visible for scheduled (admin-assigned), assigned, active, flagged_review */}
        {['scheduled', 'assigned', 'active', 'flagged_review'].includes(job?.status) && isMyJob && (

          <><div className="text-sm text-emerald-300/70"><div className="flex flex-wrap gap-2 mb-2">{tradeLabels(job).map(l => <span key={l} className="px-2 py-1 rounded-lg bg-emerald-500/20 text-emerald-200 text-xs font-medium">{l}</span>)}</div><ul className="list-disc pl-5 space-y-1">{tradeChecklist(job).map(step => <li key={step}>{step}</li>)}</ul></div>
          <JobActionsPanel jobId={job.id} jobStatus={job.status} startedAt={job.started_at} job={job} /></>

        )}

        {/* ── MARK AS COMPLETE BUTTON with Photo Guardrails ── */}
        {job?.status === 'active' && isMyJob && (
          <div className="space-y-2">
            {/* Photo requirement message */}
            {photoCountsLoaded && !canComplete && (
              <div className="flex items-start gap-2 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                <Camera className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                <div className="text-xs text-amber-300">
                  <p className="font-medium">Photos required to complete this job</p>
                  <p className="text-amber-300/70 mt-1">
                    {photoCounts.before === 0 && photoCounts.after === 0
                      ? 'Upload at least 1 before photo and 1 after photo using the Job Actions panel above.'
                      : photoCounts.before === 0
                      ? 'Upload at least 1 before photo using the Job Actions panel above.'
                      : 'Upload at least 1 after photo using the Job Actions panel above.'}
                  </p>
                  <div className="flex gap-3 mt-2">
                    <span className={`text-xs ${photoCounts.before > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      Before: {photoCounts.before > 0 ? `${photoCounts.before} uploaded` : 'Missing'}
                    </span>
                    <span className={`text-xs ${photoCounts.after > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      After: {photoCounts.after > 0 ? `${photoCounts.after} uploaded` : 'Missing'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Completion button - disabled unless both photo types exist */}
            <button
              onClick={() => onComplete(job.id, 'manual_override')}
              disabled={isLoading || !canComplete}
              className={`w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-medium transition-all ${
                canComplete
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-black'
                  : 'bg-gray-700 text-gray-400 cursor-not-allowed'
              } disabled:opacity-60`}
            >
              {isLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
              {canComplete ? 'Mark as Complete' : 'Upload Photos to Complete'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}


// Predefined add-on types
const ADDON_TYPES = [
  { value: 'debris_removal', label: 'Debris Removal', priceRange: '$25-$75' },
  { value: 'extra_trimming', label: 'Extra Trimming/Edging', priceRange: '$15-$50' },
  { value: 'weed_treatment', label: 'Weed Treatment', priceRange: '$30-$80' },
  { value: 'fertilizer_application', label: 'Fertilizer Application', priceRange: '$40-$100' },
  { value: 'mulch_spreading', label: 'Mulch Spreading', priceRange: '$50-$150' },
  { value: 'leaf_cleanup', label: 'Leaf Cleanup', priceRange: '$35-$100' },
  { value: 'hedge_shaping', label: 'Hedge Shaping', priceRange: '$40-$120' },
  { value: 'pest_treatment', label: 'Pest Treatment', priceRange: '$45-$125' },
  { value: 'irrigation_check', label: 'Irrigation System Check', priceRange: '$25-$60' },
  { value: 'other', label: 'Other Service', priceRange: 'Varies' },
];

// Add-on type for state
interface JobAddOn {
  id: string;
  job_id: string;
  addon_type: string;
  description: string;
  estimated_price_min: number | null;
  estimated_price_max: number | null;
  photo_url: string | null;
  client_informed: boolean;
  status: string;
  created_at: string;
}

// Predefined reasons for "Unable to Complete Job"
const UNABLE_TO_COMPLETE_REASONS = [
  { value: 'no_access', label: 'No access / client unavailable', requiresPhoto: true },
  { value: 'weather_unsafe', label: 'Weather unsafe', requiresPhoto: false },
  { value: 'property_unsafe', label: 'Property unsafe', requiresPhoto: true },
  { value: 'scope_incorrect', label: 'Scope materially incorrect', requiresPhoto: true },
  { value: 'addon_not_approved', label: 'Add-on not approved', requiresPhoto: false },
  { value: 'equipment_failure', label: 'Equipment failure', requiresPhoto: false },
  { value: 'client_requested_stop', label: 'Client requested stop', requiresPhoto: false },
  { value: 'other', label: 'Other (requires explanation)', requiresPhoto: false },
];


// Helper function for color classes - defined at module level for better performance
const getColorClasses = (color: string, isActive: boolean) => {
  const colors: Record<string, { bg: string; border: string; text: string; icon: string }> = {
    blue: {
      bg: isActive ? 'bg-blue-500/10' : 'bg-black/30',
      border: isActive ? 'border-blue-500/40' : 'border-emerald-500/20',
      text: 'text-blue-300',
      icon: 'text-blue-400',
    },
    amber: {
      bg: isActive ? 'bg-amber-500/10' : 'bg-black/30',
      border: isActive ? 'border-amber-500/40' : 'border-emerald-500/20',
      text: 'text-amber-300',
      icon: 'text-amber-400',
    },
    purple: {
      bg: isActive ? 'bg-purple-500/10' : 'bg-black/30',
      border: isActive ? 'border-purple-500/40' : 'border-emerald-500/20',
      text: 'text-purple-300',
      icon: 'text-purple-400',
    },
    emerald: {
      bg: isActive ? 'bg-emerald-500/10' : 'bg-black/30',
      border: isActive ? 'border-emerald-500/40' : 'border-emerald-500/20',
      text: 'text-emerald-300',
      icon: 'text-emerald-400',
    },
    red: {
      bg: isActive ? 'bg-red-500/10' : 'bg-black/30',
      border: isActive ? 'border-red-500/40' : 'border-emerald-500/20',
      text: 'text-red-300',
      icon: 'text-red-400',
    },
  };
  return colors[color] || colors.emerald;
};


// Job Actions Panel - UI shell for job workflow features with integrated messaging, photos, and add-ons
function JobActionsPanel({ jobId, jobStatus, startedAt, job }: { jobId: string; jobStatus: string; startedAt?: string; job?: any }) {
  const ADDON_TYPES = addonsForJob(job || {});

  const supabase = useSupabaseClient();
  const { toast } = useToast();
  const { isMobile } = useMobile();
  
  const [isExpanded, setIsExpanded] = useState(true);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    messaging: false,
    beforePhotos: false,
    addOns: false,
    afterPhotos: false,
    unableToComplete: false,
  });
  const [messagingOpen, setMessagingOpen] = useState(false);
  const [messagingError, setMessagingError] = useState<string | null>(null);
  
  // Photo state
  const [existingPhotos, setExistingPhotos] = useState<JobPhoto[]>([]);
  const [loadingPhotos, setLoadingPhotos] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [uploadingType, setUploadingType] = useState<'before' | 'after' | null>(null);
  const [cameraMode, setCameraMode] = useState<'before' | 'after' | null>(null);

  // Add-on state
  const [existingAddOns, setExistingAddOns] = useState<JobAddOn[]>([]);
  const [loadingAddOns, setLoadingAddOns] = useState(false);
  const [addOnError, setAddOnError] = useState<string | null>(null);
  const [addOnTableExists, setAddOnTableExists] = useState(true);
  const [submittingAddOn, setSubmittingAddOn] = useState(false);
  
  // Add-on form state
  const [addOnForm, setAddOnForm] = useState({
    addon_type: '',
    description: '',
    estimated_price_min: '',
    estimated_price_max: '',
    client_informed: false,
  });
  const [addOnPhotoFile, setAddOnPhotoFile] = useState<File | null>(null);
  const [addOnPhotoPreview, setAddOnPhotoPreview] = useState<string | null>(null);
  const [addOnCameraOpen, setAddOnCameraOpen] = useState(false);

  // Unable to Complete state
  const [unableToCompleteForm, setUnableToCompleteForm] = useState({
    request_type: 'blocked',
    reason: '',
    explanation: '',
    reschedule_date: '',
    reschedule_date_2: '',
  });
  const [blockedPhotoFile, setBlockedPhotoFile] = useState<File | null>(null);
  const [blockedPhotoPreview, setBlockedPhotoPreview] = useState<string | null>(null);
  const [blockedCameraOpen, setBlockedCameraOpen] = useState(false);
  const [submittingBlocked, setSubmittingBlocked] = useState(false);
  // job_blocked_reviews feature disabled — table not present
  const blockedTableExists = false;



  // Fetch existing photos when panel expands
  useEffect(() => {
    if (isExpanded && jobId) {
      fetchExistingPhotos();
      fetchExistingAddOns();
      // job_blocked_reviews feature disabled — table not present
    }
  }, [isExpanded, jobId]);



  const fetchExistingPhotos = async () => {
    setLoadingPhotos(true);
    setPhotoError(null);
    try {
      const { data, error } = await supabase
        .from('job_photos')
        .select('id, job_id, file_url, type, uploaded_at, sort_order')
        .eq('job_id', jobId)
        .order('uploaded_at', { ascending: true });

      if (error) throw error;
      setExistingPhotos(data || []);
    } catch (err: any) {
      console.error('[JobActionsPanel] Error fetching photos:', err);
      setPhotoError('Unable to load photos');
    } finally {
      setLoadingPhotos(false);
    }
  };

  const fetchExistingAddOns = async () => {
    setLoadingAddOns(true);
    setAddOnError(null);
    try {
      const { data, error } = await supabase
        .from('job_addons')
        .select('id, job_id, addon_type, description, estimated_price_min, estimated_price_max, photo_url, client_informed, status, created_at')
        .eq('job_id', jobId)
        .order('created_at', { ascending: false });

      if (error) {
        // Check if table doesn't exist
        if (error.code === '42P01' || error.message?.includes('does not exist')) {
          console.warn('[JobActionsPanel] job_addons table does not exist');
          setAddOnTableExists(false);
          return;
        }
        throw error;
      }
      setExistingAddOns(data || []);
      setAddOnTableExists(true);
    } catch (err: any) {
      console.error('[JobActionsPanel] Error fetching add-ons:', err);
      setAddOnError('Unable to load add-ons');
    } finally {
      setLoadingAddOns(false);
    }
  };

  const beforePhotos = existingPhotos.filter(p => p.type === 'before');
  const afterPhotos = existingPhotos.filter(p => p.type === 'after');

  // ═══════════════════════════════════════════════════════════════════════
  // LIFECYCLE GATES — Strict enforcement of photo upload prerequisites
  // ═══════════════════════════════════════════════════════════════════════
  // BEFORE PHOTOS: Only allowed when status === 'active' AND started_at exists
  const canUploadBeforePhotos = jobStatus === 'active' && !!startedAt;
  // AFTER PHOTOS: Only allowed when status === 'active' AND at least 1 before photo exists
  const canUploadAfterPhotos = jobStatus === 'active' && !!startedAt && beforePhotos.length > 0;



  // Sanitize filename for Supabase Storage - remove special chars, spaces, unicode
  const sanitizeFileName = (name: string): string => {
    // Get extension
    const lastDot = name.lastIndexOf('.');
    const ext = lastDot > 0 ? name.slice(lastDot).toLowerCase() : '.jpg';
    const baseName = lastDot > 0 ? name.slice(0, lastDot) : name;
    
    // Sanitize: keep only alphanumeric, hyphens, underscores
    const sanitized = baseName
      .replace(/[^a-zA-Z0-9_-]/g, '_') // Replace special chars with underscore
      .replace(/_+/g, '_') // Collapse multiple underscores
      .slice(0, 50); // Limit length
    
    return `${sanitized || 'photo'}${ext}`;
  };

  // Get proper content type from file or extension
  const getContentType = (file: File): string => {
    // Use file's reported type if valid
    if (file.type && file.type.startsWith('image/')) {
      return file.type;
    }
    
    // Fallback based on extension
    const ext = file.name.toLowerCase().split('.').pop();
    const mimeTypes: Record<string, string> = {
      'jpg': 'image/jpeg',
      'jpeg': 'image/jpeg',
      'png': 'image/png',
      'webp': 'image/webp',
      'gif': 'image/gif',
      'heic': 'image/heic',
      'heif': 'image/heif',
    };
    
    return mimeTypes[ext || ''] || 'image/jpeg';
  };

  const handleFileSelect = async (type: 'before' | 'after', files: FileList | null) => {
    if (!files || files.length === 0) return;

    const maxPhotos = type === 'before' ? PHOTO_CONFIG.MAX_BEFORE_PHOTOS : PHOTO_CONFIG.MAX_AFTER_PHOTOS;
    const currentCount = type === 'before' ? beforePhotos.length : afterPhotos.length;
    
    if (currentCount >= maxPhotos) {
      toast({
        title: "Maximum photos reached",
        description: `You can only upload ${maxPhotos} ${type} photos`,
        variant: "destructive"
      });
      return;
    }

    const remainingSlots = maxPhotos - currentCount;
    const filesToUpload = Array.from(files).slice(0, remainingSlots);

    setUploadingType(type);

    for (const file of filesToUpload) {
      // Validate file
      if (file.size > PHOTO_CONFIG.MAX_FILE_SIZE_MB * 1024 * 1024) {
        toast({
          title: "File too large",
          description: `File must be under ${PHOTO_CONFIG.MAX_FILE_SIZE_MB}MB`,
          variant: "destructive"
        });
        continue;
      }

      if (!PHOTO_CONFIG.ALLOWED_TYPES.includes(file.type)) {
        toast({
          title: "Invalid file type",
          description: "Only JPG, PNG, and WebP files are allowed",
          variant: "destructive"
        });
        continue;
      }

      try {
        // Compress image
        const compressedFile = await compressImage(file);
        
        // Build safe upload path with sanitized filename
        const timestamp = Date.now();
        const safeFileName = sanitizeFileName(file.name);
        const contentType = getContentType(compressedFile);
        
        // Path format: {jobId}/{timestamp}_{type}_{sanitizedName}
        const path = `${jobId}/${timestamp}_${type}_${safeFileName}`;
        
        console.log('[JobActionsPanel] Uploading photo:', {
          path,
          contentType,
          originalName: file.name,
          sanitizedName: safeFileName,
          fileSize: compressedFile.size,
          jobId
        });
        
        const { data: uploadData, error: uploadError } = await supabase.storage
          .from('job-photos')
          .upload(path, compressedFile, { 
            upsert: false, 
            contentType: contentType,
            cacheControl: '3600'
          });

        if (uploadError) {
          console.error('[JobActionsPanel] Storage upload error:', {
            error: uploadError,
            path,
            contentType,
            bucket: 'job-photos'
          });
          throw uploadError;
        }

        console.log('[JobActionsPanel] Upload successful:', uploadData);

        // Get public URL
        const { data: urlData } = supabase.storage.from('job-photos').getPublicUrl(path);

        // Get authenticated user for uploaded_by field (required by RLS)
        const { data: { user: authUser } } = await supabase.auth.getUser();
        if (!authUser?.id) {
          throw new Error('Not authenticated - cannot save photo metadata');
        }

        // Insert into database with uploaded_by field to satisfy RLS policy
        const { error: insertError } = await supabase
          .from('job_photos')
          .insert({
            job_id: jobId,
            file_url: urlData.publicUrl,
            type: type,
            uploaded_at: new Date().toISOString(),
            sort_order: currentCount,
            uploaded_by: authUser.id  // Required by RLS policy: uploaded_by = auth.uid()
          });

        if (insertError) {
          console.error('[JobActionsPanel] Database insert error:', insertError);
          throw insertError;
        }

        toast({
          title: "Photo uploaded",
          description: `${type.charAt(0).toUpperCase() + type.slice(1)} photo uploaded successfully`,
        });

        // Refresh photos
        await fetchExistingPhotos();
        window.dispatchEvent(new Event('job-photos-updated'));
      } catch (err: any) {
        console.error('[JobActionsPanel] Photo upload error:', err);
        toast({
          title: "Upload failed",
          description: err.message || "Failed to upload photo",
          variant: "destructive"
        });
      }
    }

    setUploadingType(null);
  };


  const handleCameraCapture = async (file: File) => {
    if (!cameraMode) return;
    
    // Create a FileList-like object
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    await handleFileSelect(cameraMode, dataTransfer.files);
    setCameraMode(null);
  };

  const toggleSection = (section: string) => {
    setExpandedSections(prev => ({
      ...prev,
      [section]: !prev[section],
    }));
  };

  // Handle opening messaging dialog with error boundary
  const handleOpenMessaging = () => {
    try {
      setMessagingError(null);
      setMessagingOpen(true);
    } catch (err) {
      console.error('[JobActionsPanel] Error opening messaging:', err);
      setMessagingError('Unable to open messaging. Please try again.');
    }
  };

  // Handle closing messaging dialog
  const handleCloseMessaging = () => {
    setMessagingOpen(false);
  };

  // Add-on form handlers
  const handleAddOnPhotoSelect = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    
    if (file.size > PHOTO_CONFIG.MAX_FILE_SIZE_MB * 1024 * 1024) {
      toast({
        title: "File too large",
        description: `File must be under ${PHOTO_CONFIG.MAX_FILE_SIZE_MB}MB`,
        variant: "destructive"
      });
      return;
    }

    setAddOnPhotoFile(file);
    setAddOnPhotoPreview(URL.createObjectURL(file));
  };

  const handleAddOnCameraCapture = (file: File) => {
    setAddOnPhotoFile(file);
    setAddOnPhotoPreview(URL.createObjectURL(file));
    setAddOnCameraOpen(false);
  };

  const clearAddOnPhoto = () => {
    setAddOnPhotoFile(null);
    if (addOnPhotoPreview) {
      URL.revokeObjectURL(addOnPhotoPreview);
    }
    setAddOnPhotoPreview(null);
  };

  const resetAddOnForm = () => {
    setAddOnForm({
      addon_type: '',
      description: '',
      estimated_price_min: '',
      estimated_price_max: '',
      client_informed: false,
    });
    clearAddOnPhoto();
  };

  const handleSubmitAddOn = async () => {
    // Validation
    if (!addOnForm.addon_type) {
      toast({
        title: "Missing add-on type",
        description: "Please select an add-on type",
        variant: "destructive"
      });
      return;
    }

    if (!addOnForm.description.trim()) {
      toast({
        title: "Missing description",
        description: "Please provide a brief explanation",
        variant: "destructive"
      });
      return;
    }

    setSubmittingAddOn(true);

    try {
      // Get landscaper ID
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser?.id) {
        throw new Error('Not authenticated');
      }

      // Get landscaper profile ID
      const { data: landscaperData } = await supabase
        .from('landscapers')
        .select('id')
        .eq('user_id', authUser.id)
        .maybeSingle();

      if (!landscaperData?.id) {
        throw new Error('Landscaper profile not found');
      }

      let photoUrl: string | null = null;

      // Upload photo if provided
      if (addOnPhotoFile) {
        const compressedFile = await compressImage(addOnPhotoFile);
        const timestamp = Date.now();
        const path = `addons/${jobId}/${timestamp}_${addOnPhotoFile.name}`;
        
        const { error: uploadError } = await supabase.storage
          .from('job-photos')
          .upload(path, compressedFile, { upsert: false, contentType: addOnPhotoFile.type });

        if (uploadError) throw uploadError;

        const { data: urlData } = supabase.storage.from('job-photos').getPublicUrl(path);
        photoUrl = urlData.publicUrl;
      }

      // Parse price range
      const priceMin = addOnForm.estimated_price_min ? parseFloat(addOnForm.estimated_price_min) : null;
      const priceMax = addOnForm.estimated_price_max ? parseFloat(addOnForm.estimated_price_max) : null;

      // Insert add-on
      const { error: insertError } = await supabase
        .from('job_addons')
        .insert({
          job_id: jobId,
          landscaper_id: landscaperData.id,
          addon_type: addOnForm.addon_type,
          description: addOnForm.description.trim(),
          estimated_price_min: priceMin,
          estimated_price_max: priceMax,
          photo_url: photoUrl,
          client_informed: addOnForm.client_informed,
          status: 'pending',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        });

      if (insertError) throw insertError;

      toast({
        title: "Add-on submitted",
        description: "Your add-on request has been saved and is visible to the client and admin.",
      });

      // Reset form and refresh list
      resetAddOnForm();
      await fetchExistingAddOns();

    } catch (err: any) {
      console.error('[JobActionsPanel] Add-on submission error:', err);
      toast({
        title: "Submission failed",
        description: err.message || "Failed to submit add-on",
        variant: "destructive"
      });
    } finally {
      setSubmittingAddOn(false);
    }
  };

  const getAddOnTypeLabel = (value: string) => {
    const type = ADDON_TYPES.find(t => t.value === value);
    return type?.label || value;
  };

  const getAddOnStatusBadge = (status: string) => {
    switch (status) {
      case 'pending':
        return <span className="px-1.5 py-0.5 rounded text-[10px] bg-yellow-500/20 text-yellow-300">Pending</span>;
      case 'approved':
        return <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/20 text-emerald-300">Approved</span>;
      case 'declined':
        return <span className="px-1.5 py-0.5 rounded text-[10px] bg-red-500/20 text-red-300">Declined</span>;
      default:
        return <span className="px-1.5 py-0.5 rounded text-[10px] bg-gray-500/20 text-gray-300">{status}</span>;
    }
  };

  // Unable to Complete handlers
  const handleBlockedPhotoSelect = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    
    if (file.size > PHOTO_CONFIG.MAX_FILE_SIZE_MB * 1024 * 1024) {
      toast({
        title: "File too large",
        description: `File must be under ${PHOTO_CONFIG.MAX_FILE_SIZE_MB}MB`,
        variant: "destructive"
      });
      return;
    }

    setBlockedPhotoFile(file);
    setBlockedPhotoPreview(URL.createObjectURL(file));
  };

  const handleBlockedCameraCapture = (file: File) => {
    setBlockedPhotoFile(file);
    setBlockedPhotoPreview(URL.createObjectURL(file));
    setBlockedCameraOpen(false);
  };

  const clearBlockedPhoto = () => {
    setBlockedPhotoFile(null);
    if (blockedPhotoPreview) {
      URL.revokeObjectURL(blockedPhotoPreview);
    }
    setBlockedPhotoPreview(null);
  };

  const resetUnableToCompleteForm = () => {
    setUnableToCompleteForm({
      request_type: 'blocked',
      reason: '',
      explanation: '',
      reschedule_date: '',
      reschedule_date_2: '',
    });
    clearBlockedPhoto();
  };

  const selectedBlockedReason = UNABLE_TO_COMPLETE_REASONS.find(r => r.value === unableToCompleteForm.reason);
  const photoRequiredForReason = selectedBlockedReason?.requiresPhoto ?? false;

  const handleSubmitUnableToComplete = async () => {
    // Validation
    if (!unableToCompleteForm.reason) {
      toast({
        title: "Missing reason",
        description: "Please select a reason why you cannot complete this job",
        variant: "destructive"
      });
      return;
    }

    if (!unableToCompleteForm.explanation.trim()) {
      toast({
        title: "Missing explanation",
        description: "Please provide a detailed explanation",
        variant: "destructive"
      });
      return;
    }

    // Check if photo is required but not provided
    if (photoRequiredForReason && !blockedPhotoFile) {
      toast({
        title: "Photo required",
        description: "This reason requires photo documentation",
        variant: "destructive"
      });
      return;
    }

    setSubmittingBlocked(true);

    try {
      // Get landscaper ID
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser?.id) {
        throw new Error('Not authenticated');
      }

      // Get landscaper profile ID
      const { data: landscaperData } = await supabase
        .from('landscapers')
        .select('id')
        .eq('user_id', authUser.id)
        .maybeSingle();

      if (!landscaperData?.id) {
        throw new Error('Landscaper profile not found');
      }

      let photoUrl: string | null = null;

      // Upload photo if provided
      if (blockedPhotoFile) {
        const compressedFile = await compressImage(blockedPhotoFile);
        const timestamp = Date.now();
        const path = `blocked/${jobId}/${timestamp}_${blockedPhotoFile.name}`;
        
        const { error: uploadError } = await supabase.storage
          .from('job-photos')
          .upload(path, compressedFile, { upsert: false, contentType: blockedPhotoFile.type });

        if (uploadError) {
          console.error('[JobActionsPanel] Photo upload error:', uploadError);
          // Don't fail the whole submission if photo upload fails
          toast({
            title: "Photo upload failed",
            description: "Continuing without photo. You can add it later.",
            variant: "destructive"
          });
        } else {
          const { data: urlData } = supabase.storage.from('job-photos').getPublicUrl(path);
          photoUrl = urlData.publicUrl;
        }
      }

      // Persist exception via RPC: reason/photo/windows saved, job blocked,
      // payout frozen, admin alerted, neutral client options message sent.
      const proposedWindows = [unableToCompleteForm.reschedule_date, unableToCompleteForm.reschedule_date_2]
        .filter(Boolean).map((d) => ({ date: d }));
      const { error: rpcError } = await supabase.rpc('gsl_request_job_exception', {
        p_job_id: jobId,
        p_request_type: unableToCompleteForm.request_type,
        p_reason_code: unableToCompleteForm.reason,
        p_explanation: unableToCompleteForm.explanation.trim(),
        p_photo_url: photoUrl,
        p_proposed_windows: proposedWindows,
      });
      if (rpcError) throw new Error(rpcError.message || 'Exception request failed');

      toast({
        title: "Job paused for review",
        description: "An admin will review your request. Payment is paused, not canceled.",
      });

      // Reset form
      resetUnableToCompleteForm();

      // Trigger a page refresh to update job status
      window.location.reload();

    } catch (err: any) {
      console.error('[JobActionsPanel] Unable to complete submission error:', err);
      toast({
        title: "Submission failed",
        description: err.message || "Failed to submit. Please try again.",
        variant: "destructive"
      });
    } finally {
      setSubmittingBlocked(false);
    }
  };

  // Check if add-ons section should be visible (scheduled/assigned/active)
  const showAddOnsSection = ['scheduled', 'assigned', 'active'].includes(jobStatus);
  
  // Check if unable to complete section should be visible
  const showUnableToCompleteSection = ['scheduled', 'assigned', 'active'].includes(jobStatus);



  const sections = [
    {
      id: 'messaging',
      label: 'Messaging',
      icon: MessageSquare,
      placeholder: 'Client messaging coming next',
      color: 'blue',
      hasAction: true,
    },
    {
      id: 'beforePhotos',
      label: 'Before Photos',
      icon: Camera,
      placeholder: 'Before photo upload wiring next step',
      color: 'amber',
      hasAction: true,
    },
    {
      id: 'addOns',
      label: 'Add-Ons',
      icon: PlusCircle,
      placeholder: 'Service add-ons coming next',
      color: 'purple',
      hasAction: showAddOnsSection && addOnTableExists,
      hidden: !showAddOnsSection || !addOnTableExists,
    },
    {
      id: 'afterPhotos',
      label: 'After Photos',
      icon: ImageIcon,
      placeholder: 'After photo upload wiring next step',
      color: 'emerald',
      hasAction: true,
    },
    {
      id: 'unableToComplete',
      label: 'Unable to Complete Job',
      icon: Ban,
      placeholder: 'Report issues preventing job completion',
      color: 'red',
      hasAction: showUnableToCompleteSection,
      hidden: !showUnableToCompleteSection,
    },
  ].filter(s => !s.hidden);



  // Render photo section content
  const renderPhotoSection = (type: 'before' | 'after') => {
    const photos = type === 'before' ? beforePhotos : afterPhotos;
    const maxPhotos = type === 'before' ? PHOTO_CONFIG.MAX_BEFORE_PHOTOS : PHOTO_CONFIG.MAX_AFTER_PHOTOS;
    const canAddMore = photos.length < maxPhotos;
    const isUploading = uploadingType === type;
    const isBeforeType = type === 'before';

    return (
      <div className="space-y-3">
        {/* Photo count */}
        <div className="flex items-center justify-between text-xs">
          <span className={isBeforeType ? 'text-amber-300' : 'text-emerald-300'}>
            {photos.length} / {maxPhotos} photos
          </span>
          {isUploading && (
            <span className="flex items-center gap-1 text-emerald-300">
              <Loader2 className="w-3 h-3 animate-spin" />
              Uploading...
            </span>
          )}
        </div>

        {/* Loading state */}
        {loadingPhotos && (
          <div className="flex items-center justify-center py-4">
            <Loader2 className="w-5 h-5 text-emerald-400 animate-spin" />
          </div>
        )}

        {/* Error state */}
        {photoError && (
          <div className="p-2 rounded-lg bg-red-500/10 border border-red-500/30">
            <p className="text-xs text-red-300">{photoError}</p>
          </div>
        )}

        {/* Photo grid */}
        {!loadingPhotos && (
          <div className="grid grid-cols-3 gap-2">
            {/* Existing photos */}
            {photos.map((photo) => (
              <div key={photo.id} className="relative aspect-square rounded-lg overflow-hidden bg-gray-800">
                <img 
                  src={photo.file_url} 
                  alt={`${type} photo`} 
                  className="w-full h-full object-cover"
                />
                <div className="absolute top-1 right-1">
                  <span className={`px-1 py-0.5 rounded text-[10px] text-white font-medium ${isBeforeType ? 'bg-amber-500/80' : 'bg-emerald-500/80'}`}>
                    <Check className="w-2.5 h-2.5 inline" />
                  </span>
                </div>
              </div>
            ))}

            {/* Add photo button */}
            {canAddMore && !isUploading && (
              <label className={`aspect-square rounded-lg border-2 border-dashed transition-colors cursor-pointer flex flex-col items-center justify-center gap-1 ${
                isBeforeType 
                  ? 'border-amber-500/30 hover:border-amber-500/50' 
                  : 'border-emerald-500/30 hover:border-emerald-500/50'
              }`}>
                <Upload className={`w-5 h-5 ${isBeforeType ? 'text-amber-400/70' : 'text-emerald-400/70'}`} />
                <span className="text-[10px] text-gray-400">Add</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => handleFileSelect(type, e.target.files)}
                />
              </label>
            )}

            {/* Uploading placeholder */}
            {isUploading && (
              <div className={`aspect-square rounded-lg border-2 border-dashed flex items-center justify-center ${
                isBeforeType ? 'border-amber-500/30' : 'border-emerald-500/30'
              }`}>
                <Loader2 className={`w-5 h-5 animate-spin ${isBeforeType ? 'text-amber-400' : 'text-emerald-400'}`} />
              </div>
            )}
          </div>
        )}

        {/* Camera button for mobile */}
        {isMobile && canAddMore && !isUploading && (
          <button
            onClick={() => setCameraMode(type)}
            className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border transition-all text-sm ${
              isBeforeType 
                ? 'border-amber-500/30 text-amber-300 hover:bg-amber-500/10' 
                : 'border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/10'
            }`}
          >
            <Camera className="w-4 h-4" />
            Take {type} Photo
          </button>
        )}

        {/* Info text */}
        <p className="text-xs text-emerald-300/50 text-center">
          {type === 'before' 
            ? 'Document the job site before starting work'
            : 'Show the completed work to the client'}
        </p>
      </div>
    );
  };

  // Render add-ons section content
  const renderAddOnsSection = () => {
    const selectedType = ADDON_TYPES.find(t => t.value === addOnForm.addon_type);

    return (
      <div className="space-y-4">
        {/* Loading state */}
        {loadingAddOns && (
          <div className="flex items-center justify-center py-4">
            <Loader2 className="w-5 h-5 text-purple-400 animate-spin" />
          </div>
        )}

        {/* Error state */}
        {addOnError && (
          <div className="p-2 rounded-lg bg-red-500/10 border border-red-500/30">
            <p className="text-xs text-red-300">{addOnError}</p>
          </div>
        )}

        {/* Existing add-ons list */}
        {!loadingAddOns && existingAddOns.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs text-purple-300 font-medium">Submitted Add-Ons ({existingAddOns.length})</p>
            <div className="space-y-2 max-h-40 overflow-y-auto">
              {existingAddOns.map((addon) => (
                <div key={addon.id} className="p-2 rounded-lg bg-purple-500/5 border border-purple-500/20">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-medium text-purple-200">{getAddOnTypeLabel(addon.addon_type)}</span>
                        {getAddOnStatusBadge(addon.status)}
                        {addon.client_informed && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-blue-500/20 text-blue-300">Client Notified</span>
                        )}
                      </div>
                      <p className="text-xs text-gray-400 mt-1 line-clamp-2">{addon.description}</p>
                      {(addon.estimated_price_min || addon.estimated_price_max) && (
                        <p className="text-xs text-purple-300/70 mt-1">
                          Est: ${addon.estimated_price_min || '?'} - ${addon.estimated_price_max || '?'}
                        </p>
                      )}
                    </div>
                    {addon.photo_url && (
                      <div className="w-10 h-10 rounded overflow-hidden flex-shrink-0">
                        <img src={addon.photo_url} alt="Add-on" className="w-full h-full object-cover" />
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Add new add-on form */}
        {!loadingAddOns && (
          <div className="space-y-3 pt-2 border-t border-purple-500/20">
            <p className="text-xs text-purple-300 font-medium">Request New Add-On</p>
            
            {/* Add-on type dropdown */}
            <div>
              <label className="block text-xs text-gray-400 mb-1">Add-On Type *</label>
              <select
                value={addOnForm.addon_type}
                onChange={(e) => setAddOnForm(prev => ({ ...prev, addon_type: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg bg-black/40 border border-purple-500/30 text-sm text-white focus:outline-none focus:border-purple-500/60"
              >
                <option value="">Select type...</option>
                {ADDON_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label} ({type.priceRange})
                  </option>
                ))}
              </select>
            </div>

            {/* Description */}
            <div>
              <label className="block text-xs text-gray-400 mb-1">Explanation *</label>
              <textarea
                value={addOnForm.description}
                onChange={(e) => setAddOnForm(prev => ({ ...prev, description: e.target.value }))}
                placeholder="Briefly explain why this add-on is needed..."
                rows={2}
                className="w-full px-3 py-2 rounded-lg bg-black/40 border border-purple-500/30 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-purple-500/60 resize-none"
              />
            </div>

            {/* Price range (informational) */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-gray-400 mb-1">Est. Min ($)</label>
                <input
                  type="number"
                  value={addOnForm.estimated_price_min}
                  onChange={(e) => setAddOnForm(prev => ({ ...prev, estimated_price_min: e.target.value }))}
                  placeholder={selectedType?.priceRange.split('-')[0]?.replace('$', '') || '0'}
                  className="w-full px-3 py-2 rounded-lg bg-black/40 border border-purple-500/30 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-purple-500/60"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1">Est. Max ($)</label>
                <input
                  type="number"
                  value={addOnForm.estimated_price_max}
                  onChange={(e) => setAddOnForm(prev => ({ ...prev, estimated_price_max: e.target.value }))}
                  placeholder={selectedType?.priceRange.split('-')[1]?.replace('$', '') || '0'}
                  className="w-full px-3 py-2 rounded-lg bg-black/40 border border-purple-500/30 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-purple-500/60"
                />
              </div>
            </div>

            {/* Info about price */}
            <div className="flex items-start gap-2 p-2 rounded-lg bg-purple-500/5 border border-purple-500/20">
              <Info className="w-4 h-4 text-purple-400 flex-shrink-0 mt-0.5" />
              <p className="text-xs text-purple-300/70">
                Price estimates are informational only. Final pricing will be determined by admin review.
              </p>
            </div>

            {/* Optional photo */}
            <div>
              <label className="block text-xs text-gray-400 mb-1">Photo (optional)</label>
              {addOnPhotoPreview ? (
                <div className="relative w-20 h-20 rounded-lg overflow-hidden">
                  <img src={addOnPhotoPreview} alt="Add-on preview" className="w-full h-full object-cover" />
                  <button
                    onClick={clearAddOnPhoto}
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 flex items-center justify-center"
                  >
                    <X className="w-3 h-3 text-white" />
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <label className="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-dashed border-purple-500/30 cursor-pointer hover:border-purple-500/50 transition-colors">
                    <Upload className="w-4 h-4 text-purple-400/70" />
                    <span className="text-xs text-gray-400">Upload</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleAddOnPhotoSelect(e.target.files)}
                    />
                  </label>
                  {isMobile && (
                    <button
                      onClick={() => setAddOnCameraOpen(true)}
                      className="flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-purple-500/30 hover:bg-purple-500/10 transition-colors"
                    >
                      <Camera className="w-4 h-4 text-purple-400" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Client informed checkbox */}
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={addOnForm.client_informed}
                onChange={(e) => setAddOnForm(prev => ({ ...prev, client_informed: e.target.checked }))}
                className="w-4 h-4 rounded border-purple-500/30 bg-black/40 text-purple-500 focus:ring-purple-500/50"
              />
              <span className="text-xs text-gray-300">I have informed the client about this add-on</span>
            </label>

            {/* Submit button */}
            <button
              onClick={handleSubmitAddOn}
              disabled={submittingAddOn || !addOnForm.addon_type || !addOnForm.description.trim()}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/40 text-purple-200 font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submittingAddOn ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              Submit Add-On Request
            </button>
          </div>
        )}
      </div>
    );
  };

  // Render Unable to Complete section
  const renderUnableToCompleteSection = () => {
    return (
      <div className="space-y-4">
        {/* Warning banner */}
        <div className="flex items-start gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30">
          <AlertTriangle className="w-4 h-4 text-red-400 flex-shrink-0 mt-0.5" />
          <div className="text-xs text-red-300">
            <p className="font-medium">This will pause the job for admin review</p>
            <p className="text-red-300/70 mt-1">Payment will be paused (not canceled). The client will see "Job paused – under review".</p>
          </div>
        </div>

        <div>
          <label className="block text-xs text-gray-400 mb-1">Request type *</label>
          <select value={unableToCompleteForm.request_type}
            onChange={(e) => setUnableToCompleteForm(prev => ({ ...prev, request_type: e.target.value }))}
            className="w-full px-3 py-2 rounded-lg bg-black/40 border border-red-500/30 text-sm text-white">
            <option value="blocked">Blocked / unable to complete</option>
            <option value="reschedule">Request reschedule</option>
            <option value="cancel">Request cancel (admin decides)</option>
          </select>
          <p className="text-xs text-gray-500 mt-1">Admin decides first. Do not cancel directly with the client.</p>
        </div>
        {/* Reason dropdown */}
        <div>
          <label className="block text-xs text-gray-400 mb-1">Reason *</label>
          <select
            value={unableToCompleteForm.reason}
            onChange={(e) => setUnableToCompleteForm(prev => ({ ...prev, reason: e.target.value }))}
            className="w-full px-3 py-2 rounded-lg bg-black/40 border border-red-500/30 text-sm text-white focus:outline-none focus:border-red-500/60"
          >
            <option value="">Select reason...</option>
            {UNABLE_TO_COMPLETE_REASONS.map((reason) => (
              <option key={reason.value} value={reason.value}>
                {reason.label}
              </option>
            ))}
          </select>
        </div>

        {/* Photo requirement indicator */}
        {unableToCompleteForm.reason && (
          <div className={`flex items-center gap-2 text-xs ${photoRequiredForReason ? 'text-amber-300' : 'text-gray-400'}`}>
            <Camera className="w-3 h-3" />
            <span>
              {photoRequiredForReason 
                ? 'Photo documentation required for this reason' 
                : 'Photo documentation optional'}
            </span>
          </div>
        )}

        {/* Explanation */}
        <div>
          <label className="block text-xs text-gray-400 mb-1">Detailed Explanation *</label>
          <textarea
            value={unableToCompleteForm.explanation}
            onChange={(e) => setUnableToCompleteForm(prev => ({ ...prev, explanation: e.target.value }))}
            placeholder="Provide a detailed explanation of the issue..."
            rows={3}
            className="w-full px-3 py-2 rounded-lg bg-black/40 border border-red-500/30 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-red-500/60 resize-none"
          />
        </div>

        {/* Photo upload */}
        <div>
          <label className="block text-xs text-gray-400 mb-1">
            Photo Evidence {photoRequiredForReason ? '*' : '(optional)'}
          </label>
          {blockedPhotoPreview ? (
            <div className="relative w-24 h-24 rounded-lg overflow-hidden">
              <img src={blockedPhotoPreview} alt="Evidence preview" className="w-full h-full object-cover" />
              <button
                onClick={clearBlockedPhoto}
                className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 flex items-center justify-center"
              >
                <X className="w-3 h-3 text-white" />
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <label className="flex-1 flex items-center justify-center gap-2 px-3 py-3 rounded-lg border border-dashed border-red-500/30 cursor-pointer hover:border-red-500/50 transition-colors">
                <Upload className="w-4 h-4 text-red-400/70" />
                <span className="text-xs text-gray-400">Upload Photo</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handleBlockedPhotoSelect(e.target.files)}
                />
              </label>
              {isMobile && (
                <button
                  onClick={() => setBlockedCameraOpen(true)}
                  className="flex items-center justify-center gap-2 px-4 py-3 rounded-lg border border-red-500/30 hover:bg-red-500/10 transition-colors"
                >
                  <Camera className="w-4 h-4 text-red-400" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Optional reschedule request */}
        <div>
          <label className="block text-xs text-gray-400 mb-1">Request Reschedule Date (optional)</label>
          <input
            type="date"
            value={unableToCompleteForm.reschedule_date}
            onChange={(e) => setUnableToCompleteForm(prev => ({ ...prev, reschedule_date: e.target.value }))}
            min={new Date().toISOString().split('T')[0]}
            className="w-full px-3 py-2 rounded-lg bg-black/40 border border-red-500/30 text-sm text-white focus:outline-none focus:border-red-500/60"
          />
          <input type="date" value={unableToCompleteForm.reschedule_date_2}
            onChange={(e) => setUnableToCompleteForm(prev => ({ ...prev, reschedule_date_2: e.target.value }))}
            min={new Date().toISOString().split('T')[0]}
            className="w-full mt-2 px-3 py-2 rounded-lg bg-black/40 border border-red-500/30 text-sm text-white" />
          <p className="text-xs text-gray-500 mt-1">Propose up to two windows. Non-binding, admin will confirm.</p>
        </div>

        {/* Info box */}
        <div className="flex items-start gap-2 p-2 rounded-lg bg-blue-500/5 border border-blue-500/20">
          <Info className="w-4 h-4 text-blue-400 flex-shrink-0 mt-0.5" />
          <p className="text-xs text-blue-300/70">
            Messaging will remain enabled. The admin will review and may convert this to a remediation, approve reschedule, or reassign the job.
          </p>
        </div>

        {/* Submit button */}
        <button
          onClick={handleSubmitUnableToComplete}
          disabled={submittingBlocked || !unableToCompleteForm.reason || !unableToCompleteForm.explanation.trim() || (photoRequiredForReason && !blockedPhotoFile)}
          className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submittingBlocked ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Ban className="w-4 h-4" />
          )}
          Submit for Admin Review
        </button>
      </div>
    );
  };


  return (
    <>
      <div className="mt-4 border border-emerald-500/30 rounded-xl overflow-hidden">
        {/* Panel Header */}
        <button
          onClick={() => setIsExpanded(!isExpanded)}
          className="w-full flex items-center justify-between p-4 bg-emerald-500/5 hover:bg-emerald-500/10 transition-colors"
        >
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/20 flex items-center justify-center">
              <Play className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-left">
              <h4 className="text-sm font-semibold text-emerald-300">Job Actions</h4>
              <p className="text-xs text-emerald-300/60">
                {['assigned', 'scheduled'].includes(jobStatus) ? 'Prepare for job' : 
                 jobStatus === 'active' ? 'Job in progress' : 
                 'Review required'}
              </p>


            </div>
          </div>
          {isExpanded ? (
            <ChevronUp className="w-5 h-5 text-emerald-400" />
          ) : (
            <ChevronDown className="w-5 h-5 text-emerald-400" />
          )}
        </button>

        {/* Panel Content */}
        {isExpanded && (
          <div className="p-4 space-y-3 bg-black/20">
            {sections.map((section) => {
              const Icon = section.icon;
              const isActive = expandedSections[section.id];
              const colorClasses = getColorClasses(section.color, isActive);

              return (
                <div
                  key={section.id}
                  className={`rounded-lg border transition-all ${colorClasses.bg} ${colorClasses.border}`}
                >
                  <button
                    onClick={() => toggleSection(section.id)}
                    className="w-full flex items-center justify-between p-3"
                  >
                    <div className="flex items-center gap-3">
                      <Icon className={`w-5 h-5 ${colorClasses.icon}`} />
                      <span className={`text-sm font-medium ${colorClasses.text}`}>
                        {section.label}
                      </span>
                      {section.hasAction && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/20 text-emerald-300 font-medium">
                          Active
                        </span>
                      )}
                      {/* Photo count badges */}
                      {section.id === 'beforePhotos' && beforePhotos.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/20 text-amber-300">
                          {beforePhotos.length}
                        </span>
                      )}
                      {section.id === 'afterPhotos' && afterPhotos.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/20 text-emerald-300">
                          {afterPhotos.length}
                        </span>
                      )}
                      {/* Add-on count badge */}
                      {section.id === 'addOns' && existingAddOns.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-purple-500/20 text-purple-300">
                          {existingAddOns.length}
                        </span>
                      )}
                    </div>
                    {isActive ? (
                      <ChevronUp className="w-4 h-4 text-emerald-400/60" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-emerald-400/60" />
                    )}
                  </button>

                  {isActive && (
                    <div className="px-3 pb-3">
                      {/* Messaging Section */}
                      {section.id === 'messaging' && (
                        <div className="space-y-3">
                          {messagingError && (
                            <div className="p-2 rounded-lg bg-red-500/10 border border-red-500/30">
                              <p className="text-xs text-red-300">{messagingError}</p>
                            </div>
                          )}
                          <button
                            onClick={handleOpenMessaging}
                            className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-blue-500/20 hover:bg-blue-500/30 border border-blue-500/40 text-blue-200 font-medium transition-all"
                          >
                            <MessageSquare className="w-4 h-4" />
                            Open Client Messaging
                          </button>
                          <p className="text-xs text-emerald-300/50 text-center">
                            Send structured messages to the client about this job
                          </p>
                        </div>
                      )}

                      {/* Before Photos Section — LIFECYCLE GATE: requires active + started_at */}
                      {section.id === 'beforePhotos' && (
                        canUploadBeforePhotos ? renderPhotoSection('before') : (
                          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-gray-800/50 border border-gray-700/50">
                            <Lock className="w-4 h-4 text-gray-500 flex-shrink-0 mt-0.5" />
                            <div className="text-xs text-gray-400">
                              <p className="font-medium text-gray-300">Start the job first</p>
                              <p className="mt-1 text-gray-500">Before photos can only be uploaded after the job has been started. Use the Start Job button above.</p>
                            </div>
                          </div>
                        )
                      )}

                      {/* Add-Ons Section */}
                      {section.id === 'addOns' && renderAddOnsSection()}

                      {/* After Photos Section — LIFECYCLE GATE: requires active + started_at + before photos */}
                      {section.id === 'afterPhotos' && (
                        canUploadAfterPhotos ? renderPhotoSection('after') : (
                          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-gray-800/50 border border-gray-700/50">
                            <Lock className="w-4 h-4 text-gray-500 flex-shrink-0 mt-0.5" />
                            <div className="text-xs text-gray-400">
                              <p className="font-medium text-gray-300">
                                {jobStatus !== 'active' || !startedAt
                                  ? 'Start the job first'
                                  : 'Upload before photos first'}
                              </p>
                              <p className="mt-1 text-gray-500">
                                {jobStatus !== 'active' || !startedAt
                                  ? 'After photos require the job to be started first.'
                                  : `Upload at least 1 before photo before you can add after photos. Currently: ${beforePhotos.length} before photo${beforePhotos.length !== 1 ? 's' : ''}.`}
                              </p>
                            </div>
                          </div>
                        )
                      )}


                      {/* Unable to Complete Section */}
                      {section.id === 'unableToComplete' && renderUnableToCompleteSection()}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Structured Job Messaging Dialog */}
      <StructuredJobMessaging
        jobId={jobId}
        jobStatus={jobStatus}
        isOpen={messagingOpen}
        onClose={handleCloseMessaging}
        jobTitle={`Job ${jobId.slice(0, 8)}...`}
      />

      {/* Camera Capture Modal for Photos */}
      {cameraMode && (
        <CameraCapture
          isOpen={!!cameraMode}
          onClose={() => setCameraMode(null)}
          onCapture={handleCameraCapture}
          title={`Take ${cameraMode} Photo`}
          includeGPS={true}
        />
      )}

      {/* Camera Capture Modal for Add-On Photo */}
      {addOnCameraOpen && (
        <CameraCapture
          isOpen={addOnCameraOpen}
          onClose={() => setAddOnCameraOpen(false)}
          onCapture={handleAddOnCameraCapture}
          title="Take Add-On Photo"
          includeGPS={true}
        />
      )}

      {/* Camera Capture Modal for Blocked Job Photo */}
      {blockedCameraOpen && (
        <CameraCapture
          isOpen={blockedCameraOpen}
          onClose={() => setBlockedCameraOpen(false)}
          onCapture={handleBlockedCameraCapture}
          title="Take Evidence Photo"
          includeGPS={true}
        />
      )}
    </>
  );
}

