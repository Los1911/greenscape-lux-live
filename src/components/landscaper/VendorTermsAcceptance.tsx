import React,{useEffect,useState} from 'react';
import {useSupabaseClient} from '@/lib/ConfigContext';
import {Button} from '@/components/ui/button';
import {Checkbox} from '@/components/ui/checkbox';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {VENDOR_AGREEMENT_VERSION,VENDOR_TERMS_SUMMARY} from '@/lib/vendorTerms';

export function VendorTermsAcceptance({onAccepted}:{onAccepted?:(accepted:boolean)=>void}){
 const supabase=useSupabaseClient();
 const [loading,setLoading]=useState(true); const [saving,setSaving]=useState(false);
 const [acceptedAt,setAcceptedAt]=useState<string|null>(null); const [signerName,setSignerName]=useState('');
 const [checked,setChecked]=useState(false); const [error,setError]=useState('');
 useEffect(()=>{let live=true;(async()=>{const {data,error}=await supabase.rpc('gsl_my_vendor_terms_status');if(!live)return;if(error){setError('Vendor agreement acceptance is not available yet. Approval stays blocked until it is recorded.');onAccepted?.(false)}else{const row=Array.isArray(data)?data[0]:data;setAcceptedAt(row?.accepted_at||null);if(row?.signer_name)setSignerName(row.signer_name);onAccepted?.(!!row?.accepted_at)}setLoading(false)})();return()=>{live=false}},[]);
 const accept=async()=>{if(!checked||signerName.trim().length<2){setError('Enter your full name and check the acceptance box.');return}setSaving(true);setError('');const {data,error}=await supabase.rpc('gsl_accept_vendor_terms',{p_signer_name:signerName.trim(),p_agreement_version:VENDOR_AGREEMENT_VERSION,p_user_agent:navigator.userAgent});setSaving(false);if(error){setError(error.message||'Could not record acceptance.');onAccepted?.(false);return}const row=Array.isArray(data)?data[0]:data;setAcceptedAt(row?.accepted_at||new Date().toISOString());onAccepted?.(true)};
 if(loading)return <div className="rounded-xl border border-emerald-500/25 p-4 text-sm text-emerald-200">Checking vendor agreement status...</div>;
 if(acceptedAt)return <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm text-emerald-100"><strong>Vendor agreement accepted.</strong> Version {VENDOR_AGREEMENT_VERSION} · {new Date(acceptedAt).toLocaleString()} · <a className="underline" href="/vendor-agreement" target="_blank" rel="noreferrer">Read agreement</a></div>;
 return <section aria-label="Vendor agreement acceptance" className="space-y-4 rounded-2xl border border-amber-500/40 bg-amber-500/5 p-4 sm:p-5">
  <div><h3 className="text-lg font-bold text-amber-100">Before approval: vendor agreement</h3><p className="text-sm text-amber-100/70">Plain summary only. The full agreement controls. Approval is blocked until acceptance is recorded.</p></div>
  <ul className="list-disc space-y-2 pl-5 text-sm text-emerald-100/90">{VENDOR_TERMS_SUMMARY.map(x=><li key={x}>{x}</li>)}</ul>
  <p className="text-sm"><a className="text-emerald-300 underline" href="/vendor-agreement" target="_blank" rel="noreferrer">Read the full Vendor Agreement</a> <span className="text-emerald-200/50">Version {VENDOR_AGREEMENT_VERSION}</span></p>
  <div><Label className="text-emerald-300">Full legal name *</Label><Input value={signerName} onChange={e=>setSignerName(e.target.value)} placeholder="Type your full name" className="bg-black/40 border-emerald-500/30 text-emerald-100"/></div>
  <label className="flex items-start gap-3 text-sm text-emerald-100"><Checkbox checked={checked} onCheckedChange={v=>setChecked(v===true)}/><span>I have read and accept the Vendor Agreement and understand I am an independent contractor with no guaranteed job volume.</span></label>
  {error&&<p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
  <Button type="button" onClick={accept} disabled={saving||!checked||signerName.trim().length<2} className="w-full bg-emerald-500 text-black hover:bg-emerald-400 disabled:opacity-50">{saving?'Recording acceptance...':'Accept vendor agreement'}</Button>
 </section>;
}
