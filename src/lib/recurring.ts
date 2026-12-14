import { supabase } from '@/lib/supabase';

export type RecurringFrequency = 'weekly' | 'biweekly' | 'monthly';
export type RecurringStatus = 'active' | 'paused' | 'cancelled';
export type RecurringAction = 'pause' | 'resume' | 'cancel' | 'skip';

export interface RecurringSeries {
  id: string;
  client_user_id: string | null;
  client_name: string;
  client_email: string;
  service_address: string;
  service_name: string;
  frequency: RecurringFrequency;
  price: number;
  landscaper_id: string | null;
  assigned_to: string | null;
  next_date: string;
  status: RecurringStatus;
  is_test_data: boolean;
  notes: string | null;
  last_generated_job_id: string | null;
  last_generated_for: string | null;
  created_at: string;
}

/** Next occurrence date (YYYY-MM-DD) after `from` for a frequency. */
export function nextOccurrenceDate(from: string, frequency: RecurringFrequency): string {
  const [y, m, d] = from.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (frequency === 'weekly') date.setUTCDate(date.getUTCDate() + 7);
  else if (frequency === 'biweekly') date.setUTCDate(date.getUTCDate() + 14);
  else date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 10);
}

export async function listRecurringSeries(): Promise<RecurringSeries[]> {
  const { data, error } = await supabase
    .from('recurring_series')
    .select('*')
    .order('next_date', { ascending: true });
  if (error) throw error;
  return (data || []) as RecurringSeries[];
}

export async function createRecurringSeries(input: {
  clientName: string;
  clientEmail: string;
  serviceAddress: string;
  serviceName: string;
  frequency: RecurringFrequency;
  price: number;
  nextDate: string;
  isTestData?: boolean;
}): Promise<RecurringSeries> {
  const { data, error } = await supabase.rpc('admin_create_recurring_series', {
    p_client_name: input.clientName,
    p_client_email: input.clientEmail,
    p_service_address: input.serviceAddress,
    p_service_name: input.serviceName,
    p_frequency: input.frequency,
    p_price: input.price,
    p_next_date: input.nextDate,
    p_is_test_data: !!input.isTestData,
  });
  if (error) throw error;
  return data as RecurringSeries;
}

export async function generateRecurringJob(seriesId: string) {
  const { data, error } = await supabase.rpc('generate_recurring_job', { p_series_id: seriesId });
  if (error) throw error;
  return data as { job_id: string; occurrence_date: string; next_date: string; already_generated: boolean };
}

export async function generateDueRecurringJobs() {
  const { data, error } = await supabase.rpc('generate_due_recurring_jobs');
  if (error) throw error;
  return data as { generated: number };
}

export async function setRecurringSeriesStatus(seriesId: string, action: RecurringAction) {
  const { data, error } = await supabase.rpc('set_recurring_series_status', {
    p_series_id: seriesId,
    p_action: action,
  });
  if (error) throw error;
  return data as RecurringSeries;
}
