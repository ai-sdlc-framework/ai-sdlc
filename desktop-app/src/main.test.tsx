import { afterAll, describe, expect, it, vi } from 'vitest';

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
afterAll(() => roots.forEach((root) => root.unmount()));

describe('main', () => {
  it('renders the app into #root and starts the connection', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    await import('./main.js');
    expect(start).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('AI-SDLC'));
  });
});
