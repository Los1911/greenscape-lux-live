import React,{useState} from 'react';
import {supabase} from '@/lib/supabase';
export default function PartnerAIAssistantPanel(){
 const [q,setQ]=useState('');const [a,setA]=useState('');const [busy,setBusy]=useState(false);const [err,setErr]=useState('');
 async function ask(){if(!q.trim())return;setBusy(true);setErr('');
  const {data,error}=await supabase.functions.invoke('partner-ai-assistant',{body:{question:q}});
  setBusy(false);if(error){setErr(error.message);return;}setA(data.answer||'');}
 return <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6 md:p-8 mb-8 text-left">
  <h2 className="text-2xl font-bold text-white mb-2">Partner AI Assistant</h2>
  <p className="text-slate-400 text-sm mb-4">Read and explain only. It cannot quote, schedule, or access private data. What would you like explained?</p>
  <textarea value={q} onChange={e=>setQ(e.target.value)} rows={3} className="w-full rounded bg-slate-950 p-3 text-white" placeholder="How do partner jobs move?"/>
  <button disabled={busy} onClick={ask} className="mt-3 bg-green-500 text-slate-950 font-bold rounded-lg px-5 py-2 disabled:opacity-50">{busy?'Thinking...':'Ask'}</button>
  {err&&<p className="text-red-400 mt-2">{err}</p>}{a&&<p className="text-slate-200 mt-4 whitespace-pre-wrap">{a}</p>}
 </div>;
}
