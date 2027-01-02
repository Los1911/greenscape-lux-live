import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REFERRAL_TERMS, type ClientRewardsSummary } from '@/lib/referralRewards';
import { REFERRAL_CARD_COLLAPSED_KEY } from '@/lib/referralSurfaces';
import { ReferralCard } from './ReferralCard';

const summary: ClientRewardsSummary = {
  referral_code: 'GSL-AB12CD34',
  referral_link_path: '/portal-login?mode=signup&ref=GSL-AB12CD34',
  points_balance: 500,
  credit_balance_cents: 500,
  next_expiration_at: null,
  friends: [],
  ledger: [],
  offers: [],
  terms: REFERRAL_TERMS,
};

vi.mock('@/lib/referralRewards', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/referralRewards')>();
  return {
    ...actual,
    loadClientRewards: vi.fn(async () => summary),
  };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function renderCard() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<ReferralCard />);
  });
  await act(async () => {});
}

function headerToggle(): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll('button')).find((el) =>
    (el.textContent || '').includes('Refer a neighbor, earn credit'),
  );
  if (!button) throw new Error('header toggle not found');
  return button as HTMLButtonElement;
}

async function clickToggle() {
  await act(async () => {
    headerToggle().dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('ReferralCard collapse', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('starts open by default, with the header and the body visible', async () => {
    await renderCard();
    expect(container.textContent).toContain('Refer a neighbor, earn credit');
    expect(container.textContent).toContain('Copy link');
    expect(container.textContent).toContain('View Rewards');
    expect(headerToggle().getAttribute('aria-expanded')).toBe('true');
  });

  it('collapse hides the body but not the header, and stores the choice', async () => {
    await renderCard();
    expect(container.textContent).toContain('Copy link');

    await clickToggle();

    expect(container.textContent).toContain('Refer a neighbor, earn credit');
    expect(container.textContent).not.toContain('Copy link');
    expect(container.textContent).not.toContain('View Rewards');
    expect(headerToggle().getAttribute('aria-expanded')).toBe('false');
    expect(window.localStorage.getItem(REFERRAL_CARD_COLLAPSED_KEY)).toBe('1');
  });

  it('a remembered collapsed choice starts the card collapsed on the next visit', async () => {
    window.localStorage.setItem(REFERRAL_CARD_COLLAPSED_KEY, '1');
    await renderCard();

    expect(container.textContent).toContain('Refer a neighbor, earn credit');
    expect(container.textContent).not.toContain('Copy link');
    expect(headerToggle().getAttribute('aria-expanded')).toBe('false');

    await clickToggle();
    expect(container.textContent).toContain('Copy link');
    expect(window.localStorage.getItem(REFERRAL_CARD_COLLAPSED_KEY)).toBe('0');
  });
});
