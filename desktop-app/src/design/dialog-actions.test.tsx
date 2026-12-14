import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { Dialog } from './index.js';
import { ShortcutSheet } from '../keys/ShortcutSheet.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * DESIGN.md: in every form, dialog and card with actions the primary button is the rightmost and
 * Cancel sits left of it. The app's dialogs are enumerated here; the app has no hold, restart or
 * stop dialog yet, and a new one must be added to this list.
 */
const DIALOGS: Record<string, (c: HTMLElement) => React.ReactElement> = {
  Dialog: (c) => <Dialog open title="A dialog" container={c} />,
  ShortcutSheet: () => <ShortcutSheet open onOpenChange={() => undefined} />,
};

describe('dialog actions', () => {
  for (const [name, make] of Object.entries(DIALOGS))
    it(`${name} has its primary action rightmost, with Cancel left of it`, async () => {
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      await act(async () => root.render(make(host)));
      const dialog = document.querySelector('[role="dialog"]')!;
      const actions = [...dialog.querySelectorAll('button')].filter((b) =>
        b.closest('[class*="dialogActions"]'),
      );
      expect(actions.length).toBeGreaterThan(0);
      const labels = actions.map((b) => b.textContent);
      const primary = actions.findIndex((b) => /primary/.test(b.className));
      if (primary >= 0) expect(primary).toBe(actions.length - 1);
      const cancel = labels.findIndex((l) => /^cancel$/i.test(l ?? ''));
      if (cancel >= 0) expect(cancel).toBeLessThan(labels.length - 1);
      await act(async () => root.unmount());
      host.remove();
    });
});
