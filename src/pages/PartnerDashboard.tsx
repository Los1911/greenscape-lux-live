import React, { useEffect, useMemo, useState } from 'react';
import SiteChrome from '@/components/SiteChrome';
import { supabase } from '@/lib/supabase';
import { buildPartnerInsights, PartnerRequestLike } from '@/lib/partnerInsights';
import { trackAnalyticsEvent } from '@/lib/analytics';

const surface = 'bg-gradient-to-br from-teal-950/60 via-emerald-950/40 to-slate-950/60 border border-teal-400/25 rounded-2xl backdrop-blur shadow-[0_0_40px_rgba(20,184,166,0.08)]';

type PartnerProfile = {
  id: string; email: string; full_name?: string | null; company?: string | null;
  partner_type?: string | null; status?: string | null; invite_status?: string | null;
  first_approved_job_at?: string | null;
};
type PartnerRequest = PartnerRequestLike & {
  name?: string | null; company?: string | null; timeline?: string | null; details?: string | null;
};
const stages = [
  ['Received','Your property request is in.'],
  ['Reviewing scope','We check service, timeline, operator capacity, and insurance requirements before quoting.'],
  ['Quoted','Clear scope and price for your approval. Work is prepaid before scheduling.'],
  ['Approved','Approval unlocks partner access and scheduling review. Scheduling is confirmed only after approval and prepay.'],
  ['Scheduled','Timing is confirmed only after approval, prepay, and a dispatch-ready operator are verified.'],
  ['Proof','Before and after photo proof for completed work.'],
];
const money = (n:number) => n.toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0});
const date = (v?:string|null) => v ? new Date(v).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : 'Not set';

