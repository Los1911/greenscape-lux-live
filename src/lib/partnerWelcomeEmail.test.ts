import { describe, expect, it } from 'vitest';
import { partnerWelcomeTemplate } from '../../supabase/functions/_shared/emailTemplates';

const html = partnerWelcomeTemplate({
  name: 'Jamie Realtor',
  email: 'jamie@example.com',
  confirmationNumber: 'GSL-PARTNER-123456',
  company: 'Example Realty',
});

describe('partner welcome email template', () => {
  it('includes the confirmation number, dashboard link, and support contacts', () => {
    expect(html).toContain('GSL-PARTNER-123456');
    expect(html).toContain('https://greenscapelux.com/partner-dashboard');
    expect(html).toContain('(980) 746-3836');
    expect(html).toContain('cmatthews@greenscapelux.com');
    expect(html).toContain('Example Realty');
  });

  it('explains the three steps and the bulk submit limit', () => {
    expect(html).toContain('You submit the property with photos');
    expect(html).toContain('photo quote with a clear price');
    expect(html).toContain('homeowner prepays');
    expect(html).toContain('notified at each step');
    expect(html).toContain('up to 25 properties');
    expect(html).toContain('one address per line');
  });

  it('states the closing gift terms without compensation or coverage claims', () => {
    expect(html).toContain('first cut is free for your buyer at closing');
    expect(html).toContain('funded by GreenScape Lux');
    expect(html).toContain('One per property, mowing only');
    const lower = html.toLowerCase();
    expect(lower).not.toContain('insured');
    expect(lower).not.toContain('licensed');
    expect(lower).not.toContain('commission');
    expect(lower).not.toContain('referral fee');
  });

  it('escapes user supplied fields', () => {
    const xss = partnerWelcomeTemplate({
      name: '<script>alert(1)</script>',
      email: 'a@b.com',
      confirmationNumber: 'GSL-PARTNER-000001',
    });
    expect(xss).not.toContain('<script>alert(1)</script>');
    expect(xss).toContain('&lt;script&gt;');
  });
});
