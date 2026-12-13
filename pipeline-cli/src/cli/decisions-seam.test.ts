/**
 * Library seams of cli-decisions (RFC-0066 phase 1; AISDLC-1555): one answer function
 * shared with the CLI, a paged list and a show call, all taking the project root.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DECISION_PAGE_MAX_LIMIT,
  answerDecision,
  buildDecisionsCli,
  listDecisionsPage,
  showDecision,
  showDecisionEvidence,
} from './decisions.js';
import { resolveEventsDir } from '../decisions/event-log.js';
import type { ChainDeps } from '../decisions/escalation-chain.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { writePassingLedger } from '../__test-helpers/evidence-ledger-fixture.js';

const stub = vi.hoisted(() => ({ escalated: false }));

vi.mock('../decisions/index.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../decisions/index.js')>();
  return {
    ...real,
    projectDecision: (...args: Parameters<typeof real.projectDecision>) => {
      const d = real.projectDecision(...args);
      if (d !== null && stub.escalated) d.status.escalationTier = 'design';
      return d;
    },
  };
});

let roots: string[];
let savedArgv: string[];
const savedEnv = {
  flag: process.env.AI_SDLC_DECISION_CATALOG,
  persist: process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST,
};

beforeEach(() => {
  roots = [];
  savedArgv = process.argv;
  stub.escalated = false;
  process.env.AI_SDLC_DECISION_CATALOG = 'experimental';
  process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST = '1';
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`process.exit(${code})`);
  });
});

afterEach(() => {
  process.argv = savedArgv;
  for (const [k, v] of [
    ['AI_SDLC_DECISION_CATALOG', savedEnv.flag],
    ['AI_SDLC_DECISIONS_NO_REMOTE_PERSIST', savedEnv.persist],
  ] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.restoreAllMocks();
  for (const r of roots) removeFixtureDir(r);
});

async function cli(root: string, ...args: string[]): Promise<void> {
  process.argv = ['node', 'cli-decisions', '--work-dir', root, ...args];
  await buildDecisionsCli().parseAsync();
}

/** A project root holding one open decision (DEC-0001, options a and b) with its ledger. */
async function fixture(opts: { ledger?: boolean; extra?: string[] } = {}): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'cli-dec-seam-'));
  roots.push(root);
  await cli(
    root,
    'add',
    '--summary',
    'Pick a store',
    '--scope',
    'workspace',
    '--option',
    'a:A',
    '--option',
    'b:B',
    '--recommended',
    'b',
    '--evidence',
    writePassingLedger(),
    ...(opts.extra ?? []),
  );
  return root;
}

const ANSWER = { decisionId: 'DEC-0001', optionId: 'a', by: 'op@test', rationale: 'because' };

