import { act } from 'react';
import { afterAll, describe, expect, it, vi } from 'vitest';

const connect = vi.hoisted(() => vi.fn());
vi.mock('./service.js', () => ({ createServiceStore: connect }));
vi.mock('./views/popout/TerminalWindow.js', () => ({
  TerminalWindow: () => <p>terminal window</p>,
}));
vi.mock('@tauri-apps/plugin-log', () => ({
  info: () => Promise.resolve(),
  error: () => Promise.resolve(),
}));

afterAll(() => window.history.replaceState(null, '', '/'));

describe('main in the terminal window', () => {
  it('renders the terminal alone and connects to no service', async () => {
    window.history.replaceState(null, '', '/index.html?window=terminal');
    document.body.innerHTML = '<div id="root"></div>';
    await act(async () => void (await import('./main.js')));
    await vi.waitFor(() => expect(document.body.textContent).toBe('terminal window'));
    expect(connect).not.toHaveBeenCalled();
  });
});
