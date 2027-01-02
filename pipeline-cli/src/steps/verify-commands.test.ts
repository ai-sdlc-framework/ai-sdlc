import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeGitEnv } from '../__test-helpers/git-env.js';
import { defaultRunner } from '../runtime/exec.js';
import { HIERARCHY_SESSION_ENV_VARS } from '../hierarchy/session-env.js';
import { acquireVerifySlot, listVerifySlots } from '../runtime/verify-slots.js';
import { FakeRunner, fail, ok } from '../__test-helpers/fake-runner.js';
import {
  claimedGreenButRed,
  applyVerifyRun,
  expandVerifyCommands,
  patchGateCommand,
  firstRoundScope,
  gateCommand,
  formatVerifyFeedback,
  recordDeveloperHonestyEvent,
  runVerifyCommands,
  parseTestCounts,
  parseTestFailures,
  verifyKeyFor,
  verifySummaries,
  writeVerifyRunState,
} from './verify-commands.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const green = { build: 'passed', test: 'passed', lint: 'passed', format: 'passed' } as const;

describe('runVerifyCommands', () => {
  it('spawns verify commands without the hierarchy session env (AISDLC-1153)', async () => {
    const saved: Record<string, string | undefined> = {};
    for (const k of HIERARCHY_SESSION_ENV_VARS) {
      saved[k] = process.env[k];
      process.env[k] = 'leak';
    }
    try {
      const names = HIERARCHY_SESSION_ENV_VARS.map((k) => `\${${k}:-unset}`).join(' ');
      const run = await runVerifyCommands({ commands: [`echo ${names}`], cwd: tmpdir() });
      expect(run.ok).toBe(true);
      expect(run.results[0]!.tail.trim()).toBe(
        HIERARCHY_SESSION_ENV_VARS.map(() => 'unset').join(' '),
      );
    } finally {
      for (const k of HIERARCHY_SESSION_ENV_VARS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });

  it('records a red test with tail and keeps the developer claim', async () => {
    const fr = new FakeRunner().on(/pnpm test/, fail('boom\n'.repeat(100), 1));
    const run = await runVerifyCommands({
      commands: ['pnpm build', 'pnpm test', 'pnpm lint'],
      cwd: '/x',
      runner: fr.toRunner(),
      developerClaimed: green,
    });
    expect(run.ok).toBe(false);
    expect(run.failing?.command).toBe('pnpm test');
    expect(run.failing?.tail.split('\n')).toHaveLength(60);
    expect(run.verifications).toMatchObject({ build: 'passed', test: 'failed', lint: 'skipped' });
    expect(run.developerClaimed).toEqual(green);
    expect(claimedGreenButRed(run)).toBe(true);
    expect(formatVerifyFeedback(run)).toContain('pnpm test');
    expect(fr.calls.filter((c) => c.command === 'sh')).toHaveLength(2);
  });

  it('passes when all exit 0', async () => {
    const run = await runVerifyCommands({
      commands: ['pnpm build', 'pnpm format:check'],
      cwd: '/x',
      runner: new FakeRunner().on(/./, ok('fine')).toRunner(),
    });
    expect(run.ok).toBe(true);
    expect(run.verifications.format).toBe('passed');
    expect(claimedGreenButRed(run)).toBe(false);
    expect(formatVerifyFeedback(run)).toBe('');
  });

  it('skips docs-only', async () => {
    const run = await runVerifyCommands({ commands: [], cwd: '/x' });
    expect(run).toMatchObject({ ok: true, skipped: 'docs-only' });
  });

  it('enforces the per-command timeout', async () => {
    const run = await runVerifyCommands({
      commands: ['exec sleep 30'],
      cwd: tmpdir(),
      timeoutMs: 300,
    });
    expect(run.ok).toBe(false);
    expect(run.failing?.timedOut).toBe(true);
    expect(formatVerifyFeedback(run)).toContain('timed out');
  });

  it('records a timed-out command as not passed when it exits 0 on SIGTERM', async () => {
    const run = await runVerifyCommands({
      commands: ["trap 'exit 0' TERM; sleep 2 & wait; : build", 'echo lint'],
      cwd: tmpdir(),
      timeoutMs: 500,
    });
    expect(run.ok).toBe(false);
    expect(run.results).toHaveLength(1);
    expect(run.failing).toMatchObject({ exitCode: 0, timedOut: true, summary: 'failed' });
    expect(run.verifications.build).toBe('failed');
    expect(formatVerifyFeedback(run)).toContain('it timed out');
  });

  it('records a command that exits 0 before its timeout as passed', async () => {
    const run = await runVerifyCommands({
      commands: ['echo build'],
      cwd: tmpdir(),
      timeoutMs: 30_000,
    });
    expect(run.ok).toBe(true);
    expect(run.results[0]).toMatchObject({ timedOut: false, summary: 'passed' });
    expect(run.verifications.build).toBe('passed');
  });

  it('maps commands to keys', () => {
    expect(verifyKeyFor('pnpm format:check')).toBe('format');
    expect(verifyKeyFor('echo hi')).toBeUndefined();
  });

  it('persists run state and honesty events', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'verify-'));
    try {
      const run = await runVerifyCommands({
        commands: ['pnpm test'],
        cwd: '/x',
        runner: new FakeRunner().on(/./, fail('x')).toRunner(),
        developerClaimed: green,
      });
      writeVerifyRunState(dir, 'T-1', run);
      recordDeveloperHonestyEvent(dir, 'T-1', run);
      expect(JSON.parse(readFileSync(join(dir, 'verify-runs', 'T-1.json'), 'utf8')).ok).toBe(false);
      expect(
        readFileSync(join(dir, '.ai-sdlc', 'usage', 'developer-honesty.jsonl'), 'utf8'),
      ).toContain('developer-honesty');
      // unwritable target is swallowed
      writeVerifyRunState('/dev/null/x', 'T-1', run);
      recordDeveloperHonestyEvent('/dev/null/x', 'T-1', run);
    } finally {
      removeFixtureDir(dir);
    }
  });
});

