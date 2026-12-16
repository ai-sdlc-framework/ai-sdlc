import { act } from 'react';
import { afterAll, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Kept so the test can unmount: a tree left mounted runs its timers and observers after jsdom is gone.
const roots = vi.hoisted(() => [] as Array<{ unmount(): void }>);
vi.mock('react-dom/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom/client')>();
  return {
    ...actual,
    createRoot: (...args: Parameters<typeof actual.createRoot>) => {
      const root = actual.createRoot(...args);
      roots.push(root);
      return root;
    },
  };
});
afterAll(() => act(() => roots.forEach((root) => root.unmount())));

describe('gallery entry', () => {
  it('renders the gallery into #root', async () => {
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    document.body.innerHTML = '<div id="root"></div>';
    await act(async () => {
      await import('./main.js');
    });
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="pane-dark"]')).not.toBeNull(),
    );
  });
});
