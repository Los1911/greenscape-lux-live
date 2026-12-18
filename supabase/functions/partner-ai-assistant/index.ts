// Partner AI Assistant: read/explain only, no private data, no actions.
import { corsHeaders } from "../_shared/cors.ts";
const hits=new Map<string,number[]>();
const json=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:corsHeaders});
const GROUNDING=[
 {id:"partner:stages",text:"Partner jobs move: Received, Reviewing scope, Quoted, Approved, Scheduled, Proof. Timing confirmed after approval, never promised from a form."},
 {id:"partner:access",text:"Partner dashboard access opens after first approved partner job. Until then start with a quote request at /partners."},
 {id:"partner:proof",text:"Before and after proof is the goal for completed jobs; proof appears after completed work."},
 {id:"partner:limits",text:"Assistant is read and explain only. It cannot quote, schedule, approve, pay, or access private property/client data. GreenScape Lux reviews scope before quoting."}];
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS") return new Response("ok",{headers:corsHeaders});
 if(req.method!=="POST") return json({error:"POST only"},405);
 const ip=req.headers.get("x-forwarded-for")||"unknown"; const now=Date.now();
 const recent=(hits.get(ip)||[]).filter(t=>now-t<3600000);
 if(recent.length>=20) return json({error:"Rate limit"},429); hits.set(ip,[...recent,now]);
 let body:any; try{body=await req.json()}catch{return json({error:"Invalid JSON"},400)}
 const q=String(body?.question||"").trim().slice(0,1000); if(!q) return json({error:"Question required"},400);
 const citations=GROUNDING.map(g=>({source:g.id}));
 const key=Deno.env.get("ANTHROPIC_API_KEY"); let answer="",model="fallback";
 if(key){ model=Deno.env.get("ANTHROPIC_MODEL")||"claude-3-5-haiku-latest";
  const r=await fetch("https://api.anthropic.com/v1/messages",{method:"POST",headers:{"x-api-key":key,"anthropic-version":"2023-06-01","content-type":"application/json"},
   body:JSON.stringify({model,max_tokens:500,system:"GreenScape Lux partner assistant for realtors/property managers. Read/explain only, answer from grounding, cite [source], no price/slot/insurance promises, direct to /partners for quote.",messages:[{role:"user",content:GROUNDING.map(g=>`[${g.id}] ${g.text}`).join("\n")+`\nQuestion: ${q}`}]})});
  const d=await r.json(); if(!r.ok) return json({error:"AI provider error"},502);
  answer=d.content?.map((c:any)=>c.text||"").join("")||"";
 } else answer="Partner jobs move Received to Reviewing scope to Quoted to Approved to Scheduled to Proof [partner:stages]. Access opens after your first approved partner job [partner:access]. Start at /partners, which property should we look at first?";
 return json({answer,citations,model,read_only:true});
});
