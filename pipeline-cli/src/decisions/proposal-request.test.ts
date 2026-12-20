/** AISDLC-1663: the free-text answer record, its subcommand, and the option an answer adds. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildDecisionsCli } from '../cli/decisions.js';
import { answerDecision } from '../cli/decisions-answer.js';
import { formatOrientation, type OrientInput } from '../hierarchy/orient.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { validateDecisionEvent } from './decision-record.js';
import { projectDecision } from './projection.js';
import {
  clearProposalRecord,
  listOpenProposalRequests,
  markProposalFailed,
  proposeAnswer,
  readProposalRecord,
  readProposalState,
  requestProposal,
} from './proposal-request.js';

let tmp: string;
let out: string[];
let err: string[];

function seed(...ids: string[]): void {
  const dir = path.join(tmp, '.ai-sdlc', '_decisions');
  mkdirSync(dir, { recursive: true });
  const events = ids.map((decisionId) =>
    JSON.stringify({
      eventVersion: 'v1',
      type: 'decision-opened',
      ts: '2026-12-01T00:00:00.000Z',
      decisionId,
      source: 'ad-hoc',
      actor: 'operator@example.com',
      scope: 'workspace',
      summary: `summary of ${decisionId}`,
      options: [{ id: 'a', description: 'A' }],
    }),
  );
  writeFileSync(path.join(dir, 'events.jsonl'), `${events.join('\n')}\n`);
}

/** A passing evidence ledger for DEC-0001. */
function ledger(): string {
  const file = path.join(tmp, 'ledger.json');
  const ranAt = '2026-12-01T00:00:00.000Z';
  writeFileSync(
    file,
    JSON.stringify({
      schemaVersion: 1,
      ref: 'DEC-0001',
      draftSha256: 'a'.repeat(64),
      researchedBy: 'r',
      researchedAt: ranAt,
      entries: [
        {
          id: 'f1',
          kind: 'fact',
          claim: 'c',
          status: 'checked',
          source: { command: 'true', output: 'ok', ranAt },
        },
      ],
    }),
  );
  return file;
}

const run = async (...args: string[]): Promise<void> => {
  await buildDecisionsCli()
    .exitProcess(false)
    .parseAsync([...args, '--work-dir', tmp]);
};

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'proposal-'));
  out = [];
  err = [];
  vi.stubEnv('AI_SDLC_DECISION_CATALOG', 'experimental');
  vi.stubEnv('AI_SDLC_DECISIONS_NO_REMOTE_PERSIST', '1');
  vi.spyOn(process.stdout, 'write').mockImplementation((c) => (out.push(String(c)), true));
  vi.spyOn(process.stderr, 'write').mockImplementation((c) => (err.push(String(c)), true));
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`exit(${code})`);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  removeFixtureDir(tmp);
});

const target = () => ({ projectRoot: tmp });
const id = () => ({ ...target(), decisionId: 'DEC-0001' });

function request(text = 'mix them'): string {
  const r = requestProposal({ ...id(), by: 'o', text });
  if (!r.ok) throw new Error(r.reason);
  return r.record.requestedAt;
}

describe('proposal request record', () => {
  it('goes requested, proposed and is cleared', () => {
    seed('DEC-0001');
    expect(readProposalState(id()).state).toBe('none');
    const requestedAt = request();
    expect(readProposalState(id())).toMatchObject({ state: 'requested', text: 'mix them' });
    expect(listOpenProposalRequests(target())).toHaveLength(1);
    const proposal = { kind: 'option' as const, optionId: 'a', condition: ' later ' };
    expect(proposeAnswer({ ...id(), requestedAt, proposal }).ok).toBe(true);
    expect(readProposalState(id())).toMatchObject({
      state: 'proposed',
      proposal: { kind: 'option', optionId: 'a', condition: 'later' },
    });
    expect(listOpenProposalRequests(target())).toEqual([]);
    clearProposalRecord(target(), 'DEC-0001');
    expect(readProposalRecord(target(), 'DEC-0001')).toBeNull();
  });

  it('records a failure and lets a proposal follow it', () => {
    seed('DEC-0001');
    const requestedAt = request();
    expect(markProposalFailed({ ...id(), requestedAt, reason: 'a question' }).ok).toBe(true);
    expect(readProposalState(id())).toMatchObject({ state: 'failed', reason: 'a question' });
    const proposal = { kind: 'new' as const, optionId: 'slow', description: 'Slowly' };
    expect(proposeAnswer({ ...id(), requestedAt, proposal }).ok).toBe(true);
    expect(readProposalRecord(target(), 'DEC-0001')).not.toHaveProperty('reason');
  });

  it('refuses a stale, unknown, duplicate or empty reply', () => {
    seed('DEC-0001');
    expect(requestProposal({ ...id(), by: 'o', text: '  ' }).ok).toBe(false);
    expect(requestProposal({ ...id(), decisionId: 'DEC-0009', by: 'o', text: 'x' }).ok).toBe(false);
    expect(requestProposal({ ...id(), decisionId: '../x', by: 'o', text: 'x' }).ok).toBe(false);
    const option = { kind: 'option' as const, optionId: 'a' };
    expect(proposeAnswer({ ...id(), requestedAt: 'x', proposal: option })).toMatchObject({
      reason: 'DEC-0001 has no proposal request',
    });
    const requestedAt = request();
    const reply = (proposal: Parameters<typeof proposeAnswer>[0]['proposal'], at = requestedAt) =>
      proposeAnswer({ ...id(), requestedAt: at, proposal });
    expect(reply(option, '2000-01-01T00:00:00.000Z').ok).toBe(false);
    expect(reply({ kind: 'option', optionId: 'zz' }).ok).toBe(false);
    expect(reply({ kind: 'option', optionId: 'Bad Id' }).ok).toBe(false);
    expect(reply({ kind: 'new', optionId: 'a', description: 'again' }).ok).toBe(false);
    expect(reply({ kind: 'new', optionId: 'b', description: ' ' }).ok).toBe(false);
    expect(markProposalFailed({ ...id(), requestedAt, reason: ' ' }).ok).toBe(false);
    expect(reply(option).ok).toBe(true);
    // The operator may be looking at it; nothing replaces it.
    expect(reply(option).ok).toBe(false);
    expect(markProposalFailed({ ...id(), requestedAt, reason: 'r' }).ok).toBe(false);
  });

  it('ignores an unreadable record and one whose decision is closed', async () => {
    seed('DEC-0001');
    const dir = path.join(tmp, '.ai-sdlc', 'dispatch', 'proposals');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'DEC-0001.json'), '{ nope');
    expect(readProposalState(id()).state).toBe('none');
    request();
    await run('withdraw', 'DEC-0001', '--reason', 'moot', '--actor', 'planner');
    expect(readProposalState(id()).state).toBe('none');
    expect(listOpenProposalRequests(target())).toEqual([]);
  });
});

