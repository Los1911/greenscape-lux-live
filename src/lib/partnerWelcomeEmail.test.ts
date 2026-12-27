import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { partnerWelcomeTemplate } from '../../supabase/functions/_shared/emailTemplates';

const html = partnerWelcomeTemplate({
  name: 'Jamie Realtor',
  email: 'jamie@example.com',
  company: 'Example Realty',
});

describe('partner welcome email template', () => {
  it('includes the dashboard link and support contacts', () => {
    expect(html).toContain('https://greenscapelux.com/partner-dashboard');
    expect(html).toContain('(980) 746-3836');
    expect(html).toContain('support.team@greenscapelux.com');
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

  it('carries NO confirmation number: the welcome ref is backend only (Dec 25, 2026)', () => {
    expect(html).not.toContain('Confirmation Number');
    expect(html).not.toMatch(/GSL-PARTNER-\d{6}/);
    expect(html.toLowerCase()).not.toContain('welcome_ref');
  });

  it('escapes user supplied fields', () => {
    const xss = partnerWelcomeTemplate({
      name: '<script>alert(1)</script>',
      email: 'a@b.com',
    });
    expect(xss).not.toContain('<script>alert(1)</script>');
    expect(xss).toContain('&lt;script&gt;');
  });
});

describe('partner welcome ref path', () => {
  it('function returns the STORED welcome_ref and never mints one', () => {
    const fn = readFileSync('supabase/functions/partner-signup-email/index.ts', 'utf8');
    expect(fn).not.toContain('Math.random');
    expect(fn).not.toContain('confirmationNumber');
    expect(fn).toContain('welcome_ref');
    expect(fn).toContain('partner_profiles');
    expect(fn).toContain('welcomeRef');
  });

  it('migration mints welcome_ref once per record via trigger and backfills', () => {
    const mig = readFileSync('supabase/migrations/20261225_welcome_ref_backend_only.sql', 'utf8');
    expect(mig).toContain('welcome_ref');
    expect(mig).toContain('GSL-PARTNER-');
    expect(mig).toContain('before insert on public.partner_profiles');
    expect(mig).toContain('before insert on public.landscapers');
  });
});
