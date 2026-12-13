import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