export default function PartnerDashboard(){
  const [profile,setProfile]=useState<PartnerProfile|null>(null);
  const [requests,setRequests]=useState<PartnerRequest[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [claimed,setClaimed]=useState<number|null>(null);
  const [emailVerified,setEmailVerified]=useState<boolean|null>(null);
  const [ownerPreview,setOwnerPreview]=useState(false);

  useEffect(()=>{ trackAnalyticsEvent('partner_dashboard_view', { source: 'partner_dashboard' }); },[]);
  useEffect(()=>{(async()=>{
    setLoading(true); setError('');
    const { data:{ user } } = await supabase.auth.getUser();
    if(!user){ setLoading(false); return; }
    const ensure = await supabase.rpc('gsl_ensure_partner_profile', {
      p_full_name: [user.user_metadata?.first_name,user.user_metadata?.last_name].filter(Boolean).join(' ') || null,
      p_company: user.user_metadata?.company || null,
      p_partner_type: user.user_metadata?.partner_type || 'Other partner',
      p_phone: user.user_metadata?.phone || null,
    });
    if(ensure.error){
      // Owner preview: the admin account intentionally cannot create a
      // partner profile (one login, admin role wins). Show Your Properties
      // scoped to this account's own requests instead of an error screen.
      if(/admin account/i.test(ensure.error.message || '')){
        setOwnerPreview(true);
      } else {
        setError('Your properties could not load. Your login works, but profile and request records are unavailable right now.');
        setLoading(false); return;
      }
    }
    setProfile(ensure.data?.profile || null);
    setClaimed(ensure.data?.claimed_requests ?? 0);
    setEmailVerified(Boolean(ensure.data?.email_verified));
    const { data, error: reqError } = await supabase
      .from('partner_quote_requests')
      .select('id,property,service,status,created_at,quoted_amount,approved_at,scheduled_at,completed_at,proof_before_url,proof_after_url,is_recurring,next_service_at,name,company,timeline,details')
      .eq('partner_profile_id', user.id)
      .order('created_at',{ascending:false});
    if(reqError) setError('Could not load your partner requests yet. No requests are being shown rather than showing placeholder records.');
    else setRequests((data || []) as PartnerRequest[]);
    setLoading(false);
  })();},[]);

  const insights = useMemo(()=>buildPartnerInsights(requests),[requests]);
  const cards = [
    ['Properties', insights.propertiesCount ? String(insights.propertiesCount) : 'No properties yet', insights.propertiesCount ? 'Distinct properties from your claimed requests.' : 'Properties appear after your first claimed partner request.'],
    ['Open requests', String(insights.openRequests), insights.openRequests ? 'New, reviewing, quoted, approved, or scheduled.' : 'No open partner requests right now.'],
    ['Completed', String(insights.completedRequests), insights.completedRequests ? 'Completed partner requests on this account.' : 'Completed work appears here after proof is recorded.'],
    ['Spend', insights.spendBasisCount ? money(insights.spend) : 'No completed spend yet', insights.spendBasisCount ? `Based on ${insights.spendBasisCount} completed request${insights.spendBasisCount===1?'':'s'} with a recorded amount.` : 'Spend is calculated only from completed requests with a recorded amount.'],
    ['Average turnaround', insights.averageTurnaroundDays === null ? 'Not enough data yet' : `${insights.averageTurnaroundDays.toFixed(1)} days`, insights.averageTurnaroundDays === null ? 'Turnaround appears after a request is completed.' : 'Request received to completed.'],
    ['Proof photos', insights.proofPhotoCount ? `${insights.proofPhotoCount} photos` : 'No proof yet', insights.proofCompleteCount ? `${insights.proofCompleteCount} request${insights.proofCompleteCount===1?'':'s'} with before and after proof.` : 'Before and after proof appears after completed work.'],
    ['Repeat / recurring', `${insights.repeatPropertyCount} repeat · ${insights.recurringCount} recurring`, insights.repeatPropertyCount || insights.recurringCount ? 'Repeat properties and recurring requests on this account.' : 'Repeat and recurring work will show here when it exists.'],
    ['Trash-out lane', insights.trashOutRequests ? `${insights.trashOutRequests} request${insights.trashOutRequests===1?'':'s'} · ${insights.trashOutCompleted} completed` : 'No trash-out requests yet', 'Vacant property trash-out, cleanout, and curb appeal reset requests.'],
  ];

  return (<SiteChrome variant="dashboard"><div className="py-12 px-6"><div className="max-w-5xl mx-auto">
    <div className="text-center mb-10">
      <p className="text-emerald-400 font-semibold tracking-wide uppercase text-sm mb-3">GreenScape Lux · Realtors &amp; Property Managers</p>
      <h1 className="text-4xl md:text-5xl font-bold text-white mb-4">Your Properties</h1>
      <p className="text-slate-300 text-lg">What property needs attention next? Quote status, approvals, proof, spend, and route density in one place.</p>
      {profile && <p className="text-slate-400 mt-3">{profile.company || profile.full_name || profile.email} · {profile.partner_type || 'Partner'} · Status: {profile.status || 'pending'}{claimed !== null ? ` · ${claimed} request${claimed===1?'':'s'} claimed by verified email` : ''}</p>}
      {ownerPreview && <p className="text-emerald-300 mt-3">Owner preview: you are signed in with your GreenScape Lux admin login. Realtors and property managers see only their own properties here.</p>}
      {emailVerified === false && <p className="text-amber-300 mt-3">Verify your email to claim quote requests sent from this address.</p>}
      {!profile?.first_approved_job_at && <p className="text-slate-400 mt-3">Your account is active now. Requests are reviewed for scope, operator capacity, and insurance requirements before anything is scheduled.</p>}
    </div>

    {loading && <p role="status" aria-live="polite" className="text-center text-slate-300">Loading your properties…</p>}
    {error && <p role="alert" className="text-amber-200 bg-amber-950/40 border border-amber-900 rounded-xl p-4 mb-8">{error}</p>}

    <section aria-label="Property insights" className="mb-8">
      <h2 className="text-2xl font-bold text-white mb-4">Property insights</h2>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map(([title,value,note])=>(<div key={title} className={`${surface} p-5`}>
          <p className="text-emerald-400 font-bold mb-2">{title}</p>
          <p className="text-white text-xl font-bold">{value}</p>
          <p className="text-slate-400 text-sm mt-2">{note}</p>
        </div>))}
      </div>
      <div className="grid md:grid-cols-2 gap-4 mt-4">
        <div className={`${surface} p-5`}>
          <p className="text-emerald-400 font-bold mb-2">Route / ZIP density</p>
          {insights.zipDensity.length ? <ul className="space-y-2">{insights.zipDensity.map(z=>(<li key={z.zip} className="text-slate-300 text-sm flex justify-between"><span>{z.zip}</span><span>{z.properties} propert{z.properties===1?'y':'ies'} · {z.requests} request{z.requests===1?'':'s'}</span></li>))}</ul>
          : <p className="text-slate-400 text-sm">No ZIP density yet. Add a property ZIP on your first partner request and route clusters will appear here.</p>}
        </div>
        <div className={`${surface} p-5`}>
          <p className="text-emerald-400 font-bold mb-2">Seasonal next service</p>
          <p className="text-slate-300 text-sm">{insights.seasonalNextService}</p>
          <p className="text-slate-400 text-sm mt-2">Next scheduled service: {insights.nextServiceAt ? date(insights.nextServiceAt) : 'none scheduled'}.</p>
        </div>
      </div>
    </section>

    <section className={`${surface} p-6 md:p-8 mb-8`}>
      <h2 className="text-2xl font-bold text-white mb-2">Vacant property trash-out and curb appeal reset</h2>
      <p className="text-slate-300">For listings, rentals, and turnovers: trash-out, cleanout, yard reset, hedges, mulch, and photo-ready curb appeal in one scoped request.</p>
      <ul className="text-slate-400 text-sm mt-4 space-y-2 list-disc pl-5">
        <li>Photo proof before and after completed work.</li>
        <li>Clear scope and price first, prepaid before scheduling.</li>
        <li>Operator capacity and insurance requirements are checked before approval.</li>
        <li>Scheduling is confirmed only after approval and prepay.</li>
      </ul>
      <a href="/partners" onClick={()=>trackAnalyticsEvent('partner_cta_click',{source:'dashboard_trashout'})} className="inline-flex min-h-[44px] items-center mt-5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold rounded-full px-6 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black">Request trash-out or curb appeal reset</a>
    </section>

    <section className="mb-8">
      <h2 className="text-2xl font-bold text-white mb-4">Your requests</h2>
      {!loading && requests.length===0 && <div className={`${surface} p-6 text-slate-300`}>No partner requests claimed yet. Submit a request with this same email, verify your email, and it will appear here. Which property should we look at first?</div>}
      <div className="space-y-4">{requests.map(r=>(<article key={r.id} className={`${surface} p-5`}>
        <div className="flex flex-wrap justify-between gap-3">
          <div><p className="text-white font-bold">{r.property || 'Property request'}</p><p className="text-slate-400 text-sm">{r.service || 'Property service'} · Requested {date(r.created_at)}{r.timeline ? ` · ${r.timeline}` : ''}</p></div>
          <span className="text-emerald-300 border border-emerald-500/40 rounded-full px-3 py-1 text-sm capitalize">{r.status || 'new'}</span>
        </div>
        <p className="text-slate-400 text-sm mt-3">{r.quoted_amount ? `Quoted ${money(Number(r.quoted_amount))}. ` : 'No quoted amount recorded yet. '}{r.scheduled_at ? `Scheduled ${date(r.scheduled_at)}. ` : ''}{r.completed_at ? `Completed ${date(r.completed_at)}.` : ''}</p>
        {(r.proof_before_url || r.proof_after_url) ? <div className="grid sm:grid-cols-2 gap-4 mt-4">
          {r.proof_before_url && <figure><img src={r.proof_before_url} alt="Before proof" className="rounded-xl w-full h-52 object-cover" /><figcaption className="text-slate-400 text-sm mt-2">Before</figcaption></figure>}
          {r.proof_after_url && <figure><img src={r.proof_after_url} alt="After proof" className="rounded-xl w-full h-52 object-cover" /><figcaption className="text-slate-400 text-sm mt-2">After</figcaption></figure>}
        </div> : <p className="text-slate-400 text-sm mt-3">Proof photos appear after completed work.</p>}
      </article>))}</div>
    </section>

    <div className={`${surface} p-6 md:p-8 mb-8`}>
      <h2 className="text-2xl font-bold text-white mb-5">How partner jobs move</h2>
      <div className="space-y-4">{stages.map(([t,d],i)=>(<div key={t} className="flex gap-4"><div className="h-9 w-9 shrink-0 rounded-full bg-emerald-500 text-black font-bold flex items-center justify-center">{i+1}</div><div><p className="text-white font-semibold">{t}</p><p className="text-slate-400 text-sm">{d}</p></div></div>))}</div>
    </div>
    <div className={`text-center ${surface} p-8`}>
      <h2 className="text-2xl font-bold text-white mb-3">Ready to start with one property?</h2>
      <p className="text-slate-300 mb-5">Send the first property and timeline. We review scope, capacity, and insurance requirements, then reply with next steps before approval.</p>
      <a href="/partners" onClick={()=>trackAnalyticsEvent('partner_cta_click',{source:'dashboard_footer'})} className="inline-flex min-h-[52px] items-center bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-lg rounded-full px-8 py-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black">Request a partner quote</a>
      <p className="text-slate-400 mt-5">Which property should we look at first?</p>
    </div>
  </div></div></SiteChrome>);
}
