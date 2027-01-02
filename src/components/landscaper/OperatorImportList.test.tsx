import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fileMyImportList,
  loadMyImportAdditionRequests,
  loadMyImportList,
  type MyImportList,
} from '@/lib/operatorInvites';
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
    loadMyImportAdditionRequests: vi.fn(async () => []),
    fileMyImportList: vi.fn(async () => ({ status: 'filed', entries_submitted: 1, entries_stored: 1 })),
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

const locked: MyImportList = {
  status: 'locked',
  filed_at: '2027-01-02T00:00:00Z',
  locked_at: '2027-01-02T00:00:00Z',
  entries: [],
  total: 1,
  matched: 0,
};

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('OperatorImportList filing form', () => {
  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.mocked(loadMyImportList).mockReset().mockResolvedValue(notFiled);
    vi.mocked(fileMyImportList)
      .mockReset()
      .mockResolvedValue({ status: 'filed', entries_submitted: 1, entries_stored: 1 });
  });

  it('renders exactly one blank entry row at first', async () => {
    await renderForm();
    expect(nameInputs()).toHaveLength(1);
    expect(container.querySelectorAll('input[placeholder="Phone number"]')).toHaveLength(1);
    expect(container.querySelectorAll('input[placeholder="Service address"]')).toHaveLength(1);
    expect(nameInputs()[0].value).toBe('');
    expect(container.textContent).toContain('File and lock my list');
  });

  it('the filing confirmation reports the stored count from the receipt', async () => {
    vi.mocked(loadMyImportList).mockResolvedValueOnce(notFiled).mockResolvedValue(locked);
    vi.mocked(fileMyImportList).mockResolvedValue({
      status: 'filed',
      entries_submitted: 2,
      entries_stored: 1,
    });
    await renderForm();

    setInputValue(nameInputs()[0], 'Pat Person');
    setInputValue(
      container.querySelector('input[placeholder="Phone number"]') as HTMLInputElement,
      '7045550101',
    );
    setInputValue(
      container.querySelector('input[placeholder="Service address"]') as HTMLInputElement,
      '1 Import Way',
    );

    const fileButton = Array.from(container.querySelectorAll('button')).find((el) =>
      (el.textContent || '').includes('File and lock my list'),
    );
    if (!fileButton) throw new Error('File and lock button not found');
    await act(async () => {
      fileButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {});

    expect(vi.mocked(loadMyImportAdditionRequests)).toBeDefined();
    expect(container.textContent).toContain('1 of 2 entries stored');
    expect(container.textContent).toContain('List locked');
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
