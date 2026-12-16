import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CLIENT_OPTIONS_MESSAGE, exceptionAgeHours, exceptionSla, isTestJob, JobExceptionRow } from '@/lib/jobExceptions';

export function JobExceptionsPanel() {
  const [rows, setRows] = useState<JobExceptionRow[]>([]);
  const [operators, setOperators] = useState<any[]>([]);
  const [err, setErr] = useState(''); const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [pick, setPick] = useState<Record<string, string>>({});
  const [date, setDate] = useState<Record<string, string>>({});
  const load = async () => {
    setLoading(true);
    const r = await supabase.from('job_exceptions')
      .select('id,job_id,request_type,reason_code,explanation,photo_url,proposed_windows,status,refund_status,created_at,jobs(customer_name,client_email,status,is_test_data,scheduled_date)')
      .eq('status', 'open').order('created_at', { ascending: true }).limit(100);
    if (r.error) { setErr(r.error.message + ' (deploy job_exceptions SQL first)'); setLoading(false); return; }
    setRows((r.data || []) as unknown as JobExceptionRow[]);
    const o = await supabase.from('landscapers').select('id,business_name,approved').eq('approved', true).limit(100);
    setOperators(o.data || []); setErr(''); setLoading(false);
  };
  useEffect(() => { load(); }, []);
  const act = async (row: JobExceptionRow, action: string) => {
    setBusy(row.id + action);
    const { data, error } = await supabase.rpc('gsl_resolve_job_exception', {
      p_exception_id: row.id, p_action: action,
      p_new_landscaper_id: action === 'reassign' ? (pick[row.id] || null) : null,
      p_new_date: action === 'approve_reschedule' && date[row.id] ? new Date(date[row.id]).toISOString() : null,
      p_note: null, p_credit_amount: null, p_partial_work_amount: null,
      p_client_message: isTestJob(row.jobs) ? null : CLIENT_OPTIONS_MESSAGE,
    });
    setBusy('');
    if (error) { setErr(error.message); return; }
    const res = Array.isArray(data) ? data[0] : data;
    if (res?.refund_status === 'pending_carlos') setErr('Refund/credit is Carlos gated: recorded as pending_carlos, no money moved.');
    load();
  };
  return <Card className="m-4 border-red-500/30 bg-gray-950"><CardContent className="p-4 space-y-3">
    <div className="flex items-center justify-between"><div>
      <h2 className="font-bold text-red-300">Job Exceptions: cancel / reschedule / blocked</h2>
      <p className="text-xs text-gray-400">Admin decides first. Payout frozen while open. Refund/credit is Carlos gated, no Stripe call from here. TEST jobs get no client message.</p>
    </div><Button size="sm" variant="outline" onClick={load}>Refresh</Button></div>
    {loading ? <p className="text-sm text-gray-400">Loading…</p> : err && rows.length === 0 ? <p className="text-sm text-red-300">{err}</p>
    : rows.length === 0 ? <p className="text-sm text-emerald-300">No open exceptions.</p> : <>
      {err && <p className="text-sm text-amber-300">{err}</p>}
      {rows.map(row => <div key={row.id} className="rounded border border-gray-800 p-3 space-y-2 text-sm">
        <div className="flex flex-wrap gap-2 items-center">
          <b className="text-gray-100">{row.jobs?.customer_name || row.jobs?.client_email || row.job_id.slice(0, 8)}</b>
          {isTestJob(row.jobs) && <Badge>TEST</Badge>}
          <Badge variant="outline">{row.request_type}</Badge><Badge variant="outline">{row.reason_code}</Badge>
          <Badge variant="outline">age {exceptionAgeHours(row.created_at).toFixed(1)}h · {exceptionSla(row.created_at)}</Badge>
          {row.refund_status === 'pending_carlos' && <Badge>pending Carlos</Badge>}
        </div>
        <p className="text-gray-300">{row.explanation}</p>
        {!!row.proposed_windows && <p className="text-xs text-gray-400">Proposed windows: {JSON.stringify(row.proposed_windows)}</p>}
        {row.photo_url && <a className="text-xs text-emerald-300 underline" href={row.photo_url} target="_blank" rel="noreferrer">Evidence photo</a>}
        <div className="flex flex-wrap gap-2 items-center">
          <select className="bg-gray-900 border border-gray-700 rounded px-2 py-1" value={pick[row.id] || ''} onChange={e => setPick({ ...pick, [row.id]: e.target.value })}>
            <option value="">Backup operator…</option>
            {operators.map(o => <option key={o.id} value={o.id}>{o.business_name || o.id.slice(0, 8)}</option>)}
          </select>
          <Button size="sm" disabled={!!busy || !pick[row.id]} onClick={() => act(row, 'reassign')}>Reassign blocked job</Button>
          <input type="datetime-local" className="bg-gray-900 border border-gray-700 rounded px-2 py-1" value={date[row.id] || ''} onChange={e => setDate({ ...date, [row.id]: e.target.value })} />
          <Button size="sm" disabled={!!busy || !date[row.id]} onClick={() => act(row, 'approve_reschedule')}>Approve reschedule</Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act(row, 'cancel_refund')}>Cancel + refund (Carlos)</Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act(row, 'cancel_credit')}>Cancel + credit (Carlos)</Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act(row, 'deny')}>Deny, keep assigned</Button>
        </div>
      </div>)}
    </>}
  </CardContent></Card>;
}
export default JobExceptionsPanel;
