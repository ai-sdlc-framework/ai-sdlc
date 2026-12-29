/**
 * `cli-decisions evidence check|hash` (AISDLC-1451): drive the yargs program
 * in-process, as decisions.test.ts does.
 */

import { appendDecisionEvent, makeDecisionOpenedEvent } from '../decisions/event-log.js';
import { legacyOpenedEvent } from '../__test-helpers/opened-event.js';
import { withRecommendation } from '../__test-helpers/evidence-ledger-fixture.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Ajv2020 } from 'ajv/dist/2020.js';

import { buildDecisionsCli, showDecision, showDecisionEvidence } from './decisions.js';
import { projectDecision } from '../decisions/projection.js';
import { validateDecisionEvent } from '../decisions/decision-record.js';
import { draftSha256 } from '../decisions/evidence-ledger.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

// AISDLC-1576: answering checks the caller's verified authority; the test process must read as
// an operator terminal, not as a descendant of a live roster session.
vi.mock('../decisions/escalation-chain.js', async (orig) => {
  const real = await orig<typeof import('../decisions/escalation-chain.js')>();
  return {
    ...real,
    createSystemChainDeps: (workDir: string) => ({
      ...real.createSystemChainDeps(workDir),
      identity: { readSessions: () => [], parentPid: () => null, comm: () => '', startPid: 0 },
    }),
  };
});

let tmp: string;
let out: string[];
let err: string[];
const saved = {
  argv: process.argv,
  write: process.stdout.write,
  errWrite: process.stderr.write,
  exit: process.exit,
};

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cli-evidence-'));
  out = [];
  err = [];
  saved.argv = process.argv;
  saved.write = process.stdout.write;
  saved.errWrite = process.stderr.write;
  saved.exit = process.exit;
  process.stdout.write = ((c: string) => (
    out.push(String(c)),
    true
  )) as typeof process.stdout.write;
  process.stderr.write = ((c: string) => (
    err.push(String(c)),
    true
  )) as typeof process.stderr.write;
  process.exit = ((code?: number) => {
    throw new Error(`process.exit(${code})`);
  }) as typeof process.exit;
  mkdirSync(join(tmp, 'src'));
  writeFileSync(join(tmp, 'src', 'a.ts'), 'export const A = 1;\n');
  writeFileSync(join(tmp, 'draft.md'), 'Pick A.\n');
});

afterEach(() => {
  process.argv = saved.argv;
  process.stdout.write = saved.write;
  process.stderr.write = saved.errWrite;
  process.exit = saved.exit;
  removeFixtureDir(tmp);
});

async function run(...args: string[]): Promise<void> {
  process.argv = ['node', 'cli-decisions', '--work-dir', tmp, ...withRecommendation(args)];
  await buildDecisionsCli().parseAsync();
}

function writeLedger(quote: string): string {
  const p = join(tmp, 'ledger.json');
  writeFileSync(
    p,
    JSON.stringify({
      schemaVersion: 1,
      ref: 'some-slug',
      draftSha256: draftSha256('Pick A.'),
      researchedBy: 'Explore (sonnet)',
      researchedAt: '2026-11-27T10:00:00Z',
      entries: [
        {
          id: 'f1',
          kind: 'fact',
          claim: 'A is 1',
          status: 'checked',
          source: { file: 'src/a.ts', line: 1, quote },
        },
      ],
    }),
  );
  return p;
}

/** Give the fixture repository a prettier, as `<repo>/node_modules/.bin/prettier`. */
function linkPrettier(): string {
  const prettier = join(
    dirname(createRequire(import.meta.url).resolve('prettier/package.json')),
    'bin',
    'prettier.cjs',
  );
  mkdirSync(join(tmp, 'node_modules', '.bin'), { recursive: true });
  symlinkSync(prettier, join(tmp, 'node_modules', '.bin', 'prettier'));
  return prettier;
}

describe('cli-decisions evidence', () => {
  it('hash prints the draftSha256', async () => {
    await run('evidence', 'hash', join(tmp, 'draft.md'));
    expect(out.join('').trim()).toBe(draftSha256('Pick A.'));
  });

  it('hash fails on a missing draft', async () => {
    await expect(run('evidence', 'hash', join(tmp, 'none.md'))).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toMatch(/cannot read draft/);
  });

  it('check passes a good ledger against its draft', async () => {
    const p = writeLedger('A = 1');
    await run('evidence', 'check', p, '--draft', join(tmp, 'draft.md'));
    expect(out.join('')).toMatch(/evidence ledger passes/);
  });

  it('check exits non-zero and lists each failing entry', async () => {
    const p = writeLedger('A = 2');
    writeFileSync(join(tmp, 'draft.md'), 'Pick B.\n');
    await expect(
      run('evidence', 'check', p, '--draft', join(tmp, 'draft.md'), '--format', 'json'),
    ).rejects.toThrow(/exit\(1\)/);
    const json = JSON.parse(out.join('')) as { ok: boolean; failures: unknown[] };
    expect(json.ok).toBe(false);
    expect(json.failures).toHaveLength(2);
    expect(err.join('')).toMatch(/f1: quote not found in src\/a\.ts/);
    expect(err.join('')).toMatch(/ledger: draftSha256 does not match/);
  });

  it('check fails on an unreadable ledger or draft', async () => {
    await expect(run('evidence', 'check', join(tmp, 'none.json'))).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toMatch(/cannot read ledger/);
    const p = writeLedger('A = 1');
    await expect(run('evidence', 'check', p, '--draft', join(tmp, 'none.md'))).rejects.toThrow(
      /exit\(1\)/,
    );
    expect(err.join('')).toMatch(/cannot read draft/);
  });
});

