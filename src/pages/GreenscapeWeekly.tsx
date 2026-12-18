import React, { useState } from 'react';
import SiteChrome from '@/components/SiteChrome';
import { supabase } from '@/lib/supabase';

const trades = ['Landscaping','Lawn care','Leaf cleanup','Hedges','Mulch / pine straw','Pressure washing','Trash out / junk','Gutters','Irrigation','Tree partner','Other'];
const input = 'w-full rounded-lg bg-slate-900 border border-slate-700 px-4 py-3 text-white placeholder:text-slate-500 focus:outline-none focus:border-green-400';
const label = 'block text-sm font-medium text-slate-200 mb-1';

export default function GreenscapeWeekly() {
  const [f, setF] = useState({name:'',business:'',email:'',phone:'',trade:'Leaf cleanup',zips:'',capacity:'',insurance:'',stripe:'',equipment:'',emailConsent:false,smsConsent:false});
  const [state, setState] = useState<'idle'|'sending'|'done'|'error'>('idle');
  const [msg, setMsg] = useState('');
  const set = (k:string,v:any)=>setF(s=>({...s,[k]:v}));
  async function submit(e:React.FormEvent){
    e.preventDefault();
    if(!f.emailConsent){setState('error');setMsg('Please check the email consent box so we can send Greenscape Weekly.');return;}
    setState('sending');
    const { error } = await supabase.rpc('gsl_landscaper_weekly_signup', {
      p_name:f.name.trim(), p_business_name:f.business.trim(), p_email:f.email.trim(),
      p_phone:f.phone.trim(), p_trade:f.trade, p_service_zips:f.zips.trim(),
      p_weekly_capacity:f.capacity.trim(), p_has_insurance:f.insurance,
      p_stripe_ready:f.stripe, p_equipment:f.equipment.trim(),
      p_email_consent:f.emailConsent, p_sms_consent:f.smsConsent,
    });
    if(error){setState('error');setMsg('Signup did not go through. Please check your details and try again, or call/text (980) 746-3836.');}
    else{setState('done');}
  }
  if(state==='done') return (<SiteChrome><div className="py-16 px-6"><div className="max-w-2xl mx-auto text-center bg-slate-900/60 border border-slate-800 rounded-2xl p-10">
    <h1 className="text-4xl font-bold text-green-400 mb-4">You are on the founding list.</h1>
    <p className="text-slate-300 text-lg">Welcome to Greenscape Weekly Charlotte. First issue covers what Charlotte homeowners are buying right now, and what to price before you roll.</p>
    <p className="text-slate-400 mt-4">Question for you: what service is filling your schedule this week?</p>
  </div></div></SiteChrome>);
  return (<SiteChrome><div className="py-12 px-6"><div className="max-w-3xl mx-auto">
    <div className="text-center mb-10">
      <p className="text-green-400 font-semibold tracking-wide uppercase text-sm mb-3">Free founding list · Charlotte operators</p>
      <h1 className="text-4xl md:text-5xl font-bold text-white mb-4">What are Charlotte homeowners buying right now?</h1>
      <p className="text-slate-300 text-lg">Greenscape Weekly is a free 5 minute weekly email for Charlotte landscapers: seasonal demand, new equipment, pricing tips, route hacks, and founding operator job types GreenScape Lux is recruiting for.</p>
      <p className="text-slate-400 mt-3">No lead fees. No paid tier today. Prepaid client jobs, clear scope before acceptance, payout after proof when jobs open.</p>
    </div>
    <form onSubmit={submit} className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6 md:p-8 space-y-5">
      <div className="grid md:grid-cols-2 gap-5">
        <div><label className={label}>Your name *</label><input required className={input} value={f.name} onChange={e=>set('name',e.target.value)} autoComplete="name" /></div>
        <div><label className={label}>Business name</label><input className={input} value={f.business} onChange={e=>set('business',e.target.value)} autoComplete="organization" /></div>
        <div><label className={label}>Email *</label><input required type="email" className={input} value={f.email} onChange={e=>set('email',e.target.value)} autoComplete="email" /></div>
        <div><label className={label}>Phone</label><input type="tel" className={input} value={f.phone} onChange={e=>set('phone',e.target.value)} autoComplete="tel" /></div>
        <div><label className={label}>Main trade *</label><select className={input} value={f.trade} onChange={e=>set('trade',e.target.value)}>{trades.map(t=><option key={t}>{t}</option>)}</select></div>
        <div><label className={label}>Service ZIPs</label><input className={input} placeholder="28215, 28262, 28078" value={f.zips} onChange={e=>set('zips',e.target.value)} /></div>
        <div><label className={label}>Weekly capacity</label><input className={input} placeholder="Example: 8 jobs a week" value={f.capacity} onChange={e=>set('capacity',e.target.value)} /></div>
        <div><label className={label}>Equipment owned</label><input className={input} placeholder="Mower, blower, trailer, pressure washer" value={f.equipment} onChange={e=>set('equipment',e.target.value)} /></div>
        <div><label className={label}>Do you have insurance?</label><select className={input} value={f.insurance} onChange={e=>set('insurance',e.target.value)}><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option><option value="in_progress">In progress</option></select></div>
        <div><label className={label}>Stripe payout ready?</label><select className={input} value={f.stripe} onChange={e=>set('stripe',e.target.value)}><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option><option value="not_sure">Not sure</option></select></div>
      </div>
      <label className="flex gap-3 text-slate-300 text-sm leading-relaxed"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={f.emailConsent} onChange={e=>set('emailConsent',e.target.checked)} />
        <span>Yes, email me Greenscape Weekly and founding operator updates from GreenScape Lux. I can unsubscribe anytime. See our <a className="text-green-400 underline" href="/privacy">Privacy Policy</a>. *</span></label>
      <label className="flex gap-3 text-slate-300 text-sm leading-relaxed"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={f.smsConsent} onChange={e=>set('smsConsent',e.target.checked)} />
        <span>Optional: text me about founding operator openings. Message frequency varies, rates may apply, reply STOP to opt out, HELP for help. Consent is not a condition of joining. See <a className="text-green-400 underline" href="/sms-consent">SMS Consent</a>.</span></label>
      {state==='error' && <p className="text-red-300 bg-red-950/50 border border-red-900 rounded-lg p-3">{msg}</p>}
      <button disabled={state==='sending'} className="w-full bg-green-500 hover:bg-green-400 disabled:opacity-60 text-slate-950 font-bold text-lg rounded-lg py-4">{state==='sending'?'Joining…':'Join the free founding list'}</button>
      <p className="text-center text-slate-400">Which Charlotte areas do you cover best?</p>
    </form>
  </div></div></SiteChrome>);
}
