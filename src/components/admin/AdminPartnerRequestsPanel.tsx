import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

type Row = any;
const statuses = ['new','reviewing','quoted','approved','scheduled','completed','closed','removed'];
const input = 'w-full rounded-lg bg-gray-900 border border-white/10 px-3 py-2 text-sm text-white';

export function AdminPartnerRequestsPanel() {
  const [rows,setRows]=useState<Row[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [drafts,setDrafts]=useState<Record<string,Row>>({});

  const load=useCallback(async()=>{
    setLoading(true); setError('');
    const {data,error} = await supabase.from('partner_quote_requests')
      .select('*').order('created_at',{ascending:false}).limit(100);
    if(error) setError('Partner queue is not connected in this preview yet. Apply the partner migration in staging to load real requests. No sample requests are shown.');
    else { setRows(data||[]); setDrafts(Object.fromEntries((data||[]).map((r:any)=>[r.id,{...r,next_service_at:r.next_service_at?.slice(0,10)||'',scheduled_at:r.scheduled_at?.slice(0,10)||''}]))); }
    setLoading(false);
  },[]);
  useEffect(()=>{void load();},[load]);

  const set=(id:string,k:string,v:any)=>setDrafts(s=>({...s,[id]:{...s[id],[k]:v}}));
  async function save(row:Row){
    const d=drafts[row.id]||row; setNotice(''); setError('');
    const {error}=await supabase.rpc('gsl_admin_update_partner_request',{
      p_request_id:row.id,p_status:d.status,
      p_quoted_amount:d.quoted_amount===''?null:Number(d.quoted_amount),
      p_proof_before_url:d.proof_before_url||null,p_proof_after_url:d.proof_after_url||null,
      p_is_recurring:Boolean(d.is_recurring),
      p_next_service_at:d.next_service_at?new Date(d.next_service_at).toISOString():null,
      p_scheduled_at:d.scheduled_at?new Date(d.scheduled_at).toISOString():null,
    });
    if(error) setError(error.message); else { setNotice('Partner request updated. Approval unlocks invite readiness; it does not promise a slot.'); await load(); }
  }
  async function invite(row:Row){
    setNotice(''); setError('');
    if(!row.partner_profile_id){ setError('This request is not claimed by a partner account yet. Invite opens after the partner verifies email and the first job is approved.'); return; }
    const {data,error}=await supabase.functions.invoke('partner-invite',{body:{partner_profile_id:row.partner_profile_id}});
    if(error) setError(`Invite not sent: ${error.message}. The partner-invite function must be deployed in staging first.`);
    else setNotice(data?.message || 'Partner invite sent.');
  }

  return <section className="p-4 md:p-6">
    <h2 className="text-2xl font-bold text-emerald-300">Partner Requests</h2>
    <p className="text-gray-400 mt-2">Realtor and property manager requests, including vacant trash-out and curb appeal reset. Check operator capacity and insurance requirements before approval. Prepay before scheduling. No slot promise.</p>
    {notice && <p className="mt-4 rounded-xl border border-emerald-800 bg-emerald-950/40 p-3 text-emerald-200">{notice}</p>}
    {error && <p className="mt-4 rounded-xl border border-amber-900 bg-amber-950/40 p-3 text-amber-200">{error}</p>}
    {loading && <p className="text-gray-400 mt-6">Loading partner requests…</p>}
    {!loading && rows.length===0 && !error && <p className="text-gray-400 mt-6">No partner requests yet.</p>}
    <div className="space-y-4 mt-6">{rows.map(row=>{const d=drafts[row.id]||row; return <article key={row.id} className="rounded-2xl border border-white/10 bg-gray-950/70 p-4">
      <div className="flex flex-wrap justify-between gap-3">
        <div><p className="font-bold text-white">{row.property}</p><p className="text-sm text-gray-400">{row.name} · {row.company||row.role||'Partner'} · {row.email}</p><p className="text-sm text-gray-400">{row.service} · {row.timeline||'No timeline'} · {new Date(row.created_at).toLocaleDateString()}</p></div>
        <span className="text-emerald-300 capitalize">{row.status}</span>
      </div>
      {row.details && <p className="text-gray-300 text-sm mt-3">{row.details}</p>}
      <div className="grid md:grid-cols-4 gap-3 mt-4">
        <label className="text-sm text-gray-300">Status<select className={input} value={d.status} onChange={e=>set(row.id,'status',e.target.value)}>{statuses.map(s=><option key={s}>{s}</option>)}</select></label>
        <label className="text-sm text-gray-300">Quoted amount<input className={input} type="number" min="0" value={d.quoted_amount??''} onChange={e=>set(row.id,'quoted_amount',e.target.value)} /></label>
        <label className="text-sm text-gray-300">Scheduled date<input className={input} type="date" value={d.scheduled_at||''} onChange={e=>set(row.id,'scheduled_at',e.target.value)} /></label>
        <label className="text-sm text-gray-300">Next service<input className={input} type="date" value={d.next_service_at||''} onChange={e=>set(row.id,'next_service_at',e.target.value)} /></label>
        <label className="text-sm text-gray-300 md:col-span-2">Before proof URL<input className={input} value={d.proof_before_url||''} onChange={e=>set(row.id,'proof_before_url',e.target.value)} /></label>
        <label className="text-sm text-gray-300 md:col-span-2">After proof URL<input className={input} value={d.proof_after_url||''} onChange={e=>set(row.id,'proof_after_url',e.target.value)} /></label>
      </div>
      <label className="flex gap-2 text-sm text-gray-300 mt-3"><input type="checkbox" checked={Boolean(d.is_recurring)} onChange={e=>set(row.id,'is_recurring',e.target.checked)} /> Recurring partner service</label>
      <div className="flex flex-wrap gap-3 mt-4">
        <button onClick={()=>save(row)} className="rounded-lg bg-emerald-500 px-4 py-2 font-bold text-black">Save update</button>
        <button onClick={()=>invite(row)} className="rounded-lg border border-emerald-500/40 px-4 py-2 font-semibold text-emerald-300">Send invite after first approved job</button>
      </div>
    </article>;})}</div>
  </section>;
}
export default AdminPartnerRequestsPanel;
