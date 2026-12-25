/** The orchestrator-state check runs only when its inputs changed (AISDLC-1738). */
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { defaultRunner } from '../runtime/exec.js';
import { runParentUpkeep } from './00-parent-upkeep.js';
import { UPKEEP_CLEAN_FILE, UPKEEP_MAX_SKIP_MS } from './upkeep-fingerprint.js';

let tmp: string;
let repo: string;
let other: string;
let scripts: string;
let runs: string;
let nowMs: number;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });

function commit(cwd: string, file: string): void {
  writeFileSync(join(cwd, file), `${file}\n`);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-qm', file);
}

function identify(cwd: string): void {
  git(cwd, 'config', 'user.email', 't@example.com');
  git(cwd, 'config', 'user.name', 't');
  git(cwd, 'config', 'commit.gpgsign', 'false');
  git(cwd, 'config', 'core.hooksPath', '/dev/null');
}

/** Stands in for the real script: records each run, and prints `$tmp/say`, then exits `$tmp/code`. */
function fakeScript(): void {
  writeFileSync(
    join(scripts, 'check-orchestrator-state.sh'),
    `echo run >> "${runs}"\ncat "${tmp}/say" 2>/dev/null\nexit $(cat "${tmp}/code" 2>/dev/null || echo 0)\n`,
  );
}

const ran = (): number => {
  try {
    return readFileSync(runs, 'utf-8').split('\n').filter(Boolean).length;
  } catch {
    return 0;
  }
};

const upkeep = (skipUnchanged = true) =>
  runParentUpkeep({
    workDir: repo,
    runner: defaultRunner,
    pluginScriptsDir: scripts,
    exists: (p) => p.endsWith('check-orchestrator-state.sh'),
    skipSweep: true,
    skipUnchanged,
    nowMs: () => nowMs,
  });

/** Upkeep twice: the first pass records a clean run, the second must skip the check. */
async function settle(): Promise<number> {
  await upkeep();
  await upkeep();
  return ran();
}

beforeEach(() => {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('GIT_')) vi.stubEnv(key, undefined);
  }
  tmp = mkdtempSync(join(tmpdir(), 'upkeep-fp-'));
  repo = join(tmp, 'repo');
  other = join(tmp, 'other');
  scripts = join(tmp, 'scripts');
  runs = join(tmp, 'runs');
  nowMs = 1_000_000;
  mkdirSync(scripts);
  fakeScript();
  git(tmp, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  git(tmp, 'clone', '-q', 'origin.git', 'repo');
  identify(repo);
  git(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  commit(repo, 'a.txt');
  git(repo, 'push', '-q', 'origin', 'main');
  git(tmp, 'clone', '-q', 'origin.git', 'other');
  identify(other);
});

afterEach(() => {
  vi.unstubAllEnvs();
  removeFixtureDir(tmp);
});

describe('upkeep with skipUnchanged', () => {
  it('skips the check while nothing changed', async () => {
    expect(await settle()).toBe(1);
  });

  it('runs the check every time without skipUnchanged', async () => {
    await upkeep(false);
    await upkeep(false);
    expect(ran()).toBe(2);
  });

  it.each([
    ['HEAD', () => commit(repo, 'b.txt')],
    ['the branch', () => git(repo, 'checkout', '-q', '-b', 'feature')],
    [
      'the index',
      () => {
        writeFileSync(join(repo, 'a.txt'), 'staged\n');
        git(repo, 'add', 'a.txt');
      },
    ],
    [
      'the remote ref',
      () => {
        commit(other, 'c.txt');
        git(other, 'push', '-q', 'origin', 'main');
      },
    ],
    ['the untracked file list', () => writeFileSync(join(repo, 'new.txt'), 'x\n')],
    ['a tracked file', () => appendFileSync(join(repo, 'a.txt'), 'edit\n')],
    ['the repository config', () => git(repo, 'config', 'core.bare', 'false')],
    ['the script', () => appendFileSync(join(scripts, 'check-orchestrator-state.sh'), '# v2\n')],
  ])('runs the check on the next pass after %s changed', async (_what, change) => {
    expect(await settle()).toBe(1);
    change();
    await upkeep();
    expect(ran()).toBe(2);
  });

  it('runs the check again after ten minutes', async () => {
    expect(await settle()).toBe(1);
    nowMs += UPKEEP_MAX_SKIP_MS - 1;
    await upkeep();
    expect(ran()).toBe(1);
    nowMs += 1;
    await upkeep();
    expect(ran()).toBe(2);
  });

  it('runs the check when the record is dated in the future or unreadable', async () => {
    expect(await settle()).toBe(1);
    nowMs -= 1;
    await upkeep();
    expect(ran()).toBe(2);
    writeFileSync(join(repo, UPKEEP_CLEAN_FILE), 'not json');
    await upkeep();
    expect(ran()).toBe(3);
  });

  it('never treats a warning run as clean', async () => {
    writeFileSync(join(tmp, 'say'), '[orchestrator-state] WARN: something\n');
    expect(await settle()).toBe(2);
  });

  it('never treats a refused run as clean', async () => {
    writeFileSync(join(tmp, 'code'), '1');
    expect((await upkeep()).ok).toBe(false);
    expect((await upkeep()).ok).toBe(false);
    expect(ran()).toBe(2);
  });

  it('runs the check when the remote cannot be fetched', async () => {
    expect(await settle()).toBe(1);
    rmSync(join(tmp, 'origin.git'), { recursive: true, force: true });
    await upkeep();
    await upkeep();
    expect(ran()).toBe(3);
  });
});