describe('decision gate (AISDLC-1452)', () => {
  const ADD = ['add', '--summary', 'Pick a store', '--scope', 'workspace', '--option', 'a:A'];
  const stored = (id: string): string =>
    join(tmp, '.ai-sdlc', 'decisions', 'evidence', `${id}.json`);
  const answer = (...extra: string[]): Promise<void> =>
    run('answer', 'DEC-0001', 'a', '--by', 'op@test', '--rationale', 'r', ...extra);

  it('add stores a ledger that passes prettier --check (AISDLC-1748)', async () => {
    const prettier = linkPrettier();
    await run(...ADD, '--evidence', writeLedger('A = 1'));
    expect(spawnSync(prettier, ['--check', stored('DEC-0001')]).status).toBe(0);
  });

  it('answer stores a ledger that passes prettier --check (AISDLC-1748)', async () => {
    await run(...ADD, '--source', 'subagent-escalation');
    const prettier = linkPrettier();
    await answer('--evidence', writeLedger('A = 1'));
    expect(spawnSync(prettier, ['--check', stored('DEC-0001')]).status).toBe(0);
  });

  it('add refuses with no --evidence and names the re-check command', async () => {
    await expect(run(...ADD)).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toMatch(/--evidence <ledger> is required/);
    expect(err.join('')).toMatch(/cli-decisions\.mjs evidence check/);
  });

  it('add refuses a failing ledger, naming the failing entry and the re-check command', async () => {
    const p = writeLedger('A = 2');
    await expect(run(...ADD, '--evidence', p)).rejects.toThrow(/exit\(1\)/);
    const msg = err.join('');
    expect(msg).toMatch(/add: refused, no passing evidence ledger/);
    expect(msg).toMatch(/f1: quote not found in src\/a\.ts/);
    expect(msg).toContain(`cli-decisions.mjs evidence check ${p}`);
    expect(existsSync(stored('DEC-0001'))).toBe(false);
  });

  it('add refuses an unreadable or invalid ledger', async () => {
    await expect(run(...ADD, '--evidence', join(tmp, 'none.json'))).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/ledger: cannot read/);
    writeFileSync(join(tmp, 'bad.json'), '{not json');
    await expect(run(...ADD, '--evidence', join(tmp, 'bad.json'))).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/ledger: not valid JSON/);
  });

  it('add with a passing ledger records the decision and stores the ledger under its id', async () => {
    const p = writeLedger('A = 1');
    await run(...ADD, '--evidence', p);
    expect(out.join('')).toMatch(/decision added: DEC-0001/);
    expect(readFileSync(stored('DEC-0001'), 'utf8')).toBe(readFileSync(p, 'utf8'));
  });

  it('a subagent escalation needs no ledger', async () => {
    await run(...ADD, '--source', 'subagent-escalation');
    expect(out.join('')).toMatch(/decision added: DEC-0001/);
    expect(existsSync(stored('DEC-0001'))).toBe(false);
  });

  it('answer refuses a decision with no stored ledger and no --evidence', async () => {
    await run(...ADD, '--source', 'subagent-escalation');
    await expect(answer()).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toMatch(/answer DEC-0001: refused, no passing evidence ledger/);
    expect(err.join('')).toMatch(/evidence check .*DEC-0001\.json/);
  });

  it('answer lists every place searched when there is no origin remote (AISDLC-1500)', async () => {
    await run(...ADD, '--source', 'subagent-escalation');
    await expect(answer()).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toContain(`searched: ${stored('DEC-0001')}; origin/main and`);
    expect(err.join('')).toMatch(/not checked: no origin remote/);
  });

  it('answer passes on the stored ledger', async () => {
    await run(...ADD, '--evidence', writeLedger('A = 1'));
    await answer();
    expect(out.join('')).toMatch(/decision answered: DEC-0001/);
  });

  it('answer from a Pattern C parent reads the ledger add stored in the active worktree', async () => {
    mkdirSync(join(tmp, '.worktrees', 't-1'), { recursive: true });
    const prev = process.env.AI_SDLC_ACTIVE_TASK_ID;
    process.env.AI_SDLC_ACTIVE_TASK_ID = 'T-1';
    try {
      await run(...ADD, '--evidence', writeLedger('A = 1'));
      const wtLedger = join(tmp, '.worktrees', 't-1', '.ai-sdlc', 'decisions', 'evidence');
      expect(existsSync(join(wtLedger, 'DEC-0001.json'))).toBe(true);
      expect(existsSync(stored('DEC-0001'))).toBe(false);
      await answer();
      expect(out.join('')).toMatch(/decision answered: DEC-0001/);
    } finally {
      if (prev === undefined) delete process.env.AI_SDLC_ACTIVE_TASK_ID;
      else process.env.AI_SDLC_ACTIVE_TASK_ID = prev;
    }
  });

  it('answer refuses when the stored ledger no longer passes', async () => {
    await run(...ADD, '--evidence', writeLedger('A = 1'));
    writeFileSync(join(tmp, 'src', 'a.ts'), 'export const A = 3;\n');
    await expect(answer()).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toMatch(/f1: quote not found/);
  });

  it('answer --evidence supplies a ledger for an older decision and stores it', async () => {
    await run(...ADD, '--source', 'subagent-escalation');
    const p = writeLedger('A = 1');
    await answer('--evidence', p);
    expect(out.join('')).toMatch(/decision answered: DEC-0001/);
    expect(readFileSync(stored('DEC-0001'), 'utf8')).toBe(readFileSync(p, 'utf8'));
  });

  it('answer --evidence refuses a failing ledger', async () => {
    await run(...ADD, '--source', 'subagent-escalation');
    await expect(answer('--evidence', writeLedger('nope'))).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toMatch(/answer DEC-0001: refused/);
  });
});

