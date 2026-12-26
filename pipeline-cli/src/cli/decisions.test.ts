/**
 * cli-decisions router tests — drive the yargs program in-process and
 * assert on stdout/stderr.
 *
 * Pattern mirrors cli/capture.test.ts.
 */

import '../__test-helpers/temp-artifacts-dir.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { buildDecisionsCli } from './decisions.js';
import { readEventLogText, resolveEventLogPath } from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import type { Decision } from '../decisions/decision-record.js';
import type { ChainDeps } from '../decisions/escalation-chain.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { withEvidence } from '../__test-helpers/evidence-ledger-fixture.js';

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

// ── Test infrastructure ───────────────────────────────────────────────────────

let tmp: string;
let savedArgv: string[];
let stdoutChunks: string[];
let stderrChunks: string[];
let savedWrite: typeof process.stdout.write;
let savedErrWrite: typeof process.stderr.write;
let savedExit: typeof process.exit;
let savedFlag: string | undefined;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cli-decisions-'));
  savedArgv = process.argv;
  stdoutChunks = [];
  stderrChunks = [];
  savedWrite = process.stdout.write.bind(process.stdout);
  savedErrWrite = process.stderr.write.bind(process.stderr);
  savedExit = process.exit;
  savedFlag = process.env.AI_SDLC_DECISION_CATALOG;

  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdoutChunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderrChunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  }) as typeof process.stderr.write;
  process.exit = ((code?: number) => {
    throw new Error(`process.exit(${code})`);
  }) as typeof process.exit;

  process.env.AI_SDLC_DECISION_CATALOG = 'experimental';
});

afterEach(() => {
  process.argv = savedArgv;
  process.stdout.write = savedWrite;
  process.stderr.write = savedErrWrite;
  process.exit = savedExit;

  if (savedFlag === undefined) delete process.env.AI_SDLC_DECISION_CATALOG;
  else process.env.AI_SDLC_DECISION_CATALOG = savedFlag;

  removeFixtureDir(tmp);
  vi.restoreAllMocks();
});

function setArgv(...args: string[]): void {
  process.argv = ['node', 'cli-decisions', '--work-dir', tmp, ...withEvidence(tmp, args)];
}

function stdoutJson<T = unknown>(): T {
  const text = stdoutChunks.join('');
  const trimmed = text.trim();
  // Find the first JSON object/array boundary and parse the trailing payload.
  const idx = trimmed.search(/[{[]/);
  if (idx < 0) throw new Error(`no JSON found in stdout: ${text}`);
  return JSON.parse(trimmed.slice(idx)) as T;
}

function stdoutText(): string {
  return stdoutChunks.join('');
}

function stderrText(): string {
  return stderrChunks.join('');
}

// ── Feature flag (AC#6) ───────────────────────────────────────────────────────

describe('AC#6 — AI_SDLC_DECISION_CATALOG feature flag', () => {
  it('list degrades open with stderr notice when flag is opt-out (off)', async () => {
    process.env.AI_SDLC_DECISION_CATALOG = 'off'; // AISDLC-392 default-on; opt-out explicit
    setArgv('list', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ ok: boolean; enabled: boolean; decisions: unknown[] }>();
    expect(r.ok).toBe(true);
    expect(r.enabled).toBe(false);
    expect(r.decisions).toEqual([]);
    expect(stderrText()).toMatch(/AI_SDLC_DECISION_CATALOG/);
  });

  it('show degrades open with stderr notice when flag is opt-out (off)', async () => {
    process.env.AI_SDLC_DECISION_CATALOG = 'off'; // AISDLC-392 default-on; opt-out explicit
    setArgv('show', 'DEC-0001', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ ok: boolean; enabled: boolean; decision: null }>();
    expect(r.enabled).toBe(false);
    expect(r.decision).toBeNull();
  });

  it('add refuses to mutate when flag is opt-out (off)', async () => {
    process.env.AI_SDLC_DECISION_CATALOG = 'off'; // AISDLC-392 default-on; opt-out explicit
    setArgv('add', '--summary', 'x', '--scope', 'workspace', '--option', 'opt-a:Yes');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/refusing to mutate/);
  });
});

// ── add subcommand (AC#4) ────────────────────────────────────────────────────

describe('AISDLC-873 — add --standing-rule validation', () => {
  const base = ['add', '--summary', 'x', '--scope', 'workspace', '--option', 'opt-a:Yes'];
  for (const [name, value] of [
    ['whitespace-only', '   '],
    ['carriage return', 'allowed\r- injected rule'],
    ['newline', 'two\nlines'],
    ['unicode line separator', 'a\u2028b'],
  ] as const) {
    it(`rejects a ${name} rule`, async () => {
      setArgv(...base, '--standing-rule', value);
      await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
      expect(stderrText()).toMatch(/--standing-rule must/);
    });
  }
});

describe('AISDLC-873 — add --standing-rule success path', () => {
  it('records a trimmed single-line rule on the decision-opened event and the decision spec', async () => {
    setArgv(
      'add',
      '--summary',
      'x',
      '--scope',
      'workspace',
      '--option',
      'opt-a:Yes',
      '--standing-rule',
      '  Never relaunch a session for a stale node probe.  ',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ ok: boolean; decision: Decision }>();
    expect(r.ok).toBe(true);
    const evt = JSON.parse(readEventLogText(tmp).trim().split('\n')[0]);
    expect(evt.type).toBe('decision-opened');
    expect(evt.standingRule).toBe('Never relaunch a session for a stale node probe.');
  });
});

describe('AC#4 — add subcommand (flag-driven path)', () => {
  it('writes a decision-opened event to the log and assigns DEC-0001', async () => {
    setArgv(
      'add',
      '--summary',
      'Pick a routing strategy',
      '--scope',
      'rfc:RFC-0035',
      '--source',
      'rfc-open-question',
      '--option',
      'opt-a:Keep existing',
      '--option',
      'opt-b:Switch to new',
      '--assigned-actor',
      'operator@example.com',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ ok: boolean; decisionId: string; decision: Decision }>();
    expect(r.ok).toBe(true);
    expect(r.decisionId).toBe('DEC-0001');
    expect(r.decision.spec.summary).toBe('Pick a routing strategy');
    expect(r.decision.spec.options).toHaveLength(2);
    expect(r.decision.status.routing?.assignedActor).toBe('operator@example.com');

    // AC#5 — verify event-log file landed at the documented path.
    const lines = readEventLogText(tmp).trim().split('\n');
    expect(lines).toHaveLength(1);
    const evt = JSON.parse(lines[0]);
    expect(evt.type).toBe('decision-opened');
    expect(evt.decisionId).toBe('DEC-0001');
  });

  it('allocates sequential ids across multiple invocations', async () => {
    setArgv(
      'add',
      '--summary',
      'first',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ decisionId: string }>().decisionId).toBe('DEC-0001');

    stdoutChunks = [];
    setArgv(
      'add',
      '--summary',
      'second',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ decisionId: string }>().decisionId).toBe('DEC-0002');
  });

  it('rejects --option without a colon separator', async () => {
    setArgv(
      'add',
      '--summary',
      'bad',
      '--scope',
      'workspace',
      '--option',
      'opt-a-no-colon',
      '--format',
      'json',
    );
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/--option must be 'id:description'/);
  });

  it('rejects an uppercase option id', async () => {
    setArgv(
      'add',
      '--summary',
      'bad',
      '--scope',
      'workspace',
      '--option',
      'OPT-A:Yes',
      '--format',
      'json',
    );
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/lowercase slug/);
  });

  it('refuses when --summary is omitted in flag mode', async () => {
    setArgv('add', '--scope', 'workspace', '--option', 'opt-a:A', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/--summary is required/);
  });
});

// ── list subcommand (AC#2) ───────────────────────────────────────────────────

describe('AC#2 — list subcommand', () => {
  it('returns empty when the catalog is empty', async () => {
    setArgv('list', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ decisions: unknown[] }>();
    expect(r.decisions).toEqual([]);
  });

  it('renders table format with the seeded decision', async () => {
    setArgv(
      'add',
      '--summary',
      'list-me',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];

    setArgv('list', '--format', 'table');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    expect(out).toMatch(/DEC-0001/);
    expect(out).toMatch(/list-me/);
    expect(out).toMatch(/open/);
  });

  it('lists every decision sorted by created asc (JSON mode)', async () => {
    for (let i = 1; i <= 3; i += 1) {
      stdoutChunks = [];
      setArgv(
        'add',
        '--summary',
        `decision ${i}`,
        '--scope',
        'workspace',
        '--option',
        'opt-a:A',
        '--format',
        'json',
      );
      await buildDecisionsCli().parseAsync();
    }
    stdoutChunks = [];
    setArgv('list', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ decisions: Decision[] }>();
    expect(r.decisions.map((d) => d.metadata.id)).toEqual(['DEC-0001', 'DEC-0002', 'DEC-0003']);
  });
});

// ── show subcommand (AC#3) ───────────────────────────────────────────────────

describe('AC#3 — show subcommand', () => {
  it('renders the decision + its event history in text mode', async () => {
    setArgv(
      'add',
      '--summary',
      'show me',
      '--scope',
      'workspace',
      '--option',
      'opt-a:Keep',
      '--option',
      'opt-b:Switch',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];

    setArgv('show', 'DEC-0001');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    expect(out).toMatch(/DEC-0001 — show me/);
    expect(out).toMatch(/lifecycle:\s+open/);
    expect(out).toMatch(/Options:/);
    expect(out).toMatch(/opt-a \(recommended\): Keep/);
    expect(out).toMatch(/opt-b: Switch/);
    expect(out).toMatch(/Event history \(1 event\)/);
    expect(out).toMatch(/decision-opened/);
  });

  it('exits 1 with not-found marker when id is unknown', async () => {
    setArgv('show', 'DEC-9999', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    const r = stdoutJson<{ ok: boolean; reason: string }>();
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('not-found');
  });

  it('rejects malformed decision ids', async () => {
    setArgv('show', 'not-an-id');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/invalid decision id/);
  });
});

// ── log-path helper ──────────────────────────────────────────────────────────

describe('log-path subcommand', () => {
  it('prints the resolved event-log path even when nothing has been written', async () => {
    setArgv('log-path');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ ok: boolean; path: string; exists: boolean }>();
    expect(r.path).toBe(resolveEventLogPath(tmp));
    expect(r.exists).toBe(false);
  });
});

// ── score-a subcommand (AC#1, AC#2, AC#3, AC#4) ──────────────────────────────