describe('the proposal subcommand', () => {
  it('shows, proposes, fails and reports a refusal', async () => {
    seed('DEC-0001');
    const at = request();
    await run('proposal', 'show', 'DEC-0001');
    expect(out.join('')).toContain('"text": "mix them"');
    await run('proposal', 'failed', 'DEC-0001', '--requested-at', at, '--reason', 'unclear');
    await run('proposal', 'propose', 'DEC-0001', '--requested-at', at, '--option', 'a');
    expect(readProposalState(id())).toMatchObject({ state: 'proposed' });
    const next = request('something new');
    await run(
      ...['proposal', 'propose', 'DEC-0001', '--requested-at', next],
      ...['--new-option', 'slow', '--description', 'Slowly'],
    );
    expect(readProposalState(id())).toMatchObject({ proposal: { kind: 'new' } });
    await expect(
      run('proposal', 'propose', 'DEC-0001', '--requested-at', 'x', '--option', 'a'),
    ).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/proposal propose: /);
    await expect(run('proposal', 'show', 'DEC-0009')).rejects.toThrow(/exit/);
  });

  it('is listed in the planner orientation', () => {
    const input = {
      status: {
        rows: [],
        board: { queued: 0, inflight: 0, done: 0, failed: 0 },
        scheduler: { state: 'on', stalled: false },
        webhook: { state: 'up' },
      },
      prs: [],
      decisions: [],
      digestLine: null,
      briefs: [],
      proposals: [{ decisionId: 'DEC-0001', requestedAt: 'now' }],
    } as unknown as OrientInput;
    const lines = formatOrientation(input).join('\n');
    expect(lines).toContain('answer proposals: 1 waiting');
    expect(lines).toContain('DEC-0001 since now');
  });
});

describe('an answer that adds an option', () => {
  const answer = (extra: Partial<Parameters<typeof answerDecision>[0]>) =>
    answerDecision({
      ...target(),
      decisionId: 'DEC-0001',
      optionId: 'slow',
      by: 'operator:dom',
      rationale: 'my words',
      evidence: ledger(),
      addOption: { id: 'slow', description: 'Slowly' },
      ...extra,
    });

  it('records the option with the answer', () => {
    seed('DEC-0001');
    expect(answer({})).toMatchObject({ ok: true, chosenOptionId: 'slow' });
    const decision = projectDecision('DEC-0001', { workDir: tmp })!;
    expect(decision.spec.options.map((o) => o.id)).toEqual(['a', 'slow']);
    expect(decision.status.answeredOptionId).toBe('slow');
  });

  it.each([
    [{ optionId: 'other' }, /needs the chosen id/],
    [{ addOption: { id: 'slow', description: ' ' } }, /needs the chosen id/],
    [{ optionId: 'a', addOption: { id: 'a', description: 'x' } }, /already has option a/],
    [{ decisionId: 'DEC-0009' }, /decision not found/],
  ])('refuses %j', (extra, why) => {
    seed('DEC-0001');
    const r = answer(extra);
    expect(r.ok === false && r.reason).toMatch(why);
    expect(projectDecision('DEC-0001', { workDir: tmp })!.status.lifecycle).toBe('open');
  });

  it('is rejected on read when the added option is not the chosen one', () => {
    const event = {
      eventVersion: 'v1',
      type: 'operator-answered',
      ts: '2026-12-01T00:00:00.000Z',
      decisionId: 'DEC-0001',
      chosenOptionId: 'a',
      addedOption: { id: 'b', description: 'B' },
    };
    expect(validateDecisionEvent(event)).toMatch(/addedOption/);
    expect(validateDecisionEvent({ ...event, chosenOptionId: 'b', addedOption: null })).toMatch(
      /addedOption/,
    );
    expect(validateDecisionEvent({ ...event, chosenOptionId: 'b' })).toBeNull();
  });
});
