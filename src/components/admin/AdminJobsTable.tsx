import React, { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Briefcase,
  CheckCircle,
  Clock,
  AlertCircle,
  AlertTriangle,
  Settings2,
  ChevronDown,
  Eye,
  User,
  Ban,
} from 'lucide-react';
import {
  type AdminBucket,
  ADMIN_BUCKET_CONFIG,
} from '@/lib/jobLifecycleContract';
import { LandscaperAssignmentDropdown } from '@/components/admin/LandscaperAssignmentDropdown';

/* ----------------------------------------
   Types
---------------------------------------- */

interface Job {

  id: string;
  service_type: string;
  service_name?: string;
  lifecycle: AdminBucket;
  status: string;
  payment_status?: string | null;
  is_test_data?: boolean | null;
  test_payment_override_at?: string | null;
  assigned_to?: string | null;
  landscaper_id?: string | null;
  landscaper_email?: string | null;
  client_email?: string | null;
  price?: number | null;
  created_at: string;
}


interface ColumnConfig {
  id: string;
  label: string;
  visible: boolean;
  minWidth?: string;
}

interface AdminJobsTableProps {
  jobs: Job[];
  onJobClick?: (job: Job) => void;
  onJobUpdated?: () => void;
}


/* ----------------------------------------
   Lifecycle Badge
---------------------------------------- */

const BUCKET_ICON_MAP: Record<AdminBucket, React.ElementType> = {
  needs_pricing: Clock,
  ready_to_release: Eye,
  active: User,
  pending_review: AlertTriangle,
  completed: CheckCircle,
  exceptions: AlertCircle,
  unclassified: AlertCircle,
};

const getLifecycleBadge = (lifecycle: AdminBucket) => {
  const config = ADMIN_BUCKET_CONFIG[lifecycle];
  const Icon = BUCKET_ICON_MAP[lifecycle] ?? AlertCircle;

  if (!config) {
    return (
      <Badge className="bg-gray-500/20 text-gray-400 border-gray-500/50 whitespace-nowrap">
        Unclassified
      </Badge>
    );
  }

  return (
    <Badge className={`${config.bgColor} ${config.color} whitespace-nowrap`}>
      <Icon className="w-3 h-3 mr-1" />
      {config.label}
    </Badge>
  );
};

/* ----------------------------------------
   Helpers
---------------------------------------- */

const formatDate = (dateString?: string) => {
  if (!dateString) return '-';
  return new Date(dateString).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
};

const truncate = (text?: string | null, maxLength = 20) => {
  if (!text) return '-';
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
};

/* ----------------------------------------
   Component
---------------------------------------- */

const REVIEW_STATUSES = ['completed_pending_review', 'pending_review'];
const NON_CANCELLABLE_STATUSES = ['completed', 'cancelled', ...REVIEW_STATUSES];

