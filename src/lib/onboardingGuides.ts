// Optional step-by-step onboarding guides (client quote + vendor setup).
// Design insights from TaskEasy / LawnStarter provider onboarding:
//  - visible progress ("Step X of N", "N steps from your first job")
//  - say WHY each step exists (legal, payout, routing) before asking for data
//  - eligibility/requirements up front, unlock framing, payout shown early
// GSL difference: vendor prices the job (pricing assistant learns), client
// prepays to lock the slot, before/after proof photos on every job.

export interface GuideStep {
  title: string;      // question hook
  what: string;       // what happens on this step
  why: string;        // why we ask
  unlocks: string;    // what finishing it unlocks
}

export interface OnboardingGuide {
  id: 'client-quote' | 'vendor-setup';
  heading: string;
  intro: string;
  steps: GuideStep[];
}

export const CLIENT_QUOTE_GUIDE: OnboardingGuide = {
  id: 'client-quote',
  heading: 'How does your quote work?',
  intro: 'Four quick steps. No account needed, no obligation, and a real local pro prices your job from your photos.',
  steps: [
    {
      title: 'Who do we send the price to?',
      what: 'Your name, email, and phone so we can send your priced quote and coordinate the visit.',
      why: 'Quotes are priced by a person, not a robot, so we need a way to reach you with questions.',
      unlocks: 'Your quote gets priced within 1 business day.',
    },
    {
      title: 'What does your yard need?',
      what: 'Pick the services you want: cleanup, mulch, hedges, recurring lawn care, pressure washing, trash-out, and more.',
      why: 'This routes your request only to vendors who actually do that work in your area.',
      unlocks: 'The right pro sees your job, not everybody.',
    },
    {
      title: 'Where is the property?',
      what: 'Address, lot size, and anything that affects the work: gates, slopes, pets, parking.',
      why: 'Size and access are the biggest price drivers. Accurate details mean no surprise changes later.',
      unlocks: 'A price that holds, locked in when you pay.',
    },
    {
      title: 'Can we see it?',
      what: 'Add up to 6 photos and any notes. Front, back, and the problem areas help most.',
      why: 'Photos let the pro price it right the first time, without a site visit or guesswork.',
      unlocks: 'Submit, get your price, prepay to lock your slot. Before and after proof photos come with every job.',
    },
  ],
};

export const VENDOR_SETUP_GUIDE: OnboardingGuide = {
  id: 'vendor-setup',
  heading: 'How do you start getting jobs?',
  intro: 'Six setup steps, then you are eligible for paid, prepaid jobs in your trades and areas. You price your work. We bring the clients, billing, and proof system.',
  steps: [
    {
      title: 'What is your business?',
      what: 'Business name, description, and years in business. This is what clients see.',
      why: 'Clients approve faster when they know who is coming. It also starts your vendor record.',
      unlocks: 'Your public vendor profile.',
    },
    {
      title: 'Who is showing up?',
      what: 'A clear profile photo of you or your crew.',
      why: 'Homeowners let strangers onto their property. A real photo builds trust and cuts cancellations.',
      unlocks: 'Higher accept rates on your offers.',
    },
    {
      title: 'Where do you work, and what do you do?',
      what: 'Your trades (landscaping, pressure washing, trash-out, and more), service ZIPs, and radius.',
      why: 'You only see jobs that match your trades and route. No bidding wars, no junk leads.',
      unlocks: 'Job offers filtered to your specialties and area.',
    },
    {
      title: 'Are you licensed for regulated work?',
      what: 'License number and certifications, required for trades like irrigation and tree work.',
      why: 'North Carolina requires licenses for some work. We cannot assign regulated jobs without them.',
      unlocks: 'Eligibility for licensed-trade jobs.',
    },
    {
      title: 'Are you insured?',
      what: 'Insurance provider, policy number, and expiration. Pressure washing, trash-out, gutters, and similar trades require coverage.',
      why: 'It protects you, the client, and GreenScape Lux if something gets damaged. Expired coverage pauses those jobs automatically.',
      unlocks: 'Approval for insurance-gated trades.',
    },
    {
      title: 'How do you get paid?',
      what: 'Connect Stripe with your bank account for payouts. Clients prepay before you start.',
      why: 'No chasing invoices. Your payout is released after the job is complete with before and after proof photos and approved.',
      unlocks: 'You are eligible to claim your first prepaid job.',
    },
  ],
};

export const GUIDES: Record<OnboardingGuide['id'], OnboardingGuide> = {
  'client-quote': CLIENT_QUOTE_GUIDE,
  'vendor-setup': VENDOR_SETUP_GUIDE,
};

export const guideStorageKey = (id: OnboardingGuide['id']) => `gsl_guide_dismissed_${id}`;

/** Auto-open only on first visit; once dismissed it stays a manual "?" button. */
export function shouldAutoShowGuide(id: OnboardingGuide['id'], storage: Pick<Storage, 'getItem'> | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(guideStorageKey(id)) !== '1';
  } catch {
    return false;
  }
}

export function stepsRemaining(guide: OnboardingGuide, currentStep: number): number {
  return Math.max(0, guide.steps.length - Math.min(Math.max(currentStep, 1), guide.steps.length));
}
