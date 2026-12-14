import { describe, expect, it, vi } from 'vitest';

const start = vi.fn(() => Promise.resolve());
vi.mock('./token.js', () => ({ readToken: () => Promise.reject(new Error('no token')) }));
vi.mock('./service.js', () => {
  const snapshot = { status: { kind: 'connecting' }, projects: [] };
  return {
    createServiceStore: () => ({
      subscribe: () => () => undefined,
      getSnapshot: () => snapshot,
      api: { call: () => Promise.reject(new Error('no')), subscribeEvents: () => () => undefined },
      start,
      stop: () => undefined,
    }),
  };
});

describe('main', () => {
  it('renders the app into #root and starts the connection', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    await import('./main.js');
    expect(start).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('AI-SDLC'));
  });
});
