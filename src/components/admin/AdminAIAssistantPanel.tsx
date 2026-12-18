import React,{useState} from 'react';
import {supabase} from '@/lib/supabase';
const QUICK=['Why is a job stuck?','What makes an operator dispatch-ready?','How do we count verified paying clients?'];
export default function AdminAIAssistantPanel(){
 const [q,setQ]=useState(''); const [a,setA]=useState(''); const [cites,setCites]=useState<any[]>([]); const [busy,setBusy]=useState(false); const [err,setErr]=useState('');
 async function ask(question=q){ if(!question.trim())return; setBusy(true);setErr('');
  const {data,error}=await supabase.functions.invoke('admin-ai-assistant',{body:{question}});
  setBusy(false); if(error){setErr(error.message);return;} setA(data.answer||''); setCites(data.citations||[]); }
 return <div className="rounded-xl border border-emerald-900 bg-black p-4 text-white">
  <h2 className="text-lg font-semibold text-emerald-400">Admin AI Assistant</h2>
  <p className="text-sm text-zinc-400">Read and explain only. It cannot book, pay, refund, message, dispatch, or edit records. What do you want explained?</p>
  <div className="my-3 flex flex-wrap gap-2">{QUICK.map(x=><button key={x} onClick={()=>{setQ(x);ask(x);}} className="rounded-full border border-emerald-800 px-3 py-1 text-sm">{x}</button>)}</div>
  <textarea value={q} onChange={e=>setQ(e.target.value)} rows={3} className="w-full rounded bg-zinc-900 p-2" placeholder="Ask about operations, gates, or counts"/>
  <button disabled={busy} onClick={()=>ask()} className="mt-2 rounded bg-emerald-600 px-4 py-2 disabled:opacity-50">{busy?'Thinking...':'Ask'}</button>
  {err&&<p className="mt-2 text-red-400">{err}</p>}
  {a&&<div className="mt-4 whitespace-pre-wrap rounded bg-zinc-900 p-3">{a}
   <div className="mt-3 flex gap-2"><button onClick={()=>navigator.clipboard.writeText(a)} className="text-emerald-400 text-sm">Copy</button>
   <button onClick={()=>ask()} className="text-emerald-400 text-sm">Regenerate</button></div>
   {!!cites.length&&<p className="mt-2 text-xs text-zinc-500">Sources: {cites.map(c=>c.source).join(', ')}</p>}</div>}
 </div>;
}
