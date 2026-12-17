/** AISDLC-1647: the guard that fails a test run writing under ~/.ai-sdlc/board-backups. */

import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { repoId } from '../dispatch/board-recovery.js';
import { removeFixtureDir } from './remove-fixture-dir.js';

const guard = await import(
  new URL('../../../scripts/vitest-board-backups.global-setup.mjs', import.meta.url).href
);

let root: string;
const ownDir = '/checkout/pipeline-cli';

function write(entry: string, file: string, mtime = 1): void {
  mkdirSync(path.join(root, entry), { recursive: true });
  writeFileSync(path.join(root, entry, file), 'x');
  utimesSync(path.join(root, entry, file), mtime, mtime);
}

const leakedAfter = (act: () => void): string[] => {
  const before = guard.snapshotBackups(root);
  act();
  return guard.createdByRun(before, guard.snapshotBackups(root), [ownDir]);
};

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'backups-guard-'));
});

afterEach(() => removeFixtureDir(root));

describe('board backup guard', () => {
  it('names the same directory as the production repoId', () => {
    expect(guard.repoId(ownDir)).toBe(repoId(ownDir));
  });

  it('flags a new entry of this checkout or of a temporary repository', () => {
    const leaked = leakedAfter(() => {
      write(repoId(ownDir), 'state.json');
      write('hierarchy-cli-ab12-0123abcd', 'state.json');
    });
    expect(leaked.sort()).toEqual(['hierarchy-cli-ab12-0123abcd', repoId(ownDir)].sort());
  });

  it('flags a new or rewritten file in an existing entry of this checkout', () => {
    write(repoId(ownDir), 'state.json');
    expect(leakedAfter(() => write(repoId(ownDir), 'state.json', 2))).toEqual([repoId(ownDir)]);
    expect(leakedAfter(() => write(repoId(ownDir), '2026-01-01.tar.gz'))).toEqual([repoId(ownDir)]);
  });

  it('ignores a live repository and another checkout', () => {
    write('some-repo-0123abcd', 'state.json');
    const leaked = leakedAfter(() => {
      write('some-repo-0123abcd', '2026-01-01.tar.gz');
      write(repoId('/elsewhere/pipeline-cli'), 'state.json');
    });
    expect(leaked).toEqual([]);
  });

  it('lists the subdirectories, plus the root only for a linked worktree', () => {
    mkdirSync(path.join(root, 'pkg'));
    mkdirSync(path.join(root, '.git'));
    expect(guard.checkoutDirs(root)).not.toContain(root);
    removeFixtureDir(path.join(root, '.git'));
    writeFileSync(path.join(root, '.git'), 'gitdir: elsewhere');
    expect(guard.checkoutDirs(root)).toEqual([path.join(root, 'pkg'), root]);
  });

  it('fails the run from teardown when an entry appeared under the home directory', () => {
    const exitCode = process.exitCode;
    vi.stubEnv('HOME', root);
    try {
      const teardown = guard.default();
      expect(teardown).not.toThrow();
      mkdirSync(path.join(root, '.ai-sdlc', 'board-backups', 'fixture-0123abcd'), {
        recursive: true,
      });
      expect(teardown).toThrow(/fixture-0123abcd/);
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = exitCode;
      vi.unstubAllEnvs();
    }
  });

  it('reads a missing root as empty', () => {
    expect(guard.snapshotBackups(path.join(root, 'absent')).size).toBe(0);
  });
});
