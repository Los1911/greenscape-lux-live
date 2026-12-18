import React from 'react';
import PartnerAIAssistantPanel from '@/components/partner/PartnerAIAssistantPanel';
import SiteChrome from '@/components/SiteChrome';

const stages = [
  ['Received','Your property request is in.'],
  ['Reviewing scope','We check service, timeline, and fit before quoting.'],
  ['Quoted','Clear scope and price for your approval.'],
  ['Approved','Work moves forward only after approval and payment terms are set.'],
  ['Scheduled','Timing is confirmed after approval, never promised from a form.'],
  ['Proof','Before and after proof is the goal for completed jobs.'],
];
export default function PartnerDashboard(){
 return (<SiteChrome><div className="py-12 px-6"><div className="max-w-4xl mx-auto">
  <div className="text-center mb-10">
   <p className="text-green-400 font-semibold tracking-wide uppercase text-sm mb-3">GreenScape Lux · Partner dashboard</p>
   <h1 className="text-4xl md:text-5xl font-bold text-white mb-4">What property needs attention next?</h1>
   <p className="text-slate-300 text-lg">A simple partner view for realtors and property managers: properties, quote status, approvals, and proof, in one place as partner jobs open.</p>
   <p className="text-slate-400 mt-3">Partner access opens after your first approved partner job. Until then, start with a quote request and we review scope before anything is scheduled.</p>
  </div>
  <div className="grid md:grid-cols-3 gap-4 mb-8">
   <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6"><p className="text-green-400 font-bold mb-2">Properties</p><p className="text-slate-300 text-sm">Listings, rentals, and communities you send our way.</p><p className="text-slate-500 text-sm mt-3">No properties yet.</p></div>
   <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6"><p className="text-green-400 font-bold mb-2">Quote status</p><p className="text-slate-300 text-sm">Received, reviewing, quoted, approved, scheduled, proof.</p><p className="text-slate-500 text-sm mt-3">No active requests shown here yet.</p></div>
   <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6"><p className="text-green-400 font-bold mb-2">Proof</p><p className="text-slate-300 text-sm">Before and after photos for completed partner jobs.</p><p className="text-slate-500 text-sm mt-3">Proof appears after completed work.</p></div>
  </div>
  <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6 md:p-8 mb-8">
   <h2 className="text-2xl font-bold text-white mb-5">How partner jobs move</h2>
   <div className="space-y-4">{stages.map(([t,d],i)=>(<div key={t} className="flex gap-4"><div className="h-9 w-9 shrink-0 rounded-full bg-green-500 text-slate-950 font-bold flex items-center justify-center">{i+1}</div><div><p className="text-white font-semibold">{t}</p><p className="text-slate-400 text-sm">{d}</p></div></div>))}</div>
  </div>
  <PartnerAIAssistantPanel/>
  <div className="text-center bg-slate-900/60 border border-slate-800 rounded-2xl p-8">
   <h2 className="text-2xl font-bold text-white mb-3">Ready to start with one property?</h2>
   <p className="text-slate-300 mb-5">Send the first property and timeline. We review scope and reply with next steps before approval.</p>
   <a href="/partners" className="inline-block bg-green-500 hover:bg-green-400 text-slate-950 font-bold text-lg rounded-lg px-8 py-4">Request a partner quote</a>
   <p className="text-slate-400 mt-5">Which property should we look at first?</p>
  </div>
 </div></div></SiteChrome>);
}