/** The answered events of a root with timestamps and the content hash in the file name removed. */
function answeredEvents(root: string): string[] {
  const dir = resolveEventsDir(root);
  return readdirSync(dir)
    .filter((f) => f.includes('__operator-answered__'))
    .map((f) => readFileSync(join(dir, f), 'utf8').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<ts>'));
}

describe('answerDecision', () => {
  it('writes the same event as the CLI handler on equal fixtures', async () => {
    const viaCli = await fixture();
    const viaFn = await fixture();
    await cli(viaCli, 'answer', 'DEC-0001', 'a', '--by', 'session-x', '--rationale', 'because');
    const r = answerDecision({ projectRoot: viaFn, ...ANSWER, by: 'session-x' });
    expect(r.ok).toBe(true);
    const cliEvents = answeredEvents(viaCli);
    expect(cliEvents).toHaveLength(1);
    expect(answeredEvents(viaFn)).toEqual(cliEvents);
  });

  it('refuses an answer without a rationale', async () => {
    const root = await fixture();
    expect(answerDecision({ projectRoot: root, ...ANSWER, rationale: ' ' })).toEqual({
      ok: false,
      reason: '--rationale is required: say why this option was chosen',
    });
    expect(answeredEvents(root)).toHaveLength(0);
  });

  it('refuses an answer without attribution', async () => {
    const root = await fixture();
    const { by: _by, ...noBy } = ANSWER;
    expect(answerDecision({ projectRoot: root, ...noBy })).toEqual({
      ok: false,
      reason: '--by is required: name who answered (operator login or session name)',
    });
  });

  it('refuses without a passing evidence ledger, with the CLI text', async () => {
    const root = await fixture();
    writeFileSync(join(root, '.ai-sdlc', 'decisions', 'evidence', 'DEC-0001.json'), '{not json');
    const r = answerDecision({ projectRoot: root, ...ANSWER });
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.reason).toMatch(/^answer DEC-0001: refused, no passing evidence ledger\./);
    expect(answeredEvents(root)).toHaveLength(0);
  });

  it('refuses when no ledger is recorded anywhere', async () => {
    const root = await fixture();
    removeFixtureDir(join(root, '.ai-sdlc', 'decisions'));
    const r = answerDecision({ projectRoot: root, ...ANSWER });
    expect(r.ok ? '' : r.reason).toMatch(/^answer DEC-0001: refused, no passing evidence ledger\./);
    expect(r.ok ? '' : r.reason).toMatch(/Or pass one with --evidence <ledger>\./);
  });

  it('refuses a record answerRefusal refuses', async () => {
    const root = await fixture();
    stub.escalated = true;
    const chain = {
      boardDir: join(root, 'board'),
      identity: {
        readSessions: () => {
          throw new Error('roster unreadable');
        },
        parentPid: () => null,
        comm: () => 'claude',
        startPid: 1,
      },
      sessions: () => [],
      send: () => undefined,
      emit: () => undefined,
    } as unknown as ChainDeps;
    const r = answerDecision({ projectRoot: root, ...ANSWER, chain: () => chain });
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.reason).toMatch(
      /^cannot answer DEC-0001: could not identify the calling session/,
    );
    expect(answeredEvents(root)).toHaveLength(0);
  });

  it('refuses an unknown id, an undeclared option and a malformed id', async () => {
    const root = await fixture();
    expect(answerDecision({ projectRoot: root, ...ANSWER, decisionId: 'DEC-0099' })).toEqual({
      ok: false,
      reason: 'decision not found: DEC-0099',
    });
    const r = answerDecision({ projectRoot: root, ...ANSWER, optionId: 'zz' });
    expect(r.ok ? '' : r.reason).toMatch(/not declared on DEC-0001 — valid options: a, b/);
    expect(answerDecision({ projectRoot: root, ...ANSWER, decisionId: 'x' }).ok).toBe(false);
  });

  it('refuses while the catalog flag is off', async () => {
    const root = await fixture();
    process.env.AI_SDLC_DECISION_CATALOG = 'off';
    const r = answerDecision({ projectRoot: root, ...ANSWER });
    expect(r.ok ? '' : r.reason).toMatch(/refusing to mutate the event log while the flag is off/);
  });

  it('stores a supplied ledger and reports a recorder failure as a refusal', async () => {
    const root = await fixture();
    const ledger = writePassingLedger();
    const failing = answerDecision({
      projectRoot: root,
      ...ANSWER,
      evidence: ledger,
      record: () => {
        throw new Error('filing failed');
      },
    });
    expect(failing).toEqual({ ok: false, reason: 'filing failed' });
    const ok = answerDecision({ projectRoot: root, ...ANSWER, evidence: ledger });
    expect(ok.ok).toBe(true);
  });
});

