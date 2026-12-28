import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeGitEnv } from '../__test-helpers/git-env.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { writeRedMain, listParkedRedMain, runRedMainTick } from '../dispatch/red-main.js';
import { checkParkedOnMain } from '../hierarchy/red-main-recheck.js';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import { acquireVerifySlot, verifySlotsRoot } from '../runtime/verify-slots.js';
import {
  checkRedOnMain,
  commandKind,
  insideDiff,
  isRecheckable,
  mainCommandFor,
  parseFailingItems,
  runOnMain,
} from './red-main-check.js';
import type { VerifyCommandResult } from './verify-commands.js';

const COMMAND = 'sh format.sh';
// Reports every *.bad file the way `prettier --check` does.
const SCRIPT = `rc=0
for f in $(find . -name '*.bad' | sed 's|^./||' | sort); do echo "[warn] $f"; rc=1; done
[ $rc = 0 ] || echo "[warn] Code style issues found in the above files."
exit $rc
`;

let root: string;
let origin: string;
let repo: string;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, env: makeGitEnv(), encoding: 'utf-8', stdio: 'pipe' }).trim();

function put(dir: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}

function commit(dir: string, message: string): string {
  git(dir, 'add', '-A');
  git(
    dir,
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-q',
    '--no-verify',
    '-m',
    message,
  );
  return git(dir, 'rev-parse', 'HEAD');
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'red-check-'));
  origin = path.join(root, 'origin');
  repo = path.join(root, 'repo');
  mkdirSync(origin);
  git(origin, 'init', '-q', '-b', 'main');
  put(origin, 'format.sh', SCRIPT);
  put(origin, 'evidence/a.bad', 'x');
  commit(origin, 'base');
  git(root, 'clone', '-q', origin, repo);
  git(repo, 'checkout', '-q', '-b', 'task');
  put(repo, 'src/mine.ts', 'x');
  commit(repo, 'task work');
});
afterEach(() => removeFixtureDir(root));

const failing = (items: string[] | undefined, command = COMMAND): VerifyCommandResult => ({
  command,
  exitCode: 1,
  timedOut: false,
  tail: '',
  summary: 'failed',
  failures: [],
  ...(items ? { failingItems: items } : {}),
});

const check = (f: VerifyCommandResult, configured = [f.command]) =>
  checkRedOnMain({ failing: f, worktree: repo, configured, runner: defaultRunner });

