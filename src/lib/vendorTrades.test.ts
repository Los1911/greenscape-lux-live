import {describe,it,expect} from 'vitest';
import {VENDOR_TRADES,normalizeSpecialties,approvalBlockers,vendorCanDoJob,tradeForService} from './vendorTrades';
describe('vendorTrades',()=>{
 it('covers requested trades',()=>{expect(VENDOR_TRADES.map(t=>t.id)).toEqual(expect.arrayContaining(['pressure_washing','trash_out_junk','landscaping','mulch_pine_straw','hedge_shrub','irrigation','tree_partner','gutters','holiday_lighting','sod','aeration_overseed','leaf_cleanup','commercial_hoa','property_flip']))});
 it('normalizes legacy',()=>{expect(normalizeSpecialties(['Pressure Washing','junk removal','Lawn Maintenance'])).toEqual(['pressure_washing','trash_out_junk','landscaping'])});
 it('floors/gates',()=>{expect(tradeForService('Trash-Out & Junk Haul-Off')?.priceFloor).toBe(150);expect(tradeForService('Pressure Washing')?.insuranceRequired).toBe(true)});
 it('approval blockers',()=>{expect(approvalBlockers({business_name:'X',specialties:['pressure_washing'],service_radius:10}).join(' ')).toMatch(/Stripe/);expect(approvalBlockers({business_name:'X',specialties:['landscaping'],service_radius:10,stripe_connect_id:'a',vendor_terms_accepted:true})).toEqual([]);expect(approvalBlockers({business_name:'X',specialties:['landscaping'],service_radius:10,stripe_connect_id:'a'}).join(' ')).toMatch(/agreement/)});
 it('job gate',()=>{expect(vendorCanDoJob({approved:true,specialties:['landscaping']},{service_type:'Pressure Washing'}).canAccept).toBe(false);expect(vendorCanDoJob({approved:true,specialties:['pressure_washing'],insurance_verified:true},{service_type:'Pressure Washing'}).canAccept).toBe(true);expect(vendorCanDoJob({approved:true,specialties:['trash_out_junk'],insurance_verified:true,insurance_expiration:'2020-01-01'},{service_type:'Trash-Out & Junk Haul-Off'}).canAccept).toBe(false)});
});
import {tradeChecklist,addonsForJob,isPriceLocked,vendorDashboardTitle} from './vendorTrades';
describe('vendor dashboard',()=>{
 it('checklists per trade',()=>{expect(tradeChecklist({service_type:'Pressure Washing'}).join(' ')).toMatch(/soft-wash/);expect(tradeChecklist({service_type:'Trash-Out & Junk Haul-Off'}).join(' ')).toMatch(/dump receipt/)});
 it('addons per trade',()=>{expect(addonsForJob({service_type:'Pressure Washing'}).map(a=>a.value)).toContain('driveway_wash');expect(addonsForJob({service_type:'Trash-Out & Junk Haul-Off'}).map(a=>a.value)).toContain('extra_load');expect(addonsForJob({service_type:'Pressure Washing'}).map(a=>a.value)).not.toContain('weed_treatment')});
 it('price lock',()=>{expect(isPriceLocked({payment_status:'paid'})).toBe(true);expect(isPriceLocked({admin_price:175})).toBe(true);expect(isPriceLocked({price:175,payment_status:'unpaid'})).toBe(false)});
 it('dashboard title',()=>{expect(vendorDashboardTitle(['pressure_washing'])).toBe('Pressure Washing Dashboard');expect(vendorDashboardTitle(['landscaping','pressure_washing'])).toBe('Vendor Dashboard')});
});
