// H02 Admin AI Assistant: admin-only, read/explain only. No writes except usage log.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
const ADMIN_EMAILS = new Set(["cmatthews@greenscapelux.com","admin.1@greenscapelux.com"]);
const hits = new Map<string, number[]>();
const json=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:corsHeaders});
const GROUNDING=[
 {id:"help:dispatch-gate",text:"Dispatch-ready requires vendor agreement, Stripe payouts, insurance/license for trade, service areas, weekly capacity, availability, pricing bases, photo proof. Sell at most 80% of bench capacity."},
 {id:"help:verified-client",text:"Verified paying client means distinct non-test client with paid and completed/approved job, not cancelled/refunded, not signup or lead."},
 {id:"help:ai-limits",text:"This assistant is read and explain only. It cannot book, pay, refund, message, change prices, dispatch, or edit records."},
 {id:"schema:summary",text:"Core tables include jobs, quotes, landscapers, profiles, job_exceptions. Aggregate counts only are loaded here; no client private data."}];
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS") return new Response("ok",{headers:corsHeaders});
 if(req.method!=="POST") return json({error:"POST only"},405);
 const url=Deno.env.get("SUPABASE_URL")!, anon=Deno.env.get("SUPABASE_ANON_KEY")!, svc=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 const auth=req.headers.get("Authorization")||"";
 const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}});
 const {data:{user},error}=await userClient.auth.getUser();
 if(error||!user) return json({error:"Sign in required"},401);
 const admin=createClient(url,svc);
 const {data:profile}=await admin.from("profiles").select("role").eq("id",user.id).maybeSingle();
 if(!(ADMIN_EMAILS.has((user.email||"").toLowerCase())||profile?.role==="admin")) return json({error:"Admin only"},403);
 const now=Date.now(), recent=(hits.get(user.id)||[]).filter(t=>now-t<3600000);
 if(recent.length>=30) return json({error:"Rate limit: 30 questions/hour"},429);
 hits.set(user.id,[...recent,now]);
 let body:any; try{body=await req.json()}catch{return json({error:"Invalid JSON"},400)}
 const q=String(body?.question||"").trim().slice(0,2000);
 if(!q) return json({error:"Question required"},400);
 const counts:Record<string,number|null>={};
 for(const t of ["jobs","quotes","landscapers","job_exceptions"]){
   const {count}=await admin.from(t).select("*",{count:"exact",head:true}); counts[t]=count;
 }
 const citations=[...GROUNDING.map(g=>({source:g.id})),{source:"db:aggregate-counts",counts,at:new Date().toISOString()}];
 const context=GROUNDING.map(g=>`[${g.id}] ${g.text}`).join("\n")+`\n[db:aggregate-counts] ${JSON.stringify(counts)}`;
 let answer="", model="fallback", tokens=0;
 const key=Deno.env.get("ANTHROPIC_API_KEY");
 if(key){
   model=Deno.env.get("ANTHROPIC_MODEL")||"claude-3-5-haiku-latest";
   const r=await fetch("https://api.anthropic.com/v1/messages",{method:"POST",headers:{"x-api-key":key,"anthropic-version":"2023-06-01","content-type":"application/json"},
     body:JSON.stringify({model,max_tokens:700,system:"You are GreenScape Lux admin assistant. Read/explain only. Answer only from grounding, cite [source] ids, say when unsure, escalate to Carlos for decisions. Never claim you took an action.",messages:[{role:"user",content:`Grounding:\n${context}\n\nQuestion: ${q}`}]})});
   const d=await r.json();
   if(!r.ok) return json({error:"AI provider error",detail:d?.error?.message||r.status},502);
   answer=d.content?.map((c:any)=>c.text||"").join("")||""; tokens=(d.usage?.input_tokens||0)+(d.usage?.output_tokens||0);
 } else {
   answer=`AI provider is not configured yet (ANTHROPIC_API_KEY missing as a Supabase secret), so I can only show grounding. Counts: ${JSON.stringify(counts)}. See citations and escalate decisions to Carlos. [help:ai-limits] [db:aggregate-counts]`;
 }
 await admin.from("admin_ai_usage_log").insert({admin_id:user.id,model,tokens,question_chars:q.length,citations}).then(()=>{},()=>{});
 return json({answer,citations,model,read_only:true});
});
