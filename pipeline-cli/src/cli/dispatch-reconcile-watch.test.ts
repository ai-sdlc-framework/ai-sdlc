import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { reconcileLogPath, RECONCILE_LOG_MAX_BYTES } from '../hierarchy/pr-rows.js';
import type { SchedulerDeps } from '../hierarchy/scheduler.js';
import { runDispatchCli } from './dispatch.js';

const captured = vi.hoisted(() => ({ deps: undefined as unknown }));
vi.mock('../hierarchy/scheduler.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  startScheduler: (deps: unknown) => {
    captured.deps = deps;
    return { stop: () => {} };
  },
}));
vi.mock('../hierarchy/tick-watchdog.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  startHostWatch: () => ({ stop: () => {} }),
}));

let root: string | undefined;
afterEach(() => {
  vi.restoreAllMocks();
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('backup command failure (AISDLC-1644)', () => {
  it('exits 1 with the reason when tar cannot run', async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'backup-fail-'));
    const boardDir = path.join(root, 'board');
    mkdirSync(path.join(boardDir, 'queue'), { recursive: true });
    writeFileSync(path.join(boardDir, 'queue', 'a.dispatch.json'), '{}');
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.stubEnv('PATH', root);
    try {
      expect(
        await runDispatchCli(
          ['backup', '--board-dir', boardDir, '--backup-dir', path.join(root, 'backups')],
          { cwd: root },
        ),
      ).toBe(1);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(stderr.mock.calls.join('')).toContain('cli-dispatch backup:');
  });
});

describe('reconcile --watch log (AISDLC-1644)', () => {
  it('prints no records snapshot per pass and keeps reconcile.log under its cap', async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'reconcile-watch-'));
    const boardDir = path.join(root, 'board');
    const facts = path.join(root, 'facts.json');
    writeFileSync(facts, '[]');
    const file = reconcileLogPath(boardDir);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, Buffer.alloc(RECONCILE_LOG_MAX_BYTES + 100, 'x'));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

    void runDispatchCli(['reconcile', '--watch', '--facts', facts, '--board-dir', boardDir], {
      cwd: root,
      ghRun: () => ({ status: 1, stdout: '', stderr: 'offline' }),
    });
    // The command loads its modules on demand; on a loaded host that takes over the 1 s default.
    await vi.waitFor(() => expect(captured.deps).toBeDefined(), { timeout: 20_000 });
    const deps = captured.deps as SchedulerDeps;
    await deps.reconcile();
    await deps.reconcile();

    expect(stdout.mock.calls.filter(([c]) => String(c).includes('"records"'))).toEqual([]);
    expect(statSync(file).size).toBe(0);
    expect(readFileSync(`${file}.1`).length).toBe(RECONCILE_LOG_MAX_BYTES);
  }, 30_000);
});
