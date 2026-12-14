import React, { useCallback, useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { Repeat, Pause, Play, SkipForward, XCircle } from 'lucide-react';
import {
  RecurringSeries,
  RecurringAction,
  listRecurringSeries,
  setRecurringSeriesStatus,
} from '@/lib/recurring';

/** Client view of their recurring service: pause, resume, skip, cancel.
 *  RLS returns only the signed-in client's series; changes go through the
 *  set_recurring_series_status RPC (price/landscaper cannot be edited). */
export const RecurringServicesPanel: React.FC = () => {
  const { toast } = useToast();
  const [series, setSeries] = useState<RecurringSeries[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSeries(await listRecurringSeries());
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'Could not load your recurring service.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const act = async (s: RecurringSeries, action: RecurringAction) => {
    setBusyId(s.id);
    try {
      const updated = await setRecurringSeriesStatus(s.id, action);
      toast({ title: 'Recurring service', description: `${action} done. Next visit ${updated.next_date}.` });
      await load();
    } catch (e: any) {
      toast({ title: 'Could not update', description: e?.message || 'Unknown error', variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-white flex items-center gap-2">
          <Repeat className="h-6 w-6 text-emerald-400" /> Recurring Service
        </h1>
        <p className="text-gray-400 mt-1">
          Each visit is priced and paid per visit before your landscaper is assigned. Pause, skip, or cancel anytime.
        </p>
      </div>
      {loading && <p className="text-gray-400">Loading…</p>}
      {error && <p className="text-sm text-red-300">{error}</p>}
      {!loading && !error && series.length === 0 && (
        <p className="text-gray-400">No recurring service on your account yet. Request ongoing maintenance and we will set it up.</p>
      )}
      <div className="space-y-3">
        {series.map((s) => (
          <Card key={s.id} className="bg-black/60 border-emerald-500/25">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-white">{s.service_name}</span>
                <Badge variant={s.status === 'active' ? 'default' : 'secondary'}>{s.status}</Badge>
                <span className="text-emerald-400 text-sm">${Number(s.price).toFixed(2)} / visit</span>
              </div>
              <p className="text-sm text-gray-400">
                {s.frequency} · next visit {s.next_date} · {s.service_address}
              </p>
              {s.status !== 'cancelled' && (
                <div className="flex gap-2 flex-wrap">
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
                  <Button size="sm" variant="outline" disabled={busyId === s.id} onClick={() => act(s, 'skip')}>
                    <SkipForward className="h-4 w-4 mr-1" /> Skip next visit
                  </Button>
                  <Button size="sm" variant="destructive" disabled={busyId === s.id} onClick={() => act(s, 'cancel')}>
                    <XCircle className="h-4 w-4 mr-1" /> Cancel service
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
};

export default RecurringServicesPanel;
