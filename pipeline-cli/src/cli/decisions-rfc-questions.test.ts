/**
 * AISDLC-1700: records for the unresolved Open Questions of an RFC, driven through
 * the yargs program in-process, as decisions.test.ts does.
 */

import { withRecommendation } from '../__test-helpers/evidence-ledger-fixture.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildDecisionsCli } from './decisions.js';
import { appendDecisionEvent } from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { DECISION_SOURCES } from '../decisions/decision-record.js';
import { draftSha256 } from '../decisions/evidence-ledger.js';
import { findUnrecordedOqs, recordedOqIds } from '../decisions/rfc-oq-records.js';
import { listDecisions } from '../decisions/projection.js';
import { findUnresolvedOqEntries, oqId } from '../dor/upstream-oq-gate.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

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

const RFC = [
  '# RFC-9001',
  '',
  '## 9. Open Questions',
  '',
  '### OQ-1: First',
  '### OQ-2: Second',
  '### OQ-3: Third',
  '',
].join('\n');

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
  vi.stubEnv('AI_SDLC_DECISIONS_NO_REMOTE_PERSIST', '1');
  tmp = mkdtempSync(join(tmpdir(), 'cli-rfc-oq-'));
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
  mkdirSync(join(tmp, 'spec', 'rfcs'), { recursive: true });
  mkdirSync(join(tmp, 'src'));
  writeFileSync(join(tmp, 'src', 'a.ts'), 'export const A = 1;\n');
  writeFileSync(join(tmp, 'spec', 'rfcs', 'RFC-9001-x.md'), RFC);
});

afterEach(() => {
  process.argv = saved.argv;
  process.stdout.write = saved.write;
  process.stderr.write = saved.errWrite;
  process.exit = saved.exit;
  vi.unstubAllEnvs();
  removeFixtureDir(tmp);
});

async function run(...args: string[]): Promise<string> {
  out = [];
  process.argv = ['node', 'cli-decisions', '--work-dir', tmp, ...withRecommendation(args)];
  await buildDecisionsCli().parseAsync();
  return out.join('');
}

const open = (): Promise<string> => run('open-rfc-questions', 'RFC-9001');

function recordQuestion(summary: string, decisionId = 'DEC-0001'): void {
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      decisionId,
      source: 'ad-hoc',
      scope: 'rfc:RFC-9001',
      summary,
      options: [{ id: 'a', description: 'A' }],
      by: 'op@test',
    }),
    { workDir: tmp },
  );
}

function writeLedger(): string {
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
          source: { file: 'src/a.ts', line: 1, quote: 'A = 1' },
        },
      ],
    }),
  );
  return p;
}

describe('opening the records of an RFC', () => {
  it('opens only the unrecorded questions, and nothing on a second run', async () => {
    recordQuestion('RFC-9001 OQ-2: already asked');
    await open();
    const all = listDecisions({ workDir: tmp }).decisions;
    expect(all.map((d) => d.spec.summary)).toEqual([
      'RFC-9001 OQ-2: already asked',
      'RFC-9001 OQ-1: First',
      'RFC-9001 OQ-3: Third',
    ]);
    expect(all[1]?.metadata).toMatchObject({
      source: 'rfc-open-question',
      scope: 'rfc:RFC-9001',
    });

    expect(await open()).toMatch(/every open question has a record/);
    expect(listDecisions({ workDir: tmp }).decisions).toHaveLength(3);
  });

  it('refuses a bad id and an RFC with no file', async () => {
    await expect(run('open-rfc-questions', 'nine')).rejects.toThrow(/exit\(1\)/);
    await expect(run('open-rfc-questions', 'RFC-9999')).rejects.toThrow(/exit\(1\)/);
    expect(err.join('')).toMatch(/no file for RFC-9999/);
  });

  it('marks a record with no ledger as not researched until one is attached', async () => {
    await open();
    expect(await run('list')).toMatch(/open .*\[not researched\] RFC-9001 OQ-1/);
    const listed = JSON.parse(await run('list', '--format', 'json')) as {
      decisions: { researched?: boolean }[];
    };
    expect(listed.decisions.map((d) => d.researched)).toEqual([false, false, false]);
    expect(await run('show', 'DEC-0001')).toMatch(/AWAITING RESEARCH/);
    expect(JSON.parse(await run('show', 'DEC-0001', '--format', 'json'))).toMatchObject({
      researched: false,
    });

    const answer = (): Promise<string> =>
      run('answer', 'DEC-0001', 'opt-a', '--by', 'op@test', '--rationale', 'r');
    await expect(answer()).rejects.toThrow(/exit\(1\)/);

    await run(
      'evidence',
      'attach',
      'DEC-0001',
      writeLedger(),
      '--option',
      'opt-a:Do A',
      '--recommend',
      'opt-a',
      '--reason',
      'A is 1',
      '--counter-argument',
      'B is unmeasured',
    );
    expect(await run('show', 'DEC-0001')).not.toMatch(/AWAITING RESEARCH|NOT RESEARCHED/);
    expect(await answer()).toMatch(/decision answered: DEC-0001/);
  });

  it('AISDLC-1765 — opens records that await research, with no stand-in options', async () => {
    await open();
    for (const d of listDecisions({ workDir: tmp }).decisions) {
      expect(d.spec.options).toEqual([]);
      expect(d.spec.awaitingResearch).toBe(true);
      expect(d.spec.recommendedOptionId).toBeUndefined();
    }
  });

  it.each(DECISION_SOURCES.filter((s) => s !== 'subagent-escalation' && s !== 'historical-import'))(
    'add --source %s still refuses a missing ledger',
    async (source) => {
      await expect(
        run('add', '--source', source, '--summary', 's', '--scope', 'x', '--option', 'a:A'),
      ).rejects.toThrow(/exit\(1\)/);
      expect(err.join('')).toMatch(/--evidence <ledger> is required/);
    },
  );
});

describe('matching records to questions', () => {
  const section = (...body: string[]): string => ['## 10. Open Questions', '', ...body].join('\n');
  const ids = (content: string): (string | null)[] =>
    findUnresolvedOqEntries(content).map((e) => oqId(e.text));

  it('reads numbered sub-headings, dotted bold ids and bold bullets', () => {
    expect(ids(section('### 10.1 One', 'text', '### 10.2 Two'))).toEqual(['10.1', '10.2']);
    expect(ids(section('**OQ-1. One**', '', '- **OQ-2 — Two.** x'))).toEqual(['1', '2']);
  });

  it('keeps numbered sub-headings as text when the section has other questions', () => {
    expect(ids(section('**OQ-1: One**', '### 10.1 Configuration draft'))).toEqual(['1']);
  });

  it('counts a record in any state and several ids in one summary', () => {
    recordQuestion('RFC-9001 OQ-1 and OQ-2: both');
    recordQuestion('RFC-9001 (operator): OQ-3 confirmed', 'DEC-0002');
    const { decisions } = listDecisions({ workDir: tmp });
    expect([...recordedOqIds(decisions, 'RFC-9001')]).toEqual(['1', '2']);
    expect(findUnrecordedOqs(RFC, 'RFC-9001', decisions)).toEqual([
      { id: '3', line: 7, title: 'Third' },
    ]);
  });
});
