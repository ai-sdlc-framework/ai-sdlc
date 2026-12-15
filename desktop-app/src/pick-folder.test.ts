import { afterEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

afterEach(() => invoke.mockReset());

describe('pickFolder', () => {
  it('asks the dialog plugin for one directory and returns it', async () => {
    const { pickFolder } = await import('./pick-folder.js');
    invoke.mockResolvedValueOnce('/work/x');
    expect(await pickFolder()).toBe('/work/x');
    expect(invoke).toHaveBeenCalledWith('plugin:dialog|open', {
      options: expect.objectContaining({ directory: true, multiple: false }),
    });
  });

  it('returns null on cancel and the first of a list', async () => {
    const { pickFolder } = await import('./pick-folder.js');
    invoke.mockResolvedValueOnce(null);
    expect(await pickFolder()).toBeNull();
    invoke.mockResolvedValueOnce(['/a', '/b']);
    expect(await pickFolder()).toBe('/a');
    invoke.mockResolvedValueOnce([]);
    expect(await pickFolder()).toBeNull();
  });
});
