import { describe, expect, it } from 'vitest';
import { buildPartnerInsights } from './partnerInsights';

describe('partner insights', () => {
  it('honest empty state', () => {
    const x = buildPartnerInsights([], new Date('2026-12-20T12:00:00Z'));
    expect(x.propertiesCount).toBe(0);
    expect(x.spend).toBe(0);
    expect(x.averageTurnaroundDays).toBeNull();
    expect(x.seasonalNextService).toMatch(/No next service yet/);
  });
  it('computes real metrics only', () => {
    const x = buildPartnerInsights([
      { id:'1', property:'1 A St Charlotte NC 28215', status:'completed', created_at:'2026-12-01T00:00:00Z', completed_at:'2026-12-05T00:00:00Z', quoted_amount:200, proof_before_url:'b', proof_after_url:'a', is_recurring:true, next_service_at:'2027-01-10T00:00:00Z' },
      { id:'2', property:'1 A St Charlotte NC 28215', status:'completed', created_at:'2026-12-06T00:00:00Z', completed_at:'2026-12-08T00:00:00Z', quoted_amount:100 },
      { id:'3', property:'2 B St Charlotte NC 28215', status:'quoted', quoted_amount:999 },
    ], new Date('2026-12-20T12:00:00Z'));
    expect(x.propertiesCount).toBe(2);
    expect(x.openRequests).toBe(1);
    expect(x.completedRequests).toBe(2);
    expect(x.spend).toBe(300);
    expect(x.averageTurnaroundDays).toBe(3);
    expect(x.proofPhotoCount).toBe(2);
    expect(x.repeatPropertyCount).toBe(1);
    expect(x.recurringCount).toBe(1);
    expect(x.zipDensity[0]).toEqual({ zip:'28215', properties:2, requests:3 });
  });
  it('excludes closed and removed requests from every metric (SIM Dec 22, 2026)', () => {
    const x = buildPartnerInsights([
      { id:'a', property:'201 Rental St Charlotte NC 28201', service:'Recurring property care', status:'new', is_recurring:true },
      { id:'b', property:'202 Rental St Charlotte NC 28202', service:'Recurring property care', status:'new' },
      { id:'c', property:'203 Rental St Charlotte NC 28203', service:'Vacant property trash-out / cleanout', status:'closed', quoted_amount:900, is_recurring:true },
      { id:'d', property:'204 Rental St Charlotte NC 28204', service:'Lawn care', status:'removed', quoted_amount:500 },
    ], new Date('2026-12-22T12:00:00Z'));
    expect(x.propertiesCount).toBe(2);
    expect(x.openRequests).toBe(2);
    expect(x.recurringCount).toBe(1);
    expect(x.trashOutRequests).toBe(0);
    expect(x.spend).toBe(0);
    expect(x.zipDensity.map(z=>z.zip)).toEqual(['28201','28202']);
  });
});
