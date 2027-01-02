import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COMPLETED_JOBS_COLLAPSED_KEY } from '@/lib/completedJobsCollapse';
import { CompletedJobsSection } from './CompletedJobsSection';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function renderSection() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <CompletedJobsSection count={3}>
        <div>Finished job list entry</div>
      </CompletedJobsSection>,
    );
  });
  await act(async () => {});
}

function headerToggle(): HTMLButtonElement {
  const button = container.querySelector('button');
  if (!button) throw new Error('header toggle not found');
  return button as HTMLButtonElement;
}

async function clickToggle() {
  await act(async () => {
    headerToggle().dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('CompletedJobsSection collapse', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('starts collapsed by default, with the header and count visible and the list hidden', async () => {
    await renderSection();
    expect(container.textContent).toContain('Completed');
    expect(container.textContent).toContain('3');
    expect(container.textContent).not.toContain('Finished job list entry');
    expect(headerToggle().getAttribute('aria-expanded')).toBe('false');
  });

  it('expand shows the list, and the choice is stored', async () => {
    await renderSection();
    await clickToggle();
    expect(container.textContent).toContain('Finished job list entry');
    expect(headerToggle().getAttribute('aria-expanded')).toBe('true');
    expect(window.localStorage.getItem(COMPLETED_JOBS_COLLAPSED_KEY)).toBe('0');
  });

  it('a remembered open choice starts the section open on the next visit', async () => {
    window.localStorage.setItem(COMPLETED_JOBS_COLLAPSED_KEY, '0');
    await renderSection();
    expect(container.textContent).toContain('Finished job list entry');
    expect(headerToggle().getAttribute('aria-expanded')).toBe('true');

    await clickToggle();
    expect(container.textContent).not.toContain('Finished job list entry');
    expect(container.textContent).toContain('Completed');
    expect(window.localStorage.getItem(COMPLETED_JOBS_COLLAPSED_KEY)).toBe('1');
  });
});
