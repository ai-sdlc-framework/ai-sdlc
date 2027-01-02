/** `verification.fullRuns: manual` (AISDLC-1830, DEC-0713). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { FakeRunner, fail, ok } from '../__test-helpers/fake-runner.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { readRedMain, runRedMainTick, writeRedMain } from '../dispatch/red-main.js';
import { checkParkedOnMain } from '../hierarchy/red-main-recheck.js';
import { exclusiveHeld } from '../runtime/verify-slots.js';
import { failingFilesCommand, isFailingFilesCommand } from './failing-files.js';
import { checkRedOnMain, isRecheckable, type MainRun } from './red-main-check.js';
import { loadFullRuns } from './verification-config.js';
import { runVerifyCommands, type VerifyCommandResult } from './verify-commands.js';

const DEFAULTS = ['pnpm build', 'pnpm test', 'pnpm lint', 'pnpm format:check'];
const yaml = (fullRuns?: string) =>
  `verification:\n  test: pnpm test\n${fullRuns ? `  fullRuns: ${fullRuns}\n` : ''}`;
const PACKAGES = ['pipeline-cli', 'orchestrator', 'other'];

let dirs: string[] = [];
let savedFull: string | undefined;
beforeEach(() => {
  savedFull = process.env['AI_SDLC_VERIFY_FULL'];
  delete process.env['AI_SDLC_VERIFY_FULL'];
});
afterEach(() => {
  if (savedFull === undefined) delete process.env['AI_SDLC_VERIFY_FULL'];
  else process.env['AI_SDLC_VERIFY_FULL'] = savedFull;
  for (const d of dirs) removeFixtureDir(d);
  dirs = [];
});

function write(dir: string, file: string, text = ''): void {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
}

function repo(files: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), 'full-runs-'));
  dirs.push(dir);
  for (const p of PACKAGES)
    write(dir, `${p}/package.json`, JSON.stringify({ scripts: { test: 'vitest run' } }));
  write(dir, 'scripts/list-coverage-packages.mjs');
  for (const f of files) if (!f.endsWith('package.json')) write(dir, f);
  return dir;
}

interface Opts {
  setting?: string;
  changed?: string[];
  broken?: RegExp;
  affected?: string[];
}

function scenario(o: Opts = {}) {
  const changed = o.changed ?? ['pipeline-cli/src/a.ts'];
  const setting = 'setting' in o ? o.setting : 'manual';
  const dir = repo(changed);
  const slotsRoot = join(dir, 'slots');
  const exclusive: boolean[] = [];
  const fr = new FakeRunner()
    .on(o.broken ?? /^never$/, fail('boom', 1))
    .on(/ls-tree/, ok(setting ? '.ai-sdlc/verification.yaml\n' : ''))
    .on(/^git show/, ok(yaml(setting)))
    .on(/rev-parse HEAD\^\{tree\}/, ok('tree1\n'))
    .on(/rev-parse HEAD/, ok('head1\n'))
    .on(/merge-base origin\/main HEAD/, ok('mb1\n'))
    .on(/list-coverage-packages/, ok('["pipeline-cli"]\n'))
    .on(/diff --name-only/, ok(changed.join('\n') + '\n'))
    .on(/^pnpm ls /, ok(JSON.stringify((o.affected ?? []).map((p) => ({ path: join(dir, p) })))))
    .on(/^sh -c/, () => {
      exclusive.push(exclusiveHeld(slotsRoot, () => true));
      return ok();
    });
  const run = (narrowFrom?: string) =>
    runVerifyCommands({
      commands: DEFAULTS,
      cwd: dir,
      runner: fr.toRunner(),
      slotsRoot,
      slotDeps: { log: () => {} },
      ...(narrowFrom ? { narrowFrom } : {}),
    });
  const shell = () => fr.calls.filter((c) => c.command === 'sh').map((c) => c.args[1]!);
  return { dir, fr, run, shell, exclusive };
}

describe('the fullRuns setting', () => {
  it('leaves the commands as before when absent or any other value (AC1)', async () => {
    for (const setting of [undefined, 'automatic', 'sometimes']) {
      const s = scenario({ setting, changed: ['pnpm-lock.yaml'] });
      const r = await s.run();
      expect(r.scope).toBe('full');
      expect(s.shell()).toContain("pnpm -r --no-bail --filter '!./pipeline-cli' test");
      expect(s.exclusive).toContain(true);
    }
  });

  it('is read from origin/main, not from the branch (AC9)', async () => {
    const s = scenario();
    write(s.dir, '.ai-sdlc/verification.yaml', yaml('automatic'));
    expect(await loadFullRuns(s.fr.toRunner(), s.dir)).toBe('manual');
    const absent = scenario({ setting: undefined });
    write(absent.dir, '.ai-sdlc/verification.yaml', yaml('manual'));
    expect(await loadFullRuns(absent.fr.toRunner(), absent.dir)).toBe('automatic');
  });

  it('falls back to the checkout when origin/main cannot be read', async () => {
    const dir = repo();
    const runner = new FakeRunner().on(/./, fail('no git', 128)).toRunner();
    expect(await loadFullRuns(runner, dir)).toBe('automatic');
    write(dir, '.ai-sdlc/verification.yaml', yaml('manual'));
    expect(await loadFullRuns(runner, dir)).toBe('manual');
    write(dir, '.ai-sdlc/verification.yaml', ': [');
    expect(await loadFullRuns(runner, dir)).toBe('automatic');
  });
});

describe('scope under manual', () => {
  it.each(['pnpm-lock.yaml', 'package.json', '.husky/pre-push', '.ai-sdlc/review-config.yaml'])(
    'runs all root checks, not every package, for %s (AC2)',
    async (file) => {
      const s = scenario({ changed: [file] });
      const r = await s.run();
      expect(r.scope).toBe('affected');
      expect(r.scopePackages).toEqual([]);
      const cmds = s.shell();
      expect(cmds.some((c) => /^pnpm test:gates && .*lint:runtime-deps/.test(c))).toBe(true);
      expect(cmds.some((c) => c === 'pnpm test' || c.startsWith('pnpm -r '))).toBe(false);
      expect(s.exclusive).not.toContain(true);
    },
  );

  it.each(['package.json', 'tsconfig.json', 'vitest.config.ts'])(
    'runs the whole package and its dependents for a package %s (AC3)',
    async (name) => {
      const s = scenario({
        changed: [`pipeline-cli/${name}`, 'pipeline-cli/src/a.ts'],
        affected: ['pipeline-cli', 'orchestrator'],
      });
      const r = await s.run();
      expect(r.scopePackages).toEqual(['orchestrator', 'pipeline-cli']);
      expect(s.shell()).toContain('pnpm --filter ./pipeline-cli test:coverage');
      expect(s.shell()).toContain("pnpm -r --no-bail --filter './orchestrator' test");
    },
  );

  it('asks pnpm for the package of an untracked file', async () => {
    const s = scenario({ changed: [], affected: ['other'] });
    s.fr.on(/ls-files/, ok('other/src/new.ts\n'));
    expect((await s.run()).scopePackages).toEqual(['other']);
    expect(s.fr.calls.find((c) => c.command === 'pnpm')?.args).toContain('...{./other}');
  });

  it.each([
    ['merge-base', /merge-base origin\/main HEAD/],
    ['diff', /diff --name-only/],
    ['pnpm', /^pnpm ls /],
    ['rev-parse', /rev-parse HEAD/],
    ['the package list', /list-coverage-packages/],
  ])('runs nothing and is retryable when %s fails (AC4)', async (_name, broken) => {
    const s = scenario({ broken });
    const r = await s.run();
    expect(r.ok).toBe(false);
    expect(r.refused?.reason).toContain('retryable');
    expect(r.results).toEqual([]);
    expect(s.shell()).toEqual([]);
  });

  it.each([
    ['missing', undefined],
    ['unreadable', 'not json'],
    ['not an object', '1'],
    ['not an ancestor', JSON.stringify({ ok: true, clean: true, headSha: 'gone' })],
  ])('uses the first round scope when the record is %s (AC5)', async (_name, record) => {
    const s = scenario({ broken: /--is-ancestor/, affected: ['pipeline-cli'] });
    const file = join(s.dir, 'record.json');
    if (record !== undefined) writeFileSync(file, record);
    const r = await s.run(file);
    expect(r.scope).toBe('affected');
    expect(s.shell().some((c) => c.includes('exec vitest related'))).toBe(true);
  });

  it('runs nothing in a later round when pnpm fails', async () => {
    const s = scenario({ broken: /^pnpm ls / });
    const file = join(s.dir, 'record.json');
    writeFileSync(file, JSON.stringify({ ok: true, clean: true, headSha: 'h0' }));
    expect((await s.run(file)).refused).toBeDefined();
  });

  it.each(['manual', 'automatic'])(
    'runs everything with AI_SDLC_VERIFY_FULL=1 under %s (AC8)',
    async (setting) => {
      process.env['AI_SDLC_VERIFY_FULL'] = '1';
      for (const narrow of [false, true]) {
        const s = scenario({ setting });
        const r = await s.run(narrow ? join(s.dir, 'none.json') : undefined);
        expect(r.scope).toBe('full');
        expect(s.exclusive).toContain(true);
      }
    },
  );
});

const failing = (command: string, failingItems: string[]): VerifyCommandResult => ({
  command,
  exitCode: 1,
  timedOut: false,
  tail: '',
  summary: 'failed',
  failures: [],
  failingItems,
});

describe('main check under manual', () => {
  const related = 'pnpm --filter ./pipeline-cli exec vitest related --run x';
  const gates = 'node scripts/run-gate-tests.mjs --affected-from mb1 && pnpm rfc:check';

  function main(setting: string | undefined = 'manual', files: string[] = []) {
    const s = scenario({ setting, changed: ['pipeline-cli/src/a.ts'] });
    for (const f of files) write(s.dir, f);
    return s;
  }

  async function check(s: ReturnType<typeof main>, command: string, items: string[]) {
    const seen: Array<{ command: string; everyStage?: boolean }> = [];
    const found = await checkRedOnMain({
      failing: failing(command, items),
      worktree: s.dir,
      configured: DEFAULTS,
      runner: new FakeRunner()
        .on(/fetch/, ok())
        .on(/rev-parse origin\/main/, ok('main1\n'))
        .on(
          /ls-files -- \*\/package\.json/,
          ok(PACKAGES.map((p) => `${p}/package.json`).join('\n')),
        )
        .on(/ls-tree/, ok('.ai-sdlc/verification.yaml'))
        .on(/^git show/, ok(yaml('manual')))
        .on(/merge-base/, ok('mb1'))
        .on(/diff --name-only/, ok('pipeline-cli/src/a.ts'))
        .toRunner(),
      onMain: async (o) => {
        seen.push({ command: o.command, everyStage: o.everyStage });
        return { passed: false, items };
      },
    });
    return { found, seen };
  }

  it('runs only the failing files, twice (AC6)', async () => {
    const s = main('manual', ['pipeline-cli/src/b.test.ts']);
    const { found, seen } = await check(s, related, ['src/b.test.ts > x']);
    const command = 'pnpm --filter ./pipeline-cli exec vitest run src/b.test.ts';
    expect(seen.map((x) => x.command)).toEqual([command, command]);
    expect(found).toMatchObject({ command });
  });

  it('runs gate files with node and several places stage by stage', async () => {
    const s = main('manual', ['scripts/g.test.mjs', 'orchestrator/src/o.test.ts']);
    const gate = await check(s, gates, ['scripts/g.test.mjs > x']);
    expect(gate.seen[0]!.command).toBe(
      'node --import ./vitest.git-env.setup.mjs --test scripts/g.test.mjs',
    );
    const both = await check(s, 'pnpm test', ['scripts/g.test.mjs > x', 'src/o.test.ts > y']);
    expect(both.seen[0]).toEqual({
      command:
        'node --import ./vitest.git-env.setup.mjs --test scripts/g.test.mjs && pnpm --filter ./orchestrator exec vitest run src/o.test.ts',
      everyStage: true,
    });
  });

  it('counts a failure with no single test file as the task own (AC6)', async () => {
    const s = main('manual', ['pipeline-cli/src/i.test.ts', 'orchestrator/src/i.test.ts']);
    const two = "pnpm -r --no-bail --filter './pipeline-cli' --filter './orchestrator' test";
    for (const item of ['src/i.test.ts > x', 'src/gone.test.ts > x', 'src/a.ts']) {
      const r = await check(s, two, [item]);
      expect(r.found).toBeNull();
      expect(r.seen).toEqual([]);
    }
    expect(
      await failingFilesCommand({ items: [], command: two, root: s.dir, runner: s.fr.toRunner() }),
    ).toBeUndefined();
  });

  it('shares the slots while it runs on main (AC6)', async () => {
    const dir = repo();
    const slotsRoot = join(dir, 'slots');
    const held: boolean[] = [];
    const r = await runVerifyCommands({
      commands: ['pnpm --filter ./pipeline-cli exec vitest run src/b.test.ts'],
      cwd: dir,
      exact: true,
      slotsRoot,
      runner: new FakeRunner()
        .on(/^sh -c/, () => {
          held.push(exclusiveHeld(slotsRoot, () => true));
          return ok();
        })
        .toRunner(),
    });
    expect(r.ok).toBe(true);
    expect(held).toEqual([false]);
  });

  /** A parked board rechecked against a main that holds `onSha`. */
  async function recheck(
    records: Array<[string, string, string[]]>,
    onSha: string[] | null,
    result: MainRun | null = { passed: true },
  ) {
    const s = main('manual', ['pipeline-cli/src/b.test.ts', 'orchestrator/src/b.test.ts']);
    const board = join(s.dir, 'board');
    for (const [taskId, command, items] of records)
      writeRedMain(board, {
        schemaVersion: 'v1',
        taskId,
        command,
        items,
        mainSha: 'old',
        detectedAt: '2026-12-28T00:00:00Z',
        parkedAt: '2026-12-28T00:00:00Z',
      });
    const ran: string[] = [];
    const out = await checkParkedOnMain({
      boardDir: board,
      repoRoot: s.dir,
      runner: new FakeRunner()
        .on(/rev-parse origin\/main/, ok('new\n'))
        .on(
          /ls-tree -r/,
          onSha
            ? ok([...PACKAGES.map((p) => `${p}/package.json`), ...onSha].join('\n'))
            : fail('boom'),
        )
        .on(/ls-tree/, ok('.ai-sdlc/verification.yaml'))
        .on(/^git show/, ok(yaml('manual')))
        .toRunner(),
      onMain: async (o) => {
        ran.push(o.command);
        return result ?? undefined;
      },
    });
    const tick = runRedMainTick({
      boardDir: board,
      now: () => new Date('2026-12-29T00:00:00Z'),
      checks: out,
      notifyPlanner: () => {},
    });
    return { ran, out, tick, board };
  }

  const ONE = 'pnpm --filter ./pipeline-cli exec vitest run src/b.test.ts';
  const SUITE = 'pnpm --filter ./pipeline-cli test';

  it('rechecks a recorded whole-suite command as its failing files (AC6)', async () => {
    const r = await recheck(
      [['AISDLC-1', SUITE, ['src/b.test.ts > x']]],
      ['pipeline-cli/src/b.test.ts'],
    );
    expect(r.ran).toEqual([ONE]);
    expect(r.out).toMatchObject([{ command: SUITE, passed: true }]);
  });

  it.each([ONE, SUITE, 'pnpm test'])('passes when main removed the file of %s', async (command) => {
    const r = await recheck([['AISDLC-1', command, ['src/b.test.ts > x']]], []);
    expect(r.ran).toEqual([]);
    expect(r.out).toMatchObject([{ command, passed: true }]);
    expect(readRedMain(r.board, 'AISDLC-1')).toBeUndefined();
  });

  it('runs only the files main still has', async () => {
    const gate = 'node --import ./vitest.git-env.setup.mjs --test scripts/g.test.mjs';
    const recorded = `${gate} && pnpm --filter ./pipeline-cli exec vitest run src/b.test.ts src/c.test.ts`;
    const r = await recheck(
      [['AISDLC-1', recorded, ['src/c.test.ts > x']]],
      ['pipeline-cli/src/b.test.ts'],
    );
    expect(r.ran).toEqual([ONE]);
    const kept = await recheck(
      [['AISDLC-1', gate, ['scripts/g.test.mjs > x']]],
      ['scripts/g.test.mjs'],
    );
    expect(kept.ran).toEqual([gate]);
  });

  it.each([
    ['passed', { passed: true } as MainRun],
    ['failed', { passed: false, items: ['src/b.test.ts > x'] } as MainRun],
  ])('keeps only the unresolved record waiting when the run %s', async (_name, result) => {
    const r = await recheck(
      [
        ['AISDLC-1', 'pnpm test', ['src/gone.test.ts > x']],
        ['AISDLC-2', 'pnpm test', ['src/b.test.ts > x']],
        ['AISDLC-3', 'pnpm test', ['scripts/a b.mjs > x']],
        ['AISDLC-4', 'pnpm test', ['pipeline-cli/src/b.test.ts > y']],
      ],
      ['pipeline-cli/src/b.test.ts', 'orchestrator/src/b.test.ts'],
      result,
    );
    // AISDLC-2 is in two packages and AISDLC-3 is no safe path.
    expect(r.ran).toEqual([ONE]);
    // A released record is dropped.
    expect(readRedMain(r.board, 'AISDLC-1')).toBeUndefined();
    expect(readRedMain(r.board, 'AISDLC-4')).toBeUndefined();
    expect(readRedMain(r.board, 'AISDLC-2')?.mainSha).toBe('new');
    expect(readRedMain(r.board, 'AISDLC-3')?.mainSha).toBe('new');
  });

  it('releases nothing when the run cannot be read', async () => {
    const r = await recheck(
      [['AISDLC-1', ONE, ['src/b.test.ts > x']]],
      ['pipeline-cli/src/b.test.ts'],
      null,
    );
    expect(r.out).toMatchObject([{ passed: false }]);
    expect(readRedMain(r.board, 'AISDLC-1')?.mainSha).toBe('new');
  });

  it('tries the sha again when its files cannot be listed', async () => {
    const r = await recheck([['AISDLC-1', ONE, ['src/b.test.ts > x']]], null);
    expect(r.out).toEqual([]);
    expect(readRedMain(r.board, 'AISDLC-1')?.mainSha).toBe('old');
  });

  it('refuses any other recorded shape (AC7)', () => {
    const good = [
      'pnpm --filter ./pipeline-cli exec vitest run src/a.test.ts src/b.test.ts',
      'node --import ./vitest.git-env.setup.mjs --test .github/workflows/__tests__/a.test.mjs',
    ];
    for (const c of [...good, good.join(' && ')]) expect(isRecheckable(c, [])).toBe(true);
    for (const c of [
      `${good[0]} ; rm -rf x`,
      `${good[0]} && rm -rf x`,
      `${good[0]} || true`,
      `${good[0]} | tee x`,
      `${good[0]} $(x)`,
      `${good[0]}\nrm x`,
      'pnpm --filter ./pipeline-cli exec vitest run ../a.test.ts',
      'pnpm --filter ./pipeline-cli exec vitest run src/../a.test.ts',
      'pnpm --filter ./.. exec vitest run src/a.test.ts',
      'pnpm --filter ./pipeline-cli exec vitest run --config=x',
      'pnpm --filter ./pipeline-cli exec vitest run',
    ])
      expect(isFailingFilesCommand(c), c).toBe(false);
  });
});
