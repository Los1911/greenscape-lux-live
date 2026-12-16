export type ExceptionRequestType = 'cancel' | 'reschedule' | 'blocked';
export interface JobExceptionRow {
  id: string; job_id: string; request_type: ExceptionRequestType; reason_code: string;
  explanation: string; photo_url?: string | null; proposed_windows?: unknown;
  status: string; refund_status?: string | null; created_at: string;
  jobs?: { customer_name?: string | null; client_email?: string | null; status?: string | null; is_test_data?: boolean | null; scheduled_date?: string | null } | null;
}
export const CLIENT_OPTIONS_MESSAGE =
  'GreenScape Lux update: your service needs a new window. Reply with the window that works best, or ask about credit or refund options. Questions? Call or text (980) 746-3836. Which option works best for you?';
export function exceptionAgeHours(createdAt: string, now = new Date()): number {
  const t = new Date(createdAt).getTime();
  return Number.isFinite(t) ? Math.max(0, (now.getTime() - t) / 36e5) : 0;
}
export function exceptionSla(createdAt: string, now = new Date()): 'ok' | 'due' | 'overdue' {
  const h = exceptionAgeHours(createdAt, now);
  return h >= 4 ? 'overdue' : h >= 2 ? 'due' : 'ok';
}
export function isTestJob(job?: { is_test_data?: boolean | null; customer_name?: string | null } | null): boolean {
  return job?.is_test_data === true || /^TEST\b/i.test(job?.customer_name || '');
}
