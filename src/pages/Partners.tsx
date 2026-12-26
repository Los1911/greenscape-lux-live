import React, { useEffect, useState } from 'react';
import SiteChrome from '@/components/SiteChrome';
import SignedInLaneCTA from '@/components/SignedInLaneCTA';
import { supabase } from '@/lib/supabase';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { getAttributionStamp } from '@/lib/sourceAttribution';
import { uploadPartnerPhotos } from '@/lib/partnerPhotoUpload';

const roles = ['Realtor','Property manager','HOA / community manager','Landlord / investor','Other'];
const timelines = ['','Flexible, no hard date','This week','Listing photos coming up','Closing or move-in date set','Urgent: needed within 48 hours'];
const services = ['Vacant property trash-out / cleanout','Listing prep / curb appeal','Turnover cleanup','Leaf cleanup','Lawn care','Hedges','Mulch / pine straw','Pressure washing','Recurring property care','Other'];
const input = 'w-full min-h-[44px] rounded-lg bg-teal-950/50 border border-emerald-500/30 px-4 py-3 text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-400 focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black';
const surface = 'bg-gradient-to-br from-teal-950/60 via-emerald-950/40 to-slate-950/60 border border-teal-400/25 rounded-2xl backdrop-blur shadow-[0_0_40px_rgba(20,184,166,0.08)]';
const linkCls = 'inline-flex min-h-[44px] items-center rounded-full px-3 text-emerald-300 underline underline-offset-4 font-semibold hover:text-emerald-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black';
const label = 'block text-sm font-medium text-slate-200 mb-1';