const VITEST_OUT = [
  ' \u001b[31m FAIL \u001b[39m src/cli/attestation.test.ts > sign-v6 > reads digest',
  ' FAIL  src/cli/attestation.test.ts > sign-v6 > other',
  ' FAIL  [pipeline-cli] src/steps/11-push.test.ts',
  ' \u276f src/hierarchy/lease.test.ts (12 tests | 2 failed) 40ms',
  ' \u00d7 does a thing 3ms',
  ' \u2713 src/ok.test.ts (3 tests) 5ms',
].join('\n');

const NODE_OUT = [
  'TAP version 13',
  'ok 1 - fine',
  'not ok 2 - hook blocks push',
  'not ok 3 - other thing # SKIP',
].join('\n');

describe('verification summaries (AISDLC-1731)', () => {
  const warning = ' WARN  Unsupported engine: wanted node >=20';
  const exec = (commands: string[], runner: FakeRunner) =>
    runVerifyCommands({ commands, cwd: '/x', runner: runner.toRunner() });

  it('sums up a passing check by its outcome, not the warning that follows it', async () => {
    const fr = new FakeRunner().on(/./, {
      ...ok('      Tests  12 passed (12)\n   Duration  1s'),
      stderr: warning,
    });
    const run = await exec(['pnpm build', 'pnpm test'], fr);
    expect(run.results.map((r) => r.summary)).toEqual(['passed', 'passed (12 passed)']);
    expect(verifySummaries(run)).toEqual({
      build: 'passed',
      test: 'passed (12 passed)',
      lint: 'skipped',
      format: 'skipped',
    });
  });

  it('sums up a failed and a skipped command as such', async () => {
    const fr = new FakeRunner().on(/pnpm build/, fail(warning, 1));
    const run = await exec(['pnpm build', 'pnpm test'], fr);
    expect(run.results[0]!.summary).toBe('failed');
    expect(verifySummaries(run)).toMatchObject({ build: 'failed', test: 'skipped' });
  });

  it('adds the counts of every test command together', async () => {
    const fr = new FakeRunner()
      .on(/pnpm test$/, ok('a test:  Tests  2 passed (2)\nb test:  Tests  3 passed (3)'))
      .on(/pnpm test:gates/, fail('# pass 4\n# fail 1', 1));
    const run = await exec(['pnpm test', 'pnpm test:gates'], fr);
    expect(verifySummaries(run).test).toBe('failed (9 passed, 1 failed)');
  });

  it('reads Vitest and node --test result lines only', () => {
    expect(
      parseTestCounts('\x1b[2m      Tests \x1b[0m 1 failed | 11 passed | 2 skipped (14)'),
    ).toEqual({ passed: 11, failed: 1 });
    expect(parseTestCounts('ℹ tests 5\nℹ pass 5\nℹ fail 0')).toEqual({ passed: 5, failed: 0 });
    expect(parseTestCounts(' Test Files  1 passed (1)\n12 tests passed\n')).toBeUndefined();
  });
});

describe('parseTestFailures (AISDLC-1155)', () => {
  it('lists unique failing files from vitest output', () => {
    expect(parseTestFailures(VITEST_OUT)).toEqual([
      'src/cli/attestation.test.ts',
      'src/steps/11-push.test.ts',
      'src/hierarchy/lease.test.ts',
    ]);
  });

  it('lists failing test names from node --test output', () => {
    expect(parseTestFailures(NODE_OUT)).toEqual(['hook blocks push', 'other thing']);
  });

  it('is empty when nothing is recognisable', () => {
    expect(parseTestFailures('all good\n')).toEqual([]);
  });

  it('populates failures on a failing run and renders them before the tail', async () => {
    const fr = new FakeRunner().on(/pnpm test/, fail(VITEST_OUT, 1));
    const run = await runVerifyCommands({
      commands: ['pnpm test'],
      cwd: '/x',
      runner: fr.toRunner(),
    });
    expect(run.failing?.failures).toContain('src/cli/attestation.test.ts');
    const fb = formatVerifyFeedback(run);
    expect(fb.indexOf('src/cli/attestation.test.ts')).toBeLessThan(fb.indexOf('Last 60 lines'));
  });

  it('leaves failures empty for a passing run and a non-test command', async () => {
    const fr = new FakeRunner().on(/pnpm build/, fail('FAIL src/a.test.ts\n', 1));
    const run = await runVerifyCommands({
      commands: ['pnpm build'],
      cwd: '/x',
      runner: fr.toRunner(),
    });
    expect(run.failing?.failures).toEqual([]);
    expect(formatVerifyFeedback(run)).not.toContain('Failing tests:');
  });
});

