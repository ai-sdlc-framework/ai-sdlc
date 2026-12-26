import { chmodSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { SANDBOX_BASE_DIR } from '../pipeline/sandbox-runner.js';
import { CAN_EXEC_TMP, canExecIn, skipsInOrdinaryCi } from './can-exec-tmp.js';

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

describe('skipsInOrdinaryCi (DEC-0687)', () => {
  it('holds for this run', () => {
    const inSandbox = existsSync(SANDBOX_BASE_DIR);
    expect(skipsInOrdinaryCi(process.env, CAN_EXEC_TMP, inSandbox)).toBeUndefined();
  });

  it('fails ordinary CI when the helper reports false', () => {
    expect(skipsInOrdinaryCi({ GITHUB_ACTIONS: 'true' }, false, false)).toMatch(/skipped/);
    expect(skipsInOrdinaryCi({ GITHUB_ACTIONS: 'true' }, true, false)).toBeUndefined();
  });

  it('does not fail in the sandbox', () => {
    expect(skipsInOrdinaryCi({}, false, true)).toBeUndefined();
    expect(skipsInOrdinaryCi({ GITHUB_ACTIONS: 'true' }, false, true)).toBeUndefined();
  });
});