describe('evidence attach (AISDLC-1661)', () => {
  const ADD = [
    'add',
    '--summary',
    'Pick a store',
    '--scope',
    'workspace',
    '--option',
    'a:A',
    '--option',
    'b:B',
    '--source',
    'subagent-escalation',
  ];
  const stored = (): string => join(tmp, '.ai-sdlc', 'decisions', 'evidence', 'DEC-0001.json');
  const attach = (ledger: string, ...extra: string[]): Promise<void> =>
    run('evidence', 'attach', 'DEC-0001', ledger, ...extra);
  const project = () => projectDecision('DEC-0001', { workDir: tmp })!;

  it('writes the ledger so showDecisionEvidence passes, changing no state', async () => {
    await run(...ADD);
    await attach(writeLedger('A = 1'), '--draft', join(tmp, 'draft.md'));
    expect(existsSync(stored())).toBe(true);
    const shown = showDecisionEvidence({ projectRoot: tmp, decisionId: 'DEC-0001' });
    expect(shown).toMatchObject({ status: 'ledger', ok: true });
    expect(project().status.lifecycle).toBe('open');
    expect(project().decisionLog).toHaveLength(1);
    expect(out.join('')).toMatch(/evidence ledger attached: DEC-0001/);
    await attach(writeLedger('A = 1'));
    expect(out.join('')).toMatch(/evidence ledger replaced: DEC-0001/);
  });

  it('writes a prettier-conformant local copy of an unformatted ledger', async () => {
    const prettier = linkPrettier();
    await run(...ADD);
    await attach(writeLedger('A = 1'));
    expect(spawnSync(prettier, ['--check', stored()], { encoding: 'utf8' }).status).toBe(0);
    expect(showDecisionEvidence({ projectRoot: tmp, decisionId: 'DEC-0001' })).toMatchObject({
      status: 'ledger',
      ok: true,
    });
  });

  it('refuses a failing ledger, naming every failing entry, and writes nothing', async () => {
    await run(...ADD);
    writeFileSync(join(tmp, 'draft.md'), 'Pick B.\n');
    await expect(
      attach(
        writeLedger('A = 2'),
        '--draft',
        join(tmp, 'draft.md'),
        '--recommend',
        'a',
        '--reason',
        'r',
        '--counter-argument',
        'c',
      ),
    ).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toMatch(/f1: quote not found/);
    expect(err.join('')).toMatch(/ledger: draftSha256 does not match/);
    expect(existsSync(stored())).toBe(false);
    expect(project().decisionLog).toHaveLength(1);
  });

  it('refuses an unreadable draft and a draft with another hash', async () => {
    await run(...ADD);
    const ledger = writeLedger('A = 1');
    await expect(attach(ledger, '--draft', join(tmp, 'none.md'))).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/cannot read draft/);
    writeFileSync(join(tmp, 'draft.md'), 'Pick B.\n');
    await expect(attach(ledger, '--draft', join(tmp, 'draft.md'))).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/draftSha256 does not match/);
    expect(existsSync(stored())).toBe(false);
  });

  it('refuses an unknown, invalid, answered or withdrawn decision', async () => {
    const ledger = writeLedger('A = 1');
    await expect(run('evidence', 'attach', 'DEC-0009', ledger)).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/decision not found: DEC-0009/);
    await expect(run('evidence', 'attach', 'nope', ledger)).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/invalid decision id/);
    await run(...ADD);
    await run(
      'answer',
      'DEC-0001',
      'a',
      '--by',
      'op@test',
      '--rationale',
      'r',
      '--evidence',
      ledger,
    );
    await expect(attach(ledger)).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/DEC-0001 is answered, not open/);
    await run(...ADD);
    await run('withdraw', 'DEC-0002', '--reason', 'moot', '--actor', 'op@test');
    await expect(run('evidence', 'attach', 'DEC-0002', ledger)).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/DEC-0002 is withdrawn, not open/);
  });

  /** A record as written before AISDLC-1765: no recommendation, or the two stand-ins. */
  const seed = (
    source: 'ad-hoc' | 'rfc-open-question',
    ids: string[],
    extra: { autonomousFallbackOptionId?: string } = {},
  ): void => {
    appendDecisionEvent(
      legacyOpenedEvent({
        decisionId: 'DEC-0001',
        source,
        scope: 'workspace',
        summary: 'Pick a store',
        options: ids.map((id) => ({ id, description: id })),
        by: 'op@test',
        ...extra,
      }),
      { workDir: tmp },
    );
  };
  const RESEARCHED = ['--option', 'x:Do X', '--option', 'y:Do Y'];
  const WHY = ['--recommend', 'y', '--reason', 'Y is cheaper', '--counter-argument', 'X is known'];

  it('AISDLC-1765 — --option replaces the options and keeps the earlier ones in the log', async () => {
    await run(...ADD, '--recommended', 'a');
    await attach(writeLedger('A = 1'), ...RESEARCHED, ...WHY);
    expect(project().spec.options.map((o) => o.id)).toEqual(['x', 'y']);
    expect(project().spec.recommendedOptionId).toBe('y');
    expect(project().status.recommendationReason).toBe('Y is cheaper');
    expect(project().decisionLog[0]).toMatchObject({
      type: 'decision-opened',
      options: [{ id: 'a' }, { id: 'b' }],
    });
    expect(out.join('')).toMatch(/recommended: y/);
    // The new options are the ones an answer may choose.
    await run('answer', 'DEC-0001', 'x', '--by', 'op@test', '--rationale', 'r');
    expect(project().status.answeredOptionId).toBe('x');
  });

  it('AISDLC-1765 — works on a record with the two stand-in options', async () => {
    seed('rfc-open-question', ['opt-answer', 'opt-defer']);
    await attach(writeLedger('A = 1'), ...RESEARCHED, ...WHY);
    expect(project().spec.options.map((o) => o.id)).toEqual(['x', 'y']);
    expect(project().spec.recommendedOptionId).toBe('y');
  });

  it.each([
    ['the stand-in options', ['opt-answer', 'opt-defer'], []],
    [
      'the stand-in options',
      ['opt-answer', 'opt-defer'],
      ['--recommend', 'opt-defer', '--reason', 'r', '--counter-argument', 'c'],
    ],
  ])('AISDLC-1765 — refuses an attach without --option for %s', async (_n, ids, extra) => {
    seed('rfc-open-question', ids);
    await expect(attach(writeLedger('A = 1'), ...extra)).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/no real options yet/);
    expect(project().decisionLog).toHaveLength(1);
    expect(existsSync(stored())).toBe(false);
  });

  it('AISDLC-1765 — refuses an attach without options for a record that awaits research', async () => {
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        decisionId: 'DEC-0001',
        source: 'rfc-open-question',
        awaitingResearch: true,
        scope: 'workspace',
        summary: 'Pick a store',
        options: [],
        by: 'op@test',
      }),
      { workDir: tmp },
    );
    await expect(attach(writeLedger('A = 1'))).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/no real options yet/);
    expect(project().spec.awaitingResearch).toBe(true);
  });

  it('AISDLC-1765 — refuses bad options, and replacement on a record with a fallback', async () => {
    seed('ad-hoc', ['a', 'b'], { autonomousFallbackOptionId: 'a' });
    const refused = async (re: RegExp, ...extra: string[]): Promise<void> => {
      await expect(attach(writeLedger('A = 1'), ...extra)).rejects.toThrow(/exit/);
      expect(err.join('')).toMatch(re);
    };
    await refused(/--option needs --recommend/, ...RESEARCHED);
    await refused(/must be 'id:description'/, '--option', 'nocolon', ...WHY);
    await refused(/must be unique/, '--option', 'y:1', '--option', 'y:2', ...WHY);
    await refused(/cannot be replaced/, ...RESEARCHED, ...WHY);
    expect(project().decisionLog).toHaveLength(1);
  });

  it('AISDLC-1765 — refuses a recommendation that is not among the new options', async () => {
    await run(...ADD);
    await expect(attach(writeLedger('A = 1'), '--option', 'x:Do X', ...WHY)).rejects.toThrow(
      /exit/,
    );
    expect(err.join('')).toMatch(/not declared/);
  });

  it('--recommend sets the projected option and reason; a later attach replaces it', async () => {
    seed('ad-hoc', ['a', 'b']);
    const ledger = writeLedger('A = 1');
    await attach(ledger, '--recommend', 'b', '--reason', 'B is cheaper', '--counter-argument', 'c');
    expect(project().spec.recommendedOptionId).toBe('b');
    expect(project().status.recommendationReason).toBe('B is cheaper');
    await new Promise((r) => setTimeout(r, 5));
    await attach(ledger, '--recommend', 'a', '--reason', 'A after all', '--counter-argument', 'c');
    expect(project().spec.recommendedOptionId).toBe('a');
    expect(project().status.recommendationReason).toBe('A after all');
    expect(project().status.lifecycle).toBe('open');
    expect(showDecision({ projectRoot: tmp, decisionId: 'DEC-0001' })).toMatchObject({
      recommendedOptionId: 'a',
    });
  });

  it('keeps the recommendation of the opening event', async () => {
    await run(...ADD, '--recommended', 'a');
    await attach(
      writeLedger('A = 1'),
      '--recommend',
      'b',
      '--reason',
      'r',
      '--counter-argument',
      'c',
    );
    expect(project().spec.recommendedOptionId).toBe('a');
    expect(project().status.recommendationReason).toBeUndefined();
    expect(out.join('')).toMatch(/opening recommendation \(a\) stands/);
  });

  const PICK = ['--recommend', 'b', '--reason', 'B is cheaper'];

  it('AISDLC-1767 — attach needs a counter-argument with --recommend, and only with it', async () => {
    seed('ad-hoc', ['a', 'b']);
    const ledger = writeLedger('A = 1');
    const refused = async (re: RegExp, ...extra: string[]): Promise<void> => {
      await expect(attach(ledger, ...extra)).rejects.toThrow(/exit/);
      expect(err.join('')).toMatch(re);
    };
    await refused(/--recommend needs --counter-argument/, ...PICK);
    await refused(/--recommend needs --counter-argument/, ...PICK, '--counter-argument', '  ');
    await refused(/--counter-argument needs --recommend/, '--counter-argument', 'c');
    expect(existsSync(stored())).toBe(false);
    expect(project().decisionLog).toHaveLength(1);
  });

  it('AISDLC-1767 — the counter-argument is stored, projected and printed by show', async () => {
    seed('ad-hoc', ['a', 'b']);
    await attach(writeLedger('A = 1'), ...PICK, '--counter-argument', ' A is known ');
    expect(project().decisionLog[1]).toMatchObject({ counterArgument: 'A is known' });
    expect(project().status.counterArgument).toBe('A is known');
    out.length = 0;
    await run('show', 'DEC-0001');
    expect(out.join('')).toMatch(/## Counter-arguments\n\n- A is known/);
  });

  it('AISDLC-1767 — one for another option is not shown against the opening recommendation', async () => {
    await run(...ADD, '--recommended', 'a', '--counter-argument', 'a is slow');
    const ledger = writeLedger('A = 1');
    await attach(ledger, ...PICK, '--counter-argument', 'b is new');
    expect(project().spec.counterArgument).toBe('a is slow');
    expect(project().status.counterArgument).toBeUndefined();
    out.length = 0;
    await run('show', 'DEC-0001');
    expect(out.join('')).toContain('- a is slow');
    expect(out.join('')).not.toContain('b is new');
    // One for the standing option is taken; the opening reason stays.
    await new Promise((r) => setTimeout(r, 5));
    await attach(ledger, '--recommend', 'a', '--reason', 'r', '--counter-argument', 'a is dear');
    expect(project().status.counterArgument).toBe('a is dear');
    expect(project().status.recommendationReason).toBeUndefined();
  });

  it('AISDLC-1767 — replacing the options drops the opening counter-argument', async () => {
    await run(...ADD, '--recommended', 'a', '--counter-argument', 'a is slow');
    await attach(writeLedger('A = 1'), ...RESEARCHED, ...WHY);
    expect(project().spec.counterArgument).toBeUndefined();
    expect(project().status.counterArgument).toBe('X is known');
  });

  it.each(['add', 'escalate'])(
    'AISDLC-1767 — %s stores the counter-argument when given, and works without it',
    async (cmd) => {
      const base =
        cmd === 'add'
          ? ADD
          : ['escalate', '--task-id', 'AISDLC-1', '--source-worktree', tmp, '--summary', 's2'];
      const args = cmd === 'add' ? base : [...base, '--option', 'a:A'];
      await run(...args, '--recommended', 'a', '--counter-argument', 'it is slow');
      expect(project().spec.counterArgument).toBe('it is slow');
      expect(project().decisionLog[0]).toMatchObject({ counterArgument: 'it is slow' });
      const distinct = cmd === 'add' ? ['--allow-duplicate'] : [];
      await run(...args, '--recommended', 'a', ...distinct);
      const second = projectDecision('DEC-0002', { workDir: tmp })!;
      expect(second.spec.recommendedOptionId).toBe('a');
      expect(second.spec).not.toHaveProperty('counterArgument');
    },
  );

  it('AISDLC-1767 — old events without the field project as before', () => {
    seed('ad-hoc', ['a', 'b']);
    appendDecisionEvent(
      {
        eventVersion: 'v1',
        type: 'research-recommendation',
        ts: new Date(Date.now() + 1000).toISOString(),
        decisionId: 'DEC-0001',
        recommendedOptionId: 'b',
        reason: 'old reason',
      },
      { workDir: tmp },
    );
    const d = project();
    expect(d.spec).toEqual({
      summary: 'Pick a store',
      options: [
        { id: 'a', description: 'a' },
        { id: 'b', description: 'b' },
      ],
      recommendedOptionId: 'b',
    });
    expect(d.status).toEqual({ lifecycle: 'open', recommendationReason: 'old reason' });
  });

  it('refuses a bad option id, a missing --reason, a lone --reason and --file without --pr', async () => {
    await run(...ADD);
    const ledger = writeLedger('A = 1');
    const refused = async (re: RegExp, ...extra: string[]): Promise<void> => {
      await expect(attach(ledger, ...extra)).rejects.toThrow(/exit/);
      expect(err.join('')).toMatch(re);
    };
    await refused(
      /valid options: a, b/,
      '--recommend',
      'z',
      '--reason',
      'r',
      '--counter-argument',
      'c',
    );
    await refused(/--recommend needs --reason/, '--recommend', 'a');
    await refused(/--reason needs --recommend/, '--reason', 'r');
    await refused(/needs --pr/, '--file');
    expect(existsSync(stored())).toBe(false);
    expect(project().decisionLog).toHaveLength(1);
  });

  it('refuses while the catalog flag is off', async () => {
    const prev = process.env.AI_SDLC_DECISION_CATALOG;
    process.env.AI_SDLC_DECISION_CATALOG = 'off';
    try {
      await expect(attach(writeLedger('A = 1'))).rejects.toThrow(/exit/);
      expect(existsSync(stored())).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.AI_SDLC_DECISION_CATALOG;
      else process.env.AI_SDLC_DECISION_CATALOG = prev;
    }
  });

  it('validates the research-recommendation event', () => {
    const base = {
      eventVersion: 'v1',
      type: 'research-recommendation',
      ts: '2026-12-17T00:00:00Z',
      decisionId: 'DEC-0001',
    };
    expect(validateDecisionEvent({ ...base, recommendedOptionId: 'a', reason: 'r' })).toBeNull();
    expect(validateDecisionEvent({ ...base, reason: 'r' })).toMatch(/recommendedOptionId/);
    expect(validateDecisionEvent({ ...base, recommendedOptionId: 'a', reason: ' ' })).toMatch(
      /reason is required/,
    );
  });
});