describe('verify slots (AISDLC-1087)', () => {
  it('limits to two concurrent runs and caps workers for the second', async () => {
    const board = mkdtempSync(join(tmpdir(), 'verify-slots-'));
    let active = 0;
    let peak = 0;
    const workers: (string | undefined)[] = [];
    const runner = async (_c: string, _a: string[], o?: { env?: NodeJS.ProcessEnv }) => {
      if (_c !== 'sh') return { stdout: '', stderr: '', code: 0 };
      active++;
      peak = Math.max(peak, active);
      workers.push(o?.env?.AI_SDLC_VITEST_MAX_WORKERS);
      await new Promise((r) => setTimeout(r, 40));
      active--;
      return { stdout: 'ok', stderr: '', code: 0 };
    };
    const call = () =>
      runVerifyCommands({
        commands: ['pnpm lint'],
        cwd: '/x',
        runner,
        slotsRoot: board,
        slotDeps: { pollMs: 5 },
      });
    const runs = await Promise.all([call(), call(), call()]);
    expect(runs.every((r) => r.ok)).toBe(true);
    expect(peak).toBe(2);
    expect(workers.slice(0, 2)).toEqual(['4', '2']);
    expect(listVerifySlots(board)).toEqual([]);
    rmSync(board, { recursive: true, force: true });
  });

  it('runs full-scope (pnpm test) verifies one at a time (AISDLC-1378)', async () => {
    const board = mkdtempSync(join(tmpdir(), 'verify-slots-'));
    let active = 0;
    let peak = 0;
    const workers: (string | undefined)[] = [];
    const runner = async (_c: string, _a: string[], o?: { env?: NodeJS.ProcessEnv }) => {
      if (_c !== 'sh') return { stdout: '', stderr: '', code: 0 };
      active++;
      peak = Math.max(peak, active);
      workers.push(o?.env?.AI_SDLC_VITEST_MAX_WORKERS);
      await new Promise((r) => setTimeout(r, 40));
      active--;
      return { stdout: 'ok', stderr: '', code: 0 };
    };
    const call = () =>
      runVerifyCommands({
        commands: ['pnpm test'],
        cwd: '/x',
        runner,
        slotsRoot: board,
        slotDeps: { pollMs: 5 },
      });
    const runs = await Promise.all([call(), call(), call()]);
    expect(runs.every((r) => r.ok)).toBe(true);
    expect(peak).toBe(1);
    expect(listVerifySlots(board)).toEqual([]);
    rmSync(board, { recursive: true, force: true });
  });

  it('reclaims a dead holder and leaves a live one', async () => {
    const board = mkdtempSync(join(tmpdir(), 'verify-slots-'));
    const dir = join(board, 'verify-slots');
    for (const [i, pid] of [
      [0, 111],
      [1, 222],
    ] as const) {
      mkdirSync(join(dir, `slot-${i}`), { recursive: true });
      writeFileSync(join(dir, `slot-${i}`, 'pid'), String(pid));
    }
    const slot = await acquireVerifySlot(board, {
      pid: 333,
      isAlive: (p) => p === 222 || p === 333,
      pollMs: 1,
    });
    expect(slot.index).toBe(0);
    expect(readFileSync(join(dir, 'slot-0', 'pid'), 'utf8')).toBe('333');
    expect(readFileSync(join(dir, 'slot-1', 'pid'), 'utf8')).toBe('222');
    expect(slot.workers).toBe(2);
    slot.release();
    expect(listVerifySlots(board, () => true).map((s) => s.index)).toEqual([1]);
    rmSync(board, { recursive: true, force: true });
  });

  it('heartbeats before each command (AISDLC-1413)', async () => {
    const board = mkdtempSync(join(tmpdir(), 'verify-slots-'));
    let t = 1_000;
    const beats: number[] = [];
    const runner = async (c: string) => {
      if (c === 'sh') {
        const rec = JSON.parse(
          readFileSync(join(board, 'verify-slots', 'slot-0', 'holder.json'), 'utf8'),
        ) as { heartbeatAt: number; taskId: string };
        beats.push(rec.heartbeatAt);
        expect(rec.taskId).toBe('AISDLC-1');
        t += 100;
      }
      return { stdout: 'ok', stderr: '', code: 0 };
    };
    const run = await runVerifyCommands({
      commands: ['pnpm lint', 'pnpm format:check'],
      cwd: '/x',
      runner,
      slotsRoot: board,
      slotDeps: { now: () => t, taskId: 'AISDLC-1' },
    });
    expect(run.ok).toBe(true);
    expect(beats).toEqual([1_000, 1_100]);

    rmSync(board, { recursive: true, force: true });
  });

  it('a refused wait does not start the suite, names the holder and is retryable (AISDLC-1769)', async () => {
    const board = mkdtempSync(join(tmpdir(), 'verify-slots-'));
    const held = await acquireVerifySlot(
      board,
      { pid: 444, isAlive: () => true, startTimeOf: () => null, taskId: 'AISDLC-9' },
      { exclusive: true },
    );
    const logs: string[] = [];
    const commands: string[] = [];
    const refused = await runVerifyCommands({
      commands: ['pnpm lint'],
      cwd: '/x',
      runner: async (c) => {
        commands.push(c);
        return { stdout: 'ok', stderr: '', code: 0 };
      },
      slotsRoot: board,
      slotDeps: { maxWaitMs: 0, log: (l) => logs.push(l), isAlive: () => true },
    });
    expect(commands).not.toContain('sh');
    expect(refused.ok).toBe(false);
    expect(refused.results).toEqual([]);
    expect(refused.failing).toBeUndefined();
    expect(refused.refused?.reason).toMatch(
      /timed out .*exclusive pid 444.*task AISDLC-9.*not started \(retryable\)/,
    );
    expect(logs).toEqual([`[verify-slots] ${refused.refused?.reason}`]);
    held.release();
    rmSync(board, { recursive: true, force: true });
  });

  it('two callers with different boards wait for the same host slots (AISDLC-1769)', async () => {
    const host = mkdtempSync(join(tmpdir(), 'verify-host-'));
    vi.stubEnv('AI_SDLC_VERIFY_SLOTS_ROOT', host);
    let active = 0;
    let peak = 0;
    const runner = async (c: string) => {
      if (c !== 'sh') return { stdout: '', stderr: '', code: 0 };
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 40));
      active--;
      return { stdout: 'ok', stderr: '', code: 0 };
    };
    // no slot option: each project (its own cwd and board) resolves the host root itself
    const call = (cwd: string) =>
      runVerifyCommands({ commands: ['pnpm test'], cwd, runner, slotDeps: { pollMs: 5 } });
    try {
      const runs = await Promise.all([call('/project-a'), call('/project-b')]);
      expect(runs.every((r) => r.ok)).toBe(true);
      expect(peak).toBe(1);
      expect(existsSync(join(host, 'verify-slots'))).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      rmSync(host, { recursive: true, force: true });
    }
  });

  it('runs unlimited, with a log line, when the slot directory cannot be made', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'verify-slots-'));
    const file = join(dir, 'not-a-directory');
    writeFileSync(file, '');
    const logs: string[] = [];
    const run = await runVerifyCommands({
      commands: ['pnpm lint'],
      cwd: '/x',
      runner: async () => ({ stdout: 'ok', stderr: '', code: 0 }),
      slotsRoot: file,
      slotDeps: { log: (l) => logs.push(l) },
    });
    expect(run.ok).toBe(true);
    expect(logs[0]).toContain('slot directory unusable');
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('verify with coverage (AISDLC-1185)', () => {
  const defaults = ['pnpm build', 'pnpm test', 'pnpm lint', 'pnpm format:check'];
  const base = (fr: FakeRunner, packages: string[], statuses: string[] = ['']) => {
    let n = 0;
    return fr
      .on(/rev-parse HEAD\^\{tree\}/, ok('tree1\n'))
      .on(/rev-parse origin\/main/, ok('base1\n'))
      .on(/rev-parse HEAD/, ok('head1\n'))
      .on(/status --porcelain/, () => ok(statuses[Math.min(n++, statuses.length - 1)]!))
      .on(/list-coverage-packages/, ok(JSON.stringify(packages) + '\n'));
  };
  const shellCmds = (fr: FakeRunner) =>
    fr.calls.filter((c) => c.command === 'sh').map((c) => c.args[1]);

  it('runs a touched package once under test:coverage, then root gates and the patch gate', async () => {
    const fr = base(new FakeRunner(), ['pipeline-cli']);
    const run = await runVerifyCommands({ commands: defaults, cwd: '/x', runner: fr.toRunner() });
    expect(run.ok).toBe(true);
    expect(shellCmds(fr)).toEqual(expandVerifyCommands(defaults, ['pipeline-cli'], 'head1'));
    expect(shellCmds(fr)).toEqual([
      'pnpm build',
      'pnpm --filter ./pipeline-cli test:coverage',
      "pnpm -r --no-bail --filter '!./pipeline-cli' test",
      expect.stringContaining('pnpm test:gates && pnpm rfc:check && pnpm dark-code:check'),
      patchGateCommand('head1'),
      'pnpm lint',
      'pnpm format:check',
    ]);
    expect(run.verifications.test).toBe('passed');
  });

  it('fails verify with the gate output when the patch gate fails', async () => {
    const fr = base(new FakeRunner(), ['pipeline-cli']).on(
      /check-pr-patch-coverage/,
      fail('patch coverage 40% < 90%', 1),
    );
    const run = await runVerifyCommands({ commands: defaults, cwd: '/x', runner: fr.toRunner() });
    expect(run.ok).toBe(false);
    expect(run.failing?.command).toBe(patchGateCommand('head1'));
    expect(formatVerifyFeedback(run)).toContain('patch coverage 40% < 90%');
    expect(shellCmds(fr)).not.toContain('pnpm lint');
  });

  it('keeps the plain commands and skips the gate when no package is touched', async () => {
    const fr = base(new FakeRunner(), []);
    await runVerifyCommands({ commands: defaults, cwd: '/x', runner: fr.toRunner() });
    expect(shellCmds(fr)).toEqual(defaults);
  });

  it('records head, tree, clean and finishedAt', async () => {
    const fr = base(new FakeRunner(), []);
    const run = await runVerifyCommands({
      commands: ['pnpm lint'],
      cwd: '/x',
      runner: fr.toRunner(),
    });
    expect(run).toMatchObject({
      headSha: 'head1',
      baseSha: 'base1',
      treeSha: 'tree1',
      clean: true,
    });
    expect(typeof run.finishedAt).toBe('string');
  });

  it('marks clean false when the worktree changed during the run', async () => {
    const fr = base(new FakeRunner(), [], ['', ' M a.ts']);
    const run = await runVerifyCommands({
      commands: ['pnpm lint'],
      cwd: '/x',
      runner: fr.toRunner(),
    });
    expect(run.clean).toBe(false);
  });

  it('falls back to unchanged commands when the package list is unreadable', async () => {
    const fr = base(new FakeRunner(), []).on(/list-coverage-packages/, fail('nope', 1));
    await runVerifyCommands({ commands: defaults, cwd: '/x', runner: fr.toRunner() });
    expect(shellCmds(fr)).toEqual(defaults);
  });
});

