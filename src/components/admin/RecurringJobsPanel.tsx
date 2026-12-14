import React, { useCallback, useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { RefreshCw, Repeat, Pause, Play, SkipForward, XCircle, Plus } from 'lucide-react';
import {
  RecurringSeries,
  RecurringFrequency,
  RecurringAction,
  listRecurringSeries,
  createRecurringSeries,
  generateRecurringJob,
  generateDueRecurringJobs,
  setRecurringSeriesStatus,
} from '@/lib/recurring';

/**
 * Admin recurring jobs: create a series, generate the next occurrence as a
 * priced unpaid job (client pays per visit, then auto-assign), pause /
 * resume / skip / cancel. Requires migration 20261214_recurring_jobs.sql
 * deployed in Supabase; before that the list shows the RPC/table error.
 */
export const RecurringJobsPanel: React.FC = () => {
  const { toast } = useToast();
  const [series, setSeries] = useState<RecurringSeries[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [form, setForm] = useState({
    clientName: '',
    clientEmail: '',
    serviceAddress: '',
    serviceName: 'Lawn Maintenance',
    frequency: 'biweekly' as RecurringFrequency,
    price: '65',
    nextDate: new Date().toISOString().slice(0, 10),
    isTestData: false,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSeries(await listRecurringSeries());
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'Could not load recurring series. Has the recurring migration been deployed in Supabase?');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const run = async (id: string, fn: () => Promise<string>) => {
    setBusyId(id);
    try {
      const msg = await fn();
      toast({ title: 'Recurring', description: msg });
      await load();
    } catch (e: any) {
      toast({ title: 'Recurring failed', description: e?.message || 'Unknown error', variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  const create = () =>
    run('create', async () => {
      const price = parseFloat(form.price);
      if (!form.clientName || !form.clientEmail || !form.serviceAddress || !(price > 0)) {
        throw new Error('Client name, email, address, and a price over $0 are required.');
      }
      await createRecurringSeries({ ...form, price });
      return `Series created for ${form.clientName}. Generate the first job when ready; client pays per visit.`;
    });

  const act = (s: RecurringSeries, action: RecurringAction) =>
    run(s.id, async () => {
      const updated = await setRecurringSeriesStatus(s.id, action);
      return `${s.client_name}: ${action} done. Status ${updated.status}, next ${updated.next_date}.`;
    });

  const inputCls = 'bg-black/40 border-emerald-500/30 text-white';

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <Repeat className="h-5 w-5 text-emerald-400" /> Recurring Jobs
        </h2>
        <div className="flex gap-2">
          <Button variant="outline" onClick={load} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>
          <Button
            onClick={() => run('due', async () => {
              const r = await generateDueRecurringJobs();
              return `Generated ${r.generated} due job(s), priced and awaiting client payment.`;
            })}
            disabled={busyId === 'due'}
          >
            Generate due (next 7 days)
          </Button>
        </div>
      </div>

      <Card className="bg-black/60 border-emerald-500/25">
        <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Input className={inputCls} placeholder="Client name" value={form.clientName}
            onChange={(e) => setForm({ ...form, clientName: e.target.value })} />
          <Input className={inputCls} placeholder="Client email" value={form.clientEmail}
            onChange={(e) => setForm({ ...form, clientEmail: e.target.value })} />
          <Input className={inputCls} placeholder="Service address" value={form.serviceAddress}
            onChange={(e) => setForm({ ...form, serviceAddress: e.target.value })} />
          <Input className={inputCls} placeholder="Service" value={form.serviceName}
            onChange={(e) => setForm({ ...form, serviceName: e.target.value })} />
          <select className={`${inputCls} rounded-md px-3 py-2`} value={form.frequency}
            onChange={(e) => setForm({ ...form, frequency: e.target.value as RecurringFrequency })}>
            <option value="weekly">Weekly</option>
            <option value="biweekly">Biweekly</option>
            <option value="monthly">Monthly</option>
          </select>
          <Input className={inputCls} type="number" min="1" step="0.01" placeholder="Price per visit"
            value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
          <Input className={inputCls} type="date" value={form.nextDate}
            onChange={(e) => setForm({ ...form, nextDate: e.target.value })} />
          <label className="flex items-center gap-2 text-sm text-gray-300">
            <input type="checkbox" checked={form.isTestData}
              onChange={(e) => setForm({ ...form, isTestData: e.target.checked })} />
            TEST series
          </label>
          <Button onClick={create} disabled={busyId === 'create'} className="sm:col-span-2 lg:col-span-4">
            <Plus className="h-4 w-4 mr-2" /> Create recurring series
          </Button>
          <p className="text-xs text-gray-400 sm:col-span-2 lg:col-span-4">
            Each visit generates a priced job. Client pays per visit before assignment. No auto-charge.
          </p>
        </CardContent>
      </Card>

      {error && <p className="text-sm text-red-300">{error}</p>}
      {loading && <p className="text-gray-400">Loading…</p>}
      {!loading && !error && series.length === 0 && (
        <p className="text-gray-400">No recurring series yet.</p>
      )}

      <div className="space-y-3">
        {series.map((s) => (
          <Card key={s.id} className="bg-black/60 border-emerald-500/25">
            <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center gap-3">
              <div className="flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-white">{s.client_name}</span>
                  <Badge variant={s.status === 'active' ? 'default' : 'secondary'}>{s.status}</Badge>
                  {s.is_test_data && <Badge variant="outline">TEST</Badge>}
                  <span className="text-emerald-400 text-sm">${Number(s.price).toFixed(2)} / visit</span>
                </div>
                <p className="text-sm text-gray-400">
                  {s.service_name} · {s.frequency} · next {s.next_date} · {s.service_address} · {s.client_email}
                </p>
              </div>
              <div className="flex gap-2 flex-wrap">
                <Button size="sm" disabled={busyId === s.id || s.status !== 'active'}
                  onClick={() => run(s.id, async () => {
                    const r = await generateRecurringJob(s.id);
                    return r.already_generated
                      ? `Job already generated for ${r.occurrence_date}.`
                      : `Job generated for ${r.occurrence_date}, awaiting client payment. Next ${r.next_date}.`;
                  })}>
                  Generate next job
                </Button>
                {s.status === 'active' && (
                  <Button size="sm" variant="outline" disabled={busyId === s.id} onClick={() => act(s, 'pause')}>
                    <Pause className="h-4 w-4 mr-1" /> Pause
                  </Button>
                )}
                {s.status === 'paused' && (
                  <Button size="sm" variant="outline" disabled={busyId === s.id} onClick={() => act(s, 'resume')}>
                    <Play className="h-4 w-4 mr-1" /> Resume
                  </Button>
                )}
                {s.status !== 'cancelled' && (
                  <>
                    <Button size="sm" variant="outline" disabled={busyId === s.id} onClick={() => act(s, 'skip')}>
                      <SkipForward className="h-4 w-4 mr-1" /> Skip next
                    </Button>
                    <Button size="sm" variant="destructive" disabled={busyId === s.id} onClick={() => act(s, 'cancel')}>
                      <XCircle className="h-4 w-4 mr-1" /> Cancel
                    </Button>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
};

export default RecurringJobsPanel;
