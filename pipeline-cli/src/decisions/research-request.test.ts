/** AISDLC-1662: the research request record, its CLI and its place in the planner orientation. */
import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildDecisionsCli } from '../cli/decisions.js';
import { runHierarchyCli } from '../cli/hierarchy.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  clearResearchRecord,
  listOpenResearchRequests,
  markResearchFailed,
  markResearchRunning,
  readResearchRecord,
  readResearchState,
  requestResearch,
} from './research-request.js';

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

const run = async (...args: string[]): Promise<void> => {
  await buildDecisionsCli()
    .exitProcess(false)
    .parseAsync([...args, '--work-dir', tmp]);
};

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'research-'));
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

describe('research request record', () => {
  it('goes requested, running, failed and is cleared', () => {
    seed('DEC-0001');
    expect(requestResearch({ ...target(), decisionId: 'DEC-0001', by: 'o' }).ok).toBe(true);
    expect(
      markResearchRunning({ ...target(), decisionId: 'DEC-0001', session: 'planner' }),
    ).toMatchObject({ ok: true, record: { status: 'running', session: 'planner' } });
    expect(
      markResearchFailed({ ...target(), decisionId: 'DEC-0001', reason: 'limit' }),
    ).toMatchObject({ ok: true, record: { status: 'failed', reason: 'limit' } });
    expect(listOpenResearchRequests(target())).toEqual([]);
    clearResearchRecord(target(), 'DEC-0001');
    expect(readResearchRecord(target(), 'DEC-0001')).toBeNull();
    expect(readResearchState({ ...target(), decisionId: 'DEC-0001' }).state).toBe('none');
  });

  it('refuses a run with no request, an empty field and an unknown decision', () => {
    seed('DEC-0001');
    const id = { ...target(), decisionId: 'DEC-0001' };
    expect(markResearchRunning({ ...id, session: 's' })).toMatchObject({
      ok: false,
      reason: 'DEC-0001 has no research request',
    });
    expect(markResearchRunning({ ...id, session: ' ' }).ok).toBe(false);
    expect(markResearchFailed({ ...id, reason: '' }).ok).toBe(false);
    expect(markResearchFailed({ ...id, decisionId: 'DEC-0009', reason: 'r' }).ok).toBe(false);
  });

  it('lists open requests until a newer ledger answers them', () => {
    seed('DEC-0001', 'DEC-0002');
    requestResearch({ ...target(), decisionId: 'DEC-0002', by: 'o' });
    requestResearch({ ...target(), decisionId: 'DEC-0001', by: 'o' });
    expect(listOpenResearchRequests(target())).toHaveLength(2);
    const dir = path.join(tmp, '.ai-sdlc', 'decisions', 'evidence');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'DEC-0001.json');
    writeFileSync(file, '{}');
    const later = new Date(Date.now() + 60_000);
    utimesSync(file, later, later);
    expect(listOpenResearchRequests(target()).map((r) => r.decisionId)).toEqual(['DEC-0002']);
  });
});

describe('a request that outlives its decision', () => {
  it.each(['requested', 'running', 'failed'])(
    'ignores a %s record once the decision is not open',
    async (status) => {
      seed('DEC-0001');
      const id = { ...target(), decisionId: 'DEC-0001' };
      requestResearch({ ...id, by: 'o' });
      if (status === 'running') markResearchRunning({ ...id, session: 's' });
      if (status === 'failed') markResearchFailed({ ...id, reason: 'r' });
      expect(readResearchState(id).state).toBe(status);
      await run('withdraw', 'DEC-0001', '--reason', 'moot', '--actor', 'planner');
      expect(readResearchState(id).state).toBe('none');
      expect(listOpenResearchRequests(target())).toEqual([]);
    },
  );
});

describe('the research-request subcommand', () => {
  it('requests, marks running and failed, and reports a refusal', async () => {
    seed('DEC-0001');
    await run('research-request', 'request', 'DEC-0001', '--note', 'n');
    await run('research-request', 'running', 'DEC-0001', '--session', 'planner');
    await run('research-request', 'failed', 'DEC-0001', '--reason', 'limit');
    expect(out.join('')).toMatch(/research requested: DEC-0001/);
    expect(out.join('')).toMatch(/research running: DEC-0001/);
    expect(out.join('')).toMatch(/research failed: DEC-0001/);
    await expect(run('research-request', 'request', 'DEC-0009')).rejects.toThrow(/exit/);
    expect(err.join('')).toMatch(/research-request request: decision not found/);
  });

  const passingLedger = (): string => {
    const ledger = path.join(tmp, 'ledger.json');
    const ranAt = '2026-12-01T00:00:00.000Z';
    writeFileSync(
      ledger,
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
    return ledger;
  };

  it('clears the record when the ledger is attached', async () => {
    seed('DEC-0001');
    requestResearch({ ...target(), decisionId: 'DEC-0001', by: 'o' });
    await run('evidence', 'attach', 'DEC-0001', passingLedger());
    expect(readResearchRecord(target(), 'DEC-0001')).toBeNull();
  });

  it('keeps the record when the ledger goes to a task worktree', async () => {
    seed('DEC-0001');
    const worktree = path.join(tmp, '.worktrees', 't-1');
    mkdirSync(worktree, { recursive: true });
    vi.stubEnv('AI_SDLC_ACTIVE_TASK_ID', 't-1');
    requestResearch({ ...target(), decisionId: 'DEC-0001', by: 'o' });
    await run('evidence', 'attach', 'DEC-0001', passingLedger());
    expect(
      existsSync(path.join(worktree, '.ai-sdlc', 'decisions', 'evidence', 'DEC-0001.json')),
    ).toBe(true);
    expect(readResearchState({ ...target(), decisionId: 'DEC-0001' }).state).toBe('requested');
  });
});

const orient = async (): Promise<string> => {
  const lines: string[] = [];
  const boardDir = path.join(tmp, '.ai-sdlc', 'dispatch');
  const code = await runHierarchyCli(['orient', '--role', 'planner'], {
    boardDir,
    cwd: tmp,
    env: {},
    resolveRoot: (c: string) => c,
    run: () => ({ status: 1, stdout: '', stderr: '' }),
    registryDir: path.join(boardDir, 'sessions'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
    loadPolicy: () => ({ forcePushMode: 'lease' as const, operational: [] }),
    now: () => new Date('2026-12-02T00:00:00.000Z'),
    log: (l: string) => lines.push(l),
  });
  expect(code).toBe(0);
  return lines.join('\n');
};

describe('planner orientation (AC3)', () => {
  it('lists an open research request', async () => {
    seed('DEC-0001');
    requestResearch({ ...target(), decisionId: 'DEC-0001', by: 'o', note: 'check the limit' });
    const text = await orient();
    expect(text).toContain('research requests: 1 open');
    expect(text).toMatch(/DEC-0001 requested since .*: check the limit/);
  });

  it('keeps a note and a session with line breaks on one line', async () => {
    seed('DEC-0001');
    const id = { ...target(), decisionId: 'DEC-0001' };
    requestResearch({ ...id, by: 'o', note: 'one\r\nfake note line' });
    markResearchRunning({ ...id, session: 'planner\r\nfake session line' });
    const text = await orient();
    expect(text).toMatch(
      /DEC-0001 running since .* by planner fake session line: one fake note line/,
    );
  });
});