describe('verify narrowing (AISDLC-1188, DEC-0372)', () => {
  let savedFull: string | undefined;
  beforeEach(() => {
    savedFull = process.env['AI_SDLC_VERIFY_FULL'];
    delete process.env['AI_SDLC_VERIFY_FULL'];
  });
  afterEach(() => {
    if (savedFull === undefined) delete process.env['AI_SDLC_VERIFY_FULL'];
    else process.env['AI_SDLC_VERIFY_FULL'] = savedFull;
  });
  const defaults = ['pnpm build', 'pnpm test', 'pnpm lint', 'pnpm format:check'];
  const mk = (
    record: unknown,
    changed: string[] = ['pipeline-cli/src/a.ts'],
    broken?: RegExp,
    untracked: string[] = [],
  ) => {
    const dir = mkdtempSync(join(tmpdir(), 'verify-narrow-'));
    for (const p of ['pipeline-cli', 'orchestrator']) {
      mkdirSync(join(dir, p, 'src'), { recursive: true });
      writeFileSync(join(dir, p, 'package.json'), '{}');
    }
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    writeFileSync(join(dir, 'scripts', 'list-coverage-packages.mjs'), '');
    const recordFile = join(dir, 'record.json');
    if (record !== undefined) {
      writeFileSync(recordFile, typeof record === 'string' ? record : JSON.stringify(record));
    }
    const fr = new FakeRunner()
      .on(broken ?? /^never$/, fail('boom', 1))
      .on(/rev-parse HEAD\^\{tree\}/, ok('tree1\n'))
      .on(/rev-parse HEAD/, ok('head2\n'))
      .on(/status --porcelain/, ok(''))
      .on(/list-coverage-packages/, ok('["pipeline-cli"]\n'))
      .on(/diff --name-only/, ok(changed.join('\n') + '\n'))
      .on(/ls-files/, ok(untracked.join('\n')))
      .on(
        /^pnpm ls /,
        ok(
          JSON.stringify([
            { path: join(dir, 'pipeline-cli') },
            { path: join(dir, 'orchestrator') },
          ]),
        ),
      );
    return { dir, recordFile, fr };
  };
  const good = { ok: true, clean: true, headSha: 'head1' };
  const shellCmds = (fr: FakeRunner) =>
    fr.calls.filter((c) => c.command === 'sh').map((c) => c.args[1]);
  const run = (m: ReturnType<typeof mk>, narrow = true) =>
    runVerifyCommands({
      commands: defaults,
      cwd: m.dir,
      runner: m.fr.toRunner(),
      ...(narrow ? { narrowFrom: m.recordFile } : {}),
    });

  it('leaves commands unchanged on a narrowed round without the framework script', async () => {
    const m = mk(good);
    rmSync(join(m.dir, 'scripts'), { recursive: true, force: true });
    const fr = new FakeRunner()
      .on(/rev-parse HEAD\^\{tree\}/, ok('tree1\n'))
      .on(/rev-parse HEAD/, ok('head2\n'))
      .on(/status --porcelain/, ok(''))
      .on(/list-coverage-packages/, fail('Cannot find module', 1))
      .on(/^pnpm ls /, ok(JSON.stringify([{ path: join(m.dir, 'pipeline-cli') }])));
    const r = await runVerifyCommands({
      commands: defaults,
      cwd: m.dir,
      runner: fr.toRunner(),
      narrowFrom: m.recordFile,
    });
    expect(r.scope).toBe('full');
    expect(shellCmds(fr)).toEqual(defaults);
    rmSync(m.dir, { recursive: true, force: true });
  });

  it('first run is full even with a passing record present', async () => {
    const m = mk(good);
    const r = await run(m, false);
    expect(r.scope).toBe('full');
    expect(shellCmds(m.fr)).toContain("pnpm -r --no-bail --filter '!./pipeline-cli' test");
    rmSync(m.dir, { recursive: true, force: true });
  });

  it('narrows a later round to the touched package plus dependents', async () => {
    const m = mk(good);
    const r = await run(m);
    expect(r.scope).toBe('affected');
    expect(r.scopePackages).toEqual(['orchestrator', 'pipeline-cli']);
    expect(shellCmds(m.fr)).toEqual([
      'pnpm build',
      'pnpm --filter ./pipeline-cli test:coverage',
      "pnpm -r --no-bail --filter './orchestrator' test",
      expect.stringContaining('pnpm test:gates'),
      patchGateCommand('head2'),
      'pnpm lint',
      'pnpm format:check',
    ]);
    expect(m.fr.calls.find((c) => c.command === 'git' && c.args[0] === 'diff')?.args).toContain(
      'head1',
    );
    expect(m.fr.calls.find((c) => c.command === 'pnpm')?.args).toContain('...{./pipeline-cli}');
    rmSync(m.dir, { recursive: true, force: true });
  });

  it('runs only the gates when nothing changed since the last pass', async () => {
    const m = mk(good, []);
    const r = await run(m);
    expect(r.scope).toBe('affected');
    expect(shellCmds(m.fr)).not.toContain("pnpm -r --no-bail --filter './orchestrator' test");
    rmSync(m.dir, { recursive: true, force: true });
  });

  const fullCases: Array<[string, () => ReturnType<typeof mk>]> = [
    ['a changed path outside a package', () => mk(good, ['vitest.shared.mjs'])],
    ['a record that is not an object', () => mk('null')],
    ['a package package.json', () => mk(good, ['pipeline-cli/package.json'])],
    ['an unowned non-gate file', () => mk(good, ['Makefile'])],
    ['the gate runner', () => mk(good, ['scripts/run-gate-tests.mjs'])],
    ['another file under .ai-sdlc/', () => mk(good, ['.ai-sdlc/review-config.yaml'])],
    ['the ledger of another task', () => mk(good, ['.ai-sdlc/reviews/other.jsonl'])],
    ['a non-ancestor head', () => mk(good, undefined, /merge-base/)],
    ['an unreadable record', () => mk('{not json')],
    ['a missing record', () => mk(undefined)],
    ['a failed selection', () => mk(good, undefined, /^pnpm ls /)],
    ['a failed diff', () => mk(good, undefined, /diff --name-only/)],
  ];
  it.each(fullCases)('falls back to a full run on %s', async (_n, make) => {
    const m = make();
    const r = await run(m);
    expect(r.scope).toBe('full');
    expect(shellCmds(m.fr)).toContain("pnpm -r --no-bail --filter '!./pipeline-cli' test");
    rmSync(m.dir, { recursive: true, force: true });
  });

  // The record is `record.json`, so the task's own ledger is `record.jsonl`.
  const ledger = '.ai-sdlc/reviews/record.jsonl';

  it.each([
    ['a file under docs/', ['docs/a.md']],
    ['a root script', ['scripts/check-x.test.mjs']],
    ['docs plus the own ledger', ['docs/a.md', ledger]],
  ])('shares the machine and runs the gates when only %s changed', async (_n, changed) => {
    const m = mk(good, changed);
    let exclusive: boolean | undefined;
    const fake = m.fr.toRunner();
    const r = await runVerifyCommands({
      commands: defaults,
      cwd: m.dir,
      runner: async (c, a, o) => {
        if (c === 'sh') exclusive ||= existsSync(join(m.dir, 'verify-slots', 'exclusive'));
        return fake(c, a, o);
      },
      narrowFrom: m.recordFile,
      slotsRoot: m.dir,
    });
    expect(r.scope).toBe('affected');
    expect(exclusive).toBe(false);
    expect(shellCmds(m.fr).join('\n')).toContain('pnpm test:gates');
    rmSync(m.dir, { recursive: true, force: true });
  });

  it('ignores the own ledger when it is untracked', async () => {
    const m = mk(good, ['docs/a.md'], undefined, [ledger]);
    expect((await run(m)).scope).toBe('affected');
    rmSync(m.dir, { recursive: true, force: true });
  });

  it('matches the ledger against the lower-cased task id of the record', async () => {
    const m = mk(undefined, ['.ai-sdlc/reviews/aisdlc-1.jsonl']);
    const recordFile = join(m.dir, 'AISDLC-1.json');
    writeFileSync(recordFile, JSON.stringify(good));
    const r = await run({ ...m, recordFile });
    expect(r.scope).toBe('affected');
    expect(r.scopePackages).toEqual([]);
    rmSync(m.dir, { recursive: true, force: true });
  });

  it.each([
    ['failed', { ...good, ok: false }],
    ['dirty', { ...good, clean: false }],
    ['head-less', { ok: true, clean: true }],
  ])('uses the first-round scope after a %s record', async (_n, record) => {
    const m = mk(record, ['pipeline-cli/src/a.ts', ledger]);
    writeFileSync(join(m.dir, 'pipeline-cli/src/a.ts'), '');
    m.fr.on(/merge-base origin\/main HEAD/, ok('mb1\n'));
    const r = await run(m);
    expect(r.scope).toBe('affected');
    const cmds = shellCmds(m.fr);
    expect(cmds.join('\n')).toContain(gateCommand('mb1'));
    expect(cmds.join('\n')).toContain('vitest related --run');
    expect(m.fr.calls.find((c) => c.command === 'pnpm')?.args).toContain('...{./pipeline-cli}');
    rmSync(m.dir, { recursive: true, force: true });
  });

  it('runs everything when the first-round scope of an unclean record is full', async () => {
    const m = mk({ ...good, ok: false }, ['Makefile']);
    expect((await run(m)).scope).toBe('full');
    rmSync(m.dir, { recursive: true, force: true });
  });

  it('runs everything in a later round when AI_SDLC_VERIFY_FULL=1', async () => {
    process.env['AI_SDLC_VERIFY_FULL'] = '1';
    const m = mk(good);
    expect((await run(m)).scope).toBe('full');
    rmSync(m.dir, { recursive: true, force: true });
  });

  it('carries the scope into the developer return', () => {
    const dev = { summary: 's', verifications: {} } as never;
    const full = applyVerifyRun(dev, {
      ok: true,
      scope: 'full',
      results: [],
      verifications: {} as never,
    });
    expect(full.verificationScope).toBe('full');
    const aff = applyVerifyRun(dev, {
      ok: true,
      scope: 'affected',
      scopePackages: ['a', 'b'],
      results: [],
      verifications: {} as never,
    });
    expect(aff.verificationScope).toBe('affected packages: a, b');
    const none = applyVerifyRun(dev, {
      ok: true,
      scope: 'affected',
      scopePackages: [],
      results: [],
      verifications: {} as never,
    });
    expect(none.verificationScope).toBe('affected packages: none');
  });
});

