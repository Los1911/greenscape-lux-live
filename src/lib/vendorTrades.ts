/** Canonical vendor trade catalog: signup selection, specialties matching, insurance/license gates, client scope, price floors. Specialties stored as trade ids in landscapers.specialties. */
export interface VendorTrade{id:string;label:string;clientServices:string[];scope:string;priceFloor:number;priceUnit:string;insuranceRequired:boolean;licenseRequired:boolean;evaluationRequired:boolean;partnerOnly:boolean}
const t=(id:string,label:string,clientServices:string[],scope:string,priceFloor:number,priceUnit:string,insuranceRequired=false,licenseRequired=false,evaluationRequired=false,partnerOnly=false):VendorTrade=>({id,label,clientServices,scope,priceFloor,priceUnit,insuranceRequired,licenseRequired,evaluationRequired,partnerOnly});
export const VENDOR_TRADES:VendorTrade[]=[
 t('landscaping','Landscaping & Lawn Care',['Lawn Maintenance','Weekly or Biweekly Recurring Maintenance','Weed Control','Flower Bed Installation and Design','Full Landscape Renovation'],'Mowing, edging, trimming, blowing, recurring routes, bed upkeep. No chemical application without license.',65,'visit'),
 t('mulch_pine_straw','Mulch & Pine Straw',['Mulch Installation','Pine Straw Installation','Rock Installation'],'Bed prep and install. Materials prepaid or client supplied.',180,'job (mulch $90/yd, pine straw $10/bale)'),
 t('hedge_shrub','Hedge & Shrub Trimming',['Hedge and Shrub Trimming'],'Shaping/reduction, debris as quoted.',65,'visit'),
 t('leaf_cleanup','Leaf & Seasonal Cleanup',['Leaf Removal','Seasonal Cleanups (Fall/Spring)','Winter Yard Prep','Yard Waste Disposal'],'Leaf removal, seasonal reset, organic debris. No household trash unless trash-out booked.',95,'visit'),
 t('sod','Sod Installation',['Sod Installation'],'Site prep and sod install, materials prepaid.',350,'job',true,false,true),
 t('aeration_overseed','Aeration & Overseeding',['Aeration & Overseeding'],'Core aeration and overseeding, seed prepaid or client supplied.',175,'visit'),
 t('irrigation','Irrigation',['Irrigation System Installation','Irrigation Repair'],'Licensed partner only, permits/backflow rules apply.',250,'job',true,true,true,true),
 t('tree_partner','Tree Work (Partner)',['Tree Removal','Tree Trimming & Pruning','Stump Grinding','Land Clearing'],'Partner only, arborist credentials/insurance/disposal verified.',200,'job',true,true,true,true),
 t('pressure_washing','Pressure Washing',['Pressure Washing'],'Driveways, sidewalks, siding soft wash. No roof work unless separately insured/quoted.',175,'job',true),
 t('trash_out_junk','Trash-Out & Junk Haul-Off',['Trash-Out & Junk Haul-Off'],'Junk haul-off, lawful disposal, dump receipt. No hazardous materials, no eviction entry without legal authorization.',150,'load',true,false,true),
 t('gutters','Gutter Cleaning',['Gutter Cleaning'],'Gutter clearing/downspout flush, ladder safety.',125,'visit',true),
 t('holiday_lighting','Holiday Lighting',['Holiday Lighting'],'Install/takedown/storage as quoted, ladder/electrical safety.',250,'job',true,false,true),
 t('commercial_hoa','Commercial / HOA',['HOA or Multi-Property Contracts','Airbnb / Rental Property Lawn Services'],'Multi-property routes, written scope, COI, service levels.',500,'contract',true,false,true),
 t('property_flip','Property Flip Cleanups',['Property Flip Cleanups (Real Estate Ready)'],'Real-estate-ready cleanup, trash-out disposal rules apply.',400,'job',true,false,true),
 t('hardscape','Hardscape & Pavers',['Hardscape Installation','Paver Patios & Walkways','Retaining Walls'],'Patios, walkways, retaining walls as quoted. Materials prepaid or client supplied.',500,'job',true,false,true),
 t('other','Other Services',[],'Work outside the listed trades, scoped per job after review.',0,'job'),
];
export const VENDOR_TRADE_IDS=VENDOR_TRADES.map(x=>x.id);
const byId=new Map(VENDOR_TRADES.map(x=>[x.id,x]));
const svc=new Map<string,VendorTrade>(); for(const x of VENDOR_TRADES)for(const s of x.clientServices)svc.set(s.toLowerCase(),x);
const ALIASES:Record<string,string>={'lawn care':'landscaping','mowing':'landscaping','mulch':'mulch_pine_straw','pine straw':'mulch_pine_straw','hedge trimming':'hedge_shrub','leaf removal':'leaf_cleanup','aeration':'aeration_overseed','arborist':'tree_partner','power washing':'pressure_washing','trash out':'trash_out_junk','junk removal':'trash_out_junk','haul off':'trash_out_junk','debris removal':'trash_out_junk','gutters':'gutters','hoa':'commercial_hoa','commercial':'commercial_hoa','property flip':'property_flip','pavers':'hardscape','paver patio':'hardscape','retaining walls':'hardscape'};
export function normalizeSpecialties(input?:string[]|null):string[]{if(!input)return[];const out=new Set<string>();for(const raw of input){const k=String(raw).trim().toLowerCase().replace(/[\s-]+/g,'_');if(byId.has(k)){out.add(k);continue}const sp=String(raw).trim().toLowerCase();if(ALIASES[sp])out.add(ALIASES[sp]);else{const tr=svc.get(sp);if(tr)out.add(tr.id)}}return[...out]}
export function tradeForService(s?:string|null){return s?svc.get(s.trim().toLowerCase()):undefined}
export function jobTrades(job:{service_type?:string|null;service_name?:string|null;selected_services?:string[]|null}){const seen=new Map<string,VendorTrade>();for(const n of[job.service_type,job.service_name,...(job.selected_services||[])]){const tr=tradeForService(n);if(tr)seen.set(tr.id,tr)}return[...seen.values()]}
export interface VendorGateInput{approved?:boolean|null;specialties?:string[]|null;insurance_verified?:boolean|null;insurance_file_url?:string|null;insurance_expiration?:string|null;certifications?:string|null;stripe_connect_id?:string|null;vendor_terms_accepted?:boolean|null;business_name?:string|null;service_zip_codes?:string|null;service_radius?:number|null}
export function insuranceCurrent(v:VendorGateInput,now=new Date()){if(!(v.insurance_verified||v.insurance_file_url))return false;return!(v.insurance_expiration&&new Date(v.insurance_expiration)<now)}
export function approvalBlockers(v:VendorGateInput):string[]{const b:string[]=[];const trades=normalizeSpecialties(v.specialties).map(id=>byId.get(id)!);if(!v.business_name)b.push('Business name missing');if(!trades.length)b.push('No trade/service selected');if(!v.service_zip_codes&&!v.service_radius)b.push('Service area missing');if(!v.stripe_connect_id)b.push('Stripe payout setup missing');if(v.vendor_terms_accepted!==true)b.push('Vendor agreement acceptance missing');if(trades.some(x=>x.insuranceRequired)&&!insuranceCurrent(v))b.push('Verified, unexpired insurance required for selected trades');if(trades.some(x=>x.licenseRequired)&&!v.certifications)b.push('License/certification required for selected trades');return b}
export function vendorCanDoJob(v:VendorGateInput,job:{service_type?:string|null;service_name?:string|null;selected_services?:string[]|null}){if(!v.approved)return{canAccept:false,reason:'Vendor not approved'};const trades=jobTrades(job);if(!trades.length)return{canAccept:true};const mine=new Set(normalizeSpecialties(v.specialties));const missing=trades.filter(x=>!mine.has(x.id));if(missing.length)return{canAccept:false,reason:`Not signed up for: ${missing.map(x=>x.label).join(', ')}`};if(trades.some(x=>x.insuranceRequired)&&!insuranceCurrent(v))return{canAccept:false,reason:'Verified, unexpired insurance required for this job'};if(trades.some(x=>x.licenseRequired)&&!v.certifications)return{canAccept:false,reason:'License/certification required for this job'};return{canAccept:true}}
export function specialtyMatchScore(specialties:string[]|null|undefined,serviceType:string){const tr=tradeForService(serviceType);const mine=normalizeSpecialties(specialties);if(tr&&mine.includes(tr.id))return 25;return mine.length?0:5}