describe('red on main', () => {
  it('finds a failure outside the diff that main has too', async () => {
    const red = await check(failing(['evidence/a.bad']));
    expect(red).toMatchObject({
      command: COMMAND,
      items: ['evidence/a.bad'],
      mainSha: git(origin, 'rev-parse', 'HEAD'),
    });
    expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
  });

  it('records only what failed for the task, not everything that fails on main', async () => {
    put(origin, 'evidence/b.bad', 'x');
    commit(origin, 'second red file');
    expect(await check(failing(['evidence/a.bad']))).toMatchObject({ items: ['evidence/a.bad'] });
  });

  it('leaves a failure inside the diff alone', async () => {
    expect(await check(failing(['evidence/a.bad', 'src/mine.ts']))).toBeNull();
  });

  it('leaves a failure that passes on main alone', async () => {
    git(origin, 'rm', '-q', 'evidence/a.bad');
    commit(origin, 'repair');
    expect(await check(failing(['evidence/a.bad']))).toBeNull();
  });

  it('leaves a failure main does not share alone', async () => {
    expect(await check(failing(['evidence/other.bad']))).toBeNull();
  });

  it('answers no when the output named nothing or the command is not comparable', async () => {
    expect(await check(failing(undefined))).toBeNull();
    expect(await check(failing(['evidence/a.bad']), ['pnpm lint'])).toBeNull();
  });

  it('runs tests twice and treats a sometimes-red main as flaky', async () => {
    let calls = 0;
    const red = await checkRedOnMain({
      failing: failing(['z.test.ts > t'], 'pnpm test'),
      worktree: repo,
      configured: ['pnpm test'],
      runner: defaultRunner,
      onMain: async () =>
        ++calls === 1 ? { passed: false, items: ['z.test.ts > t'] } : { passed: true },
    });
    expect(red).toBeNull();
    expect(calls).toBe(2);
  });

  it('reports a test command red in both runs with the shared items only', async () => {
    const run = async (second: string[]) => {
      const runs = [['z.test.ts > t', 'z.test.ts > u'], second];
      return checkRedOnMain({
        failing: failing(['z.test.ts > t'], 'pnpm test'),
        worktree: repo,
        configured: ['pnpm test'],
        runner: defaultRunner,
        onMain: async () => ({ passed: false, items: runs.shift()! }),
      });
    };
    expect(await run(['z.test.ts > t', 'z.test.ts > v'])).toMatchObject({
      items: ['z.test.ts > t'],
    });
    expect(await run(['z.test.ts > v'])).toBeNull();
  });

  it('runs a red root test on main as given in a repository with coverage packages', async () => {
    put(origin, 'package.json', '{"name":"x","packageManager":"npm@10"}');
    put(origin, 'scripts/list-coverage-packages.mjs', 'console.log(\'["pkg"]\');\n');
    const sha = commit(origin, 'red root test');
    git(repo, 'fetch', '-q', 'origin');
    const commands: string[] = [];
    const runner: Runner = async (cmd, args, opts) => {
      if (cmd !== 'sh') return defaultRunner(cmd, args, opts);
      commands.push(args[1]!);
      return args[1] === 'pnpm test'
        ? { code: 1, stdout: ' FAIL  src/a.test.ts > s > t\n', stderr: '' }
        : { code: 0, stdout: '', stderr: '' };
    };
    expect(await runOnMain({ repoRoot: repo, command: 'pnpm test', sha, runner })).toEqual({
      passed: false,
      items: ['src/a.test.ts > s > t'],
    });
    expect(commands.at(-1)).toBe('pnpm test');
  });

  it('reports a refused slot wait as refused, not as an answer about main', async () => {
    vi.stubEnv('AI_SDLC_VERIFY_SLOTS_ROOT', path.join(root, 'host'));
    vi.stubEnv('AI_SDLC_VERIFY_SLOT_MAX_WAIT_MS', '1');
    const held = await acquireVerifySlot(verifySlotsRoot(), {}, { exclusive: true });
    try {
      const sha = git(origin, 'rev-parse', 'HEAD');
      const run = await runOnMain({
        repoRoot: repo,
        command: COMMAND,
        sha,
        runner: defaultRunner,
      });
      expect(run).toEqual({ refused: expect.stringContaining('retryable') });
      expect(await check(failing(['evidence/a.bad']))).toEqual({
        refused: expect.stringContaining('retryable'),
      });
      expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
    } finally {
      held.release();
      vi.unstubAllEnvs();
    }
  });

  it('gives no result when the setup on main fails', async () => {
    put(origin, 'package.json', '{"name":"x","packageManager":"npm@10"}');
    const sha = commit(origin, 'package without lockfile');
    git(repo, 'fetch', '-q', 'origin');
    expect(await runOnMain({ repoRoot: repo, command: COMMAND, sha, runner: defaultRunner })).toBe(
      undefined,
    );
  });
});