describe('the stored draft (AISDLC-1664)', () => {
  const ADD = ['add', '--summary', 'Pick a store', '--scope', 'workspace', '--option', 'a:A'];
  const draft = (): string => join(tmp, 'draft.md');
  const stored = (): string => join(tmp, '.ai-sdlc', 'decisions', 'evidence', 'DEC-0001.json');
  const read = () => showDecisionEvidence({ projectRoot: tmp, decisionId: 'DEC-0001' });
  const escalate = () => run(...ADD, '--source', 'subagent-escalation');
  const answer = (...extra: string[]): Promise<void> =>
    run('answer', 'DEC-0001', 'a', '--by', 'op@test', '--rationale', 'r', ...extra);

  it('evidence attach --draft stores the draft beside the ledger', async () => {
    await escalate();
    await run('evidence', 'attach', 'DEC-0001', writeLedger('A = 1'), '--draft', draft());
    expect(JSON.parse(readFileSync(stored(), 'utf8')).draft).toBe('Pick A.\n');
    expect(read()).toMatchObject({ status: 'ledger', ok: true, draft: 'Pick A.\n' });
  });

  it('a draft with another hash is refused and nothing is stored', async () => {
    await escalate();
    const ledger = writeLedger('A = 1');
    writeFileSync(draft(), 'Pick B.\n');
    await expect(run('evidence', 'attach', 'DEC-0001', ledger, '--draft', draft())).rejects.toThrow(
      /exit/,
    );
    await expect(answer('--evidence', ledger, '--draft', draft())).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/draftSha256 does not match/);
    expect(existsSync(stored())).toBe(false);
  });

  it('reads null without a draft, and never serves a tampered one', async () => {
    await run(...ADD, '--evidence', writeLedger('A = 1'));
    expect(read()).toMatchObject({ status: 'ledger', draft: null });
    const ledger = JSON.parse(readFileSync(stored(), 'utf8'));
    writeFileSync(stored(), JSON.stringify({ ...ledger, draft: 'Something else' }));
    expect(read()).toMatchObject({ status: 'ledger', ok: false, draft: null });
  });

  it('add --draft stores it; --draft without --evidence or a readable file is refused', async () => {
    await expect(
      run(...ADD, '--source', 'subagent-escalation', '--draft', draft()),
    ).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/--draft needs --evidence/);
    const ledger = writeLedger('A = 1');
    await expect(
      run(...ADD, '--evidence', ledger, '--draft', join(tmp, 'none.md')),
    ).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/cannot read draft/);
    writeFileSync(draft(), 'Pick B.\n');
    await expect(run(...ADD, '--evidence', ledger, '--draft', draft())).rejects.toThrow(/exit/);
    writeFileSync(draft(), 'Pick A.\n');
    await run(...ADD, '--evidence', ledger, '--draft', draft());
    expect(read()).toMatchObject({ draft: 'Pick A.\n' });
  });

  it('answer --draft stores it in the recorded ledger', async () => {
    await run(...ADD, '--evidence', writeLedger('A = 1'));
    await answer('--draft', draft());
    expect(read()).toMatchObject({ draft: 'Pick A.\n' });
  });
});

