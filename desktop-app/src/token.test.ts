import { describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

describe('readToken', () => {
  it('calls the one command the core exposes', async () => {
    invoke.mockResolvedValue('tok');
    const { readToken, READ_TOKEN_COMMAND } = await import('./token.js');
    await expect(readToken()).resolves.toBe('tok');
    expect(invoke).toHaveBeenCalledWith(READ_TOKEN_COMMAND);
    expect(READ_TOKEN_COMMAND).toBe('read_token');
  });
});