describe('re-check of parked tasks', () => {
  it('runs the command again only once main has moved, and resumes on green', async () => {
    const board = path.join(root, 'board');
    put(repo, '.ai-sdlc/verification.yaml', `verification:\n  format: "${COMMAND}"\n`);
    const mainSha = git(origin, 'rev-parse', 'HEAD');
    writeRedMain(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-1',
      command: COMMAND,
      items: ['evidence/a.bad'],
      mainSha,
      detectedAt: '2026-12-25T00:00:00Z',
      parkedAt: '2026-12-25T00:00:00Z',
    });
    const run = () => checkParkedOnMain({ boardDir: board, repoRoot: repo, runner: defaultRunner });
    expect(await run()).toEqual([]);
    git(origin, 'rm', '-q', 'evidence/a.bad');
    const green = commit(origin, 'repair');
    expect(await run()).toMatchObject([{ command: COMMAND, sha: green, passed: true }]);
    expect(listParkedRedMain(board)).toHaveLength(1);
  });

  it('releases on a main that is still red once the recorded item passes there', async () => {
    const board = path.join(root, 'board');
    put(repo, '.ai-sdlc/verification.yaml', `verification:\n  format: "${COMMAND}"\n`);
    writeRedMain(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-1',
      command: COMMAND,
      items: ['evidence/a.bad'],
      mainSha: git(origin, 'rev-parse', 'HEAD'),
      detectedAt: '2026-12-25T00:00:00Z',
      parkedAt: '2026-12-25T00:00:00Z',
    });
    git(origin, 'rm', '-q', 'evidence/a.bad');
    put(origin, 'evidence/b.bad', 'x');
    commit(origin, 'repair one, break another');
    const checks = await checkParkedOnMain({
      boardDir: board,
      repoRoot: repo,
      runner: defaultRunner,
    });
    expect(checks).toMatchObject([{ passed: false, items: ['evidence/b.bad'] }]);
    runRedMainTick({
      boardDir: board,
      now: () => new Date(),
      checks,
      notifyPlanner: () => undefined,
    });
    // No manifest is parked here, so the release shows as the record being dropped.
    expect(listParkedRedMain(board)).toEqual([]);
  });

  it('stays parked when an earlier stage fails and would hide the recorded item', async () => {
    const board = path.join(root, 'board');
    const command = 'sh first.sh && sh format.sh';
    put(repo, '.ai-sdlc/verification.yaml', `verification:\n  format: "${command}"\n`);
    const record = {
      schemaVersion: 'v1' as const,
      taskId: 'AISDLC-1',
      command,
      items: ['evidence/a.bad'],
      mainSha: git(origin, 'rev-parse', 'HEAD'),
      detectedAt: '2026-12-25T00:00:00Z',
      parkedAt: '2026-12-25T00:00:00Z',
    };
    writeRedMain(board, record);
    put(origin, 'first.sh', 'echo "[warn] other.md"\nexit 1\n');
    commit(origin, 'an earlier stage turns red too');
    const recheck = () =>
      checkParkedOnMain({ boardDir: board, repoRoot: repo, runner: defaultRunner });
    const checks = await recheck();
    expect(checks).toMatchObject([{ passed: false, items: ['other.md', 'evidence/a.bad'] }]);
    const tick = (c: typeof checks) =>
      runRedMainTick({
        boardDir: board,
        now: () => new Date(),
        checks: c,
        notifyPlanner: () => undefined,
      });
    tick(checks);
    expect(listParkedRedMain(board)).toHaveLength(1);

    // A failing stage that names nothing makes the whole run unreadable.
    put(origin, 'first.sh', 'exit 1\n');
    commit(origin, 'an earlier stage fails silently');
    const silent = await recheck();
    expect(silent[0]?.items).toBeUndefined();
    tick(silent);
    expect(listParkedRedMain(board)).toHaveLength(1);

    git(origin, 'rm', '-q', 'evidence/a.bad');
    put(origin, 'first.sh', 'echo "[warn] other.md"\nexit 1\n');
    commit(origin, 'repair the recorded item only');
    tick(await recheck());
    expect(listParkedRedMain(board)).toEqual([]);
  });

  it('gives no check for a refused run, so the same sha is tried again', async () => {
    const board = path.join(root, 'board');
    put(repo, '.ai-sdlc/verification.yaml', `verification:\n  format: "${COMMAND}"\n`);
    writeRedMain(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-1',
      command: COMMAND,
      items: ['evidence/a.bad'],
      mainSha: git(origin, 'rev-parse', 'HEAD'),
      detectedAt: '2026-12-25T00:00:00Z',
      parkedAt: '2026-12-25T00:00:00Z',
    });
    put(origin, 'x.txt', 'x');
    commit(origin, 'main moves');
    let calls = 0;
    const run = () =>
      checkParkedOnMain({
        boardDir: board,
        repoRoot: repo,
        runner: defaultRunner,
        onMain: async () => {
          calls++;
          return { refused: 'held' };
        },
      });
    expect(await run()).toEqual([]);
    expect(await run()).toEqual([]);
    expect(calls).toBe(2);
  });

  it('tries a sha once when the run on main gives no result', async () => {
    const board = path.join(root, 'board');
    put(repo, '.ai-sdlc/verification.yaml', `verification:\n  format: "${COMMAND}"\n`);
    writeRedMain(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-1',
      command: COMMAND,
      items: ['evidence/a.bad'],
      mainSha: git(origin, 'rev-parse', 'HEAD'),
      detectedAt: '2026-12-25T00:00:00Z',
      parkedAt: '2026-12-25T00:00:00Z',
    });
    put(origin, 'x.txt', 'x');
    const sha = commit(origin, 'main moves');
    let calls = 0;
    const run = () =>
      checkParkedOnMain({
        boardDir: board,
        repoRoot: repo,
        runner: defaultRunner,
        onMain: async () => {
          calls++;
          return undefined;
        },
      });
    const checks = await run();
    expect(checks).toMatchObject([{ command: COMMAND, sha, passed: false }]);
    runRedMainTick({
      boardDir: board,
      now: () => new Date(),
      checks,
      notifyPlanner: () => undefined,
    });
    expect(await run()).toEqual([]);
    expect(calls).toBe(1);
    expect(listParkedRedMain(board)).toHaveLength(1);
  });
});

