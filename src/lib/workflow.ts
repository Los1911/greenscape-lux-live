import { isPayoutEligible } from './jobLifecycleContract';
export const WORKFLOW_SLA = { priceHours:24, quoteReminderHours:[24,72], quoteExpireDays:14, reviewHours:24, recurringGenerateDaysBefore:3 } as const;
export interface WorkflowJob { id:string; status?:string|null; payment_status?:string|null; client_paid?:boolean|null; payout_status?:string|null; payout_amount?:number|null; is_test_data?:boolean|null; created_at?:string|null; priced_at?:string|null; quote_expires_at?:string|null; quote_expired_at?:string|null; scheduled_date?:string|null; assigned_to?:string|null; landscaper_id?:string|null; client_contacted_at?:string|null; arrival_window_start?:string|null; completed_at?:string|null; review_due_at?:string|null; before_photo_url?:string|null; after_photo_url?:string|null; customer_name?:string|null; client_email?:string|null; recurring_series_id?:string|null; payout_frozen?:boolean|null }
const ms=(d?:string|null)=>d?new Date(d).getTime():NaN;
export function quoteStage(job:WorkflowJob,now=new Date()){
 if(job.quote_expired_at) return 'expired' as const;
 const priced=ms(job.priced_at); if(!Number.isFinite(priced)) return (now.getTime()-ms(job.created_at)>WORKFLOW_SLA.priceHours*36e5?'price_overdue':'awaiting_price') as const;
 const ageH=(now.getTime()-priced)/36e5;
 if(ageH>=WORKFLOW_SLA.quoteExpireDays*24) return 'expire_due' as const;
 if(ageH>=72) return 'reminder_72h_due' as const;
 if(ageH>=24) return 'reminder_24h_due' as const;
 return 'priced' as const;
}
export type ExceptionKind='quote_price_overdue'|'quote_reminder'|'quote_expire'|'unpaid'|'paid_no_contact'|'paid_no_schedule'|'unassigned'|'overdue'|'pending_review'|'review_overdue'|'missing_photos'|'payout_ready'|'job_blocked';
export interface WorkflowException{kind:ExceptionKind;jobId:string;label:string;detail:string;test:boolean}
export function buildWorkflowExceptions(jobs:WorkflowJob[],now=new Date(),photoCounts:Record<string,{before:number;after:number}>={}):WorkflowException[]{
 const out:WorkflowException[]=[]; const add=(kind:ExceptionKind,j:WorkflowJob,detail:string)=>out.push({kind,jobId:j.id,label:j.customer_name||j.client_email||j.id.slice(0,8),detail,test:j.is_test_data===true});
 for(const j of jobs){ const s=j.status||''; if(['cancelled','expired'].includes(s)) continue;
  if(['pending','quoted','priced'].includes(s)&&j.payment_status!=='paid'){const q=quoteStage(j,now);
   if(q==='price_overdue')add('quote_price_overdue',j,'Quote not priced within 24 hours');
   else if(q==='expire_due')add('quote_expire',j,'Priced quote reached 14 days; expire, do not delete');
   else if(q.startsWith('reminder'))add('quote_reminder',j,q==='reminder_72h_due'?'72 hour quote reminder due':'24 hour quote reminder due');
   else if(['priced','quoted'].includes(s))add('unpaid',j,'Priced and awaiting client prepay');}
  const paid=j.payment_status==='paid'||j.client_paid===true;
  if(paid&&['priced','quoted','available','scheduled','assigned'].includes(s)){
   if(!j.client_contacted_at)add('paid_no_contact',j,'Paid; same day client contact not recorded');
   if(!j.scheduled_date||!j.arrival_window_start)add('paid_no_schedule',j,'Paid; scheduled date or arrival window missing');
   if(!j.assigned_to&&!j.landscaper_id)add('unassigned',j,'Paid and unassigned');}
  if(paid&&['assigned','scheduled'].includes(s)&&j.scheduled_date&&ms(j.scheduled_date)<now.getTime())add('overdue',j,'Paid scheduled date passed and job still open');
  if(['completed_pending_review','pending_review','flagged_review'].includes(s)){const due=ms(j.review_due_at)||ms(j.completed_at)+24*36e5;
   add(now.getTime()>due?'review_overdue':'pending_review',j,now.getTime()>due?'Admin review over 24 hour SLA':'Awaiting admin review');
   const p=photoCounts[j.id]; const before=(p?.before||0)+(j.before_photo_url?1:0),after=(p?.after||0)+(j.after_photo_url?1:0);
   if(!j.is_test_data&&(!before||!after))add('missing_photos',j,`Proof incomplete: before ${before}, after ${after}`);}
  if(s==='blocked')add('job_blocked',j,'Operator exception open; admin decision needed, payout frozen');
  if(isPayoutEligible(j).eligible)add('payout_ready',j,'Approved completed job; payout ready for admin release');
 }
 return out;
}
export function recurringPaymentDue(nextDate:string,now=new Date()){const d=new Date(nextDate+'T12:00:00Z');return d.getTime()-now.getTime()<=WORKFLOW_SLA.recurringGenerateDaysBefore*864e5;}