/** Trade-specific dashboard labels, checklists, add-ons, and price lock (Dec 15, 2026). */
export const TRADE_CHECKLISTS:Record<string,string[]> = {
 landscaping:['Before photos of front, sides, back','Mow, edge, trim, blow hard surfaces','After photos from same angles'],
 mulch_pine_straw:['Before photos of beds','Bed prep, install to quoted depth/coverage','After photos, material count noted'],
 hedge_shrub:['Before photos of each hedge/shrub','Shape/reduce as quoted, clear clippings','After photos from same angles'],
 leaf_cleanup:['Before photos of leaf coverage','Remove leaves and organic debris as quoted','After photos, curb/edge clear'],
 sod:['Before photos and prep area','Install sod, seams tight, first watering noted','After photos, care instructions left'],
 aeration_overseed:['Before photos','Core aerate and overseed as quoted','After photos, watering note left'],
 irrigation:['Before photos and zone check','Repair/install as quoted, test every zone touched','After photos, controller settings noted'],
 tree_partner:['Before photos, drop zone clear','Tree/stump work as quoted, debris plan followed','After photos, site left safe'],
 pressure_washing:['Before photos of every surface','Protect plants/outlets, wash/soft-wash as quoted, no roof work unless separately insured','After photos from same angles, runoff clear'],
 trash_out_junk:['Before photos of every load area','Haul only quoted items, no hazardous materials, no entry without legal authorization','After photos and dump receipt uploaded'],
 gutters:['Before photos if safely reachable','Clear gutters, flush downspouts, ladder safety','After photos, debris bagged/removed as quoted'],
 holiday_lighting:['Before photos of install area','Install/takedown as quoted, ladder and electrical safety, test every run','After photos lit at dusk if possible'],
 commercial_hoa:['Before photos per property/area','Work to written scope and service levels','After photos per property/area, exceptions noted'],
 property_flip:['Before photos room by room / area by area','Cleanup to real-estate-ready scope, lawful disposal','After photos room by room, dump receipt if hauled'],
};
export function tradeLabels(job:{service_type?:string|null;service_name?:string|null;selected_services?:string[]|null}):string[]{return jobTrades(job).map(x=>x.label)}
export function tradeChecklist(job:{service_type?:string|null;service_name?:string|null;selected_services?:string[]|null}):string[]{const out:string[]=[];for(const tr of jobTrades(job))for(const s of TRADE_CHECKLISTS[tr.id]||[])if(!out.includes(s))out.push(s);return out.length?out:['Before photos','Complete quoted scope','After photos from same angles']}
export interface TradeAddon{value:string;label:string;priceRange:string;trade:string}
const A=(trade:string,value:string,label:string,priceRange:string):TradeAddon=>({trade,value,label,priceRange});
export const TRADE_ADDONS:TradeAddon[]=[
 A('landscaping','extra_trimming','Extra Trimming/Edging','$15-$50'),A('landscaping','weed_treatment','Weed Treatment','$30-$80'),A('landscaping','fertilizer_application','Fertilizer Application','$40-$100'),A('landscaping','pest_treatment','Pest Treatment','$45-$125'),
 A('mulch_pine_straw','mulch_spreading','Extra Mulch/Pine Straw','$50-$150'),A('hedge_shrub','hedge_shaping','Extra Hedge Shaping','$40-$120'),A('leaf_cleanup','leaf_cleanup','Extra Leaf Cleanup','$35-$100'),A('leaf_cleanup','debris_removal','Organic Debris Removal','$25-$75'),
 A('sod','sod_patch','Sod Patch Repair','$75-$200'),A('aeration_overseed','extra_seed','Extra Seed/Overseed Area','$50-$150'),A('irrigation','irrigation_check','Irrigation System Check','$25-$60'),A('irrigation','extra_zone_repair','Extra Zone Repair','$75-$250'),
 A('tree_partner','stump_grinding','Stump Grinding','$100-$300'),A('tree_partner','debris_removal','Tree Debris Haul-Off','$75-$250'),
 A('pressure_washing','driveway_wash','Driveway Wash','$75-$200'),A('pressure_washing','sidewalk_wash','Sidewalk/Walkway Wash','$50-$150'),A('pressure_washing','siding_soft_wash','Siding Soft Wash','$150-$400'),A('pressure_washing','fence_deck_rinse','Fence/Deck Rinse','$75-$250'),
 A('trash_out_junk','extra_load','Extra Load','$150-$350'),A('trash_out_junk','appliance_removal','Appliance Removal','$75-$200'),A('trash_out_junk','furniture_removal','Furniture Removal','$75-$250'),A('trash_out_junk','dump_run','Extra Dump Run','$100-$250'),
 A('gutters','downspout_flush','Downspout Flush/Unclog','$40-$120'),A('gutters','gutter_guard_check','Gutter Guard Check','$40-$100'),
 A('holiday_lighting','extra_strand','Extra Light Strand/Run','$50-$150'),A('holiday_lighting','takedown_storage','Takedown and Storage','$100-$300'),
 A('commercial_hoa','extra_property','Extra Property/Area','Varies'),A('property_flip','deep_clean_area','Extra Deep-Clean Area','$100-$300'),A('property_flip','extra_load','Extra Trash-Out Load','$150-$350'),
];
export function addonsForJob(job:{service_type?:string|null;service_name?:string|null;selected_services?:string[]|null},specialties?:string[]|null):TradeAddon[]{const ids=new Set(jobTrades(job).map(x=>x.id));if(!ids.size)for(const id of normalizeSpecialties(specialties))ids.add(id);const out=TRADE_ADDONS.filter(a=>ids.has(a.trade));const seen=new Set<string>();const dedup=out.filter(a=>seen.has(a.value)?false:(seen.add(a.value),true));return [...dedup,{value:'other',label:'Other Service',priceRange:'Varies',trade:'other'}]}
export interface PriceLockJob{admin_price?:number|null;priced_at?:string|null;payment_status?:string|null;paid_at?:string|null;price?:number|null}
export function isPriceLocked(job:PriceLockJob):boolean{return job.payment_status==='paid'||!!job.paid_at||(typeof job.admin_price==='number'&&job.admin_price>0)||!!job.priced_at}
export function priceLockReason(job:PriceLockJob):string|null{if(job.payment_status==='paid'||job.paid_at)return 'Price locked: client has paid';if((typeof job.admin_price==='number'&&job.admin_price>0)||job.priced_at)return 'Price locked: quote already priced';return null}
export function vendorDashboardTitle(specialties?:string[]|null):string{const ids=normalizeSpecialties(specialties);if(ids.length===1)return `${byId.get(ids[0])!.label} Dashboard`;if(ids.length>1)return 'Vendor Dashboard';return 'Vendor Dashboard'}