describe('first round runs only affected tests (AISDLC-1377, DEC-0423)', () => {
  // A full-verify push (AI_SDLC_VERIFY_FULL=1 git push) runs this suite with the variable
  // set; these cases need it unset (AISDLC-1407).
  let savedFull: string | undefined;
  beforeEach(() => {
    savedFull = process.env['AI_SDLC_VERIFY_FULL'];
    delete process.env['AI_SDLC_VERIFY_FULL'];
  });
  afterEach(() => {
    if (savedFull === undefined) delete process.env['AI_SDLC_VERIFY_FULL'];
    else process.env['AI_SDLC_VERIFY_FULL'] = savedFull;
  });
  const defaults = ['pnpm build', 'pnpm test', 'pnpm lint', 'pnpm format:check'];
  const mk = (changed: string[], opts: { mergeBase?: string; lsFail?: boolean } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'first-round-'));
    for (const p of ['pipeline-cli', 'orchestrator', 'other']) {
      mkdirSync(join(dir, p, 'src'), { recursive: true });
      writeFileSync(join(dir, p, 'package.json'), '{}');
    }
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    writeFileSync(join(dir, 'scripts', 'list-coverage-packages.mjs'), '');
    for (const f of changed) {
      mkdirSync(join(dir, f, '..'), { recursive: true });
      writeFileSync(join(dir, f), '');
    }
    const fr = new FakeRunner()
      .on(/rev-parse HEAD\^\{tree\}/, ok('tree1\n'))
      .on(/rev-parse origin\/main/, ok('base1\n'))
      .on(/rev-parse HEAD/, ok('head1\n'))
      .on(/merge-base origin\/main HEAD/, ok(`${opts.mergeBase ?? 'mb1'}\n`))
      .on(/status --porcelain/, ok(''))
      .on(/list-coverage-packages/, ok('["pipeline-cli"]\n'))
      .on(/diff --name-only/, ok(changed.join('\n') + '\n'))
      .on(/ls-files/, ok(''))
      .on(
        /^pnpm ls /,
        opts.lsFail
          ? fail('boom', 1)
          : ok(
              JSON.stringify([
                { path: join(dir, 'pipeline-cli') },
                { path: join(dir, 'orchestrator') },
              ]),
            ),
      );
    return { dir, fr };
  };
  const shellCmds = (fr: FakeRunner) =>
    fr.calls.filter((c) => c.command === 'sh').map((c) => c.args[1]);
  const go = (m: ReturnType<typeof mk>) =>
    runVerifyCommands({ commands: defaults, cwd: m.dir, runner: m.fr.toRunner() });

  it('runs vitest for the changed package and dependents only, with related files', async () => {
    const m = mk(['pipeline-cli/src/a.ts']);
    const r = await go(m);
    expect(r.scope).toBe('affected');
    expect(r.scopePackages).toEqual(['orchestrator', 'pipeline-cli']);
    const cmds = shellCmds(m.fr);
    expect(cmds).toContain("pnpm -r --no-bail --filter './orchestrator' test");
    expect(cmds.join('\n')).not.toContain('other');
    expect(cmds).toContain(
      "pnpm --filter ./pipeline-cli exec vitest related --run --passWithNoTests --coverage --coverage.thresholds.lines=0 --coverage.thresholds.functions=0 --coverage.thresholds.branches=0 --coverage.thresholds.statements=0 'src/a.ts'",
    );
    expect(cmds.some((c) => c === 'pnpm --filter ./pipeline-cli test:coverage')).toBe(false);
    expect(cmds.some((c) => c.includes(gateCommand('mb1')))).toBe(true);
    expect(m.fr.calls.find((c) => c.command === 'pnpm')?.args).toContain('...{./pipeline-cli}');
    rmSync(m.dir, { recursive: true, force: true });
  });

  it('passes only existing related files and falls back to the whole package without any', async () => {
    const m = mk(['pipeline-cli/src/a.test.ts', 'scripts/x.mjs']);
    rmSync(join(m.dir, 'pipeline-cli/src/a.test.ts'));
    const scope = await firstRoundScope(m.fr.toRunner(), m.dir, ['pipeline-cli']);
    expect(scope?.related).toEqual({});
    expect(expandVerifyCommands(defaults, ['pipeline-cli'], 'h', scope?.packages, scope)).toContain(
      'pnpm --filter ./pipeline-cli test:coverage',
    );
    rmSync(m.dir, { recursive: true, force: true });
  });

  it('a gate-guarded path under scripts/ narrows without forcing a full run', async () => {
    const m = mk(['scripts/check-x.mjs']);
    const scope = await firstRoundScope(m.fr.toRunner(), m.dir, []);
    expect(scope?.base).toBe('mb1');
    rmSync(m.dir, { recursive: true, force: true });
  });

  const forced: Array<[string, string[], { mergeBase?: string; lsFail?: boolean }]> = [
    ['root package.json', ['package.json'], {}],
    ['a package package.json', ['pipeline-cli/package.json'], {}],
    ['pnpm-lock.yaml', ['pnpm-lock.yaml'], {}],
    ['a tsconfig', ['tsconfig.base.json'], {}],
    ['vitest shared config', ['vitest.shared.mjs'], {}],
    ['the gate runner', ['scripts/run-gate-tests.mjs'], {}],
    ['.ai-sdlc config', ['.ai-sdlc/review-config.yaml'], {}],
    ['a workflow', ['.github/workflows/ci.yml'], {}],
    ['an unowned non-gate file', ['Makefile'], {}],
    ['no merge-base', ['pipeline-cli/src/a.ts'], { mergeBase: '' }],
    ['a failing package selection', ['pipeline-cli/src/a.ts'], { lsFail: true }],
  ];
  for (const [name, changed, opts] of forced) {
    it(`forces the full command list on ${name}`, async () => {
      const m = mk(changed, opts);
      const r = await go(m);
      expect(r.scope).toBe('full');
      expect(shellCmds(m.fr)).toEqual(expandVerifyCommands(defaults, ['pipeline-cli'], 'head1'));
      rmSync(m.dir, { recursive: true, force: true });
    });
  }

  it('forces the full list when AI_SDLC_VERIFY_FULL=1', async () => {
    process.env['AI_SDLC_VERIFY_FULL'] = '1';
    try {
      const m = mk(['pipeline-cli/src/a.ts']);
      expect((await go(m)).scope).toBe('full');
      rmSync(m.dir, { recursive: true, force: true });
    } finally {
      delete process.env['AI_SDLC_VERIFY_FULL'];
    }
  });
});