describe('the structure block (AISDLC-1744)', () => {
  const ADD = [
    'add',
    '--summary',
    'Pick a store',
    '--scope',
    'workspace',
    '--option',
    'a:A',
    '--option',
    'b:B',
  ];
  const DRAFT = 'Pick A.\nA builds nothing and is\ncheap to undo.\nB builds a table.\n';
  const draft = (): string => join(tmp, 'draft.md');
  const stored = (id = 'DEC-0001'): string =>
    join(tmp, '.ai-sdlc', 'decisions', 'evidence', `${id}.json`);
  const read = () => showDecisionEvidence({ projectRoot: tmp, decisionId: 'DEC-0001' });
  const escalate = () => run(...ADD, '--source', 'subagent-escalation');

  type Block = ReturnType<typeof block>;

  function block() {
    const option = (id: string) => ({
      id,
      builds: { text: 'Nothing.', quote: 'A builds nothing' },
      undo: { level: 'easy', text: 'Cheap.', quote: 'is cheap to undo' },
      effects: [] as Array<Record<string, unknown>>,
    });
    return {
      situation: 'Two runs write at once.',
      links: [] as Array<Record<string, unknown>>,
      options: [option('a'), option('b')],
    };
  }

  function writeStructure(value: unknown): string {
    const p = join(tmp, 'structure.json');
    writeFileSync(p, JSON.stringify(value));
    return p;
  }

  function writeDraftLedger(): string {
    writeFileSync(draft(), DRAFT);
    const p = writeLedger('A = 1');
    const ledger = JSON.parse(readFileSync(p, 'utf8'));
    writeFileSync(p, JSON.stringify({ ...ledger, draftSha256: draftSha256(DRAFT) }));
    return p;
  }

  /** A filed DEC-0001 ledger carrying `structure`, checked with `evidence check`. */
  async function check(structure: unknown): Promise<void> {
    await escalate();
    const ledger = JSON.parse(readFileSync(writeDraftLedger(), 'utf8'));
    mkdirSync(dirname(stored()), { recursive: true });
    writeFileSync(stored(), JSON.stringify({ ...ledger, draft: DRAFT, structure }));
    await run('evidence', 'check', stored());
  }

  async function refused(edit: (b: Block) => void, message: RegExp): Promise<void> {
    const b = block();
    edit(b);
    await expect(check(b)).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toMatch(message);
  }

  describe('on a settled decision (AISDLC-1804)', () => {
    const link = { to: 'DEC-0001', type: 'relates', basis: 'quoted', quote: 'Pick A.' };

    async function checkSettled(structure: unknown): Promise<void> {
      await escalate();
      await run(
        'answer',
        'DEC-0001',
        'a',
        '--by',
        'op@test',
        '--rationale',
        'r',
        '--evidence',
        writeDraftLedger(),
      );
      const ledger = JSON.parse(readFileSync(stored(), 'utf8'));
      writeFileSync(stored(), JSON.stringify({ ...ledger, draft: DRAFT, structure }));
      await run('evidence', 'check', stored());
    }

    it('passes with links and no options, and matches the schema', async () => {
      await checkSettled({ links: [link] });
      expect(out.join('')).toMatch(/evidence ledger passes/);
      const schema = JSON.parse(
        readFileSync(
          new URL('../../../spec/schemas/decision-evidence-ledger.v1.schema.json', import.meta.url),
          'utf8',
        ),
      );
      const validate = new Ajv2020({ strict: false, validateFormats: false }).compile(schema);
      expect(validate(JSON.parse(readFileSync(stored(), 'utf8')))).toBe(true);
      expect(read()).toMatchObject({ structure: { links: [link], options: [] } });
    });

    it('fails on the same block while the decision is open, naming the options', async () => {
      await expect(check({ links: [link] })).rejects.toThrow(/exit\(1\)/);
      const all = err.join('');
      expect(all).toMatch(/structure\.options\.a: the record option has no entry/);
      expect(all).toMatch(/structure\.options\.b: the record option has no entry/);
      expect(all).toMatch(/structure\.situation: is missing/);
    });

    it('still fails on a quote outside the draft and an unknown target', async () => {
      await expect(
        checkSettled({ links: [{ ...link, to: 'DEC-9999', quote: 'nowhere' }] }),
      ).rejects.toThrow(/exit\(1\)/);
      const all = err.join('');
      expect(all).toMatch(/structure\.links\[0\]: quote "nowhere" is not in the draft/);
      expect(all).toMatch(/structure\.links\[0\]: to DEC-9999 names no decision/);
    });

    it('still wants every option once the block carries options, and no empty situation', async () => {
      await expect(
        checkSettled({ situation: ' ', links: [], options: [block().options[0]] }),
      ).rejects.toThrow(/exit\(1\)/);
      const all = err.join('');
      expect(all).toMatch(/structure\.options\.b: the record option has no entry/);
      expect(all).toMatch(/structure\.situation: is missing/);
    });
  });

  it('a valid block passes, and matches the schema', async () => {
    const b = block();
    b.links.push({
      to: 'DEC-0001',
      type: 'relates',
      basis: 'inferred',
      quote: 'Pick A.',
      note: 'n',
    });
    b.options[0]!.effects.push(
      { kind: 'moot', target: 'DEC-0001', text: 't', basis: 'quoted', quote: 'B builds a table.' },
      { kind: 'opens', text: 't', basis: 'quoted', quote: 'Pick A.' },
    );
    await check(b);
    expect(out.join('')).toMatch(/evidence ledger passes/);
    const schema = JSON.parse(
      readFileSync(
        new URL('../../../spec/schemas/decision-evidence-ledger.v1.schema.json', import.meta.url),
        'utf8',
      ),
    );
    const validate = new Ajv2020({ strict: false, validateFormats: false }).compile(schema);
    expect(validate(JSON.parse(readFileSync(stored(), 'utf8')))).toBe(true);
  });

  it('fails on a quote that is not in the draft', async () => {
    await refused(
      (b) => (b.options[0]!.builds.quote = 'nowhere'),
      /structure\.options\.a\.builds: quote "nowhere" is not in the draft/,
    );
  });

  it('fails on an unknown decision id', async () => {
    await refused(
      (b) => b.links.push({ to: 'DEC-9999', type: 'shapes', basis: 'quoted', quote: 'Pick A.' }),
      /structure\.links\[0\]: to DEC-9999 names no decision/,
    );
  });

  it('fails on an option without builds', async () => {
    await refused(
      (b) => delete (b.options[1] as { builds?: unknown }).builds,
      /structure\.options\.b\.builds: is missing/,
    );
  });

  it('fails on an option without undo', async () => {
    await refused(
      (b) => delete (b.options[1] as { undo?: unknown }).undo,
      /structure\.options\.b\.undo: is missing/,
    );
  });

  it('fails on an entry for an option the record lacks', async () => {
    await refused(
      (b) => b.options.push({ ...b.options[0]!, id: 'z' }),
      /structure\.options\.z: the record has no such option/,
    );
  });

  it('fails on a record option with no entry and on malformed fields', async () => {
    await refused((b) => {
      b.situation = ' ';
      b.options.pop();
      b.options[0]!.undo.level = 'never';
      b.options[0]!.effects.push({ kind: 'changes', text: '', basis: 'guess', quote: '' });
      b.links.push({ to: 'x', type: 'x', basis: 'inferred', quote: 'Pick A.' });
    }, /structure\.options\.b: the record option has no entry/);
    const all = err.join('');
    expect(all).toMatch(/structure\.situation: is missing/);
    expect(all).toMatch(/undo: level must be one of easy, hard, person/);
    expect(all).toMatch(/effects\[0\]: target must be a decision id/);
    expect(all).toMatch(/an inferred link needs a note/);
  });

  it('add --structure stores a prettier-clean ledger that showDecisionEvidence returns', async () => {
    const prettier = linkPrettier();
    const ledger = writeDraftLedger();
    await run(
      ...ADD,
      '--evidence',
      ledger,
      '--draft',
      draft(),
      '--structure',
      writeStructure(block()),
    );
    expect(spawnSync(prettier, ['--check', stored()]).status).toBe(0);
    expect(read()).toMatchObject({ status: 'ledger', ok: true });
    expect((read() as { structure?: unknown }).structure).toEqual(block());
  });

  it('answer --structure and evidence attach --structure store the block', async () => {
    await escalate();
    const ledger = writeDraftLedger();
    const structure = writeStructure(block());
    await run(
      'evidence',
      'attach',
      'DEC-0001',
      ledger,
      '--draft',
      draft(),
      '--structure',
      structure,
    );
    expect(read()).toMatchObject({ ok: true, structure: block() });
    const changed = { ...block(), situation: 'Another case.' };
    await run(
      'answer',
      'DEC-0001',
      'a',
      '--by',
      'op@test',
      '--rationale',
      'r',
      '--draft',
      draft(),
      '--structure',
      writeStructure(changed),
    );
    expect(read()).toMatchObject({ ok: true, structure: changed });
  });

  it('evidence attach takes --structure for the options --option puts on the record', async () => {
    await escalate();
    const ledger = writeDraftLedger();
    const researched = block();
    researched.options.forEach((o, i) => (o.id = ['x', 'y'][i]!));
    const attach = (structure: unknown) =>
      run(
        'evidence',
        'attach',
        'DEC-0001',
        ledger,
        '--draft',
        draft(),
        '--structure',
        writeStructure(structure),
        '--option',
        'x:Do X',
        '--option',
        'y:Do Y',
        '--recommend',
        'y',
        '--reason',
        'Y is cheaper',
        '--counter-argument',
        'X is known',
      );
    // A block that still describes the replaced options is refused.
    await expect(attach(block())).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/structure\.options\.a: the record has no such option/);
    expect(existsSync(stored())).toBe(false);
    await attach(researched);
    expect(read()).toMatchObject({ ok: true, structure: researched });
    const decision = projectDecision('DEC-0001', { workDir: tmp })!;
    expect(decision.spec.options.map((o) => o.id)).toEqual(['x', 'y']);
    expect(decision.spec.recommendedOptionId).toBe('y');
  });

  it('--structure without --draft is refused and says why', async () => {
    const ledger = writeDraftLedger();
    const structure = writeStructure(block());
    const why = /--structure needs --draft <draft\.md>: its quotes are checked against the draft/;
    await expect(run(...ADD, '--evidence', ledger, '--structure', structure)).rejects.toThrow(
      /exit/,
    );
    expect(err.join('')).toMatch(why);
    await escalate();
    for (const args of [
      ['evidence', 'attach', 'DEC-0001', ledger],
      ['answer', 'DEC-0001', 'a', '--by', 'op@test', '--rationale', 'r', '--evidence', ledger],
    ]) {
      err.length = 0;
      await expect(run(...args, '--structure', structure)).rejects.toThrow(/exit/);
      expect(err.join('')).toMatch(why);
    }
    expect(existsSync(stored())).toBe(false);
  });

  describe('a ledger that already holds its structure (AISDLC-1791)', () => {
    const noDraft = /quotes are checked against the draft, and the ledger has none/;
    const ANSWER = ['answer', 'DEC-0001', 'a', '--by', 'op@test', '--rationale', 'r'];

    /** A ledger with an embedded `structure` block and no stored draft. */
    function writeStructuredLedger(path?: string): string {
      const p = writeDraftLedger();
      const ledger = JSON.parse(readFileSync(p, 'utf8'));
      const dest = path ?? p;
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, JSON.stringify({ ...ledger, structure: block() }));
      return dest;
    }

    it('add --draft accepts it', async () => {
      await run(...ADD, '--evidence', writeStructuredLedger(), '--draft', draft());
      expect(read()).toMatchObject({ ok: true, draft: DRAFT, structure: block() });
    });

    it('answer --draft accepts it, supplied or recorded', async () => {
      await escalate();
      await run(...ANSWER, '--evidence', writeStructuredLedger(), '--draft', draft());
      expect(read()).toMatchObject({ ok: true, draft: DRAFT, structure: block() });
      writeStructuredLedger(stored());
      // Another option: the same answer twice is refused as a duplicate.
      await run(...ANSWER.map((v) => (v === 'a' ? 'b' : v)), '--draft', draft());
      expect(read()).toMatchObject({ ok: true, draft: DRAFT, structure: block() });
    });

    it('is still refused without a draft', async () => {
      const ledger = writeStructuredLedger();
      await expect(run(...ADD, '--evidence', ledger)).rejects.toThrow(/exit/);
      expect(err.join('')).toMatch(noDraft);
      expect(existsSync(stored())).toBe(false);
      await escalate();
      err.length = 0;
      await expect(run(...ANSWER, '--evidence', ledger)).rejects.toThrow(/exit/);
      expect(err.join('')).toMatch(noDraft);
      expect(existsSync(stored())).toBe(false);
    });

    it('is refused with a draft that does not match it', async () => {
      const ledger = writeStructuredLedger();
      writeFileSync(draft(), `${DRAFT}Changed.\n`);
      await expect(run(...ADD, '--evidence', ledger, '--draft', draft())).rejects.toThrow(/exit/);
      expect(err.join('')).toMatch(/draftSha256 does not match/);
      await escalate();
      err.length = 0;
      await expect(run(...ANSWER, '--evidence', ledger, '--draft', draft())).rejects.toThrow(
        /exit/,
      );
      expect(err.join('')).toMatch(/draftSha256 does not match/);
      expect(existsSync(stored())).toBe(false);
    });
  });

  it('refuses an unreadable or failing structure and stores nothing', async () => {
    const ledger = writeDraftLedger();
    await escalate();
    const attach = (structure: string) =>
      run('evidence', 'attach', 'DEC-0001', ledger, '--draft', draft(), '--structure', structure);
    await expect(attach(join(tmp, 'none.json'))).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/cannot read structure/);
    await expect(attach(writeStructure([]))).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/is not a JSON object/);
    await expect(attach(writeStructure('x'))).rejects.toThrow(/exit/);
    await expect(attach(writeStructure({}))).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/structure\.links: must be a list/);
    await expect(
      run(...ADD, '--evidence', ledger, '--draft', draft(), '--structure', join(tmp, 'none.json')),
    ).rejects.toThrow(/exit/);
    expect(existsSync(stored())).toBe(false);
  });
});

