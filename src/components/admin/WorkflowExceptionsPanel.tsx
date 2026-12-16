import React,{useEffect,useMemo,useState} from 'react';
import {supabase} from '@/lib/supabase';import {buildWorkflowExceptions,WorkflowJob} from '@/lib/workflow';
import {Card,CardContent} from '@/components/ui/card';import {Badge} from '@/components/ui/badge';import {Button} from '@/components/ui/button';
const COLS='id,status,payment_status,client_paid,payout_status,payout_amount,is_test_data,created_at,priced_at,scheduled_date,assigned_to,landscaper_id,completed_at,before_photo_url,after_photo_url,customer_name,client_email,recurring_series_id,payout_frozen';
const NEW=',quote_expires_at,quote_expired_at,client_contacted_at,arrival_window_start,review_due_at';
export function WorkflowExceptionsPanel(){const[jobs,setJobs]=useState<WorkflowJob[]>([]);const[photos,setPhotos]=useState<Record<string,{before:number;after:number}>>({});const[err,setErr]=useState('');const[loading,setLoading]=useState(true);
const load=async()=>{setLoading(true);let r=await supabase.from('jobs').select(COLS+NEW).neq('status','cancelled').order('created_at',{ascending:false}).limit(500);
 if(r.error&&/quote_expires_at|client_contacted_at|review_due_at/.test(r.error.message))r=await supabase.from('jobs').select(COLS).neq('status','cancelled').order('created_at',{ascending:false}).limit(500);
 if(r.error){setErr(r.error.message);setLoading(false);return} const rows=(r.data||[]) as unknown as WorkflowJob[];setJobs(rows);
 const ids=rows.filter(j=>['completed_pending_review','pending_review','flagged_review'].includes(j.status||'')).map(j=>j.id);
 if(ids.length){const p=await supabase.from('job_photos').select('job_id,type,photo_type').in('job_id',ids);const m:Record<string,{before:number;after:number}>={};for(const x of (p.data||[]) as any[]){m[x.job_id]??={before:0,after:0};const t=x.photo_type||x.type;if(t==='before'||t==='after')m[x.job_id][t as 'before'|'after']++}setPhotos(m)}
 setErr('');setLoading(false)};
 useEffect(()=>{load()},[]);const ex=useMemo(()=>buildWorkflowExceptions(jobs,new Date(),photos),[jobs,photos]);
 const counts=useMemo(()=>ex.reduce((a,e)=>(a[e.kind]=(a[e.kind]||0)+1,a),{} as Record<string,number>),[ex]);
 return <Card className="m-4 border-emerald-500/20 bg-gray-950"><CardContent className="p-4 space-y-3">
 <div className="flex items-center justify-between"><div><h2 className="font-bold text-emerald-300">Workflow Exceptions</h2><p className="text-xs text-gray-400">Quote aging, unpaid, overdue, unassigned, review SLA, proof, payout ready. Read only; no client contact or money movement.</p></div><Button size="sm" variant="outline" onClick={load}>Refresh</Button></div>
 {loading?<p className="text-sm text-gray-400">Loading…</p>:err?<p className="text-sm text-red-300">{err}</p>:ex.length===0?<p className="text-sm text-emerald-300">All clear.</p>:<>
 <div className="flex flex-wrap gap-2">{Object.entries(counts).map(([k,v])=><Badge key={k} variant="outline">{k.replaceAll('_',' ')}: {v}</Badge>)}</div>
 <div className="space-y-2 max-h-96 overflow-auto">{ex.map((e,i)=><div key={e.jobId+e.kind+i} className="flex justify-between gap-3 rounded border border-gray-800 p-2 text-sm"><span><b className="text-gray-200">{e.label}</b>{e.test&&<Badge className="ml-2">TEST</Badge>}<span className="block text-gray-400">{e.detail}</span></span><Badge variant="outline">{e.kind.replaceAll('_',' ')}</Badge></div>)}</div></>}
 </CardContent></Card>}
export default WorkflowExceptionsPanel;
