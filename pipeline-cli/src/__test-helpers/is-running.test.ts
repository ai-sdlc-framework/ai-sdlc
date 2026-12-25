import { spawnSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { isRunning } from './is-running.js';

const stat = vi.hoisted(() => ({ text: undefined as string | undefined }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    readFileSync: () => {
      if (stat.text === undefined) throw new Error('ENOENT');
      return stat.text;
    },
  };
});

describe('isRunning', () => {
  it('is false for an exited process and for a zombie, true otherwise', () => {
    expect(isRunning(spawnSync(process.execPath, ['-e', '']).pid)).toBe(false);
    stat.text = '1 (a) b) Z 0';
    expect(isRunning(process.pid)).toBe(false);
    stat.text = '1 (node) S 0';
    expect(isRunning(process.pid)).toBe(true);
    stat.text = undefined;
    expect(isRunning(process.pid)).toBe(true);
  });
});