export function AdminJobsTable({ jobs, onJobClick, onJobUpdated }: AdminJobsTableProps) {
  const { toast } = useToast();
  const [cancelTarget, setCancelTarget] = useState<Job | null>(null);
  const [cancelling, setCancelling] = useState(false);

  // Job cancel/close: persist status='cancelled' on the jobs row (the record
  // is never deleted). Only offered for jobs that are not completed,
  // already cancelled, or sitting in the completion-review flow.
  const handleConfirmCancelJob = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      const { error: cancelError } = await supabase
        .from('jobs')
        .update({ status: 'cancelled' })
        .eq('id', cancelTarget.id);
      if (cancelError) throw cancelError;
      toast({
        title: 'Job Cancelled',
        description: 'The job has been cancelled. The record was kept for history.',
      });
      setCancelTarget(null);
      onJobUpdated?.();
    } catch (e: any) {
      console.error('[AdminJobsTable] Job cancel failed:', e);
      toast({
        title: 'Cancel Failed',
        description: e?.message || 'Could not cancel the job. It has not been changed.',
        variant: 'destructive',
      });
    } finally {
      setCancelling(false);
    }
  };

  const [columns, setColumns] = useState<ColumnConfig[]>([
    { id: 'service', label: 'Service', visible: true, minWidth: '180px' },
    { id: 'lifecycle', label: 'Lifecycle', visible: true, minWidth: '140px' },
    { id: 'client', label: 'Client', visible: true, minWidth: '160px' },
    { id: 'landscaper', label: 'Landscaper', visible: true, minWidth: '160px' },
    { id: 'price', label: 'Price', visible: true, minWidth: '100px' },
    { id: 'created', label: 'Created', visible: true, minWidth: '120px' },
  ]);

  const [showColumnMenu, setShowColumnMenu] = useState(false);

  const toggleColumn = (columnId: string) => {
    setColumns(prev =>
      prev.map(col =>
        col.id === columnId ? { ...col, visible: !col.visible } : col
      )
    );
  };

  const visibleColumns = columns.filter(c => c.visible);

  if (jobs.length === 0) {
    return (
      <div className="text-center py-12">
        <Briefcase className="w-12 h-12 text-gray-600 mx-auto mb-3" />
        <p className="text-gray-400">No jobs found</p>
      </div>
    );
  }

  return (
    <div className="space-y-3 w-full min-w-0">
      {/* Column Toggle */}
      <div className="flex justify-end relative">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setShowColumnMenu(!showColumnMenu)}
          className="text-emerald-300/70 hover:text-emerald-300 hover:bg-emerald-500/10"
        >
          <Settings2 className="w-4 h-4 mr-1 sm:mr-2" />
          <span className="hidden sm:inline">Columns</span>
          <ChevronDown
            className={`w-4 h-4 ml-1 transition-transform ${
              showColumnMenu ? 'rotate-180' : ''
            }`}
          />
        </Button>

        {showColumnMenu && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setShowColumnMenu(false)}
            />
            <div className="absolute top-full right-0 mt-1 bg-[#0B0F14] backdrop-blur border border-emerald-500/20 rounded-lg z-50 py-2 min-w-[160px] shadow-xl max-h-64 overflow-y-auto">

              {columns.map(col => (
                <button
                  key={col.id}
                  onClick={() => toggleColumn(col.id)}
                  className="w-full text-left px-3 py-2 text-sm flex items-center gap-2 hover:bg-emerald-500/10"
                >
                  <span
                    className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 ${
                      col.visible
                        ? 'bg-emerald-500 border-emerald-500'
                        : 'border-emerald-500/50'
                    }`}
                  >
                    {col.visible && (
                      <CheckCircle className="w-3 h-3 text-black" />
                    )}
                  </span>
                  <span
                    className={
                      col.visible ? 'text-emerald-300' : 'text-emerald-300/50'
                    }
                  >
                    {col.label}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Mobile Card View — visible below lg breakpoint */}
      <div className="lg:hidden space-y-2">
        {jobs.map(job => {
          const isReview = REVIEW_STATUSES.includes(job.status);
          const canCancel = !NON_CANCELLABLE_STATUSES.includes(job.status);
          return (
          <div
            key={job.id}
            onClick={isReview ? () => onJobClick?.(job) : undefined}
            role={isReview ? 'button' : undefined}
            className={`w-full text-left p-3 rounded-lg border border-emerald-500/15 bg-black/40 transition-colors min-w-0 ${isReview ? 'hover:bg-emerald-500/5 hover:border-emerald-500/30 cursor-pointer' : ''}`}
          >
            <div className="flex items-start justify-between gap-2 mb-2">
              <span className="font-medium text-white text-sm truncate flex-1 min-w-0">
                {job.service_type || job.service_name || 'Service'}
              </span>
              {getLifecycleBadge(job.lifecycle)}
            </div>
            <div className="space-y-1">
              {job.client_email && (
                <p className="text-xs text-gray-400 truncate">
                  Client: {job.client_email}
                </p>
              )}
              {(job.landscaper_email || job.landscaper_id) && (
                <p className="text-xs text-blue-300/70 truncate">
                  <User className="w-3 h-3 inline mr-1" />
                  {job.landscaper_email
                    ? truncate(job.landscaper_email, 28)
                    : job.landscaper_id
                      ? truncate(job.landscaper_id, 12)
                      : 'Unassigned'}
                </p>
              )}
              <div className="flex items-center justify-between pt-1">
                <span className="text-xs text-gray-500">
                  {formatDate(job.created_at)}
                </span>
                {job.price ? (
                  <span className="text-xs text-emerald-400 font-medium">${job.price}</span>
                ) : (
                  <span className="text-xs text-gray-600">No price</span>
                )}
              </div>
              {canCancel && (
                <div className="pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={(e) => { e.stopPropagation(); setCancelTarget(job); }}
                    className="h-11 px-3 text-xs border-red-500/40 text-red-300 hover:bg-red-500/10"
                  >
                    <Ban className="w-3.5 h-3.5 mr-1.5" />
                    Cancel Job
                  </Button>
                </div>
              )}
            </div>
          </div>
          );
        })}
      </div>

      {/* Desktop Table — visible at lg and above */}
      <div className="hidden lg:block overflow-visible rounded-xl border border-emerald-500/20">

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-black/80 border-b border-emerald-500/20">
                {visibleColumns.map(col => (
                  <th
                    key={col.id}
                    className="text-left py-3 px-4 text-sm font-medium text-gray-400"
                    style={{ minWidth: col.minWidth }}
                  >
                    {col.label}
                  </th>
                ))}
                <th className="text-left py-3 px-4 text-sm font-medium text-gray-400" style={{ minWidth: '130px' }}>
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {jobs.map(job => {
                const isReview = REVIEW_STATUSES.includes(job.status);
                const canCancel = !NON_CANCELLABLE_STATUSES.includes(job.status);
                return (
                <tr
                  key={job.id}
                  onClick={isReview ? () => onJobClick?.(job) : undefined}
                  className={`border-b border-emerald-500/10 transition-colors ${isReview ? 'hover:bg-emerald-500/5 cursor-pointer' : ''}`}
                >
                  {visibleColumns.some(c => c.id === 'service') && (
                    <td className="py-3 px-4 text-white">
                      {job.service_type || job.service_name || 'Service'}
                    </td>
                  )}

                  {visibleColumns.some(c => c.id === 'lifecycle') && (
                    <td className="py-3 px-4">
                      {getLifecycleBadge(job.lifecycle)}
                    </td>
                  )}

                  {visibleColumns.some(c => c.id === 'client') && (
                    <td className="py-3 px-4 text-gray-300">
                      {truncate(job.client_email, 22)}
                    </td>
                  )}
                  {visibleColumns.some(c => c.id === 'landscaper') && (
                    <td className="py-3 px-4" onClick={['priced', 'available', 'scheduled'].includes(job.status) ? (e) => e.stopPropagation() : undefined}>
                      {['priced', 'available', 'scheduled'].includes(job.status) ? (
                        <LandscaperAssignmentDropdown
                          jobId={job.id}
                          jobStatus={job.status}
                          paymentStatus={job.payment_status}
                          testPaymentOverride={job.is_test_data === true && !!job.test_payment_override_at}
                          currentLandscaperId={job.landscaper_id}
                          onAssigned={onJobUpdated}
                          compact
                        />
                      ) : (
                        <span className="text-blue-300">
                          {job.landscaper_email
                            ? truncate(job.landscaper_email, 22)
                            : job.landscaper_id
                              ? truncate(job.landscaper_id, 12)
                              : 'Unassigned'}
                        </span>
                      )}
                    </td>
                  )}


                  {visibleColumns.some(c => c.id === 'price') && (
                    <td className="py-3 px-4 text-emerald-400 font-medium">
                      {job.price ? `$${job.price}` : '-'}
                    </td>
                  )}

                  {visibleColumns.some(c => c.id === 'created') && (
                    <td className="py-3 px-4 text-gray-400">
                      {formatDate(job.created_at)}
                    </td>
                  )}

                  <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                    {canCancel ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setCancelTarget(job)}
                        className="h-9 px-3 text-xs border-red-500/40 text-red-300 hover:bg-red-500/10 whitespace-nowrap"
                      >
                        <Ban className="w-3.5 h-3.5 mr-1.5" />
                        Cancel Job
                      </Button>
                    ) : (
                      <span className="text-xs text-gray-600">—</span>
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Cancel-job confirmation */}
      <AlertDialog open={!!cancelTarget} onOpenChange={(open) => { if (!open) setCancelTarget(null); }}>
        <AlertDialogContent className="bg-[#0B0F14] border-red-500/30 text-white max-w-[calc(100vw-2rem)] sm:max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this job?</AlertDialogTitle>
            <AlertDialogDescription className="text-gray-400">
              {cancelTarget
                ? `The ${cancelTarget.service_type || cancelTarget.service_name || 'job'} for ${cancelTarget.client_email || 'this client'} will be marked cancelled. The record is kept for history and nothing is deleted. This does not refund any payment.`
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col gap-2 sm:flex-row">
            <AlertDialogCancel className="min-h-[44px] border-gray-600 text-gray-300 hover:bg-gray-700/40 mt-0">
              Keep Job
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); void handleConfirmCancelJob(); }}
              disabled={cancelling}
              className="min-h-[44px] bg-red-600 hover:bg-red-500 text-white"
            >
              {cancelling ? 'Cancelling...' : 'Yes, Cancel Job'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default AdminJobsTable;
