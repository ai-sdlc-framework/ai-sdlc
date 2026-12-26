import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { FakeService } from './__test-helpers/fake-service.js';
import { createServiceStore } from './service.js';
import { IDLE_MS, hasUnsentText } from './UpdateNotice.js';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn(() => Promise.resolve()) }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let stop: (() => void) | null = null;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => root?.unmount());
  stop?.();
  root = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const OLD = '2026-01-01T00:00:00.000Z';
const NEW = '2026-01-02T00:00:00.000Z';
const status = (over: object = {}) => ({
  running: 'a'.repeat(40),
  main: 'b'.repeat(40),
  behind: true,
  autoUpdate: true,
  build: { status: 'ok' },
  newerBuildWaiting: false,
  ...over,
});

const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

async function mount(fake: FakeService, restartApp?: () => void, updatePollMs = 1000) {
  const store = createServiceStore({
    readToken: () => Promise.resolve(fake.token),
    socketFactory: fake.factory,
    sleep: () => new Promise<void>((r) => setTimeout(r, 100)),
    updatePollMs,
  });
  stop = () => store.stop();
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(<App store={store} appStamp={OLD} restartApp={restartApp} />);
    void store.start();
  });
  await advance(10);
  return el;
}

describe('the app and a new version (AISDLC-1768)', () => {
  it('reconnects after a service restart and shows the running commit and main', async () => {
    const fake = new FakeService();
    fake.update = status();
    const el = await mount(fake);
    expect(el.textContent).toContain('Running aaaaaaaaa, main bbbbbbbbb.');
    fake.token = 'token-2';
    fake.update = status({ running: 'c'.repeat(40) });
    await act(async () => fake.sockets.at(-1)!.close());
    await advance(200);
    expect(el.textContent).toContain('Connected to the control service');
    expect(el.textContent).toContain('Running ccccccccc');
  });

  it('shows a failed build with its error', async () => {
    const fake = new FakeService();
    fake.update = status({ build: { status: 'failed', error: 'TS1005 here\nmore' } });
    const el = await mount(fake);
    expect(el.textContent).toContain('The automatic build failed: TS1005 here');
  });

  it('offers the restart for a newer app build only, and restarts on the button', async () => {
    const fake = new FakeService();
    fake.update = status({ appBuildStamp: OLD });
    const restart = vi.fn();
    const el = await mount(fake, restart);
    expect(el.textContent).not.toContain('Update ready');
    fake.update = status({ appBuildStamp: NEW });
    await advance(1000);
    expect(el.textContent).toContain('Update ready');
    const button = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Restart')!;
    await act(async () => button.click());
    expect(restart).toHaveBeenCalledTimes(1);
  });

  it('does not restart by itself while a field holds unsent text, or while in use', async () => {
    const fake = new FakeService();
    fake.update = status({ appBuildStamp: NEW });
    const restart = vi.fn();
    // Minutes of fake time follow: polling through them would only slow the test.
    await mount(fake, restart, IDLE_MS * 10);
    const field = document.createElement('textarea');
    field.value = 'half an answer';
    document.body.append(field);
    await advance(IDLE_MS * 2);
    expect(restart).not.toHaveBeenCalled();
    field.value = '';
    await act(async () => void window.dispatchEvent(new Event('keydown')));
    await advance(IDLE_MS / 2);
    expect(restart).not.toHaveBeenCalled();
    await advance(IDLE_MS);
    expect(restart).toHaveBeenCalledTimes(1);
  });

  it('by default asks the Tauri core to restart', async () => {
    const fake = new FakeService();
    fake.update = status({ appBuildStamp: NEW });
    await mount(fake, undefined, IDLE_MS * 10);
    await advance(IDLE_MS + 20_000);
    expect(invoke).toHaveBeenCalledWith('restart_app');
  });

  it('counts text fields and editable text, not the terminal input or a checkbox', () => {
    document.body.innerHTML =
      '<textarea class="xterm-helper-textarea">x</textarea><input type="checkbox" checked>';
    expect(hasUnsentText()).toBe(false);
    document.body.innerHTML = '<div contenteditable="true">draft</div>';
    expect(hasUnsentText()).toBe(true);
  });
});
