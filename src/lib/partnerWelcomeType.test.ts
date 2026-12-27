import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { partnerWelcomeTemplate } from '../../supabase/functions/_shared/emailTemplates';

const base = {
  name: 'Jamie Partner',
  email: 'jamie@example.com',
  company: 'Example Realty',
};

describe('partner welcome type branching (Dec 25, 2026)', () => {
  it('realtor version leads with the closing gift', () => {
    const html = partnerWelcomeTemplate({ ...base, partnerType: 'Realtor' });
    expect(html).toContain('built for realtors');
    expect(html).toContain('first cut is free for your buyer at closing');
    expect(html).toContain('funded by GreenScape Lux');
    expect(html).toContain('One per property, mowing only');
    // The gift leads: it appears before the dashboard capability list.
    expect(html.indexOf('A closing gift for your buyers')).toBeLessThan(html.indexOf('What you can do in your dashboard'));
    // And it is not duplicated later.
    expect(html.split('A closing gift for your buyers').length - 1).toBe(1);
    expect(html).toContain('(980) 746-3836');
    expect(html).toContain('support.team@greenscapelux.com');
  });

  it('type variants also carry no confirmation number (backend only)', () => {
    for (const partnerType of ['Realtor', 'Property manager']) {
      const html = partnerWelcomeTemplate({ ...base, partnerType });
      expect(html).not.toContain('Confirmation Number');
      expect(html).not.toMatch(/GSL-PARTNER-\d{6}/);
    }
  });

  it('property manager version leads with bulk submit and turnovers', () => {
    const html = partnerWelcomeTemplate({ ...base, partnerType: 'Property manager' });
    expect(html).toContain('built for property managers');
    expect(html).toContain('Built for turnovers');
    expect(html.indexOf('Built for turnovers')).toBeLessThan(html.indexOf('What you can do in your dashboard'));
    expect(html).toContain('up to 25 properties');
    expect(html).toContain('one address per line');
    // The closing gift is still present, in its standard later position.
    expect(html).toContain('first cut is free for your buyer at closing');
    expect(html.indexOf('A closing gift for your buyers')).toBeGreaterThan(html.indexOf('How it works'));
  });

  it('falls back to the generic copy for other types and for unset type', () => {
    for (const partnerType of ['HOA / community manager', 'Landlord / investor', 'Other partner', 'Other', null, undefined]) {
      const html = partnerWelcomeTemplate({ ...base, partnerType });
      expect(html).toContain('built for realtors and property managers who need a yard handled');
      expect(html).not.toContain('Built for turnovers');
      expect(html.indexOf('A closing gift for your buyers')).toBeGreaterThan(html.indexOf('How it works'));
    }
  });

  it('normalizes case and separator variants', () => {
    expect(partnerWelcomeTemplate({ ...base, partnerType: 'realtor' })).toContain('built for realtors');
    expect(partnerWelcomeTemplate({ ...base, partnerType: 'property_manager' })).toContain('built for property managers');
  });

  it('keeps guardrails in every variant: no compensation, coverage, or slot claims', () => {
    for (const partnerType of ['Realtor', 'Property manager', null]) {
      const lower = partnerWelcomeTemplate({ ...base, partnerType }).toLowerCase();
      expect(lower).not.toContain('insured');
      expect(lower).not.toContain('licensed');
      expect(lower).not.toContain('commission');
      expect(lower).not.toContain('referral fee');
      expect(lower).not.toContain('guaranteed');
    }
  });
});

describe('partner type wiring', () => {
  it('signup passes the form partner_type to the welcome function', () => {
    const src = readFileSync('src/components/auth/UnifiedPortalAuth.tsx', 'utf8');
    expect(src).toContain('partner_type: formData.partnerType');
  });

  it('edge function forwards partner_type to the template', () => {
    const fn = readFileSync('supabase/functions/partner-signup-email/index.ts', 'utf8');
    expect(fn).toContain('partner_type');
    expect(fn).toContain('partnerType:');
  });
});