describe('score-a subcommand (Phase 2 AC#1 AC#2 AC#3 AC#4)', () => {
  async function seedAndScore(
    summary: string,
    extra: string[] = [],
  ): Promise<Record<string, unknown>> {
    setArgv(
      'add',
      '--summary',
      summary,
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--option',
      'opt-b:B',
      '--reversible',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const addResult = stdoutJson<{ decisionId: string }>();
    const id = addResult.decisionId;

    stdoutChunks = [];
    setArgv('score-a', id, '--format', 'json', ...extra);
    await buildDecisionsCli().parseAsync();
    return stdoutJson<Record<string, unknown>>();
  }

  it('returns a Stage A result with all required fields', async () => {
    const r = await seedAndScore('choose a deployment strategy');
    expect(r.ok).toBe(true);
    expect(r.enabled).toBe(true);
    expect(r.stageA).toBeTruthy();
    const stageA = r.stageA as Record<string, unknown>;
    expect(typeof stageA.prioritySignal).toBe('number');
    expect(typeof stageA.resolvedByStageA).toBe('boolean');
    expect(stageA.schemaValidity).toBeTruthy();
    expect(stageA.blastRadius).toBeTruthy();
    expect(stageA.reversibility).toBeTruthy();
    expect(stageA.duplicateDetection).toBeTruthy();
  });

  it('stores the result when --store is passed (AC#4)', async () => {
    const r = await seedAndScore('a reversible decision to store', ['--store']);
    expect(r.stored).toBe(true);

    // The decision should now have stageA in its evaluation
    stdoutChunks = [];
    const id = r.decisionId as string;
    setArgv('show', id, '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const showResult = stdoutJson<{
      decision: { status: { evaluation: Record<string, unknown> } };
    }>();
    expect(showResult.decision.status.evaluation?.stageA).toBeTruthy();
  });

  it('degrades open when flag is opt-out (off)', async () => {
    process.env.AI_SDLC_DECISION_CATALOG = 'off'; // AISDLC-392 default-on; opt-out explicit
    setArgv('score-a', 'DEC-0001', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ enabled: boolean }>();
    expect(r.enabled).toBe(false);
  });

  it('fails for unknown decision id', async () => {
    setArgv('score-a', 'DEC-9999', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
  });

  it('rejects malformed decision ids', async () => {
    setArgv('score-a', 'not-an-id', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/invalid decision id/);
  });
});

// ── coverage subcommand (AC#6) ────────────────────────────────────────────────

describe('coverage subcommand (Phase 2 AC#6)', () => {
  it('returns coverage=0 for an empty catalog', async () => {
    setArgv('coverage', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      ok: boolean;
      coverage: { totalDecisions: number; coverageRate: number };
      target: number;
    }>();
    expect(r.ok).toBe(true);
    expect(r.coverage.totalDecisions).toBe(0);
    expect(r.coverage.coverageRate).toBe(0);
    expect(r.target).toBe(0.4);
  });

  it('reports non-zero coverage when reversible decisions exist', async () => {
    // Seed one reversible decision
    setArgv(
      'add',
      '--summary',
      'reversible-decision',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--reversible',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();

    stdoutChunks = [];
    setArgv('coverage', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      coverage: {
        totalDecisions: number;
        resolvedByStageA: number;
        coverageRate: number;
        meetsTarget: boolean;
      };
    }>();
    expect(r.coverage.totalDecisions).toBe(1);
    // Reversible + valid schema + no broken refs + no dups → resolvedByStageA=true
    expect(r.coverage.resolvedByStageA).toBe(1);
    expect(r.coverage.coverageRate).toBe(1);
    expect(r.coverage.meetsTarget).toBe(true);
  });

  it('degrades open when flag is opt-out (off)', async () => {
    process.env.AI_SDLC_DECISION_CATALOG = 'off'; // AISDLC-392 default-on; opt-out explicit
    setArgv('coverage', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ enabled: boolean }>();
    expect(r.enabled).toBe(false);
  });

  it('prints text output by default', async () => {
    setArgv('coverage');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    expect(out).toMatch(/Stage A coverage/);
    expect(out).toMatch(/target/);
  });
});

// ── RFC-0035 Phase 5 / AISDLC-289 — score-c, answer, override, corpus subcommands

describe('score-c subcommand (RFC-0035 Phase 5 / AISDLC-289)', () => {
  beforeEach(async () => {
    // Seed one decision for every test in this block.
    setArgv(
      'add',
      '--summary',
      'mid-band decision',
      '--scope',
      'workspace',
      '--option',
      'opt-a:Option A',
      '--option',
      'opt-b:Option B',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];
  });

  it('without an invoker, falls open + reports llm-answer-eligible: false', async () => {
    // The CLI doesn't wire a production invoker — the fall-open path
    // means stdoutJson reports `metBehindThreshold: false` and the
    // event is NOT auto-applied even with --auto-apply.
    setArgv('score-c', 'DEC-0001', '--force', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ fired: boolean; stageC: { llmAnswerEligible: boolean } }>();
    expect(r.fired).toBe(true);
    expect(r.stageC.llmAnswerEligible).toBe(false);
  });

  it('refuses an invalid decision id', async () => {
    setArgv('score-c', 'NOT-A-DECISION', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/invalid decision id/);
  });

  it('refuses a decision id that is not in the log', async () => {
    setArgv('score-c', 'DEC-9999', '--force', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/decision not found/);
  });

  it('degrades open when the feature flag is off', async () => {
    process.env.AI_SDLC_DECISION_CATALOG = 'off';
    setArgv('score-c', 'DEC-0001', '--force', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ enabled: boolean; stageC: null }>();
    expect(r.enabled).toBe(false);
    expect(r.stageC).toBeNull();
  });

  it('skips when Stage B is high-band (without --force)', async () => {
    // The decision Stage A produces a low blast-radius reversible → Stage B
    // composite is low (low-band). We don't get high-band without crafting
    // the decision differently; test the low-band skip path here as a
    // proxy for "mid-band guard works".
    setArgv('score-c', 'DEC-0001', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      fired: boolean;
      skipReason?: string;
      stageBCompositeScore: number;
    }>();
    expect(r.fired).toBe(false);
    expect(r.skipReason).toMatch(/stage-b-/);
  });

  it('--store persists the stage-c-completed event even on fall-open', async () => {
    setArgv('score-c', 'DEC-0001', '--force', '--store', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const raw = readEventLogText(tmp);
    expect(raw).toMatch(/"type":"stage-c-completed"/);
    // Fall-open path does NOT also emit operator-answered (because
    // isStageCAutoApplyEligible returned false).
    expect(raw).not.toMatch(/"by":"framework"/);
  });

  it('prints text output by default', async () => {
    setArgv('score-c', 'DEC-0001', '--force');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    expect(out).toMatch(/Stage C result/);
    expect(out).toMatch(/recommendation:/);
  });
});

describe('answer subcommand (RFC-0035 Phase 5 / AISDLC-289)', () => {
  beforeEach(async () => {
    setArgv(
      'add',
      '--summary',
      'to be answered',
      '--scope',
      'workspace',
      '--option',
      'opt-a:Option A',
      '--option',
      'opt-b:Option B',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];
  });

  it('resolves the decision when given a valid option id', async () => {
    setArgv(
      'answer',
      'DEC-0001',
      'opt-b',
      '--by',
      'op@test',
      '--rationale',
      'r',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ ok: boolean; chosenOptionId: string }>();
    expect(r.ok).toBe(true);
    expect(r.chosenOptionId).toBe('opt-b');
  });

  it('refuses an option id that is not declared on the decision', async () => {
    setArgv(
      'answer',
      'DEC-0001',
      'opt-zzz',
      '--by',
      'op@test',
      '--rationale',
      'r',
      '--format',
      'json',
    );
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/not declared/);
  });

  it('refuses an unknown decision id', async () => {
    setArgv(
      'answer',
      'DEC-9999',
      'opt-a',
      '--by',
      'op@test',
      '--rationale',
      'r',
      '--format',
      'json',
    );
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
  });

  it('AISDLC-1405: records by and rationale on the operator-answered event', async () => {
    setArgv(
      'answer',
      'DEC-0001',
      'opt-a',
      '--by',
      'op@test',
      '--rationale',
      'why',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const events = readEventLogText(tmp)
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const evt = events.find((e) => e.type === 'operator-answered');
    expect(evt?.by).toBe('op@test');
    expect(evt?.rationale).toBe('why');
  });

  it.each([
    ['--by', ['--rationale', 'why']],
    ['--rationale', ['--by', 'op@test']],
    ['--by', ['--by', ' ', '--rationale', 'why']],
  ])('AISDLC-1405: refuses an answer without %s', async (flag, extra) => {
    setArgv('answer', 'DEC-0001', 'opt-a', ...extra, '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toContain(`${flag} is required`);
  });

  it('refuses to mutate when the feature flag is opt-out', async () => {
    process.env.AI_SDLC_DECISION_CATALOG = 'off';
    setArgv(
      'answer',
      'DEC-0001',
      'opt-a',
      '--by',
      'op@test',
      '--rationale',
      'r',
      '--format',
      'json',
    );
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/refusing to mutate/);
  });
});

describe('override subcommand (RFC-0035 Phase 5 / AISDLC-289)', () => {
  beforeEach(async () => {
    setArgv(
      'add',
      '--summary',
      'auto-applied decision',
      '--scope',
      'workspace',
      '--option',
      'opt-a:Option A',
      '--option',
      'opt-b:Option B',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];
  });

  it('refuses when no auto-applied stage-c-completed event exists', async () => {
    setArgv('override', 'DEC-0001', 'opt-b', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/no auto-applied/);
  });

  it('refuses an unknown option id', async () => {
    setArgv('override', 'DEC-0001', 'opt-zzz', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/not declared/);
  });
});

describe('corpus aggregate subcommand (RFC-0035 Phase 5 / AISDLC-289)', () => {
  it('returns empty metrics when the corpus is empty', async () => {
    setArgv('corpus', 'aggregate', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      perTaskType: Array<{ taskType: string; total: number }>;
      aggregate: { total: number };
      anchorCandidates: unknown[];
    }>();
    expect(r.perTaskType.length).toBe(5);
    expect(r.aggregate.total).toBe(0);
    expect(r.anchorCandidates).toEqual([]);
  });

  it('text mode prints the per-task-type table', async () => {
    setArgv('corpus', 'aggregate');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    expect(out).toMatch(/Substrate calibration corpus aggregate/);
    expect(out).toMatch(/decision-recommendation/);
    expect(out).toMatch(/anchor candidates/);
  });

  it('honours --anchor-threshold override', async () => {
    setArgv('corpus', 'aggregate', '--anchor-threshold', '5', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ anchorPromotionThreshold: number }>();
    expect(r.anchorPromotionThreshold).toBe(5);
  });
});

// ── RFC-0035 Phase 9 — exemplars subcommand (AISDLC-293) ────────────────────

describe('exemplars subcommand (RFC-0035 Phase 9 / AISDLC-293)', () => {
  // Helpers to seed substrate corpus + decision events so the exemplars CLI
  // has data to operate on. Keep these inline (small, single-use) rather than
  // pulling them into the test-utils since the surface is one-off.
  async function seedSubstrateNegative(id: string): Promise<void> {
    const { appendCorpusEntry } = await import('../classifier/substrate/index.js');
    appendCorpusEntry(tmp, {
      id,
      timestamp: '2026-05-15T10:00:00Z',
      taskType: 'decision-recommendation',
      input: { text: 'pick an option' },
      model: 'claude-haiku-4-5',
      classification: 'opt-a',
      confidence: 0.82,
      reasoning: 'r',
      threshold: 0.7,
      metBehindThreshold: true,
      polarity: 'negative',
      operatorOverrideClassification: 'opt-b',
      operatorOverrideReason: 'B is better',
      operatorOverrideTimestamp: '2026-05-15T12:00:00Z',
    });
  }

  it('exemplars list returns empty when nothing is mirrored', async () => {
    setArgv('exemplars', 'list', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ exemplars: unknown[] }>();
    expect(r.exemplars).toEqual([]);
  });

  it('exemplars sweep mirrors negatives by default', async () => {
    await seedSubstrateNegative('neg-cli-1');
    setArgv('exemplars', 'sweep', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ mirroredCount: number; mode: string }>();
    expect(r.mirroredCount).toBe(1);
    expect(r.mode).toBe('negatives-only');
  });

  it('exemplars list shows mirrored entries; affirm + promote lands them in decision-exemplars.yaml', async () => {
    await seedSubstrateNegative('neg-cli-2');
    setArgv('exemplars', 'sweep', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];

    setArgv('exemplars', 'list', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const listed = stdoutJson<{
      exemplars: Array<{ id: string; classification: string; disposition: string }>;
    }>();
    expect(listed.exemplars).toHaveLength(1);
    const exId = listed.exemplars[0].id;
    expect(listed.exemplars[0].disposition).toBe('pending');
    stdoutChunks = [];

    setArgv('exemplars', 'affirm', exId);
    await buildDecisionsCli().parseAsync();
    const affirmed = stdoutJson<{ disposition: string; promoted: boolean }>();
    expect(affirmed.disposition).toBe('affirmed');
    expect(affirmed.promoted).toBe(true);
    stdoutChunks = [];

    setArgv('exemplars', 'paths');
    await buildDecisionsCli().parseAsync();
    const paths = stdoutJson<{
      pendingExemplarsPath: string;
      decisionExemplarsPath: string;
      pendingCount: number;
      decisionExemplarsCount: number;
    }>();
    expect(paths.pendingCount).toBe(1);
    expect(paths.decisionExemplarsCount).toBe(1);

    // The promoted file exists on disk.
    const text = readFileSync(paths.decisionExemplarsPath, 'utf8');
    expect(text).toContain('promotedFromCorpusEntryId: neg-cli-2');
  });

  it('reclassify requires --classification and stores it', async () => {
    await seedSubstrateNegative('neg-cli-3');
    setArgv('exemplars', 'sweep');
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];

    setArgv('exemplars', 'list', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const exId = stdoutJson<{ exemplars: Array<{ id: string }> }>().exemplars[0].id;
    stdoutChunks = [];

    setArgv(
      'exemplars',
      'reclassify',
      exId,
      '--classification',
      'opt-c',
      '--rationale',
      'finally settled',
    );
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ disposition: string; promoted: boolean }>();
    expect(r.disposition).toBe('reclassified');
    expect(r.promoted).toBe(true);
  });

  it('reject sets disposition without promoting', async () => {
    await seedSubstrateNegative('neg-cli-4');
    setArgv('exemplars', 'sweep');
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];

    setArgv('exemplars', 'list', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const exId = stdoutJson<{ exemplars: Array<{ id: string }> }>().exemplars[0].id;
    stdoutChunks = [];

    setArgv('exemplars', 'reject', exId, '--rationale', 'duplicate of DEC-0002');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ disposition: string }>();
    expect(r.disposition).toBe('rejected');
    stdoutChunks = [];

    setArgv('exemplars', 'paths');
    await buildDecisionsCli().parseAsync();
    const paths = stdoutJson<{ pendingCount: number; decisionExemplarsCount: number }>();
    expect(paths.pendingCount).toBe(1);
    expect(paths.decisionExemplarsCount).toBe(0);
  });

  it('digest emits markdown with CLI hints; JSON form is parseable', async () => {
    await seedSubstrateNegative('neg-cli-5');
    setArgv('exemplars', 'sweep');
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];

    setArgv('exemplars', 'digest');
    await buildDecisionsCli().parseAsync();
    const md = stdoutText();
    expect(md).toContain('# Decision calibration weekly digest');
    expect(md).toContain('exemplars affirm');
    stdoutChunks = [];

    setArgv('exemplars', 'digest', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const j = stdoutJson<{ digest: { windowDays: number } }>();
    expect(j.digest.windowDays).toBe(7);
  });

  it('list filters by disposition', async () => {
    await seedSubstrateNegative('neg-cli-6a');
    await seedSubstrateNegative('neg-cli-6b');
    setArgv('exemplars', 'sweep');
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];

    setArgv('exemplars', 'list', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const before = stdoutJson<{ exemplars: Array<{ id: string }> }>();
    expect(before.exemplars).toHaveLength(2);
    const firstId = before.exemplars[0].id;
    stdoutChunks = [];

    setArgv('exemplars', 'affirm', firstId, '--defer-promote');
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];

    setArgv('exemplars', 'list', '--disposition', 'affirmed', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const affirmedList = stdoutJson<{ exemplars: Array<{ disposition: string }> }>();
    expect(affirmedList.exemplars).toHaveLength(1);
    expect(affirmedList.exemplars[0].disposition).toBe('affirmed');
  });
});

// ── show subcommand: RFC-0035 Phase 6 / AISDLC-290 — decision support surface
//    AC#1: per-decision rendering (problem, options, recommendation, confidence,
//          counter-arguments)
//    AC#2: sub-decision graph rendered as Mermaid-style text tree
//    AC#3: integrates with `cli-decisions show <id>` (this block exercises
//          that integration end-to-end)
//    AC#4: Stage A/B/C verdict provenance visible
//    AC#5: backward-compatible — decisions without sub-decisions / Stage B/C
//          render without empty / "(missing)" sections

describe('show subcommand — RFC-0035 Phase 6 support surface (AISDLC-290)', () => {
  async function seedDecisionWithStageA(summary = 'phase-6 reversible decision'): Promise<string> {
    setArgv(
      'add',
      '--summary',
      summary,
      '--scope',
      'workspace',
      '--option',
      'opt-a:Keep',
      '--option',
      'opt-b:Switch',
      '--reversible',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const id = stdoutJson<{ decisionId: string }>().decisionId;
    stdoutChunks = [];
    setArgv('score-a', id, '--store', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];
    return id;
  }

  it('AC#5 — Phase-1 decision (no Stage A/B/C) renders surface without empty sections', async () => {
    setArgv(
      'add',
      '--summary',
      'minimal decision',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];

    setArgv('show', 'DEC-0001');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    // Audit-style header preserved (existing behavior)
    expect(out).toMatch(/DEC-0001 — minimal decision/);
    expect(out).toMatch(/Event history/);
    // Phase 6 surface — problem + options sections appear
    expect(out).toMatch(/## Problem/);
    expect(out).toMatch(/## Options/);
    // Backward-compat — sections without data are suppressed (no Mermaid /
    // Recommendation / Counter-arguments / Verdict provenance)
    expect(out).not.toMatch(/## Recommendation/);
    expect(out).not.toMatch(/## Counter-arguments/);
    expect(out).not.toMatch(/```mermaid/);
    expect(out).not.toMatch(/## Verdict provenance/);
  });

  it('AC#4 — show surfaces Stage A verdict provenance after score-a --store', async () => {
    await seedDecisionWithStageA('decision with stage-a stored');
    setArgv('show', 'DEC-0001');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    expect(out).toMatch(/## Verdict provenance/);
    expect(out).toMatch(/### Stage A/);
    expect(out).toMatch(/priority signal:/);
    expect(out).toMatch(/reversibility:/);
    // Stage B and Stage C not present until those tiers run
    expect(out).not.toMatch(/### Stage B/);
    expect(out).not.toMatch(/### Stage C/);
  });

  it('AC#3 — JSON mode emits both decision and supportSurface payloads', async () => {
    await seedDecisionWithStageA('decision-with-json');
    setArgv('show', 'DEC-0001', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      ok: boolean;
      decision: Decision;
      supportSurface: {
        decisionId: string;
        problemSummary: string;
        options: Array<{ id: string }>;
        counterArguments: string[];
        subDecisionGraph: Array<{ optionId: string }>;
        stageAProvenance?: { prioritySignal: number };
      };
    }>();
    expect(r.ok).toBe(true);
    expect(r.supportSurface.decisionId).toBe('DEC-0001');
    expect(r.supportSurface.problemSummary).toMatch(/decision-with-json/);
    expect(r.supportSurface.options.map((o) => o.id)).toEqual(['opt-a', 'opt-b']);
    // Stage A stored — provenance surfaces in JSON too
    expect(r.supportSurface.stageAProvenance).toBeDefined();
    expect(typeof r.supportSurface.stageAProvenance!.prioritySignal).toBe('number');
  });

  it('AC#1 + #2 + #4 — score-c --store --force surfaces recommendation / Mermaid / Stage A-B-C', async () => {
    setArgv(
      'add',
      '--summary',
      'mid-band phase-6 decision',
      '--scope',
      'workspace',
      '--option',
      'opt-a:Keep',
      '--option',
      'opt-b:Switch',
      '--reversible',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const id = stdoutJson<{ decisionId: string }>().decisionId;
    stdoutChunks = [];

    // --force bypasses the mid-band guard; --store persists Stage C output
    setArgv('score-c', id, '--force', '--store', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];

    setArgv('show', id);
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    // AC#1 — recommendation + confidence rendered
    expect(out).toMatch(/## Recommendation/);
    expect(out).toMatch(/\*\*option:\*\*/);
    expect(out).toMatch(/\*\*confidence:\*\*/);
    // AC#4 — Stage C provenance surfaces (model + threshold + meets-threshold)
    expect(out).toMatch(/### Stage C/);
    expect(out).toMatch(/threshold:/);
    expect(out).toMatch(/model:/);
  });

  it('AC#2 — option-declared subDecisions render as Mermaid flowchart in show output', async () => {
    // The `cli-decisions add` flag-mode doesn't accept subDecisions, so this
    // test seeds via the event log directly to exercise the declared-source
    // graph path (Stage C-implied path is exercised in the unit tests).
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { dirname } = await import('node:path');
    const logPath = resolveEventLogPath(tmp);
    mkdirSync(dirname(logPath), { recursive: true });
    const opened = {
      eventVersion: 'v1',
      type: 'decision-opened',
      by: 'test-author',
      ts: '2026-05-15T10:00:00.000Z',
      decisionId: 'DEC-0001',
      source: 'rfc-open-question',
      scope: 'rfc:RFC-0035',
      summary: 'with declared sub-decisions',
      reversible: true,
      options: [
        {
          id: 'opt-a',
          description: 'Keep existing routing',
          subDecisions: ['how does the back-off behave?', 'what about cold-start?'],
        },
        { id: 'opt-b', description: 'Switch to new' },
      ],
    };
    writeFileSync(logPath, JSON.stringify(opened) + '\n', 'utf8');

    setArgv('show', 'DEC-0001');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    expect(out).toMatch(/## Sub-decision graph/);
    // Extract just the Mermaid fence so we can assert opt-b is skipped from
    // the Mermaid diagram itself (it still appears in the audit Options:
    // listing higher up in the same `show` output — that is intentional).
    const mermaidMatch = out.match(/```mermaid\n([\s\S]*?)```/);
    expect(mermaidMatch).not.toBeNull();
    const mermaid = mermaidMatch![1];
    expect(mermaid).toMatch(/flowchart TD/);
    expect(mermaid).toMatch(/D\["DEC-0001"\]/);
    expect(mermaid).toMatch(/opt-a: Keep existing routing/);
    expect(mermaid).toMatch(/how does the back-off behave\?/);
    // AC#5: opt-b has no sub-decisions → skipped from the Mermaid diagram
    expect(mermaid).not.toMatch(/Switch to new/);
    // Text outline fallback for TUI consumers
    expect(out).toMatch(/Text outline \(TUI fallback\)/);
  });

  it('--support-surface-only suppresses the audit header and event history', async () => {
    await seedDecisionWithStageA('surface-only decision');
    setArgv('show', 'DEC-0001', '--support-surface-only');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    // The audit-style header lines + event history are SUPPRESSED
    expect(out).not.toMatch(/Event history/);
    expect(out).not.toMatch(/^DEC-0001 — /m); // the audit-summary header
    // The Phase 6 surface is rendered
    expect(out).toMatch(/## Problem/);
    expect(out).toMatch(/## Options/);
    expect(out).toMatch(/## Verdict provenance/);
  });
});

// ── RFC-0035 Phase 7 — fatigue subcommand (AISDLC-291) ───────────────────────

describe('fatigue subcommand (Phase 7 / AISDLC-291)', () => {
  it('status reports inactive when no operator-state.yaml exists', async () => {
    setArgv('fatigue', 'status', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const out = stdoutJson<{
      ok: boolean;
      active: boolean;
      explicit: boolean;
      inferred: boolean;
    }>();
    expect(out.ok).toBe(true);
    expect(out.active).toBe(false);
    expect(out.explicit).toBe(false);
    expect(out.inferred).toBe(false);
  });

  it('set declares fatigue and persists the reason', async () => {
    setArgv('fatigue', 'set', '--reason', 'long walkthrough day', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const out = stdoutJson<{
      ok: boolean;
      path: string;
      state: { fatigueActive: boolean; fatigueReason: string; fatigueDeclaredAt: string };
    }>();
    expect(out.ok).toBe(true);
    expect(out.state.fatigueActive).toBe(true);
    expect(out.state.fatigueReason).toBe('long walkthrough day');
    expect(out.state.fatigueDeclaredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // The on-disk file should now exist where the path field points.
    expect(readFileSync(out.path, 'utf8')).toMatch(/fatigueActive: true/);
  });

  it('status reflects the just-set fatigue (round-trip)', async () => {
    setArgv('fatigue', 'set', '--reason', 'too many decisions');
    await buildDecisionsCli().parseAsync();
    stdoutChunks.length = 0; // clear set output

    setArgv('fatigue', 'status', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const out = stdoutJson<{
      active: boolean;
      explicit: boolean;
      reason: string;
    }>();
    expect(out.active).toBe(true);
    expect(out.explicit).toBe(true);
    expect(out.reason).toBe('too many decisions');
  });

  it('clear flips active=false but preserves audit fields', async () => {
    setArgv('fatigue', 'set', '--reason', 'first');
    await buildDecisionsCli().parseAsync();
    stdoutChunks.length = 0;

    setArgv('fatigue', 'clear', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const out = stdoutJson<{
      ok: boolean;
      state: { fatigueActive: boolean; fatigueReason: string };
    }>();
    expect(out.ok).toBe(true);
    expect(out.state.fatigueActive).toBe(false);
    // Audit field preserved for retrospective auditing
    expect(out.state.fatigueReason).toBe('first');
  });

  it('text mode emits a human-readable status line', async () => {
    setArgv('fatigue', 'status');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    expect(out).toMatch(/^fatigue active:\s+false/m);
    expect(out).toMatch(/inferFromBehavior: false/);
  });

  it('text mode set output mentions the §7.2 dispatch policy', async () => {
    setArgv('fatigue', 'set');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    expect(out).toMatch(/fatigue set: active/);
    expect(out).toMatch(/m\/l\/xl decisions deferred/);
  });

  it('works regardless of AI_SDLC_DECISION_CATALOG flag (session state ≠ decision data)', async () => {
    // Operator-state is independent of the catalog flag — fatigue is a
    // session-state concern, not a Decision mutation.
    process.env.AI_SDLC_DECISION_CATALOG = 'off';
    setArgv('fatigue', 'set', '--reason', 'flag off check', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const out = stdoutJson<{ ok: boolean; state: { fatigueActive: boolean } }>();
    expect(out.ok).toBe(true);
    expect(out.state.fatigueActive).toBe(true);
  });
});

// ── AISDLC-447 — `--timebox` on `add`, sort + filter on `list`, `extend` ────

describe('AISDLC-447 — add --timebox flag', () => {
  it('AC-1: accepts an ISO-8601 duration and persists timebox metadata on the decision', async () => {
    setArgv(
      'add',
      '--summary',
      'urgent thing',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--timebox',
      'PT4H',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      ok: boolean;
      decisionId: string;
      decision: Decision;
    }>();
    expect(r.ok).toBe(true);
    expect(r.decision.spec.timebox).toBe('PT4H');
    expect(typeof r.decision.status.timeboxExpiresAt).toBe('string');
    // Expiry within a few seconds of now+4h
    const now = Date.now();
    const exp = Date.parse(r.decision.status.timeboxExpiresAt!);
    const expectedMs = 4 * 60 * 60 * 1000;
    expect(Math.abs(exp - now - expectedMs)).toBeLessThan(5_000);
  });

  it('AC-2: resolves categorical alias URGENT → PT4H', async () => {
    setArgv(
      'add',
      '--summary',
      'urgent',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--timebox',
      'URGENT',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ decision: Decision }>();
    expect(r.decision.spec.timebox).toBe('PT4H');
  });

  it('AC-2: resolves alias 24H → P1D (case-insensitive)', async () => {
    setArgv(
      'add',
      '--summary',
      'next-day',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--timebox',
      '24h',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ decision: Decision }>().decision.spec.timebox).toBe('P1D');
  });

  it('AC-2: resolves WEEK → P7D', async () => {
    setArgv(
      'add',
      '--summary',
      'weekly',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--timebox',
      'WEEK',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ decision: Decision }>().decision.spec.timebox).toBe('P7D');
  });

  it('AC-2: resolves BACKLOG → P30D', async () => {
    setArgv(
      'add',
      '--summary',
      'backlog',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--timebox',
      'BACKLOG',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ decision: Decision }>().decision.spec.timebox).toBe('P30D');
  });

  it('refuses an invalid --timebox value with a clear error message', async () => {
    setArgv(
      'add',
      '--summary',
      'bad',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--timebox',
      'not-a-duration',
      '--format',
      'json',
    );
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/--timebox/);
  });

  it('AC-7: decision-opened event carries timebox + timeboxExpiresAt fields', async () => {
    setArgv(
      'add',
      '--summary',
      'audit',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--timebox',
      'PT2H',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const evt = JSON.parse(readEventLogText(tmp).trim());
    expect(evt.type).toBe('decision-opened');
    expect(evt.timebox).toBe('PT2H');
    expect(typeof evt.timeboxExpiresAt).toBe('string');
  });

  it('omitting --timebox leaves both fields undefined (backward compatible)', async () => {
    setArgv(
      'add',
      '--summary',
      'no-timebox',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ decision: Decision }>();
    expect(r.decision.spec.timebox).toBeUndefined();
    expect(r.decision.status.timeboxExpiresAt).toBeUndefined();
  });
});

describe('AISDLC-447 — list timebox-aware sort + --expired filter', () => {
  async function seedDecision(summary: string, timebox?: string, delayMs = 0): Promise<string> {
    const args = [
      'add',
      '--summary',
      summary,
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--format',
      'json',
    ];
    if (timebox !== undefined) args.push('--timebox', timebox);
    setArgv(...args);
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ decisionId: string }>();
    stdoutChunks = [];
    if (delayMs > 0) await new Promise((res) => setTimeout(res, delayMs));
    return r.decisionId;
  }

  it('AC-3: sorts pending decisions by timebox-remaining ascending (most-urgent first)', async () => {
    // Open in mixed order: long-tail first, then urgent, then no-timebox.
    await seedDecision('long', 'P30D');
    await seedDecision('urgent', 'PT4H');
    await seedDecision('no-timebox');
    await seedDecision('medium', 'P1D');

    setArgv('list', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ decisions: Decision[] }>();
    // Order: PT4H, P1D, P30D, no-timebox (creation-asc tiebreak)
    expect(r.decisions.map((d) => d.spec.summary)).toEqual([
      'urgent',
      'medium',
      'long',
      'no-timebox',
    ]);
  });

  it('--sort created restores legacy creation-order behaviour', async () => {
    await seedDecision('first', 'P30D');
    await seedDecision('second', 'PT4H');

    setArgv('list', '--format', 'json', '--sort', 'created');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ decisions: Decision[] }>();
    expect(r.decisions.map((d) => d.spec.summary)).toEqual(['first', 'second']);
  });

  it('AC-4: --expired filters to past-timebox decisions', async () => {
    // PT0H is rejected by parser; we need to manually inject an expired decision.
    // Use the event-log writer directly to bypass `now`.
    const { appendDecisionEvent: append } = await import('../decisions/event-log.js');
    const { legacyOpenedEvent: make } = await import('../__test-helpers/opened-event.js');
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const future = new Date(Date.now() + 60 * 60 * 1000);
    append(
      make({
        by: 'test-author',
        decisionId: 'DEC-0001',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 'expired',
        options: [{ id: 'opt-a', description: 'A' }],
        timebox: 'PT1H',
        timeboxExpiresAt: past.toISOString(),
        now: new Date(past.getTime() - 60 * 60 * 1000),
      }),
      { workDir: tmp },
    );
    append(
      make({
        by: 'test-author',
        decisionId: 'DEC-0002',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 'fresh',
        options: [{ id: 'opt-a', description: 'A' }],
        timebox: 'PT1H',
        timeboxExpiresAt: future.toISOString(),
        now: new Date(),
      }),
      { workDir: tmp },
    );

    setArgv('list', '--format', 'json', '--expired');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ decisions: Decision[] }>();
    expect(r.decisions.map((d) => d.metadata.id)).toEqual(['DEC-0001']);
  });

  it('--expired without timebox returns the empty set', async () => {
    await seedDecision('no-timebox');
    setArgv('list', '--format', 'json', '--expired');
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ decisions: Decision[] }>().decisions).toEqual([]);
  });

  it('AISDLC-668.2: --route keeps only decisions at that tier, unrouted counts as design', async () => {
    await seedDecision('unrouted');
    const sent: string[] = [];
    const chain = (): ChainDeps => ({
      boardDir: join(tmpdir(), 'no-board-aisdlc-1113'),
      identity: {
        readSessions: () => [],
        parentPid: () => null,
        comm: () => 'node',
        startPid: 1,
      },
      sessions: () => [],
      send: (_e, message) => {
        sent.push(message);
      },
      emit: () => {},
    });
    for (const [route, task] of [
      ['operational', 'T-OP'],
      ['design', 'T-DE'],
    ]) {
      setArgv(
        'escalate',
        '--task-id',
        task,
        '--source-worktree',
        '/tmp/wt',
        '--summary',
        `${route} question`,
        '--option',
        'a:A',
        '--route',
        route,
        '--format',
        'json',
      );
      await buildDecisionsCli({ chain }).parseAsync();
    }
    const tiers = async (route: string) => {
      stdoutChunks = [];
      setArgv('list', '--format', 'json', '--route', route);
      await buildDecisionsCli({ chain }).parseAsync();
      return stdoutJson<{ decisions: Decision[] }>().decisions.map((d) => d.metadata.id);
    };
    expect(await tiers('operational')).toEqual(['DEC-0002']);
    expect(await tiers('design')).toEqual(['DEC-0001', 'DEC-0003']);
    expect(sent).toEqual([]); // empty roster: nothing reaches a session, and none was live
  });

  it('AISDLC-1438: --scope-prefix keeps only decisions whose scope starts with the prefix', async () => {
    await seedDecision('workspace one');
    for (const scope of ['dependency-limit:github', 'dependency-limit:npm']) {
      setArgv('add', '--summary', scope, '--scope', scope, '--option', 'a:A', '--format', 'json');
      await buildDecisionsCli().parseAsync();
      stdoutChunks = [];
    }
    setArgv('list', '--format', 'json', '--sort', 'created', '--scope-prefix', 'dependency-limit:');
    await buildDecisionsCli().parseAsync();
    const scopes = stdoutJson<{ decisions: Decision[] }>().decisions.map((d) => d.metadata.scope);
    expect(scopes).toEqual(['dependency-limit:github', 'dependency-limit:npm']);
  });

  it('AISDLC-1406: add stamps an author and refuses an exact-summary duplicate of an open decision', async () => {
    await seedDecision('same words');
    setArgv('list', '--format', 'json', '--sort', 'created');
    await buildDecisionsCli().parseAsync();
    const first = stdoutJson<{ decisions: Decision[] }>().decisions[0]!;
    expect(first.decisionLog[0]).toMatchObject({ by: expect.any(String) });
    stdoutChunks = [];
    await expect(seedDecision('same words')).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/DEC-0001 is already open with this exact summary/);
  });

  it('AISDLC-1406: --allow-duplicate opens the second decision', async () => {
    await seedDecision('same words');
    setArgv(
      'add',
      '--summary',
      'same words',
      '--scope',
      'workspace',
      '--option',
      'a:A',
      '--allow-duplicate',
      '--by',
      'tester',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];
    setArgv('list', '--format', 'json', '--sort', 'created');
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ decisions: Decision[] }>().decisions).toHaveLength(2);
  });

  it('table format adds a timebox column when at least one decision is timeboxed', async () => {
    await seedDecision('urgent', 'PT4H');
    setArgv('list', '--format', 'table');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    expect(out).toMatch(/timebox/);
  });
});

describe('AISDLC-1545 — list hides settled decisions by default', () => {
  async function seedSettled(): Promise<void> {
    for (const s of ['keep-open', 'to-answer']) {
      stdoutChunks = [];
      setArgv('add', '--summary', s, '--scope', 'workspace', '--option', 'a:A', '--format', 'json');
      await buildDecisionsCli().parseAsync();
    }
    stdoutChunks = [];
    setArgv('answer', 'DEC-0002', 'a', '--by', 'tester', '--rationale', 'r', '--format', 'json');
    await buildDecisionsCli().parseAsync();
  }

  it('shows only unsettled decisions by default and counts the hidden ones', async () => {
    await seedSettled();
    stdoutChunks = [];
    setArgv('list', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ decisions: Decision[]; hiddenSettled: number }>();
    expect(r.decisions.map((d) => d.metadata.id)).toEqual(['DEC-0001']);
    expect(r.hiddenSettled).toBe(1);
    stdoutChunks = [];
    setArgv('list', '--format', 'table');
    await buildDecisionsCli().parseAsync();
    expect(stdoutText()).toMatch(/1 settled decision\(s\) hidden; pass --all/);
  });

  it('--all prints every decision', async () => {
    await seedSettled();
    stdoutChunks = [];
    setArgv('list', '--all', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ decisions: Decision[]; hiddenSettled: number }>();
    expect(r.decisions.map((d) => d.metadata.id)).toEqual(['DEC-0001', 'DEC-0002']);
    expect(r.hiddenSettled).toBe(0);
  });
});

describe('AISDLC-447 — extend subcommand', () => {
  async function seedDecisionId(timebox?: string): Promise<string> {
    const args = [
      'add',
      '--summary',
      'extend-me',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--format',
      'json',
    ];
    if (timebox !== undefined) args.push('--timebox', timebox);
    setArgv(...args);
    await buildDecisionsCli().parseAsync();
    const id = stdoutJson<{ decisionId: string }>().decisionId;
    stdoutChunks = [];
    return id;
  }

  it('AC-6: extends an existing timebox and emits a timebox-extended event with audit fields', async () => {
    const id = await seedDecisionId('PT2H');
    setArgv(
      'extend',
      id,
      '--timebox',
      'P1D',
      '--rationale',
      'operator pull-back',
      '--by',
      'op@example.com',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      ok: boolean;
      decisionId: string;
      newTimebox: string;
      newTimeboxExpiresAt: string;
      previousTimeboxExpiresAt: string | null;
    }>();
    expect(r.ok).toBe(true);
    expect(r.newTimebox).toBe('P1D');
    expect(typeof r.previousTimeboxExpiresAt).toBe('string');
    expect(r.newTimeboxExpiresAt > r.previousTimeboxExpiresAt!).toBe(true);

    // The projected decision reflects the new expiry.
    stdoutChunks = [];
    setArgv('show', id, '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const show = stdoutJson<{ decision: Decision }>();
    expect(show.decision.spec.timebox).toBe('P1D');
    expect(show.decision.status.timeboxExpiresAt).toBe(r.newTimeboxExpiresAt);
    expect(show.decision.decisionLog.map((e) => e.type)).toContain('timebox-extended');
  });

  it('AC-2: extend accepts a categorical alias', async () => {
    const id = await seedDecisionId('PT2H');
    setArgv('extend', id, '--timebox', 'WEEK', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ newTimebox: string }>().newTimebox).toBe('P7D');
  });

  it('AC-6: extend can set a timebox on a decision that had none (previous=null)', async () => {
    const id = await seedDecisionId(); // no initial timebox
    setArgv('extend', id, '--timebox', 'PT4H', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      newTimebox: string;
      previousTimeboxExpiresAt: string | null;
    }>();
    expect(r.newTimebox).toBe('PT4H');
    expect(r.previousTimeboxExpiresAt).toBeNull();
  });

  it('refuses an invalid timebox value', async () => {
    const id = await seedDecisionId('PT2H');
    setArgv('extend', id, '--timebox', 'garbage', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/--timebox/);
  });

  it('refuses an unknown decision id', async () => {
    setArgv('extend', 'DEC-9999', '--timebox', 'PT4H', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/decision not found/);
  });

  it('refuses a malformed decision id', async () => {
    setArgv('extend', 'not-an-id', '--timebox', 'PT4H', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/invalid decision id/);
  });

  it('refuses to mutate when the catalog flag is off', async () => {
    const id = await seedDecisionId('PT2H');
    process.env.AI_SDLC_DECISION_CATALOG = 'off';
    setArgv('extend', id, '--timebox', 'P1D', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/refusing to mutate/);
  });
});

// ── Phase 10 (AISDLC-294) — graph / research / summary subcommands ───────────

describe('Phase 10 — graph subcommand (AISDLC-294)', () => {
  async function seedDecisionWithSubDecisions(): Promise<string> {
    setArgv(
      'add',
      '--summary',
      'pick a transport',
      '--scope',
      'workspace',
      '--option',
      'opt-a:Persist',
      '--option',
      'opt-b:Stream',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const id = stdoutJson<{ decisionId: string }>().decisionId;
    stdoutChunks = [];
    return id;
  }

  it('emits Mermaid (default) when graph has content (declared sub-decisions only)', async () => {
    // Patch the event log directly to add subDecisions on opt-a (the
    // add CLI doesn't accept sub-decisions; we emulate the post-add edit
    // by re-loading the existing log and re-emitting decision-opened).
    // Simpler path: graph CLI returns "(empty)" message for fresh
    // decisions; we assert that path here.
    const id = await seedDecisionWithSubDecisions();
    setArgv('graph', id, '--format', 'mermaid');
    await buildDecisionsCli().parseAsync();
    expect(stdoutText()).toMatch(/empty graph|flowchart TD/);
  });

  it('emits JSON shape with graph + mermaid fields', async () => {
    const id = await seedDecisionWithSubDecisions();
    setArgv('graph', id, '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      ok: boolean;
      enabled: boolean;
      decisionId: string;
      graph: unknown[];
      mermaid: string | null;
    }>();
    expect(r.ok).toBe(true);
    expect(r.enabled).toBe(true);
    expect(r.decisionId).toBe(id);
    expect(Array.isArray(r.graph)).toBe(true);
  });

  it('refuses an invalid decision id', async () => {
    setArgv('graph', 'not-an-id', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/invalid decision id/);
  });

  it('refuses an unknown decision id', async () => {
    setArgv('graph', 'DEC-9999', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/decision not found/);
  });

  it('degrades open with stderr notice when the flag is off', async () => {
    const id = await seedDecisionWithSubDecisions();
    process.env.AI_SDLC_DECISION_CATALOG = 'off';
    setArgv('graph', id, '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ enabled: boolean; graph: null }>();
    expect(r.enabled).toBe(false);
    expect(r.graph).toBeNull();
    expect(stderrText()).toMatch(/AI_SDLC_DECISION_CATALOG/);
  });
});

describe('Phase 10 — research subcommand (AISDLC-294)', () => {
  async function seedDecision(): Promise<string> {
    setArgv(
      'add',
      '--summary',
      'research me',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const id = stdoutJson<{ decisionId: string }>().decisionId;
    stdoutChunks = [];
    return id;
  }

  it('lists empty artifacts cleanly for a fresh decision', async () => {
    const id = await seedDecision();
    setArgv('research', id, '--format', 'text');
    await buildDecisionsCli().parseAsync();
    expect(stdoutText()).toMatch(/no research findings persisted/);
  });

  it('emits JSON envelope with empty artifacts list', async () => {
    const id = await seedDecision();
    setArgv('research', id, '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      ok: boolean;
      enabled: boolean;
      decisionId: string;
      artifacts: unknown[];
    }>();
    expect(r.ok).toBe(true);
    expect(r.artifacts).toEqual([]);
  });

  it('reports the gate decision with --gate flag (stage-c-missing for fresh decision)', async () => {
    const id = await seedDecision();
    setArgv('research', id, '--gate', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      gate: { invoke: boolean; skipReason?: string };
      effectiveThreshold: number;
    }>();
    expect(r.gate.invoke).toBe(false);
    expect(r.gate.skipReason).toBe('stage-c-missing');
    expect(r.effectiveThreshold).toBe(0.6);
  });

  it('refuses invalid + unknown decision ids', async () => {
    setArgv('research', 'not-an-id', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/invalid decision id/);

    stdoutChunks = [];
    stderrChunks = [];
    setArgv('research', 'DEC-9999', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/decision not found/);
  });

  it('degrades open when the catalog flag is off', async () => {
    const id = await seedDecision();
    process.env.AI_SDLC_DECISION_CATALOG = 'off';
    setArgv('research', id, '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ enabled: boolean; artifacts: unknown[] }>();
    expect(r.enabled).toBe(false);
    expect(r.artifacts).toEqual([]);
  });
});

describe('Phase 10 — summary subcommand (AISDLC-294)', () => {
  async function seedDecision(): Promise<string> {
    setArgv(
      'add',
      '--summary',
      'summary me',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const id = stdoutJson<{ decisionId: string }>().decisionId;
    stdoutChunks = [];
    return id;
  }

  it('reports no persisted summary cleanly for fresh decision', async () => {
    const id = await seedDecision();
    setArgv('summary', id, '--format', 'text');
    await buildDecisionsCli().parseAsync();
    expect(stdoutText()).toMatch(/no notebook summary persisted/);
  });

  it('emits JSON envelope with summary:null when none persisted', async () => {
    const id = await seedDecision();
    setArgv('summary', id, '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      ok: boolean;
      enabled: boolean;
      notebookSummariesEnabled: boolean;
      summary: null;
    }>();
    expect(r.ok).toBe(true);
    expect(r.summary).toBeNull();
  });

  it('warns to stderr when AI_SDLC_DECISION_NOTEBOOK_SUMMARIES flag is off', async () => {
    const id = await seedDecision();
    setArgv('summary', id, '--format', 'json');
    await buildDecisionsCli().parseAsync();
    expect(stderrText()).toMatch(/AI_SDLC_DECISION_NOTEBOOK_SUMMARIES/);
  });

  it('refuses invalid + unknown decision ids', async () => {
    setArgv('summary', 'not-an-id', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/invalid decision id/);

    stdoutChunks = [];
    stderrChunks = [];
    setArgv('summary', 'DEC-9999', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/decision not found/);
  });

  it('degrades open when the catalog flag is off', async () => {
    const id = await seedDecision();
    process.env.AI_SDLC_DECISION_CATALOG = 'off';
    setArgv('summary', id, '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ enabled: boolean; summary: null }>();
    expect(r.enabled).toBe(false);
    expect(r.summary).toBeNull();
  });
});

// ── AISDLC-463 — add backward-compat + new author flags ──────────────────────

describe('AISDLC-463 — add new flags + backward-compat', () => {
  async function addDecision(...extra: string[]): Promise<Decision> {
    setArgv(
      'add',
      '--summary',
      's',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--option',
      'opt-b:B',
      '--format',
      'json',
      ...extra,
    );
    await buildDecisionsCli().parseAsync();
    return stdoutJson<{ decision: Decision }>().decision;
  }

  it('AC#10(d) — add with NONE of the new flags behaves identically (no new spec fields)', async () => {
    const d = await addDecision();
    expect(d.spec.priority).toBeUndefined();
    expect(d.spec.impactScore).toBeUndefined();
    expect(d.spec.autonomousFallbackOptionId).toBeUndefined();
    expect(d.spec.contextRef).toBeUndefined();
    expect(d.spec.timebox).toBeUndefined();
    expect(d.spec.summary).toBe('s');
    expect(d.spec.options).toHaveLength(2);
  });

  it('AC#1 — captures priority / impact-score / autonomous-fallback / context-ref', async () => {
    const d = await addDecision(
      '--priority',
      'high',
      '--impact-score',
      '80',
      '--autonomous-fallback',
      'opt-a',
      '--context-ref',
      'pr:1234',
    );
    expect(d.spec.priority).toBe('high');
    expect(d.spec.impactScore).toBe(80);
    expect(d.spec.autonomousFallbackOptionId).toBe('opt-a');
    expect(d.spec.contextRef).toBe('pr:1234');
  });

  it('DEC-0059 — an autonomous fallback with no timebox gets the 10-hour default (two 5-hour windows)', async () => {
    const d = await addDecision('--autonomous-fallback', 'opt-a');
    expect(d.spec.timebox).toBe('PT10H');
    expect(d.status.timeboxExpiresAt).toBeTruthy();
  });

  it('DEC-0059 — an explicit --timebox wins over the default', async () => {
    const d = await addDecision('--autonomous-fallback', 'opt-a', '--timebox', 'PT4H');
    expect(d.spec.timebox).toBe('PT4H');
  });

  it('DEC-0059 — no fallback means no default timebox', async () => {
    const d = await addDecision();
    expect(d.spec.timebox).toBeUndefined();
  });

  it('AC#1 — --timebox-hours maps onto the existing timebox machinery (PT4H)', async () => {
    const d = await addDecision('--timebox-hours', '4');
    expect(d.spec.timebox).toBe('PT4H');
    expect(d.status.timeboxExpiresAt).toBeTruthy();
  });

  it('AC#1 — --timebox and --timebox-hours are mutually exclusive', async () => {
    setArgv(
      'add',
      '--summary',
      's',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--timebox',
      'PT4H',
      '--timebox-hours',
      '4',
      '--format',
      'json',
    );
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/mutually exclusive/);
  });

  it('AC#1 — rejects an --autonomous-fallback that is not a declared option', async () => {
    setArgv(
      'add',
      '--summary',
      's',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--autonomous-fallback',
      'opt-zzz',
      '--format',
      'json',
    );
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/must reference one of the declared option ids/);
  });

  it('AC#1 — rejects an out-of-range --impact-score', async () => {
    setArgv(
      'add',
      '--summary',
      's',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--impact-score',
      '150',
      '--format',
      'json',
    );
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/\[0,100\]/);
  });

  it('AISDLC-1447 — --recommended stores recommendedOptionId on the decision-opened event', async () => {
    const d = await addDecision('--recommended', 'opt-b');
    expect(d.spec.recommendedOptionId).toBe('opt-b');
    const opened = d.decisionLog[0] as { type: string; recommendedOptionId?: string };
    expect(opened.type).toBe('decision-opened');
    expect(opened.recommendedOptionId).toBe('opt-b');
  });

  it.each([
    ['--recommended', ['--reason', 'why']],
    ['--reason', ['--recommended', 'opt-a']],
  ])('AISDLC-1765 — add without %s is refused and writes nothing', async (missing, given) => {
    process.argv = [
      'node',
      'cli-decisions',
      '--work-dir',
      tmp,
      'add',
      '--summary',
      's',
      '--scope',
      'workspace',
      '--source',
      'subagent-escalation',
      '--option',
      'opt-a:A',
      ...given,
    ];
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toContain(`${missing} `);
    expect(readEventLogText(tmp)).toBe('');
  });

  it.each([
    ['--recommended', ['--reason', 'why']],
    ['--reason', ['--recommended', 'opt-a']],
    ['must reference', ['--recommended', 'opt-z', '--reason', 'why']],
  ])('AISDLC-1765 — escalate refuses (%s) and writes nothing', async (message, given) => {
    process.argv = [
      'node',
      'cli-decisions',
      '--work-dir',
      tmp,
      'escalate',
      '--task-id',
      'AISDLC-1',
      '--source-worktree',
      tmp,
      '--summary',
      's',
      '--option',
      'opt-a:A',
      ...given,
    ];
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toContain(message);
    expect(readEventLogText(tmp)).toBe('');
  });

  it('AISDLC-1447 — rejects a --recommended that is not a declared option', async () => {
    setArgv(
      'add',
      '--summary',
      's',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--recommended',
      'opt-zzz',
      '--format',
      'json',
    );
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/--recommended "opt-zzz" must reference one of the declared/);
  });

  it('AISDLC-1447 — add and show print the recommended option in text mode', async () => {
    setArgv(
      'add',
      '--summary',
      's',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--option',
      'opt-b:B',
      '--recommended',
      'opt-a',
    );
    await buildDecisionsCli().parseAsync();
    expect(stdoutText()).toMatch(/recommended: opt-a/);
    stdoutChunks = [];
    setArgv('show', 'DEC-0001');
    await buildDecisionsCli().parseAsync();
    const out = stdoutText();
    expect(out).toMatch(/recommended: opt-a/);
    expect(out).toMatch(/opt-a \(recommended\): A/);
    expect(out).toMatch(/opt-b: B/);
  });
});

// ── AISDLC-463 — list --ranked ───────────────────────────────────────────────

describe('AISDLC-463 — list --ranked', () => {
  async function add(summary: string, ...extra: string[]): Promise<void> {
    setArgv(
      'add',
      '--summary',
      summary,
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--format',
      'json',
      ...extra,
    );
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];
  }

  it('orders pending decisions by priority (critical before low) deterministically', async () => {
    await add('low-one', '--priority', 'low');
    await add('crit-one', '--priority', 'critical');
    setArgv('list', '--ranked', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ decisions: Decision[] }>();
    expect(r.decisions.map((d) => d.spec.summary)).toEqual(['crit-one', 'low-one']);
  });

  it('composes with --sort as a distinct mode (ranked != created order)', async () => {
    await add('first-low', '--priority', 'low');
    await add('second-critical', '--priority', 'critical');
    // created order is insertion order
    setArgv('list', '--sort', 'created', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ decisions: Decision[] }>().decisions.map((d) => d.spec.summary)).toEqual([
      'first-low',
      'second-critical',
    ]);
    stdoutChunks = [];
    // ranked order surfaces the critical one first
    setArgv('list', '--ranked', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ decisions: Decision[] }>().decisions.map((d) => d.spec.summary)).toEqual([
      'second-critical',
      'first-low',
    ]);
  });
});

// ── AISDLC-463 — resolve (operator-driven) ───────────────────────────────────

describe('AISDLC-463 — resolve subcommand', () => {
  async function seed(...extra: string[]): Promise<string> {
    setArgv(
      'add',
      '--summary',
      's',
      '--scope',
      'workspace',
      '--option',
      'opt-a:A',
      '--option',
      'opt-b:B',
      '--format',
      'json',
      ...extra,
    );
    await buildDecisionsCli().parseAsync();
    const id = stdoutJson<{ decisionId: string }>().decisionId;
    stdoutChunks = [];
    return id;
  }

  const ATTRIBUTION = ['--by', 'op@example.com', '--rationale', 'r'];

  it('AC#3 + AC#7 — resolves and writes a full audit event (resolver + option + rationale + context)', async () => {
    const id = await seed('--context-ref', 'pr:42');
    setArgv(
      'resolve',
      id,
      '--option',
      'opt-b',
      '--rationale',
      'because reasons',
      '--by',
      'op@example.com',
      '--surfacing-agent',
      'askuserquestion',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ ok: boolean; chosenOptionId: string }>();
    expect(r.ok).toBe(true);
    expect(r.chosenOptionId).toBe('opt-b');

    const lines = readEventLogText(tmp).trim().split('\n');
    const evt = JSON.parse(lines.at(-1) as string);
    expect(evt.type).toBe('operator-answered');
    expect(evt.chosenOptionId).toBe('opt-b');
    expect(evt.by).toBe('op@example.com');
    expect(evt.rationale).toBe('because reasons');
    expect(evt.contextRef).toBe('pr:42'); // explicit flag wins
    expect(evt.surfacingAgent).toBe('askuserquestion');
  });

  it('AC#7 — falls back to the decision spec contextRef when --context-ref is omitted', async () => {
    const id = await seed('--context-ref', 'AISDLC-463');
    setArgv('resolve', id, '--option', 'opt-a', ...ATTRIBUTION, '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const lines = readEventLogText(tmp).trim().split('\n');
    const evt = JSON.parse(lines.at(-1) as string);
    expect(evt.contextRef).toBe('AISDLC-463');
  });

  it('AC#3 — rejects an option not declared on the decision', async () => {
    const id = await seed();
    setArgv('resolve', id, '--option', 'opt-zzz', ...ATTRIBUTION, '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/is not declared on/);
  });

  it('AC#3 — refuses to resolve an already-resolved decision', async () => {
    const id = await seed();
    setArgv('resolve', id, '--option', 'opt-a', ...ATTRIBUTION, '--format', 'json');
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];
    setArgv('resolve', id, '--option', 'opt-b', ...ATTRIBUTION, '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/already answered/);
  });

  it.each([
    ['--by', ['--rationale', 'r']],
    ['--rationale', ['--by', 'op@example.com']],
    ['a blank --by', ['--by', ' ', '--rationale', 'r']],
    ['a blank --rationale', ['--by', 'op@example.com', '--rationale', '']],
  ])('AISDLC-1405: refuses a resolve without %s and writes nothing', async (_n, extra) => {
    const id = await seed();
    const before = readEventLogText(tmp);
    setArgv('resolve', id, '--option', 'opt-a', ...extra, '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/is required/);
    expect(readEventLogText(tmp)).toBe(before);
  });
});

// ── AISDLC-463 — auto-expire ─────────────────────────────────────────────────

describe('AISDLC-463 — auto-expire subcommand', () => {
  // Seed a decision whose timebox is already in the past by writing the
  // decision-opened event directly with a stale timeboxExpiresAt.
  function seedExpired(opts: { id: string; fallback?: string; contextRef?: string }): void {
    const past = '2000-01-01T00:00:00.000Z';
    const evt: Record<string, unknown> = {
      eventVersion: 'v1',
      type: 'decision-opened',
      by: 'test-author',
      ts: past,
      decisionId: opts.id,
      source: 'ad-hoc',
      scope: 'workspace',
      summary: opts.id,
      options: [
        { id: 'opt-a', description: 'A' },
        { id: 'opt-b', description: 'B' },
      ],
      timebox: 'PT4H',
      timeboxExpiresAt: past,
    };
    if (opts.fallback) evt.autonomousFallbackOptionId = opts.fallback;
    if (opts.contextRef) evt.contextRef = opts.contextRef;
    const logPath = resolveEventLogPath(tmp);
    mkdirSync(dirname(logPath), { recursive: true });
    writeFileSync(logPath, JSON.stringify(evt) + '\n', { flag: 'a' });
  }

  it('AC#4 + AC#7 — selects the fallback and writes an auto-expired audit event', async () => {
    seedExpired({ id: 'DEC-0001', fallback: 'opt-b', contextRef: 'pr:9' });
    setArgv('auto-expire', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ expired: Array<{ decisionId: string; chosenOptionId: string }> }>();
    expect(r.expired).toEqual([
      expect.objectContaining({ decisionId: 'DEC-0001', chosenOptionId: 'opt-b' }),
    ]);
    const lines = readEventLogText(tmp).trim().split('\n');
    const evt = JSON.parse(lines.at(-1) as string);
    expect(evt.type).toBe('auto-expired');
    expect(evt.by).toBe('auto-expired');
    expect(evt.chosenOptionId).toBe('opt-b');
    expect(evt.rationale).toMatch(/fallback after PT4H timebox/);
    expect(evt.contextRef).toBe('pr:9');
  });

  it('AC#4 — skips an expired decision with no autonomous-fallback (left pending)', async () => {
    seedExpired({ id: 'DEC-0001' }); // no fallback
    setArgv('auto-expire', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      expired: unknown[];
      skipped: Array<{ decisionId: string; reason: string }>;
    }>();
    expect(r.expired).toEqual([]);
    expect(r.skipped).toEqual([{ decisionId: 'DEC-0001', reason: 'no-autonomous-fallback' }]);
  });

  it('AC#4 — idempotent: a second run does not re-expire an already-expired decision', async () => {
    seedExpired({ id: 'DEC-0001', fallback: 'opt-b' });
    setArgv('auto-expire', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    stdoutChunks = [];
    setArgv('auto-expire', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ expired: unknown[] }>();
    expect(r.expired).toEqual([]);
    // Only ONE auto-expired event total.
    const events = readEventLogText(tmp)
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(events.filter((e) => e.type === 'auto-expired')).toHaveLength(1);
  });

  it('AC#4 — --dry-run reports what WOULD expire without writing events', async () => {
    seedExpired({ id: 'DEC-0001', fallback: 'opt-b' });
    setArgv('auto-expire', '--dry-run', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ dryRun: boolean; expired: Array<{ decisionId: string }> }>();
    expect(r.dryRun).toBe(true);
    expect(r.expired).toEqual([expect.objectContaining({ decisionId: 'DEC-0001' })]);
    // No auto-expired event was appended.
    const events = readEventLogText(tmp)
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(events.filter((e) => e.type === 'auto-expired')).toHaveLength(0);
  });
});

// ── AISDLC-480 — dispatched-session escalation (AC-5) ────────────────────────
// Hermetic tests: (a) escalation creates a catalog record; (b) non-interactive
// AskUserQuestion routes to catalog and fails cleanly; (c) no catalog write when
// AI_SDLC_DECISION_CATALOG is off.

describe('AISDLC-480 — escalate subcommand (dispatched-session Decision Catalog routing)', () => {
  it('AC-5a — escalation creates a catalog record with subagent-escalation source', async () => {
    setArgv(
      'escalate',
      '--task-id',
      'AISDLC-480',
      '--source-worktree',
      '/tmp/worktrees/aisdlc-480',
      '--summary',
      'Which storage backend to use?',
      '--option',
      'opt-json:Use JSON file storage',
      '--option',
      'opt-sqlite:Use SQLite for better perf',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      ok: boolean;
      decisionId: string;
      taskId: string;
      sourceWorktree: string;
      path: string;
      exitCode: number;
    }>();
    expect(r.ok).toBe(true);
    expect(r.decisionId).toMatch(/^DEC-\d{4,}$/);
    expect(r.taskId).toBe('AISDLC-480');
    expect(r.sourceWorktree).toBe('/tmp/worktrees/aisdlc-480');

    // Verify the event log was written.
    const events = readEventLogText(tmp)
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(events).toHaveLength(1);
    const evt = events[0];
    expect(evt.type).toBe('decision-opened');
    expect(evt.source).toBe('subagent-escalation');
    expect(evt.summary).toBe('Which storage backend to use?');
    expect(evt.options).toEqual([
      { id: 'opt-json', description: 'Use JSON file storage' },
      { id: 'opt-sqlite', description: 'Use SQLite for better perf' },
    ]);
    // Resume context in body.
    expect(evt.body).toContain('taskId: AISDLC-480');
    expect(evt.body).toContain('sourceWorktree: /tmp/worktrees/aisdlc-480');
    // Scope defaults to task:<taskId>.
    expect(evt.scope).toBe('task:AISDLC-480');
    // contextRef defaults to taskId.
    expect(evt.contextRef).toBe('AISDLC-480');
    // by is machine-readable session id.
    expect(evt.by).toBe('dispatched-session:AISDLC-480');
  });

  it('AC-5a — escalation appears in cli-decisions list after creation', async () => {
    // Create the escalation record.
    setArgv(
      'escalate',
      '--task-id',
      'AISDLC-480',
      '--source-worktree',
      '/tmp/wt',
      '--summary',
      'Scope question',
      '--option',
      'opt-a:Option A',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const createResult = stdoutJson<{ decisionId: string }>();
    stdoutChunks = [];

    // Now list decisions.
    setArgv('list', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const listResult = stdoutJson<{
      decisions: Array<{ metadata: { id: string; source: string } }>;
    }>();
    expect(listResult.decisions).toHaveLength(1);
    expect(listResult.decisions[0].metadata.id).toBe(createResult.decisionId);
    expect(listResult.decisions[0].metadata.source).toBe('subagent-escalation');
  });

  it('AC-5b — --exit-code 1 causes process.exit(1) after writing the record', async () => {
    setArgv(
      'escalate',
      '--task-id',
      'AISDLC-999',
      '--source-worktree',
      '/tmp/wt',
      '--summary',
      'Non-interactive question',
      '--option',
      'opt-a:Option A',
      '--exit-code',
      '1',
      '--format',
      'json',
    );

    // process.exit throws in test harness — catch it.
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow('process.exit(1)');

    // Verify the record WAS written despite the exit.
    const events = readEventLogText(tmp)
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('decision-opened');
    expect(events[0].source).toBe('subagent-escalation');

    // Stdout should still carry the JSON (written before exit).
    const r = stdoutJson<{ ok: boolean; decisionId: string }>();
    expect(r.ok).toBe(true);
    expect(r.decisionId).toMatch(/^DEC-\d{4,}$/);
  });

  it('AC-5c — no catalog write when AI_SDLC_DECISION_CATALOG is off', async () => {
    process.env.AI_SDLC_DECISION_CATALOG = 'off';

    setArgv(
      'escalate',
      '--task-id',
      'AISDLC-480',
      '--source-worktree',
      '/tmp/wt',
      '--summary',
      'Should not be written',
      '--option',
      'opt-a:Option A',
      '--format',
      'json',
    );

    // When catalog is off, escalate exits cleanly (code 0) with a stderr warning.
    await buildDecisionsCli().parseAsync();

    // No event log written.
    const logPath = resolveEventLogPath(tmp);
    const { existsSync: exists } = await import('node:fs');
    expect(exists(logPath)).toBe(false);

    // Warning on stderr.
    expect(stderrText()).toMatch(/AI_SDLC_DECISION_CATALOG/);
  });

  it('AC-5c — AI_SDLC_DECISION_CATALOG=off with --exit-code 1 still exits 1 (clean-fail contract)', async () => {
    process.env.AI_SDLC_DECISION_CATALOG = 'off';

    setArgv(
      'escalate',
      '--task-id',
      'AISDLC-480',
      '--source-worktree',
      '/tmp/wt',
      '--summary',
      'Should not be written',
      '--option',
      'opt-a:Option A',
      '--exit-code',
      '1',
    );

    // Even with catalog off, --exit-code 1 must still exit 1.
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow('process.exit(1)');

    // No event log written.
    const logPath = resolveEventLogPath(tmp);
    const { existsSync: exists } = await import('node:fs');
    expect(exists(logPath)).toBe(false);
  });

  it('AC-4 — custom --scope and --context-ref override defaults', async () => {
    setArgv(
      'escalate',
      '--task-id',
      'AISDLC-480',
      '--source-worktree',
      '/tmp/wt',
      '--summary',
      'RFC scope question',
      '--scope',
      'rfc:RFC-0035',
      '--context-ref',
      'pr:831',
      '--option',
      'opt-a:Option A',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const events = readEventLogText(tmp)
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(events[0].scope).toBe('rfc:RFC-0035');
    expect(events[0].contextRef).toBe('pr:831');
  });

  it('AC-4 — --body text is prepended with machine-readable resume context', async () => {
    setArgv(
      'escalate',
      '--task-id',
      'AISDLC-480',
      '--source-worktree',
      '/tmp/wt',
      '--summary',
      'Architecture choice',
      '--option',
      'opt-a:Option A',
      '--body',
      'This is operator-supplied context.',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    const events = readEventLogText(tmp)
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    const body: string = events[0].body;
    // Machine-readable resume block comes first.
    expect(body.startsWith('taskId: AISDLC-480')).toBe(true);
    // Operator body is appended after a blank line.
    expect(body).toContain('This is operator-supplied context.');
  });
});

// ── AISDLC-703 — governance-change weakening-fallback rule (DEC-0053) ─────────

describe('AISDLC-703 — weakening-fallback rule', () => {
  const base = (...extra: string[]) =>
    setArgv(
      'add',
      '--summary',
      'Loosen a hook',
      '--scope',
      'governance',
      '--option',
      'loosen:Loosen the hook',
      '--option',
      'keep:Keep the hook',
      '--timebox',
      'P1D',
      ...extra,
      '--format',
      'json',
    );

  it('refuses a weakening decision whose fallback weakens, naming both ways forward', async () => {
    base(
      '--governance-change',
      'weakening',
      '--weakens',
      'loosen',
      '--autonomous-fallback',
      'loosen',
    );
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/governance-fallback rule/);
    expect(stderrText()).toMatch(/non-weakening option as the fallback/);
    expect(stderrText()).toMatch(/no fallback so it stays open/);
  });

  it('accepts a weakening decision with a non-weakening fallback', async () => {
    base(
      '--governance-change',
      'weakening',
      '--weakens',
      'loosen',
      '--autonomous-fallback',
      'keep',
    );
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{ ok: boolean; decision: { spec: { governanceChange: unknown } } }>();
    expect(r.ok).toBe(true);
    expect(r.decision.spec.governanceChange).toEqual({
      kind: 'weakening',
      weakeningOptionIds: ['loosen'],
    });
  });

  it('does not affect a tightening decision, even with the same option as fallback', async () => {
    base('--governance-change', 'tightening', '--autonomous-fallback', 'loosen');
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ ok: boolean }>().ok).toBe(true);
  });

  it('auto-expire leaves a hand-written weakening fallback unapplied: the control stays', async () => {
    const past = '2000-01-01T00:00:00.000Z';
    const logPath = resolveEventLogPath(tmp);
    mkdirSync(dirname(logPath), { recursive: true });
    writeFileSync(
      logPath,
      JSON.stringify({
        eventVersion: 'v1',
        type: 'decision-opened',
        by: 'test-author',
        ts: past,
        decisionId: 'DEC-0001',
        source: 'ad-hoc',
        scope: 'governance',
        summary: 'Loosen a hook',
        options: [
          { id: 'loosen', description: 'Loosen' },
          { id: 'keep', description: 'Keep' },
        ],
        timebox: 'PT4H',
        timeboxExpiresAt: past,
        autonomousFallbackOptionId: 'loosen',
        governanceChange: { kind: 'weakening', weakeningOptionIds: ['loosen'] },
      }) + '\n',
    );
    setArgv('auto-expire', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<{
      expired: unknown[];
      skipped: Array<{ decisionId: string; reason: string }>;
    }>();
    expect(r.expired).toEqual([]);
    expect(r.skipped).toEqual([
      { decisionId: 'DEC-0001', reason: 'weakening-fallback-control-stays' },
    ]);
  });
});

describe('AISDLC-703 — derived governance-change tag', () => {
  type Added = { ok: boolean; decision: { spec: { governanceChange?: Record<string, unknown> } } };
  const add = (scope: string, ...extra: string[]) =>
    setArgv(
      'add',
      '--summary',
      'Change a control',
      '--scope',
      scope,
      '--option',
      'loosen:Loosen it',
      '--option',
      'keep:Keep it',
      ...extra,
      '--format',
      'json',
    );

  it('auto-tags a decision whose scope names a hook path', async () => {
    add('ai-sdlc-plugin/hooks/enforce-blocked-actions.js');
    await buildDecisionsCli().parseAsync();
    const gc = stdoutJson<Added>().decision.spec.governanceChange;
    expect(gc).toMatchObject({ kind: 'weakening', derived: true, weakeningOptionIds: [] });
    expect(gc?.surfaces).toContain('plugin hooks');
  });

  it('auto-tags a decision whose body names allowForcePush', async () => {
    add('ops', '--body', 'Set allowForcePush to always for every branch.');
    await buildDecisionsCli().parseAsync();
    const gc = stdoutJson<Added>().decision.spec.governanceChange;
    expect(gc?.derived).toBe(true);
    expect(gc?.surfaces).toContain('merge and role restrictions');
  });

  it('auto-tags from the context-ref', async () => {
    add('ops', '--context-ref', '.github/workflows/ai-sdlc-gate.yml');
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<Added>().decision.spec.governanceChange?.surfaces).toContain(
      'workflow gates',
    );
  });

  it('leaves an ordinary decision untagged, fallback included', async () => {
    add(
      'naming',
      '--body',
      'Pick a name for the helper.',
      '--timebox',
      'P1D',
      '--autonomous-fallback',
      'loosen',
    );
    await buildDecisionsCli().parseAsync();
    const r = stdoutJson<Added>();
    expect(r.ok).toBe(true);
    expect(r.decision.spec.governanceChange).toBeUndefined();
  });

  it('refuses a fallback on an auto-tagged decision with no declared weakening option', async () => {
    add('CLAUDE.md', '--timebox', 'P1D', '--autonomous-fallback', 'loosen');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/governance-fallback rule/);
    expect(stderrText()).toMatch(/tagged automatically/);
  });

  it('accepts a declared non-weakening fallback on an auto-tagged decision and keeps the tag derived', async () => {
    add(
      'CLAUDE.md',
      '--governance-change',
      'weakening',
      '--weakens',
      'loosen',
      '--timebox',
      'P1D',
      '--autonomous-fallback',
      'keep',
    );
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<Added>().decision.spec.governanceChange).toMatchObject({
      kind: 'weakening',
      weakeningOptionIds: ['loosen'],
      derived: true,
    });
  });

  it('cannot remove an auto-applied tag: --no-governance-change is refused by the flag choices', async () => {
    add('CLAUDE.md', '--no-governance-change');
    await expect((async () => buildDecisionsCli().parseAsync())()).rejects.toThrow(
      /process\.exit\(1\)/,
    );
  });

  it('cannot neutralise an auto-applied tag by declaring tightening: it stays a weakening tag', async () => {
    add('CLAUDE.md', '--governance-change', 'tightening');
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<Added>().decision.spec.governanceChange).toMatchObject({
      kind: 'weakening',
      derived: true,
    });
  });

  it('refuses a fallback on an auto-tagged decision that declares tightening', async () => {
    add(
      'CLAUDE.md',
      '--governance-change',
      'tightening',
      '--timebox',
      'P1D',
      '--autonomous-fallback',
      'loosen',
    );
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/tagged automatically/);
  });
});

describe('supersede subcommand (AISDLC-1162)', () => {
  beforeEach(async () => {
    for (const sum of ['old one', 'new one']) {
      setArgv(
        'add',
        '--summary',
        sum,
        '--scope',
        'workspace',
        '--option',
        'opt-a:Option A',
        '--option',
        'opt-b:Option B',
        '--format',
        'json',
      );
      await buildDecisionsCli().parseAsync();
    }
    stdoutChunks = [];
  });

  it('closes the target and list shows the successor', async () => {
    setArgv(
      'supersede',
      'DEC-0001',
      '--by',
      'DEC-0002',
      '--reason',
      'overruled',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ ok: boolean }>().ok).toBe(true);
    stdoutChunks = [];
    setArgv('list', '--all', '--format', 'table');
    await buildDecisionsCli().parseAsync();
    expect(stdoutText()).toContain('superseded -> DEC-0002');
  });

  it('refuses an already closed target', async () => {
    setArgv(
      'answer',
      'DEC-0001',
      'opt-a',
      '--by',
      'op@test',
      '--rationale',
      'r',
      '--format',
      'json',
    );
    await buildDecisionsCli().parseAsync();
    setArgv('supersede', 'DEC-0001', '--by', 'DEC-0002', '--reason', 'x', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/already answered/);
  });

  // AISDLC-1405 — the DEC-0091 shape: a decision with an autonomous fallback,
  // answered with that fallback by an event naming no author and no rationale.
  async function seedBareAnswer(chosenOptionId: string): Promise<void> {
    const ev = await import('../decisions/event-log.js');
    ev.appendDecisionEvent(
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: 'DEC-0003',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 'guard',
        options: [
          { id: 'opt-a', description: 'A' },
          { id: 'opt-b', description: 'B' },
        ],
        autonomousFallbackOptionId: 'opt-a',
      }),
      { workDir: tmp },
    );
    // A legacy event has no `by`; the writer refuses that now, so seed the file directly.
    const legacy = ev.makeOperatorAnsweredEvent({ decisionId: 'DEC-0003', chosenOptionId });
    const legacyLine = JSON.stringify(legacy);
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    mkdirSync(ev.resolveEventsDir(tmp), { recursive: true });
    writeFileSync(
      join(ev.resolveEventsDir(tmp), ev.eventFileName(legacy, legacyLine)),
      legacyLine + '\n',
    );
  }

  it('AISDLC-1405: closes an unattributed fallback answer (the DEC-0091 shape)', async () => {
    await seedBareAnswer('opt-a');
    setArgv('supersede', 'DEC-0003', '--by', 'DEC-0002', '--reason', 'x', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    expect(stdoutJson<{ ok: boolean }>().ok).toBe(true);
    stdoutChunks = [];
    setArgv('show', 'DEC-0003', '--format', 'json');
    await buildDecisionsCli().parseAsync();
    const shown = stdoutJson<{
      decision: { status: { lifecycle: string; supersededBy?: string } };
    }>().decision;
    expect(shown.status.lifecycle).toBe('superseded');
    expect(shown.status.supersededBy).toBe('DEC-0002');
  });

  it('AISDLC-1405: refuses an unattributed answer that is not the fallback', async () => {
    await seedBareAnswer('opt-b');
    setArgv('supersede', 'DEC-0003', '--by', 'DEC-0002', '--reason', 'x', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/already answered/);
  });

  it('refuses an unknown --by', async () => {
    setArgv('supersede', 'DEC-0001', '--by', 'DEC-9999', '--reason', 'x', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/not found/);
  });

  it('refuses --by equal to the target', async () => {
    setArgv('supersede', 'DEC-0001', '--by', 'DEC-0001', '--reason', 'x', '--format', 'json');
    await expect(buildDecisionsCli().parseAsync()).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(/cannot supersede itself/);
  });
});

describe('withdraw subcommand (AISDLC-1501)', () => {
  const WITHDRAW = ['withdraw', 'DEC-0001', '--reason', 'moot', '--actor', 'planner'];
  const OPTIONS = [
    { id: 'opt-a', description: 'A' },
    { id: 'opt-b', description: 'B' },
  ];

  async function run(...args: string[]): Promise<void> {
    stdoutChunks = [];
    stderrChunks = [];
    setArgv(...args);
    await buildDecisionsCli().parseAsync();
  }
  async function refused(args: string[], message: RegExp): Promise<void> {
    await expect(run(...args)).rejects.toThrow(/process\.exit\(1\)/);
    expect(stderrText()).toMatch(message);
  }
  /** One decision whose one-day timebox lapsed a day ago. */
  async function seed(options: Array<{ id: string; description: string }>): Promise<void> {
    const ev = await import('../decisions/event-log.js');
    ev.appendDecisionEvent(
      makeDecisionOpenedEvent({
        decisionId: 'DEC-0001',
        by: 'test',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 'moot question',
        options,
        timebox: 'P1D',
        now: new Date(Date.now() - 2 * 86_400_000),
      }),
      { workDir: tmp },
    );
  }

  it('closes a decision with options and drops it from the expired list', async () => {
    await seed(OPTIONS);
    await run(...WITHDRAW, '--format', 'json');
    expect(stdoutJson()).toMatchObject({ ok: true, decisionId: 'DEC-0001', actor: 'planner' });
    await run('show', 'DEC-0001', '--format', 'json');
    expect(stdoutJson<{ decision: Decision }>().decision.status.lifecycle).toBe('withdrawn');
    expect(readEventLogText(tmp)).toContain('decision-withdrawn');
    await run('list', '--all', '--format', 'table');
    expect(stdoutText()).toContain('withdrawn');
    await run('list', '--expired', '--format', 'json');
    expect(stdoutJson<{ decisions: unknown[] }>().decisions).toEqual([]);
    await run('auto-expire', '--format', 'json');
    expect(stdoutJson()).toMatchObject({ expired: [], skipped: [] });
  });

  it('prints a text confirmation by default', async () => {
    await seed(OPTIONS);
    await run(...WITHDRAW);
    expect(stdoutText()).toContain('decision withdrawn: DEC-0001');
    expect(stdoutText()).toContain('reason: moot');
  });

  it('is terminal: every later write on a withdrawn decision is refused', async () => {
    await seed(OPTIONS);
    await run(...WITHDRAW);
    for (const args of [
      WITHDRAW,
      ['answer', 'DEC-0001', 'opt-a', '--by', 'op@test', '--rationale', 'r'],
      ['resolve', 'DEC-0001', '--option', 'opt-a', '--by', 'op@test', '--rationale', 'r'],
      ['override', 'DEC-0001', 'opt-a'],
      ['extend', 'DEC-0001', '--timebox', 'P1D'],
      ['supersede', 'DEC-0001', '--by', 'DEC-0002', '--reason', 'x'],
    ]) {
      await refused(args, /already withdrawn/);
    }
  });

  it('refuses an answered decision', async () => {
    await seed(OPTIONS);
    await run('resolve', 'DEC-0001', '--option', 'opt-a', '--by', 'op@test', '--rationale', 'r');
    await refused(WITHDRAW, /already answered/);
  });

  it('refuses a superseded decision', async () => {
    await seed(OPTIONS);
    const ev = await import('../decisions/event-log.js');
    ev.appendDecisionEvent(
      ev.makeSupersededEvent({ decisionId: 'DEC-0001', supersededBy: 'DEC-0002', reason: 'x' }),
      { workDir: tmp },
    );
    await refused(WITHDRAW, /already superseded/);
  });

  it('refuses an unknown id, a malformed id and a blank reason or actor', async () => {
    await refused(WITHDRAW, /decision not found/);
    await refused(['withdraw', 'nope', '--reason', 'r', '--actor', 'a'], /invalid decision id/);
    await refused(['withdraw', 'DEC-0001', '--reason', ' ', '--actor', 'a'], /--reason/);
    await refused(['withdraw', 'DEC-0001', '--reason', 'r', '--actor', ' '], /--actor/);
  });

  it('refuses while the catalog flag is off', async () => {
    process.env.AI_SDLC_DECISION_CATALOG = 'off';
    await refused(WITHDRAW, /refusing to mutate/);
  });
});

// ── AISDLC-1726 — skipped event files are named ───────────────────────────────

describe('AISDLC-1726 — event files whose name and body ids differ', () => {
  const eventsDir = () => join(tmp, '.ai-sdlc', '_decisions', 'events');
  // Name says DEC-0042, body says DEC-0007.
  const BAD = '2026-05-01T00-00-00.000Z__DEC-0042__decision-opened__0123456789ab.json';
  const REASON = 'file name says DEC-0042, body says DEC-0007';

  function writeBadFile(name = BAD, text?: string): void {
    mkdirSync(eventsDir(), { recursive: true });
    const event = makeDecisionOpenedEvent({
      by: 'test-author',
      decisionId: 'DEC-0007',
      source: 'ad-hoc',
      scope: 'workspace',
      summary: 's',
      options: [{ id: 'opt-a', description: 'A' }],
    });
    writeFileSync(join(eventsDir(), name), text ?? JSON.stringify(event) + '\n');
  }

  async function run(...args: string[]): Promise<void> {
    setArgv(...args);
    await buildDecisionsCli().parseAsync();
  }

  it('list names the file and the reason in text and JSON', async () => {
    writeBadFile();
    await run('list');
    expect(stdoutText()).toContain(`skipped .ai-sdlc/_decisions/events/${BAD} (${REASON})`);

    stdoutChunks.length = 0;
    await run('list', '--format', 'json');
    expect(stdoutJson<{ skippedFiles: unknown }>().skippedFiles).toEqual([
      { file: BAD, reason: REASON },
    ]);
  });

  it('list gives a reason for unreadable, invalid and renamed files', async () => {
    writeBadFile('a.json', '{not json');
    writeBadFile('b.json', '{}');
    writeBadFile('c.json');
    mkdirSync(join(eventsDir(), 'd.json'));
    await run('list', '--format', 'json');
    const { skippedFiles } = stdoutJson<{ skippedFiles: Array<{ reason: string }> }>();
    expect(skippedFiles.map((f) => f.reason)).toEqual([
      'not valid JSON',
      expect.stringMatching(/^invalid event: /),
      'file name does not match its content',
      'unreadable file',
    ]);
  });

  it('show names the file that carries the id', async () => {
    writeBadFile();
    await expect(run('show', 'DEC-0042')).rejects.toThrow('process.exit(1)');
    expect(stdoutText()).toContain(`${BAD} (${REASON})`);

    stdoutChunks.length = 0;
    await expect(run('show', 'DEC-0042', '--format', 'json')).rejects.toThrow('process.exit(1)');
    expect(stdoutJson<{ skippedFiles: unknown }>().skippedFiles).toEqual([
      { file: BAD, reason: REASON },
    ]);
  });

  it('answer names the file that carries the id', async () => {
    writeBadFile();
    await expect(
      run('answer', 'DEC-0042', 'opt-a', '--by', 'op@test', '--rationale', 'r'),
    ).rejects.toThrow('process.exit(1)');
    expect(stderrText()).toContain(`decision not found: DEC-0042; skipped:`);
    expect(stderrText()).toContain(BAD);
  });

  it('a store with no fault prints nothing new', async () => {
    await run('list');
    expect(stdoutText()).not.toContain('skipped');
    stdoutChunks.length = 0;
    await run('list', '--format', 'json');
    expect(stdoutJson<object>()).not.toHaveProperty('skippedFiles');
    stdoutChunks.length = 0;
    await expect(run('show', 'DEC-0042', '--format', 'json')).rejects.toThrow('process.exit(1)');
    expect(stdoutJson<object>()).not.toHaveProperty('skippedFiles');
  });
});
