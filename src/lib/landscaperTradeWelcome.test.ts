import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { landscaperWelcomeTemplate } from '../../supabase/functions/_shared/emailTemplates';
import { VENDOR_TRADES, normalizeSpecialties } from './vendorTrades';

const base = { name: 'Jamie Operator', email: 'jamie@example.com' };

describe('trade-catered landscaper welcome template', () => {
  it('falls back to the generic copy when no trade is set', () => {
    const html = landscaperWelcomeTemplate({ ...base });
    expect(html).toContain('Start receiving premium landscaping jobs');
    expect(html).not.toContain('You signed up for');
    const unknown = landscaperWelcomeTemplate({ ...base, specialties: ['not_a_trade'] });
    expect(unknown).toContain('Start receiving premium landscaping jobs');
  });

  it('caters to pressure washing: jobs line, insurance note, final step', () => {
    const html = landscaperWelcomeTemplate({ ...base, specialties: ['pressure_washing'] });
    expect(html).toContain('You signed up for');
    expect(html).toContain('Pressure Washing');
    expect(html).toContain('driveway, sidewalk, and siding soft wash jobs');
    expect(html).toContain('verified and unexpired insurance must be on file before assignments');
    expect(html).toContain('Start receiving Pressure Washing jobs');
    expect(html).not.toContain('Start receiving premium landscaping jobs');
  });

  it('trade variants also carry no confirmation number (backend only)', () => {
    const html = landscaperWelcomeTemplate({ ...base, specialties: ['pressure_washing'] });
    expect(html).not.toContain('Confirmation Number');
    expect(html).not.toMatch(/GSL-PRO-\d{6}/);
  });

  it('caters to trash-out: haul-off line like the trash-out lane', () => {
    const html = landscaperWelcomeTemplate({ ...base, specialties: ['trash_out_junk'] });
    expect(html).toContain('Trash-Out &amp; Junk Hauling');
    expect(html).toContain('trash-out and junk haul-off jobs');
    expect(html).toContain('dump receipt on every job');
    expect(html).toContain('Start receiving Trash-Out &amp; Junk Hauling jobs');
  });

  it('lists every selected trade and lets the primary trade drive the final step', () => {
    const html = landscaperWelcomeTemplate({ ...base, specialties: ['landscaping', 'pressure_washing'] });
    expect(html).toContain('Landscaping &amp; Lawn Care, Pressure Washing');
    expect(html).toContain('Start receiving Landscaping &amp; Lawn Care jobs');
  });

  it('keeps the guardrails: no coverage claims about GSL, no volume promises', () => {
    for (const specialties of [['pressure_washing'], ['tree_partner'], ['trash_out_junk'], ['hardscape']]) {
      const lower = landscaperWelcomeTemplate({ ...base, specialties }).toLowerCase();
      expect(lower).not.toContain('we are insured');
      expect(lower).not.toContain('licensed and insured');
      expect(lower).not.toContain('guaranteed');
      expect(lower).not.toContain('jobs every week');
    }
  });
});

describe('trade catalog additions (Dec 25, 2026)', () => {
  it('offers the full approved trade list including hardscape and other', () => {
    const ids = VENDOR_TRADES.map((t) => t.id);
    for (const id of ['landscaping', 'pressure_washing', 'tree_partner', 'hardscape', 'leaf_cleanup', 'trash_out_junk', 'other']) {
      expect(ids).toContain(id);
    }
  });

  it('normalizes hardscape aliases', () => {
    expect(normalizeSpecialties(['Pavers'])).toEqual(['hardscape']);
    expect(normalizeSpecialties(['Hardscape'])).toEqual(['hardscape']);
  });
});

describe('trade welcome wiring', () => {
  it('edge function accepts specialties and passes them to the template', () => {
    const fn = readFileSync('supabase/functions/landscaper-signup-email/index.ts', 'utf8');
    expect(fn).toContain('specialties');
    expect(fn).toContain('specialties: tradeIds');
  });

  it('wizard sends the catered welcome only when trades are first saved', () => {
    const src = readFileSync('src/components/landscaper/ProfileCompletionWizard.tsx', 'utf8');
    expect(src).toContain('hadSpecialties');
    expect(src).toContain('supabase.functions.invoke(EDGE_FN_LANDSCAPER_SIGNUP');
    expect(src).toContain('specialties: formData.specialties');
  });
});