describe('reading failing items', () => {
  it('reads the 34 evidence files of DEC-0647 from prettier output', () => {
    const files = Array.from(
      { length: 34 },
      (_, i) => `.ai-sdlc/decisions/evidence/DEC-${String(560 + i).padStart(4, '0')}.json`,
    );
    const output = [
      'Checking formatting...',
      ...files.map((f) => `[warn] ${f}`),
      '[warn] Code style issues found in 34 files. Run Prettier with --write to fix.',
    ].join('\n');
    const items = parseFailingItems('pnpm format:check', output);
    expect(items).toEqual(files);
    expect(items!.some((i) => insideDiff(i, ['pipeline-cli/src/index.ts']))).toBe(false);
  });

  it('reads eslint, tsc, vitest and node:test output', () => {
    expect(
      parseFailingItems('pnpm lint', '/r/a.ts\n  1:2  error  no\n/r/b.ts\n  1:2  warning  w', [
        '/r',
      ]),
    ).toEqual(['a.ts']);
    expect(parseFailingItems('pnpm build', 'x build: src/a.ts(1,2): error TS1005: no')).toEqual([
      'src/a.ts',
    ]);
    const tests = [
      'pipeline-cli test:  FAIL  src/a.test.ts > suite > one',
      ' FAIL  src/b.test.ts [ src/b.test.ts ]',
      'test at /r/c.test.mjs:3:1',
      '✖ two (1.5ms)',
      'not ok 4 - three',
      "  location: '/r/d.test.mjs:9:1'",
    ].join('\n');
    expect(parseFailingItems('pnpm test', tests, ['/r'])).toEqual([
      'src/a.test.ts > suite > one',
      'src/b.test.ts',
      'c.test.mjs > two',
      'd.test.mjs > three',
    ]);
  });

  it('gives nothing when a failure cannot be attributed', () => {
    expect(parseFailingItems('pnpm test', 'not ok 1 - a\nnot ok 2 - b')).toBeUndefined();
    expect(parseFailingItems('pnpm test', 'not ok 1 - a')).toBeUndefined();
    expect(
      parseFailingItems('pnpm test', ' FAIL a.test.ts > x\nERROR: Coverage for lines'),
    ).toBeUndefined();
    expect(parseFailingItems('pnpm format:check', '[error] a.ts: SyntaxError')).toBeUndefined();
    expect(parseFailingItems('pnpm lint', '  1:2  error  no')).toBeUndefined();
  });

  it('gives nothing when another failure in the output has no item', () => {
    const red = ' FAIL  a.test.ts > x';
    for (const other of [
      '⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯',
      '      Errors  1 error',
      'b test: Failed',
      'ℹ fail 1',
    ]) {
      expect(parseFailingItems('pnpm test', `${red}\n${other}`)).toBeUndefined();
    }
    expect(parseFailingItems('pnpm test', 'a test:  FAIL  a.test.ts > x\na test: Failed')).toEqual([
      'a.test.ts > x',
    ]);
    expect(parseFailingItems('pnpm test', 'test at c.mjs:1:1\n✖ two (1ms)\nℹ fail 1')).toEqual([
      'c.mjs > two',
    ]);
    expect(
      parseFailingItems('pnpm build', 'a.ts(1,2): error TS1005: no\nerror TS2688: no types'),
    ).toBeUndefined();
    expect(
      parseFailingItems(
        'pnpm lint',
        '/a.ts\n  1:2  error  no\nESLint found too many warnings (maximum: 0).',
      ),
    ).toBeUndefined();
  });

  it('does not read the kind from the files of vitest related', () => {
    expect(
      commandKind("pnpm --filter ./p exec vitest related --run 'src/format.ts' 'src/lint.ts'"),
    ).toBe('test');
  });

  it('matches package-relative paths against the diff', () => {
    expect(insideDiff('src/a.test.ts > s', ['pipeline-cli/src/a.test.ts'])).toBe(true);
    expect(insideDiff('src/a.test.ts', ['pipeline-cli/src/b.test.ts'])).toBe(false);
  });

  it('maps expanded test steps to a command main can run', () => {
    const configured = ['pnpm test', 'pnpm lint'];
    expect(mainCommandFor('pnpm lint', configured)).toBe('pnpm lint');
    expect(mainCommandFor('pnpm --filter ./pipeline-cli test:coverage', configured)).toBe(
      'pnpm --filter ./pipeline-cli test',
    );
    expect(mainCommandFor("pnpm -r --no-bail --filter './x' test", configured)).toBe('pnpm test');
    expect(mainCommandFor('node scripts/check-pr-patch-coverage.mjs', configured)).toBeUndefined();
    expect(isRecheckable('pnpm --filter ./pipeline-cli test', configured)).toBe(true);
    expect(isRecheckable('pnpm --filter ./../x test', configured)).toBe(false);
    expect(isRecheckable('rm -rf /', configured)).toBe(false);
  });
});
