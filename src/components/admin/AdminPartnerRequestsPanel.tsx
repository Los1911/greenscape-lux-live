import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';

type Row = any;
const statuses = ['new','reviewing','quoted','approved','scheduled','completed','closed','removed'];
const paymentStatuses = ['not_requested','link_sent','paid','failed','refunded','waived'];
const input = 'w-full rounded-lg bg-gray-900 border border-white/10 px-3 py-2 text-base sm:text-sm text-white min-h-[44px]';
const btn = 'rounded-lg px-4 py-2 min-h-[44px] font-semibold';

export function AdminPartnerRequestsPanel() {
  const [rows,setRows]=useState<Row[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [drafts,setDrafts]=useState<Record<string,Row>>({});
  const [payDrafts,setPayDrafts]=useState<Record<string,Row>>({});
  const [photoUrls,setPhotoUrls]=useState<Record<string,string>>({});
  const [welcomeRefs,setWelcomeRefs]=useState<Record<string,string>>({});
  const [statusFilter,setStatusFilter]=useState('all');
  const [query,setQuery]=useState('');
  const [busyId,setBusyId]=useState('');

  const load=useCallback(async()=>{
    setLoading(true); setError('');
    const {data,error} = await supabase.from('partner_quote_requests')
      .select('*').order('created_at',{ascending:false}).limit(100);
    if(error) setError('Partner queue could not load real requests. No sample requests are shown.');
    else {
      const list=data||[];
      setRows(list);
      // Backend-only welcome refs for claimed partner accounts (Dec 25, 2026):
      // support reads the ref from the partner record, never from the email.
      const profileIds=[...new Set(list.map((r:any)=>r.partner_profile_id).filter(Boolean))];
      if(profileIds.length){
        const {data:profiles}=await supabase.from('partner_profiles').select('id,welcome_ref').in('id',profileIds);
        setWelcomeRefs(Object.fromEntries((profiles||[]).filter((p:any)=>p.welcome_ref).map((p:any)=>[p.id,p.welcome_ref])));
      } else setWelcomeRefs({});
      setDrafts(Object.fromEntries(list.map((r:any)=>[r.id,{...r,next_service_at:r.next_service_at?.slice(0,10)||'',scheduled_at:r.scheduled_at?.slice(0,10)||''}])));
      setPayDrafts(Object.fromEntries(list.map((r:any)=>[r.id,{payment_status:r.payment_status||'not_requested',payment_link:r.payment_link||'',payment_amount:r.payment_amount??''}])));
      // Partner-submitted photos live in the private quote-photos bucket;
      // admins have read access, so mint short-lived signed URLs for display.
      const withPhotos=list.filter((r:any)=>Array.isArray(r.photo_paths)&&r.photo_paths.length>0);
      if(withPhotos.length){
        const map:Record<string,string>={};
        await Promise.all(withPhotos.map(async(r:any)=>{
          const {data:signed}=await supabase.storage.from('quote-photos').createSignedUrls(r.photo_paths,3600);
          (signed||[]).forEach((s:any)=>{ if(s?.signedUrl) map[s.path]=s.signedUrl; });
        }));
        setPhotoUrls(map);
      } else setPhotoUrls({});
    }
    setLoading(false);
  },[]);
  useEffect(()=>{void load();},[load]);

  const set=(id:string,k:string,v:any)=>setDrafts(s=>({...s,[id]:{...s[id],[k]:v}}));
  const setPay=(id:string,k:string,v:any)=>setPayDrafts(s=>({...s,[id]:{...s[id],[k]:v}}));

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

  async function convert(row:Row){
    const d=drafts[row.id]||row; setNotice(''); setError(''); setBusyId(row.id);
    const price=d.quoted_amount===''||d.quoted_amount==null?null:Number(d.quoted_amount);
    const {data,error}=await supabase.rpc('gsl_partner_convert_to_job',{p_request_id:row.id,p_price:price});
    setBusyId('');
    if(error) setError(`Convert failed: ${error.message}`);
    else { setNotice(data?.already_converted ? 'This request was already converted to a job.' : 'Partner request converted to a job. Prepay is still required before scheduling is confirmed unless already recorded as paid.'); await load(); }
  }

  async function recordPayment(row:Row){
    const p=payDrafts[row.id]||{}; setNotice(''); setError(''); setBusyId(row.id);
    const {error}=await supabase.rpc('gsl_admin_record_partner_payment',{
      p_request_id:row.id,
      p_payment_status:p.payment_status||'not_requested',
      p_payment_link:p.payment_link?String(p.payment_link).trim():null,
      p_payment_amount:p.payment_amount===''||p.payment_amount==null?null:Number(p.payment_amount),
    });
    setBusyId('');
    if(error) setError(`Payment not recorded: ${error.message}`);
    else { setNotice('Partner prepay updated. Recording paid also marks a converted job as paid.'); await load(); }
  }

  async function invite(row:Row){
    setNotice(''); setError('');
    if(!row.partner_profile_id){ setError('This request is not claimed by a partner account yet. Invite opens after the partner verifies email and the first job is approved.'); return; }
    const {data,error}=await supabase.functions.invoke('partner-invite',{body:{partner_profile_id:row.partner_profile_id}});
    if(error) setError(`Invite not sent: ${error.message}. Check the partner-invite function deployment.`);
    else setNotice(data?.message || 'Partner invite sent.');
  }

  const counts=useMemo(()=>{
    const c:Record<string,number>={all:rows.length};
    for(const r of rows) c[r.status]=(c[r.status]||0)+1;
    return c;
  },[rows]);

  const visible=useMemo(()=>rows.filter(r=>{
    if(statusFilter!=='all'&&r.status!==statusFilter) return false;
    if(query){ const q=query.toLowerCase(); const hay=`${r.property} ${r.email} ${r.name} ${r.company||''}`.toLowerCase(); if(!hay.includes(q)) return false; }
    return true;
  }),[rows,statusFilter,query]);

  const isUrgent=(r:Row)=>String(r.timeline||'').toLowerCase().includes('urgent');

  return <section className="p-4 md:p-6">
    <h2 className="text-2xl font-bold text-emerald-300">Partner Requests</h2>
    <p className="text-gray-400 mt-2">Realtor and property manager requests, including vacant trash-out and curb appeal reset. Check operator capacity and insurance requirements before approval. Prepay before scheduling. No slot promise.</p>
    <div className="flex flex-wrap gap-2 mt-4" role="status" aria-label="Partner request counts">
      <span className="rounded-full border border-white/10 bg-gray-900 px-3 py-1 text-sm text-gray-200">All: {counts.all||0}</span>
      {statuses.map(s=><span key={s} className="rounded-full border border-white/10 bg-gray-900 px-3 py-1 text-sm text-gray-200 capitalize">{s}: {counts[s]||0}</span>)}
    </div>
    <div className="grid sm:grid-cols-[1fr_220px] gap-3 mt-4">
      <label className="text-sm text-gray-300">Search<input className={input} type="search" placeholder="Property, email, name, or company" value={query} onChange={e=>setQuery(e.target.value)} /></label>
      <label className="text-sm text-gray-300">Status filter<select className={input} value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">All statuses</option>{statuses.map(s=><option key={s} value={s}>{s}</option>)}</select></label>
    </div>
    {notice && <p className="mt-4 rounded-xl border border-emerald-800 bg-emerald-950/40 p-3 text-emerald-200">{notice}</p>}
    {error && <p className="mt-4 rounded-xl border border-amber-900 bg-amber-950/40 p-3 text-amber-200">{error}</p>}
    {loading && <p className="text-gray-400 mt-6">Loading partner requests…</p>}
    {!loading && rows.length===0 && !error && <p className="text-gray-400 mt-6">No partner requests yet.</p>}
    {!loading && rows.length>0 && visible.length===0 && <p className="text-gray-400 mt-6">No requests match this filter.</p>}
    <div className="space-y-4 mt-6">{visible.map(row=>{const d=drafts[row.id]||row; const p=payDrafts[row.id]||{}; const photos:string[] = Array.isArray(row.photo_paths)?row.photo_paths:[]; return <article key={row.id} className="rounded-2xl border border-white/10 bg-gray-950/70 p-4">
      <div className="flex flex-wrap justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold text-white break-words">{row.property}</p>
          <p className="text-sm text-gray-400">{row.name} · {row.company||row.role||'Partner'} · <a className="text-emerald-300 underline" href={`mailto:${row.email}`}>{row.email}</a>{row.phone && <> · <a className="text-emerald-300 underline" href={`tel:${row.phone}`}>{row.phone}</a></>}{row.partner_profile_id && welcomeRefs[row.partner_profile_id] && <> · Welcome ref: {welcomeRefs[row.partner_profile_id]}</>}</p>
          <p className="text-sm text-gray-400">{row.service} · {row.timeline||'No timeline'} · {new Date(row.created_at).toLocaleDateString()}</p>
          <p className="text-sm text-gray-500 mt-1">
            {row.partner_profile_id ? 'Claimed by a partner account' : 'Unclaimed guest request'}
            {row.properties ? ` · Properties note: ${row.properties}` : ''}
            {` · Email consent: ${row.email_consent?'yes':'no'} · SMS consent: ${row.sms_consent?'yes':'no'}`}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className="text-emerald-300 capitalize">{row.status}</span>
          {isUrgent(row) && <span className="rounded-full bg-red-500/20 border border-red-400/40 text-red-200 text-xs font-bold px-2 py-1">URGENT: within 48 hours</span>}
          <span className="text-xs text-gray-400 capitalize">Prepay: {String(row.payment_status||'not_requested').replace('_',' ')}</span>
        </div>
      </div>
      {row.details && <p className="text-gray-300 text-sm mt-3">{row.details}</p>}
      {photos.length>0 && <div className="mt-3">
        <p className="text-sm text-gray-400 mb-2">Partner photos ({photos.length})</p>
        <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2">
          {photos.map((path:string)=>photoUrls[path]
            ? <a key={path} href={photoUrls[path]} target="_blank" rel="noreferrer"><img src={photoUrls[path]} alt="Partner submitted property" className="rounded-lg w-full h-20 object-cover" loading="lazy" /></a>
            : <div key={path} className="rounded-lg bg-gray-900 h-20 flex items-center justify-center text-xs text-gray-500 px-2 text-center">Photo unavailable</div>)}
        </div>
      </div>}
      {(row.proof_before_url||row.proof_after_url) && <div className="grid sm:grid-cols-2 gap-3 mt-3">
        {row.proof_before_url && <figure><img src={row.proof_before_url} alt="Before proof" className="rounded-xl w-full h-44 object-cover" loading="lazy" /><figcaption className="text-gray-400 text-sm mt-1">Before proof</figcaption></figure>}
        {row.proof_after_url && <figure><img src={row.proof_after_url} alt="After proof" className="rounded-xl w-full h-44 object-cover" loading="lazy" /><figcaption className="text-gray-400 text-sm mt-1">After proof</figcaption></figure>}
      </div>}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
        <label className="text-sm text-gray-300">Status<select className={input} value={d.status} onChange={e=>set(row.id,'status',e.target.value)}>{statuses.map(s=><option key={s}>{s}</option>)}</select></label>
        <label className="text-sm text-gray-300">Quoted amount<input className={input} type="number" min="0" value={d.quoted_amount??''} onChange={e=>set(row.id,'quoted_amount',e.target.value)} /></label>
        <label className="text-sm text-gray-300">Scheduled date<input className={input} type="date" value={d.scheduled_at||''} onChange={e=>set(row.id,'scheduled_at',e.target.value)} /></label>
        <label className="text-sm text-gray-300">Next service<input className={input} type="date" value={d.next_service_at||''} onChange={e=>set(row.id,'next_service_at',e.target.value)} /></label>
        <label className="text-sm text-gray-300 sm:col-span-2">Before proof URL<input className={input} value={d.proof_before_url||''} onChange={e=>set(row.id,'proof_before_url',e.target.value)} /></label>
        <label className="text-sm text-gray-300 sm:col-span-2">After proof URL<input className={input} value={d.proof_after_url||''} onChange={e=>set(row.id,'proof_after_url',e.target.value)} /></label>
      </div>
      <label className="flex gap-2 text-sm text-gray-300 mt-3 min-h-[44px] items-center"><input type="checkbox" className="h-5 w-5" checked={Boolean(d.is_recurring)} onChange={e=>set(row.id,'is_recurring',e.target.checked)} /> Recurring partner service</label>
      <div className="rounded-xl border border-white/10 bg-gray-900/60 p-3 mt-2">
        <p className="text-sm font-semibold text-gray-200">Prepay (Stripe link recorded here, no charge is made from this panel)</p>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
          <label className="text-sm text-gray-300">Payment status<select className={input} value={p.payment_status||'not_requested'} onChange={e=>setPay(row.id,'payment_status',e.target.value)}>{paymentStatuses.map(s=><option key={s} value={s}>{s}</option>)}</select></label>
          <label className="text-sm text-gray-300">Payment amount<input className={input} type="number" min="0" value={p.payment_amount??''} onChange={e=>setPay(row.id,'payment_amount',e.target.value)} /></label>
          <label className="text-sm text-gray-300 sm:col-span-2">Stripe payment link<input className={input} type="url" placeholder="https://buy.stripe.com/…" value={p.payment_link||''} onChange={e=>setPay(row.id,'payment_link',e.target.value)} /></label>
        </div>
        {row.payment_recorded_at && <p className="text-xs text-gray-500 mt-2">Last recorded {new Date(row.payment_recorded_at).toLocaleString()}</p>}
        <button onClick={()=>recordPayment(row)} disabled={busyId===row.id} className={`${btn} mt-3 border border-emerald-500/40 text-emerald-300 disabled:opacity-50`}>Record payment</button>
      </div>
      <div className="flex flex-wrap gap-3 mt-4">
        <button onClick={()=>save(row)} className={`${btn} bg-emerald-500 font-bold text-black`}>Save update</button>
        {row.job_id
          ? <p className="rounded-lg border border-emerald-800 bg-emerald-950/40 px-4 py-2 min-h-[44px] flex items-center text-emerald-200 text-sm">Converted to job {String(row.job_id).slice(0,8)}…{row.converted_at?` on ${new Date(row.converted_at).toLocaleDateString()}`:''}</p>
          : <button onClick={()=>convert(row)} disabled={busyId===row.id||['closed','removed','completed'].includes(row.status)} title={['closed','removed','completed'].includes(row.status)?'Closed, removed, or completed requests cannot be converted':'Convert this request into a job'} className={`${btn} border border-emerald-500/40 text-emerald-300 disabled:opacity-50`}>Convert to job</button>}
        <button onClick={()=>invite(row)} className={`${btn} border border-emerald-500/40 text-emerald-300`}>Send invite after first approved job</button>
      </div>
      {!row.job_id && !row.partner_profile_id && <p className="text-xs text-gray-500 mt-2">Convert needs a claimed partner account (or the request stays a lead). The partner claims it by signing up with this same email.</p>}
    </article>;})}</div>
  </section>;
}
export default AdminPartnerRequestsPanel;