describe('answer on a late-pr alarm without a ledger (AISDLC-1840)', () => {
  const open = (scope: string, by: string): void => {
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        decisionId: 'DEC-0001',
        source: 'ad-hoc',
        scope,
        summary: 'PR #7 is open 30.0h, past the time-to-land target 24h',
        options: [
          { id: 'mitigate', description: 'Record a cause' },
          { id: 'dismiss', description: 'Expected' },
        ],
        recommendedOptionId: 'mitigate',
        recommendationReason: 'An alarm needs a recorded cause.',
        by,
      }),
      { workDir: tmp },
    );
  };
  const answer = (...extra: string[]): Promise<void> =>
    run('answer', 'DEC-0001', 'dismiss', ...extra);
  const attributed = ['--by', 'op@test', '--rationale', 'merging'];
  const lifecycle = (): string | undefined =>
    projectDecision('DEC-0001', { workDir: tmp })?.status.lifecycle;

  it('answers a framework-opened late-pr alarm', async () => {
    open('kpi-alarm:late-pr', 'operator-dispatch');
    await answer(...attributed);
    expect(out.join('')).toMatch(/decision answered: DEC-0001/);
    expect(lifecycle()).toBe('answered');
    expect(existsSync(join(tmp, '.ai-sdlc', 'decisions', 'evidence', 'DEC-0001.json'))).toBe(false);
  });

  it.each([
    'kpi-alarm:late-pr-review',
    'kpi-alarm:late-pr:7',
    'kpi-alarm:push-before-verdict',
    'kpi-alarm:duplicate-gate-run',
    'kpi:time-to-land',
    'task:AISDLC-1',
  ])('still refuses scope %s without a ledger', async (scope) => {
    open(scope, 'operator-dispatch');
    await expect(answer(...attributed)).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toMatch(/refused, no passing evidence ledger/);
    expect(lifecycle()).toBe('open');
  });

  it('still refuses a hand-opened record with that scope', async () => {
    open('kpi-alarm:late-pr', 'planner');
    await expect(answer(...attributed)).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toMatch(/refused, no passing evidence ledger/);
    expect(lifecycle()).toBe('open');
  });

  it('still checks a ledger that is supplied', async () => {
    open('kpi-alarm:late-pr', 'operator-dispatch');
    await expect(answer(...attributed, '--evidence', join(tmp, 'none.json'))).rejects.toThrow(
      /exit\(1\)/,
    );
    expect(lifecycle()).toBe('open');
  });

  it.each([
    ['--by', ['--rationale', 'r']],
    ['--rationale', ['--by', 'op@test']],
  ])('still requires %s', async (flag, args) => {
    open('kpi-alarm:late-pr', 'operator-dispatch');
    await expect(answer(...args)).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toContain(`${flag} is required`);
    expect(lifecycle()).toBe('open');
  });
});
