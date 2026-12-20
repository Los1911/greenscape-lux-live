import React, { useState } from 'react';
import SiteChrome from '@/components/SiteChrome';
import { supabase } from '@/lib/supabase';

const roles = ['Realtor','Property manager','HOA / community manager','Landlord / investor','Other partner'];
const services = ['Vacant property trash-out','Cleanout','Curb appeal reset','Listing prep / curb appeal','Turnover cleanup','Leaf cleanup','Lawn care','Hedges','Mulch / pine straw','Pressure washing','Trash out / junk','Recurring property care','Other'];
const input = 'w-full rounded-lg bg-slate-900 border border-slate-700 px-4 py-3 text-white placeholder:text-slate-500 focus:outline-none focus:border-green-400';
const label = 'block text-sm font-medium text-slate-200 mb-1';

export default function Partners() {
  const [f, setF] = useState({name:'',company:'',role:'Realtor',email:'',phone:'',property:'',service:'Listing prep / curb appeal',timeline:'',properties:'',details:'',emailConsent:false,smsConsent:false});
  const [state, setState] = useState<'idle'|'sending'|'done'|'error'>('idle');
  const [msg, setMsg] = useState('');
  const set = (k:string,v:any)=>setF(s=>({...s,[k]:v}));
  async function submit(e:React.FormEvent){
    e.preventDefault();
    if(!f.emailConsent){setState('error');setMsg('Please check the contact consent box so we can reply about your quote request.');return;}
    setState('sending');
    const { error } = await supabase.rpc('gsl_partner_quote_request', {
      p_name:f.name.trim(), p_company:f.company.trim(), p_role:f.role,
      p_email:f.email.trim(), p_phone:f.phone.trim(), p_property:f.property.trim(),
      p_service:f.service, p_timeline:f.timeline.trim(), p_properties:f.properties.trim(),
      p_details:f.details.trim(), p_email_consent:f.emailConsent, p_sms_consent:f.smsConsent,
    });
    if(error){setState('error');setMsg('Request did not go through. Please check your details and try again, or call/text (980) 746-3836.');}
    else{setState('done');}
  }
  if(state==='done') return (<SiteChrome><div className="py-16 px-6"><div className="max-w-2xl mx-auto text-center bg-slate-900/60 border border-slate-800 rounded-2xl p-10">
    <h1 className="text-4xl font-bold text-green-400 mb-4">Quote request received.</h1>
    <p className="text-slate-300 text-lg">Thanks for reaching out to GreenScape Lux. We will review the property details and reply about scope and next steps before any work is approved.</p>
    <p className="text-slate-400 mt-4">Question for you: is this a one property need, or the start of a regular route?</p>
  </div></div></SiteChrome>);
  return (<SiteChrome><div className="py-12 px-6"><div className="max-w-3xl mx-auto">
    <div className="text-center mb-10">
      <p className="text-green-400 font-semibold tracking-wide uppercase text-sm mb-3">GreenScape Lux · Charlotte partners</p>
      <h1 className="text-4xl md:text-5xl font-bold text-white mb-4">Need a Charlotte yard ready before photos, tenants, or closing?</h1>
      <p className="text-slate-300 text-lg">Realtors and property managers can request a GreenScape Lux quote for listing prep, turnover cleanup, curb appeal, and recurring property care across Charlotte and surrounding areas.</p>
      <p className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-2"><a className="text-green-400 underline font-semibold" href="/portal-login?mode=signup&role=partner">Create partner account</a><a className="text-green-400 underline font-semibold" href="/portal-login?role=partner">Partner sign in</a><a className="text-green-400 underline font-semibold" href="/partner-dashboard">Partner dashboard</a></p>
      <div className="mt-8 text-left bg-slate-900/60 border border-green-900 rounded-2xl p-6">
        <h2 className="text-2xl font-bold text-white mb-2">Vacant property trash-out, cleanout, and curb appeal reset?</h2>
        <p className="text-slate-300">Send the property and timeline for a scoped quote. Before and after photo proof, clear price first, and prepay before scheduling. Operator capacity and insurance requirements are checked before approval, and no slot is promised from this form.</p>
      </div>
      <p className="text-slate-400 mt-3">Send the property, service, and timeline. We review scope first, then reply with next steps and clear pricing before approval. No work starts from this form alone.</p>
    </div>
    <div className="grid md:grid-cols-3 gap-4 mb-8 text-center">
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5"><p className="text-green-400 font-bold mb-2">One request</p><p className="text-slate-300 text-sm">Tell us the property, service, and date you are working toward.</p></div>
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5"><p className="text-green-400 font-bold mb-2">Clear scope</p><p className="text-slate-300 text-sm">Quote and scope are reviewed before you approve anything.</p></div>
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5"><p className="text-green-400 font-bold mb-2">Proof minded</p><p className="text-slate-300 text-sm">Built around before and after proof for completed jobs.</p></div>
    </div>
    <form onSubmit={submit} className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6 md:p-8 space-y-5">
      <div className="grid md:grid-cols-2 gap-5">
        <div><label className={label}>Your name *</label><input required className={input} value={f.name} onChange={e=>set('name',e.target.value)} autoComplete="name" /></div>
        <div><label className={label}>Company / brokerage</label><input className={input} value={f.company} onChange={e=>set('company',e.target.value)} autoComplete="organization" /></div>
        <div><label className={label}>I am a *</label><select className={input} value={f.role} onChange={e=>set('role',e.target.value)}>{roles.map(r=><option key={r}>{r}</option>)}</select></div>
        <div><label className={label}>Email *</label><input required type="email" className={input} value={f.email} onChange={e=>set('email',e.target.value)} autoComplete="email" /></div>
        <div><label className={label}>Phone</label><input type="tel" className={input} value={f.phone} onChange={e=>set('phone',e.target.value)} autoComplete="tel" /></div>
        <div><label className={label}>Property address or ZIP *</label><input required className={input} placeholder="Charlotte property or ZIP" value={f.property} onChange={e=>set('property',e.target.value)} /></div>
        <div><label className={label}>Service needed *</label><select className={input} value={f.service} onChange={e=>set('service',e.target.value)}>{services.map(s=><option key={s}>{s}</option>)}</select></div>
        <div><label className={label}>Timeline</label><input className={input} placeholder="Example: photos next week" value={f.timeline} onChange={e=>set('timeline',e.target.value)} /></div>
        <div className="md:col-span-2"><label className={label}>How many properties?</label><input className={input} placeholder="Example: 1 listing, or 12 rentals" value={f.properties} onChange={e=>set('properties',e.target.value)} /></div>
        <div className="md:col-span-2"><label className={label}>Property details</label><textarea className={input} rows={4} placeholder="What does finished look like for this property?" value={f.details} onChange={e=>set('details',e.target.value)} /></div>
      </div>
      <label className="flex gap-3 text-slate-300 text-sm leading-relaxed"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={f.emailConsent} onChange={e=>set('emailConsent',e.target.checked)} />
        <span>Yes, contact me by email about this GreenScape Lux partner quote request. See our <a className="text-green-400 underline" href="/privacy">Privacy Policy</a>. *</span></label>
      <label className="flex gap-3 text-slate-300 text-sm leading-relaxed"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={f.smsConsent} onChange={e=>set('smsConsent',e.target.checked)} />
        <span>Optional: text me about this request. Message frequency varies, rates may apply, reply STOP to opt out, HELP for help. Consent is not a condition of requesting a quote. See <a className="text-green-400 underline" href="/sms-consent">SMS Consent</a>.</span></label>
      {state==='error' && <p className="text-red-300 bg-red-950/50 border border-red-900 rounded-lg p-3">{msg}</p>}
      <button disabled={state==='sending'} className="w-full bg-green-500 hover:bg-green-400 disabled:opacity-60 text-slate-950 font-bold text-lg rounded-lg py-4">{state==='sending'?'Sending…':'Request a partner quote'}</button>
      <p className="text-center text-slate-400">Prefer to talk first? Call or text (980) 746-3836. Which property should we look at first?</p>
    </form>
  </div></div></SiteChrome>);
}