describe('listDecisionsPage', () => {
  async function many(n: number): Promise<string> {
    const root = await fixture();
    for (let i = 1; i < n; i++) {
      await cli(
        root,
        'add',
        '--summary',
        `Question ${i}`,
        '--scope',
        'workspace',
        '--option',
        'a:A',
        '--evidence',
        writePassingLedger(),
      );
    }
    return root;
  }

  it('lists open decisions first, with cursor and total', async () => {
    const root = await many(3);
    expect(answerDecision({ projectRoot: root, ...ANSWER }).ok).toBe(true);
    const first = listDecisionsPage({ projectRoot: root, limit: 2 });
    expect(first.total).toBe(3);
    expect(first.items).toHaveLength(2);
    expect(first.items.every((d) => d.status.lifecycle !== 'answered')).toBe(true);
    expect(first.nextCursor).toBe('2');
    const second = listDecisionsPage({ projectRoot: root, limit: 2, cursor: first.nextCursor! });
    expect(second.items).toHaveLength(1);
    expect(second.items[0]!.status.lifecycle).toBe('answered');
    expect(second.nextCursor).toBeNull();
  });

  it('enforces the page limit in code and tolerates a bad cursor', async () => {
    const root = await fixture();
    expect(
      listDecisionsPage({ projectRoot: root, limit: 100000, cursor: 'junk' }).items,
    ).toHaveLength(1);
    expect(listDecisionsPage({ projectRoot: root, limit: 0 }).items).toHaveLength(1);
    expect(listDecisionsPage({ projectRoot: root, limit: Number.NaN }).total).toBe(1);
    expect(DECISION_PAGE_MAX_LIMIT).toBe(100);
  });
});

describe('showDecision', () => {
  it('returns options, the recommended option and the ledger path', async () => {
    const root = await fixture();
    const r = showDecision({ projectRoot: root, decisionId: 'DEC-0001' });
    expect(r.found).toBe(true);
    if (!r.found) return;
    expect(r.options.map((o) => o.id)).toEqual(['a', 'b']);
    expect(r.recommendedOptionId).toBe('b');
    expect(r.ledgerPath).toBe(join(root, '.ai-sdlc', 'decisions', 'evidence', 'DEC-0001.json'));
  });

  it('omits the ledger path and recommendation when none is recorded', async () => {
    const root = await fixture();
    removeFixtureDir(join(root, '.ai-sdlc', 'decisions'));
    const r = showDecision({ projectRoot: root, decisionId: 'DEC-0001' });
    expect(r.found && r.ledgerPath).toBeFalsy();
  });

  it('returns a typed not-found for an unknown id', async () => {
    const root = await fixture();
    expect(showDecision({ projectRoot: root, decisionId: 'DEC-0042' })).toEqual({
      found: false,
      decisionId: 'DEC-0042',
    });
  });
});

describe('showDecisionEvidence', () => {
  it('returns the claims of a recorded ledger with the check result', async () => {
    const root = await fixture();
    const r = showDecisionEvidence({ projectRoot: root, decisionId: 'DEC-0001' });
    if (r.status !== 'ledger') throw new Error('expected a ledger');
    expect(r.claims.length).toBeGreaterThan(0);
    expect(typeof r.ok).toBe('boolean');
  });

  it('reports no ledger for a missing file or an id that is not a decision id', async () => {
    const root = await fixture();
    expect(showDecisionEvidence({ projectRoot: root, decisionId: 'DEC-0042' }).status).toBe(
      'no-ledger',
    );
    expect(showDecisionEvidence({ projectRoot: root, decisionId: '../x' }).status).toBe(
      'no-ledger',
    );
  });

  it('names the decision for an unparsable ledger and one that is not an object', async () => {
    const root = await fixture();
    const file = join(root, '.ai-sdlc', 'decisions', 'evidence', 'DEC-0001.json');
    writeFileSync(file, '{ nope');
    expect(showDecisionEvidence({ projectRoot: root, decisionId: 'DEC-0001' })).toMatchObject({
      status: 'malformed',
      decisionId: 'DEC-0001',
    });
    writeFileSync(file, '"text"');
    expect(showDecisionEvidence({ projectRoot: root, decisionId: 'DEC-0001' }).status).toBe(
      'malformed',
    );
  });
});
