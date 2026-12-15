import React,{useEffect,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {supabase} from '@/lib/supabase';
import {useAuth} from '@/contexts/AuthContext';
export function ReviewReferralPrompt(){
 const {user}=useAuth(); const navigate=useNavigate(); const [job,setJob]=useState<any>(null);
 useEffect(()=>{if(!user)return;(async()=>{const {data}=await supabase.from('jobs').select('id,display_id,service_name,service_type,status,payment_status,completed_at,created_at,is_test_data').or(`client_user_id.eq.${user.id},user_id.eq.${user.id}`).eq('status','completed').eq('payment_status','paid').order('created_at',{ascending:false}).limit(5);const found=(data||[]).find((j:any)=>j.is_test_data!==true&&!localStorage.getItem(`gsl-review-referral-${j.id}`));setJob(found||null)})()},[user]);
 if(!job)return null;
 const dismiss=()=>{localStorage.setItem(`gsl-review-referral-${job.id}`,'1');setJob(null)};
 return <section className="mx-4 mt-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 sm:mx-6 lg:mx-8" aria-label="Review and referral">
  <h2 className="font-bold text-emerald-200">How did we do?</h2>
  <p className="mt-1 text-sm text-emerald-100/80">Your {job.service_name||job.service_type||'service'} is complete. A Google review helps neighbors trust GreenScape Lux. Know a neighbor who needs a reset? Share your referral code from Rewards.</p>
  <div className="mt-3 flex flex-wrap gap-2"><button className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-black" onClick={()=>navigate('/client-dashboard/rewards')}>Open Rewards and referral code</button><button className="rounded-lg border border-emerald-500/40 px-4 py-2 text-sm text-emerald-200" onClick={dismiss}>Not now</button></div>
 </section>;
}
