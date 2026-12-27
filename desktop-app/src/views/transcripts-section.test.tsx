import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { ViewApi } from '../service.js';
import { TranscriptsSection } from './TranscriptsSection.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const GB = 1024 ** 3;
const status = {
  days: 30,
  daysIsDefault: true,
  settingsError: null as string | null,
  limitGb: 60,
  measuredAt: '2026-12-27T10:00:00.000Z' as string | null,
  bytes: 6 * GB,
  files: 100,
  oldestAt: '2026-11-27T08:00:00.000Z',
  growthBytesPerDay: 200 * 1024 ** 2,
  expectedBytes: 40 * GB,
};

async function open(reply: (params: Record<string, unknown>) => unknown = () => ({ ok: true })) {
  const writes: unknown[] = [];
  const api = {
    call: (name: string, params: Record<string, unknown>) => {
      if (name === 'transcripts.read') return Promise.resolve({ ...status });
      writes.push(params);
      return Promise.resolve(reply(params));
    },
    subscribeEvents: () => () => undefined,
    subscribeTerminal: () => () => undefined,
  } as unknown as ViewApi;
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(<TranscriptsSection api={api} project="alpha" />));
  return { el, writes };
}

const inputs = (el: HTMLElement) => [...el.querySelectorAll('input')];
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const button = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === label)!;
const click = async (label: string) => act(async () => button(label).click());

describe('Transcripts section (AISDLC-1815)', () => {
  it('shows the days kept, size, oldest, growth, expected size and limit', async () => {
    const { el } = await open();
    const rows = [...el.querySelectorAll('dl > div')].map((d) => d.textContent);
    expect(rows).toEqual([
      'Days kept30 (default)',
      'Size6.0 GB',
      'Oldest transcript2026-11-27',
      'Growth per day (last 7 days)200.0 MB',
      'Expected size at the full period40.0 GB',
      'Size limit60 GB',
    ]);
    expect(el.textContent).toContain('every Claude Code project on this machine');
  });

  it('sends only what was changed, and nothing for a bad value', async () => {
    const { el, writes } = await open();
    const [days, limit] = inputs(el);
    await click('Save');
    for (const bad of ['0', '-3', '1.5', 'many', '366', '']) {
      await type(days!, bad);
      await click('Save');
      expect(el.textContent).toContain('a whole number from 7 to 365');
    }
    await type(days!, '30');
    await type(limit!, '0');
    await click('Save');
    expect(el.textContent).toContain('a whole number of GB');
    expect(writes).toEqual([]);
    await type(limit!, '80');
    await click('Save');
    expect(writes).toEqual([{ cleanupPeriodDays: 30, limitGb: 80 }]);
  });

  it('asks before a lower number, naming the files and GB, and saves on confirmation', async () => {
    const { el, writes } = await open((p) =>
      p.confirmLower
        ? { ok: true }
        : { ok: false, reason: 'confirm', confirm: { files: 42, bytes: 2.5 * GB } },
    );
    await type(inputs(el)[0]!, '14');
    await click('Save');
    expect(document.body.textContent).toContain('will delete 42 files (2.5 GB)');
    await click('Cancel');
    expect(writes).toHaveLength(1);
    await click('Save');
    await click('Delete and keep 14 days');
    expect(writes.at(-1)).toEqual({ cleanupPeriodDays: 14, confirmLower: true });
    expect(document.body.textContent).not.toContain('will delete');
  });

  it('shows a refusal', async () => {
    const { el } = await open(() => ({ ok: false, reason: 'not valid JSON' }));
    await type(inputs(el)[0]!, '90');
    await click('Save');
    expect(el.textContent).toContain('not valid JSON');
  });
});