describe('affected scope in a task worktree (AISDLC-2004)', () => {
  beforeEach(() => {
    vi.stubEnv('AI_SDLC_VERIFY_FULL', '');
  });
  const dirs: string[] = [];
  afterEach(() => {
    vi.unstubAllEnvs();
    for (const d of dirs.splice(0)) removeFixtureDir(d);
  });

  const put = (root: string, file: string, text: string) => {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), text);
  };

  /** A real repository with a pnpm workspace (b depends on a) and a worktree inside it. */
  const repo = () => {
    const main = mkdtempSync(join(tmpdir(), 'verify-worktree-'));
    dirs.push(main);
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', args, { cwd, env: makeGitEnv(), encoding: 'utf8' }).trim();
    put(main, '.gitignore', '.worktrees/\n');
    put(main, 'package.json', '{"name":"root","private":true}');
    put(main, 'pnpm-workspace.yaml', 'packages:\n  - a\n  - b\n  - c\n');
    put(main, 'a/package.json', '{"name":"a","version":"1.0.0"}');
    put(
      main,
      'b/package.json',
      '{"name":"b","version":"1.0.0","dependencies":{"a":"workspace:*"}}',
    );
    put(main, 'c/package.json', '{"name":"c","version":"1.0.0"}');
    put(main, 'scripts/list-coverage-packages.mjs', "console.log('[]');\n");
    git(main, 'init', '-b', 'main');
    git(main, 'add', '-A');
    git(main, 'commit', '-m', 'base');
    git(main, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const cwd = join(main, '.worktrees', 't');
    git(main, 'worktree', 'add', '-b', 'task', cwd);
    const commit = (file: string) => {
      put(cwd, file, 'x\n');
      git(cwd, 'add', '-A');
      git(cwd, 'commit', '-m', file);
    };
    const verify = (narrowFrom?: string) =>
      runVerifyCommands({
        commands: ['pnpm test'],
        cwd,
        // git, pnpm and node are real; only the verify commands themselves are not run
        runner: (c, a, o) =>
          c === 'sh'
            ? Promise.resolve({ stdout: '', stderr: '', code: 0 })
            : defaultRunner(c, a, o),
        slotsRoot: main,
        ...(narrowFrom ? { narrowFrom } : {}),
      });
    return { main, cwd, git, commit, verify };
  };

  it('puts the changed package and its dependent in the first round scope', async () => {
    const m = repo();
    m.commit('a/src/x.ts');
    const r = await m.verify();
    expect(r.scope).toBe('affected');
    expect(r.scopePackages).toEqual(['a', 'b']);
  });

  it('does the same in a later round after a clean pass', async () => {
    const m = repo();
    const record = join(m.main, 'record.json');
    writeFileSync(
      record,
      JSON.stringify({ ok: true, clean: true, headSha: m.git(m.cwd, 'rev-parse', 'HEAD') }),
    );
    m.commit('a/src/x.ts');
    const r = await m.verify(record);
    expect(r.scope).toBe('affected');
    expect(r.scopePackages).toEqual(['a', 'b']);
  });

  it('selects no package for a change of only Markdown files', async () => {
    const m = repo();
    m.commit('a/README.md');
    const r = await m.verify();
    expect(r.scope).toBe('affected');
    expect(r.scopePackages).toEqual([]);
  });

  it.each([
    ['nothing', []],
    ['only another package', ['b']],
  ])('runs everything when pnpm returns %s for a changed package', async (_n, returned) => {
    const m = repo();
    m.commit('a/src/x.ts');
    const scope = await firstRoundScope(
      (c, a, o) =>
        c === 'pnpm'
          ? Promise.resolve({
              stdout: JSON.stringify(returned.map((p) => ({ path: join(m.cwd, p) }))),
              stderr: '',
              code: 0,
            })
          : defaultRunner(c, a, o),
      m.cwd,
      [],
    );
    expect(scope).toBeUndefined();
  });

  it('maps a package.json outside the workspace to its owning member', async () => {
    const m = repo();
    put(m.cwd, 'tools/package.json', '{"name":"tools"}');
    put(m.cwd, 'c/fixtures/f/package.json', '{"name":"f"}');
    put(m.cwd, 'scripts/x.mjs', '');
    const scope = await firstRoundScope(defaultRunner, m.cwd, [], undefined, true);
    expect(scope?.packages).toEqual(['c']);
  });
});
