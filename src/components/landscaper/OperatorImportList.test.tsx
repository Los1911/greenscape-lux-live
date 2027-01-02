import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MyImportList } from '@/lib/operatorInvites';
import { OperatorImportList } from './OperatorImportList';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const notFiled: MyImportList = {
  status: 'not_filed',
  filed_at: null,
  locked_at: null,
  entries: [],
  total: 0,
  matched: 0,
};

vi.mock('@/lib/operatorInvites', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/operatorInvites')>();
  return {
    ...actual,
    loadMyImportList: vi.fn(async () => notFiled),
  };
});

let container: HTMLDivElement;
let root: Root;

async function renderForm() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<OperatorImportList />);
  });
  await act(async () => {});
}

function nameInputs(): HTMLInputElement[] {
  return Array.from(container.querySelectorAll('input[placeholder="Client name"]')) as HTMLInputElement[];
}

describe('OperatorImportList filing form', () => {
  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('renders exactly one blank entry row at first', async () => {
    await renderForm();
    expect(nameInputs()).toHaveLength(1);
    expect(container.querySelectorAll('input[placeholder="Phone number"]')).toHaveLength(1);
    expect(container.querySelectorAll('input[placeholder="Service address"]')).toHaveLength(1);
    expect(nameInputs()[0].value).toBe('');
    expect(container.textContent).toContain('File and lock my list');
  });

  it('Add a row adds exactly one more blank row', async () => {
    await renderForm();
    const addButton = Array.from(container.querySelectorAll('button')).find((el) =>
      (el.textContent || '').includes('Add a row'),
    );
    if (!addButton) throw new Error('Add a row button not found');
    await act(async () => {
      addButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(nameInputs()).toHaveLength(2);
    expect(container.querySelectorAll('input[placeholder="Phone number"]')).toHaveLength(2);
    expect(container.querySelectorAll('input[placeholder="Service address"]')).toHaveLength(2);
  });
});
