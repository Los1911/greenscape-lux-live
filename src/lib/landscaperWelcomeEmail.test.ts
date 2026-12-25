import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { landscaperWelcomeTemplate } from '../../supabase/functions/_shared/emailTemplates';

const html = landscaperWelcomeTemplate({
  name: 'Jamie Operator',
  email: 'jamie@example.com',
  confirmationNumber: 'GSL-PRO-123456',
});

describe('landscaper welcome email template', () => {
  it('includes the confirmation number and the signup next steps', () => {
    expect(html).toContain('GSL-PRO-123456');
    expect(html).toContain('Welcome to the GreenScape Lux professional network');
    expect(html).toContain('Professional Setup wizard');
    expect(html).toContain('Upload required documentation');
    expect(html).toContain('Wait for admin approval');
    expect(html).toContain('Start receiving premium landscaping jobs');
  });

  it('makes no licensed or insured claims and promises no job volume', () => {
    const lower = html.toLowerCase();
    expect(lower).not.toContain('insured');
    expect(lower).not.toContain('licensed');
    expect(lower).not.toContain('guaranteed');
  });
});

describe('landscaper welcome wiring', () => {
  it('is invoked once at landscaper account creation in UnifiedPortalAuth', () => {
    const src = readFileSync('src/components/auth/UnifiedPortalAuth.tsx', 'utf8');
    expect(src).toContain('EDGE_FN_LANDSCAPER_SIGNUP');
    expect(src).toContain("roleIntent === 'landscaper' && data.user");
    expect(src).toContain('supabase.functions.invoke(EDGE_FN_LANDSCAPER_SIGNUP');
  });

  it('edge function keeps the approved subject and confirmation format', () => {
    const fn = readFileSync('supabase/functions/landscaper-signup-email/index.ts', 'utf8');
    expect(fn).toContain("Welcome to GreenScape Lux — You're In!");
    expect(fn).toContain('"GSL-PRO-"');
    expect(fn).toContain('landscaperWelcomeTemplate');
  });
});
