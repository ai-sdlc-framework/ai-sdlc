import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe as suite, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary.js';
import { describe, installLogging, logInfo } from './logging.js';

const plugin = vi.hoisted(() => ({
  info: vi.fn((_message: string) => Promise.resolve()),
  error: vi.fn((_message: string) => Promise.resolve()),
}));
vi.mock('@tauri-apps/plugin-log', () => plugin);

const written = () => plugin.error.mock.calls.map(([message]) => message);

let uninstall = () => {};
const quiet = console.error;
beforeEach(() => {
  console.error = () => {};
  uninstall = installLogging();
});
afterEach(() => {
  uninstall();
  console.error = quiet;
  plugin.info.mockClear();
  plugin.error.mockClear();
});

suite('webview logging', () => {
  it('writes console.error, keeping objects (terminal data) out', () => {
    console.error('failed:', new TypeError('bad'), { buffer: 'secret terminal text' }, 3);
    expect(written()).toHaveLength(1);
    expect(written()[0]).toContain('console.error: failed: TypeError: bad');
    expect(written()[0]).toContain('[Object] 3');
    expect(written()[0]).not.toContain('secret terminal text');
  });

  it('writes an uncaught error', () => {
    window.dispatchEvent(
      new ErrorEvent('error', { error: new Error('uncaught'), filename: 'a.js', lineno: 4 }),
    );
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    expect(written()[0]).toContain('window.onerror: Error: uncaught');
    expect(written()[0]).toContain('(a.js:4:0)');
    expect(written()[1]).toContain('window.onerror: Script error.');
  });

  it('writes an unhandled rejection', () => {
    const event = Object.assign(new Event('unhandledrejection'), { reason: 'gone' });
    window.dispatchEvent(event);
    expect(written()).toEqual(['unhandledrejection: gone']);
  });

  it('drops a record that cannot be written without logging again', async () => {
    plugin.error.mockImplementationOnce(() => Promise.reject(new Error('no ipc')));
    console.error('x');
    plugin.info.mockImplementationOnce(() => {
      throw new Error('no ipc');
    });
    expect(() => logInfo('y')).not.toThrow();
    await Promise.resolve();
    expect(plugin.error).toHaveBeenCalledTimes(1);
  });

  it('describes values without their content', () => {
    const webkit = Object.assign(new Error('m'), { stack: 'f@a.js:1:1' });
    expect(describe(webkit)).toBe('Error: m\nf@a.js:1:1');
    expect(describe(Object.assign(new Error('m'), { stack: undefined }))).toBe('Error: m');
    expect(describe(() => 'x')).toBe('[function]');
    expect(describe(Object.create(null))).toBe('[object]');
    expect(describe(null)).toBe('null');
  });
});

suite('ErrorBoundary', () => {
  it('logs the error with its component stack and shows a message', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    function Broken(): never {
      throw new Error('render failed');
    }
    const host = document.createElement('div');
    const root = createRoot(host, { onCaughtError: () => undefined });
    await act(async () =>
      root.render(
        <ErrorBoundary>
          <Broken />
        </ErrorBoundary>,
      ),
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Something went wrong');
    const record = written().find((m) => m.startsWith('react error:'));
    expect(record).toContain('render failed');
    expect(record).toMatch(/component stack:\s+at Broken/);
    act(() => root.unmount());
  });
});