export default function Partners() {
  const [f, setF] = useState({name:'',company:'',role:'Realtor',email:'',phone:'',property:'',service:'Listing prep / curb appeal',timeline:'',properties:'',details:'',emailConsent:false,smsConsent:false});
  const [extraProperties, setExtraProperties] = useState('');
  const [sentCount, setSentCount] = useState(1);
  const [bulkWarning, setBulkWarning] = useState('');
  const [state, setState] = useState<'idle'|'sending'|'done'|'error'>('idle');
  const [msg, setMsg] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [photoWarning, setPhotoWarning] = useState('');
  const set = (k:string,v:any)=>setF(s=>({...s,[k]:v}));
  useEffect(()=>{ trackAnalyticsEvent('partner_page_view', { source: 'partners' }); },[]);
  async function submit(e:React.FormEvent){
    e.preventDefault();
    if(!f.emailConsent){setState('error');setMsg('Please check the contact consent box so we can reply about your quote request.');return;}
    setState('sending');
    const extras = extraProperties.split('\n').map(s=>s.trim()).filter(Boolean).slice(0,24);
    const allProperties = [f.property.trim(), ...extras];
    // Source attribution (Dec 26, 2026): first-touch UTMs/referrer,
    // stamped by the RPC onto the partner request (source column + UTMs).
    const stamp = getAttributionStamp();
    const base = {
      p_name:f.name.trim(), p_company:f.company.trim(), p_role:f.role,
      p_email:f.email.trim(), p_phone:f.phone.trim(),
      p_service:f.service, p_timeline:f.timeline.trim(),
      p_properties:f.properties.trim() || String(allProperties.length),
      p_details:f.details.trim(), p_email_consent:f.emailConsent, p_sms_consent:f.smsConsent,
      p_utm_source:stamp.utm_source, p_utm_medium:stamp.utm_medium, p_utm_campaign:stamp.utm_campaign,
      p_referrer:stamp.referrer, p_landing_page:stamp.landing_page, p_source:stamp.source,
    };
    const { error } = await supabase.rpc('gsl_partner_quote_request', { ...base, p_property: allProperties[0] });
    trackAnalyticsEvent('partner_quote_submit', { role: f.role, service: f.service, outcome: error ? 'error' : 'success' });
    if(error){setState('error');setMsg('Request did not go through. Please check your details and try again, or call/text (980) 746-3836.');}
    else{
      let sent = 1, failed = 0;
      for(const prop of extras){
        const r = await supabase.rpc('gsl_partner_quote_request', { ...base, p_property: prop });
        if(r.error) failed++; else sent++;
      }
      setSentCount(sent);
      if(failed) setBulkWarning(`${failed} of the additional propert${failed===1?'y':'ies'} did not go through. Please resend ${failed===1?'that address':'those addresses'} or call/text (980) 746-3836 so nothing is lost.`);
      trackAnalyticsEvent('partner_quote_bulk_submit', { sent, failed });
      if(photos.length){
        const up = await uploadPartnerPhotos(f.email.trim(), photos);
        if(!up.ok) setPhotoWarning('Your request went through, but the photos did not upload. Please email them to info@greenscapelux.com with your property address so they are not lost.');
      }
      setState('done');
    }
  }
  if(state==='done') return (<SiteChrome><div className="py-16 px-6"><div role="status" className={`max-w-2xl mx-auto text-center ${surface} p-10`}><h1 className="text-4xl font-bold text-emerald-400 mb-4">Quote request received.</h1>
    <p className="text-slate-300 text-base sm:text-lg">Thanks for reaching out to GreenScape Lux. We received {sentCount} property request{sentCount===1?'':'s'}. We will review the property details and reply about scope and next steps before any work is approved.</p>
    {bulkWarning && <p role="alert" className="text-amber-300 mt-4">{bulkWarning}</p>}
    {photoWarning && <p role="alert" className="text-amber-300 mt-4">{photoWarning}</p>}
    <p className="text-slate-400 mt-4">Question for you: is this a one property need, or the start of a regular route?</p>
    <div className="flex flex-col sm:flex-row gap-3 justify-center mt-6"><a className="inline-flex min-h-[52px] items-center justify-center bg-emerald-500 hover:bg-emerald-400 text-black font-bold rounded-full px-6 py-3" href="/portal-login?mode=signup&role=partner">Create free account</a><a className="inline-flex min-h-[52px] items-center justify-center border-2 border-emerald-400 text-emerald-300 font-bold rounded-full px-6 py-3" href="/portal-login?role=partner">Sign in</a></div>
  </div></div></SiteChrome>);
  return (<SiteChrome><div className="py-5 px-4 sm:py-10 sm:px-6"><div className="max-w-3xl mx-auto">
    <div className="text-center mb-8">
      <p className="text-emerald-400 font-semibold tracking-wide uppercase text-sm mb-3">GreenScape Lux for Realtors &amp; Property Managers</p>
      <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold text-white mb-3">Need a Charlotte yard ready before photos, tenants, or closing?</h1>
      <p className="text-slate-300 text-base sm:text-lg">Realtors and property managers can request a GreenScape Lux quote for listing prep, turnover cleanup, curb appeal, and recurring property care. Coverage is confirmed by ZIP code before a quote is approved, so include the property ZIP with your request.</p>
      <SignedInLaneCTA lane="partner">
        <section aria-label="Realtor and property manager account" className={`mt-5 ${surface} p-5 sm:p-6 text-center`}>
          <h2 className="text-2xl font-bold text-white mb-2">Realtor or property manager?</h2>
          <p className="text-slate-300 mb-5">Create your account now to track properties, quotes, proof, and introductions in one place. Requests sent with this email appear in your dashboard once verified. For realtors, property managers, HOA managers, landlords, and investors.</p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <a className="inline-flex min-h-[52px] flex-1 items-center justify-center bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-lg rounded-full px-6 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black" onClick={()=>trackAnalyticsEvent('partner_account_click',{source:'partners_signup'})} href="/portal-login?mode=signup&role=partner">Create free account</a>
            <a className="inline-flex min-h-[52px] flex-1 items-center justify-center border-2 border-emerald-400 text-emerald-300 hover:bg-emerald-500/10 font-bold text-lg rounded-full px-6 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black" onClick={()=>trackAnalyticsEvent('partner_account_click',{source:'partners_signin'})} href="/portal-login?role=partner">Sign in</a>
          </div>
          <a className={`${linkCls} mt-3`} onClick={()=>trackAnalyticsEvent('partner_account_click',{source:'partners_dashboard'})} href="/partner-dashboard">Go to your properties</a>
          <p className="text-slate-400 text-sm mt-2">No account needed to request a quote below.</p>
        </section>
      </SignedInLaneCTA>
      <div className={`mt-8 text-left ${surface} p-6`}>
        <h2 className="text-2xl font-bold text-white mb-2">Vacant property trash-out, cleanout, and curb appeal reset?</h2>
        <p className="text-slate-300">Send the property and timeline for a scoped quote. Before and after photo proof, clear price first, and prepay before scheduling. Operator capacity and insurance requirements are checked before approval, and scheduling is confirmed only after approval and prepay.</p>
      </div>
      <p className="text-slate-400 mt-3">Send the property, service, and timeline. We review scope first, then reply with next steps and clear pricing before approval. No work starts from this form alone.</p>
    </div>
    <div className="grid md:grid-cols-3 gap-4 mb-8 text-center">
      <div className={`${surface} p-5`}><p className="text-emerald-400 font-bold mb-2">One request</p><p className="text-slate-300 text-sm">Tell us the property, service, and date you are working toward.</p></div>
      <div className={`${surface} p-5`}><p className="text-emerald-400 font-bold mb-2">Clear scope</p><p className="text-slate-300 text-sm">Quote and scope are reviewed before you approve anything.</p></div>
      <div className={`${surface} p-5`}><p className="text-emerald-400 font-bold mb-2">Proof minded</p><p className="text-slate-300 text-sm">Built around before and after proof for completed jobs.</p></div>
    </div>
    <form onSubmit={submit} className={`${surface} p-6 md:p-8 space-y-5`}>
      <div className="grid md:grid-cols-2 gap-5">
        <div><label className={label} htmlFor="partner-name">Your name *</label><input required id="partner-name" className={input} value={f.name} onChange={e=>set('name',e.target.value)} autoComplete="name" /></div>
        <div><label className={label} htmlFor="partner-company">Company / brokerage</label><input id="partner-company" className={input} value={f.company} onChange={e=>set('company',e.target.value)} autoComplete="organization" /></div>
        <div><label className={label} htmlFor="partner-role">I am a *</label><select id="partner-role" className={input} value={f.role} onChange={e=>set('role',e.target.value)}>{roles.map(r=><option key={r}>{r}</option>)}</select></div>
        <div><label className={label} htmlFor="partner-email">Email *</label><input required type="email" id="partner-email" className={input} value={f.email} onChange={e=>set('email',e.target.value)} autoComplete="email" /></div>
        <div><label className={label} htmlFor="partner-phone">Phone</label><input type="tel" id="partner-phone" className={input} value={f.phone} onChange={e=>set('phone',e.target.value)} autoComplete="tel" /></div>
        <div><label className={label} htmlFor="partner-property">Property address or ZIP *</label><input required id="partner-property" className={input} placeholder="Charlotte property or ZIP" value={f.property} onChange={e=>set('property',e.target.value)} /></div>
        <div><label className={label} htmlFor="partner-service">Service needed *</label><select id="partner-service" className={input} value={f.service} onChange={e=>set('service',e.target.value)}>{services.map(s=><option key={s}>{s}</option>)}</select></div>
        <div><label className={label} htmlFor="partner-timeline">Timeline</label><select id="partner-timeline" className={input} value={f.timeline} onChange={e=>set('timeline',e.target.value)}>{timelines.map(t=><option key={t} value={t}>{t || 'Select a timeline'}</option>)}</select><p className="text-slate-400 text-sm mt-1">Urgent flags your request for faster review. A time slot is confirmed only after approval and prepay.</p></div>
        <div className="md:col-span-2"><label className={label} htmlFor="partner-extra-properties">More properties? Add one address per line (optional)</label><textarea id="partner-extra-properties" className={input} rows={3} placeholder={'123 Main St, Charlotte, NC 28215\n456 Oak Ave, Charlotte, NC 28202'} value={extraProperties} onChange={e=>setExtraProperties(e.target.value)} /><p className="text-slate-400 text-sm mt-1">Property managers: paste your list and we create one request per property, same service and timeline, so each property is tracked on its own.</p></div>
        <div className="md:col-span-2"><label className={label} htmlFor="partner-properties">How many properties?</label><input id="partner-properties" className={input} placeholder="Example: 1 listing, or 12 rentals" value={f.properties} onChange={e=>set('properties',e.target.value)} /></div>
        <div className="md:col-span-2"><label className={label} htmlFor="partner-details">Property details</label><textarea id="partner-details" className={input} rows={4} placeholder="What does finished look like for this property?" value={f.details} onChange={e=>set('details',e.target.value)} /></div>
      </div>
      <div className="md:col-span-2"><label className={label} htmlFor="partner-photos">Property photos (optional, up to 6)</label><input id="partner-photos" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple className={input} onChange={e=>setPhotos(Array.from(e.target.files||[]).slice(0,6))} /><p className="text-slate-400 text-sm mt-1">Photos help us price it right the first time. They are stored privately and only used for your quote.</p></div>
      <label htmlFor="partner-email-consent" className="flex min-h-[44px] items-start gap-3 text-slate-300 text-sm leading-relaxed"><input id="partner-email-consent" type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black" checked={f.emailConsent} onChange={e=>set('emailConsent',e.target.checked)} />
        <span>Yes, contact me by email about this GreenScape Lux property quote request. See our <a className="text-emerald-300 underline underline-offset-4 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400" href="/privacy">Privacy Policy</a>. *</span></label>
      <label htmlFor="partner-sms-consent" className="flex min-h-[44px] items-start gap-3 text-slate-300 text-sm leading-relaxed"><input id="partner-sms-consent" type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black" checked={f.smsConsent} onChange={e=>set('smsConsent',e.target.checked)} />
        <span>Optional: text me about this request. Message frequency varies, rates may apply, reply STOP to opt out, HELP for help. Consent is not a condition of requesting a quote. See <a className="text-emerald-300 underline underline-offset-4 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400" href="/sms-consent">SMS Consent</a>.</span></label>
      {state==='error' && <p role="alert" className="text-red-300 bg-red-950/50 border border-red-900 rounded-lg p-3">{msg}</p>}
      <button disabled={state==='sending'} className="w-full min-h-[52px] bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-black font-bold text-lg rounded-full py-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black">{state==='sending'?'Sending…':'Request a quote'}</button>
      <p className="text-center text-slate-400">Prefer to talk first? Call or text (980) 746-3836. Which property should we look at first?</p>
    </form>
  </div></div></SiteChrome>);
}
