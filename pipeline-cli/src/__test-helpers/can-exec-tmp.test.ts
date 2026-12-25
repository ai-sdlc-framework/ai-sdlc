import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { canExecIn } from './can-exec-tmp.js';

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, execFileSync: vi.fn(actual.execFileSync) };
});

describe('canExecIn', () => {
  it('reports whether executing the probe is allowed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'can-exec-'));
    const { execFileSync } = await import('node:child_process');
    vi.mocked(execFileSync)
      .mockImplementationOnce(() => {
        throw Object.assign(new Error('spawnSync EACCES'), { code: 'EACCES' });
      })
      .mockImplementationOnce(() => Buffer.from(''));
    try {
      expect(canExecIn(dir)).toBe(false);
      expect(canExecIn(dir)).toBe(true);
    } finally {
      chmodSync(dir, 0o755);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
