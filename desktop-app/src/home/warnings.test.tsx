import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { ViewApi } from '../service.js';
import { readHostWarnings } from './notices.js';
import { WaitingHome } from './WaitingHome.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('host warnings on the waiting pane (AISDLC-1739)', () => {
  it('lists each open warning with its text and nothing to open', async () => {
    const call = vi.fn(async () => ({
      warnings: [{ id: 'disk', since: '2026-12-24T00:00:00Z', text: 'free disk is low: 7% free.' }],
    })) as unknown as ViewApi['call'];
    const items = await readHostWarnings(call, 'proj');
    expect(items).toMatchObject([{ kind: 'warning', project: 'this computer', id: 'disk' }]);
    const box = document.createElement('div');
    const root = createRoot(box);
    act(() => root.render(<WaitingHome items={items} loading={false} onOpen={() => {}} />));
    expect(box.textContent).toContain('free disk is low: 7% free.');
    expect(box.querySelector('button')).toBeNull();
    act(() => root.unmount());
  });

  it('lists nothing when the service has no such call', async () => {
    const call = vi.fn(async () => {
      throw new Error('unknown-call');
    }) as unknown as ViewApi['call'];
    expect(await readHostWarnings(call, 'proj')).toEqual([]);
  });
});
