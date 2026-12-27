/**
 * `cli-decisions evidence facts` (AISDLC-1752): every item kind against a stubbed source. The
 * sentence and the entry must carry the same values, and the entry must pass `evidence check`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { buildDecisionsCli } from '../cli/decisions.js';
import type { CommandRunner } from '../hierarchy/types.js';
import { collectFacts, formatFactsBlock, type FactEntry } from './evidence-facts.js';
import { appendDecisionEvent, makeDecisionOpenedEvent } from './event-log.js';
import { checkEvidenceLedger, draftSha256 } from './evidence-ledger.js';

const NOW = new Date('2026-12-27T10:00:00Z');
let tmp: string;

const PRS: Record<string, unknown> = {
  '1': { title: 'fix: a', state: 'MERGED', mergedAt: '2026-12-25T02:31:07+02:00' },
  '2': { title: 'fix: b', state: 'OPEN', isDraft: false, createdAt: '2026-12-20T01:02:03Z' },
  '3': { title: 'fix: c', state: 'OPEN', isDraft: true, createdAt: '2026-12-20T01:02:03Z' },
  '4': { title: 'fix: d', state: 'CLOSED', closedAt: '2026-12-21T04:05:06Z' },
  '5': { title: 'fix: e', state: 'MERGED', mergedAt: null },
  '6': { title: 'fix: f', state: 'ODD' },
};
const RUNS: Record<string, unknown> = {
  '10': {
    workflowName: 'gate',
    displayTitle: 'fix: a',
    headBranch: 'main',
    status: 'completed',
    conclusion: 'failure',
    createdAt: '2026-12-25T00:00:00Z',
    updatedAt: '2026-12-25T00:10:00Z',
  },
  '11': {
    workflowName: 'gate',
    displayTitle: 'fix: b',
    headBranch: 'x',
    status: 'in_progress',
    conclusion: '',
    createdAt: '2026-12-25T00:00:00Z',
  },
};

const gh: CommandRunner = (_file, args) => {
  const data = (args[0] === 'pr' ? PRS : RUNS)[String(args[2])];
  return data === undefined
    ? { status: 1, stdout: '', stderr: 'no such thing\n' }
    : { status: 0, stdout: JSON.stringify(data), stderr: '' };
};

function put(path: string, body: string): void {
  mkdirSync(join(tmp, path, '..'), { recursive: true });
  writeFileSync(join(tmp, path), body);
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cli-facts-'));
  put(
    'backlog/tasks/aisdlc-7 - seven.md',
    '---\nid: AISDLC-7\ntitle: >-\n  feat: seven\nstatus: To Do\n---\nbody\n',
  );
  put('backlog/completed/aisdlc-8 - eight.md', '---\ntitle: eight\nstatus: Done\n---\n');
  put('src/rule.md', 'intro\n  Run `pnpm test` before pushing.\nsame\nsame\n');
  put('.ai-sdlc/dispatch/done/AISDLC-8.verdict.json', '{}');
  put('.ai-sdlc/dispatch/queue/.keep', '');
});

afterEach(() => removeFixtureDir(tmp));

const collect = (...items: string[]) =>
  collectFacts(items, { repoRoot: tmp, runner: gh, now: () => NOW });

function expectPasses(entries: FactEntry[]): void {
  const result = checkEvidenceLedger(
    {
      schemaVersion: 1,
      ref: 'some-slug',
      draftSha256: draftSha256('d'),
      researchedBy: 'test',
      researchedAt: NOW.toISOString(),
      entries,
    },
    { repoRoot: tmp },
  );
  expect(result.failures).toEqual([]);
}

function one(item: string): FactEntry {
  const { entries, failures } = collect(item);
  expect(failures).toEqual([]);
  expectPasses(entries);
  expect(formatFactsBlock(entries)).toBe(`- ${entries[0]!.claim}\n`);
  return entries[0]!;
}

const output = (e: FactEntry): unknown =>
  'output' in e.source ? JSON.parse(e.source.output) : null;

describe('evidence facts, one test per item kind', () => {
  it('pr: a merged one carries its merge time in UTC', () => {
    const e = one('pr:1');
    expect(e.claim).toBe('PR #1 ("fix: a") merged on 2026-12-25 00:31:07 UTC.');
    expect(output(e)).toEqual(PRS['1']);
    expect(e.source).toMatchObject({
      command: expect.stringContaining('gh pr view 1 --json'),
      ranAt: NOW.toISOString(),
    });
  });

  it('pr: one that is not merged says so', () => {
    expect(one('pr:2').claim).toBe(
      'PR #2 ("fix: b") is not merged: it is open, created on 2026-12-20 01:02:03 UTC.',
    );
    expect(one('pr:3').claim).toContain('is not merged: it is an open draft');
    expect(one('pr:4').claim).toBe(
      'PR #4 ("fix: d") is not merged: it was closed on 2026-12-21 04:05:06 UTC.',
    );
  });

  it('task: title, status and folder, from either folder', () => {
    const e = one('task:AISDLC-7');
    expect(e.claim).toBe(
      'Task AISDLC-7 ("feat: seven") has status To Do and sits in backlog/tasks.',
    );
    expect(output(e)).toEqual({ title: 'feat: seven', status: 'To Do', folder: 'backlog/tasks' });
    expect(one('task:AISDLC-8').claim).toContain('status Done and sits in backlog/completed');
  });

  it('dec: lifecycle, answer time and options', () => {
    const opened = makeDecisionOpenedEvent({
      decisionId: 'DEC-0001',
      summary: 'pick one',
      source: 'ad-hoc',
      scope: 'workspace',
      now: new Date('2026-12-24T00:00:00Z'),
      recommendedOptionId: 'a',
      recommendationReason: 'because',
      options: [
        { id: 'a', description: 'A' },
        { id: 'b', description: 'B' },
      ],
    } as Parameters<typeof makeDecisionOpenedEvent>[0]);
    appendDecisionEvent({ ...opened, by: 'planner' }, { workDir: tmp });
    const open = one('dec:DEC-0001');
    expect(open.claim).toBe(
      'DEC-0001 ("pick one") is open and has no answer. Its options are a, b.',
    );
    appendDecisionEvent(
      {
        eventVersion: 'v1',
        type: 'operator-answered',
        ts: '2026-12-25T05:52:41.323Z',
        decisionId: 'DEC-0001',
        chosenOptionId: 'a',
        by: 'planner',
        rationale: 'because',
      },
      { workDir: tmp },
    );
    const answered = one('dec:DEC-0001');
    expect(answered.claim).toContain(
      'is answered: option a was chosen by planner on 2026-12-25 05:52:41 UTC.',
    );
    expect(output(answered)).toMatchObject({ answeredOptionId: 'a', options: ['a', 'b'] });
  });

  it('file: the quoted line and its number', () => {
    const e = one('file:src/rule.md#pnpm test');
    expect(e.claim).toBe('src/rule.md line 2 reads "Run `pnpm test` before pushing.".');
    expect(e.source).toEqual({
      file: 'src/rule.md',
      line: 2,
      quote: 'Run `pnpm test` before pushing.',
    });
  });

  it('board: the folders the task sits in, or none', () => {
    const e = one('board:AISDLC-8');
    expect(e.claim).toBe(
      'At 2026-12-27 10:00:00 UTC, AISDLC-8 sits on the dispatch board in done (AISDLC-8.verdict.json).',
    );
    expect(output(e)).toEqual([{ folder: 'done', files: ['AISDLC-8.verdict.json'] }]);
    expect(one('board:AISDLC-7').claim).toContain('is in no folder of the dispatch board');
  });

  it('run: conclusion and times, or that it has none yet', () => {
    const e = one('run:10');
    expect(e.claim).toBe(
      'Run 10 of gate ("fix: a", branch main), created 2026-12-25 00:00:00 UTC, completed with failure, last updated 2026-12-25 00:10:00 UTC.',
    );
    expect(output(e)).toEqual(RUNS['10']);
    expect(one('run:11').claim).toContain('is in_progress and has no conclusion');
  });
});

describe('evidence facts, unreadable sources', () => {
  it.each([
    ['pr:99', 'no such thing'],
    ['pr:x', 'pull request number'],
    ['pr:5', 'not a time'],
    ['pr:6', 'unknown pull request state'],
    ['run:99', 'no such thing'],
    ['run:x', 'run id'],
    ['task:AISDLC-99', 'no task file'],
    ['task:nope', 'task id'],
    ['dec:DEC-9999', 'no such decision'],
    ['file:src/none.md#x', 'ENOENT'],
    ['file:src/rule.md#absent', 'no line'],
    ['file:src/rule.md#same', 'lines 3, 4'],
    ['file:src/rule.md', 'give file:'],
    ['file:../out#x', 'leaves the repository'],
    ['board:AISDLC-99', 'no such task'],
    ['board:nope', 'task id'],
    ['url:x', 'unknown item kind'],
  ])('%s fails and is named', (item, reason) => {
    const { entries, failures } = collect(item);
    expect(entries).toEqual([]);
    expect(failures).toEqual([{ item, reason: expect.stringContaining(reason) }]);
  });

  it('a missing dispatch board is unreadable', () => {
    removeFixtureDir(join(tmp, '.ai-sdlc'));
    expect(collect('board:AISDLC-7').failures[0]?.reason).toContain('ENOENT');
  });

  it('two task files for one id are ambiguous', () => {
    put('backlog/completed/aisdlc-7 - copy.md', '---\ntitle: x\nstatus: Done\n---\n');
    expect(collect('task:AISDLC-7').failures[0]?.reason).toContain('more than one');
  });

  it('a task file without frontmatter or a status fails', () => {
    put('backlog/tasks/aisdlc-9 - nine.md', 'no frontmatter\n');
    put('backlog/tasks/aisdlc-10 - ten.md', '---\ntitle: ten\n---\n');
    const reasons = collect('task:AISDLC-9', 'task:AISDLC-10').failures.map((f) => f.reason);
    expect(reasons[0]).toContain('no frontmatter');
    expect(reasons[1]).toContain('no status');
  });
});

describe('cli-decisions evidence facts', () => {
  async function run(...args: string[]): Promise<{ out: string; err: string }> {
    const saved = process.argv;
    let out = '';
    let err = '';
    const spies = [
      vi.spyOn(process.stdout, 'write').mockImplementation((c) => ((out += String(c)), true)),
      vi.spyOn(process.stderr, 'write').mockImplementation((c) => ((err += String(c)), true)),
      vi.spyOn(process, 'exit').mockImplementation(() => undefined as never),
    ];
    try {
      process.argv = ['node', 'cli-decisions', '--work-dir', tmp, 'evidence', 'facts', ...args];
      await buildDecisionsCli({ runner: gh }).parseAsync();
    } finally {
      process.argv = saved;
      spies.forEach((s) => s.mockRestore());
    }
    return { out, err };
  }

  it('writes facts.md and ledger.json with numbered entries', async () => {
    const dir = join(tmp, 'facts');
    const { out } = await run('--out', dir, 'pr:1', 'task:AISDLC-7');
    const block = readFileSync(join(dir, 'facts.md'), 'utf8');
    const ledger = JSON.parse(readFileSync(join(dir, 'ledger.json'), 'utf8')) as {
      schemaVersion: number;
      entries: FactEntry[];
    };
    expect(out).toBe(block);
    expect(ledger.schemaVersion).toBe(1);
    expect(ledger.entries.map((e) => e.id)).toEqual(['g1', 'g2']);
    expect(block).toBe(ledger.entries.map((e) => `- ${e.claim}\n`).join(''));
    expectPasses(ledger.entries);
  });

  it('writes nothing when any item cannot be read, and names it', async () => {
    const dir = join(tmp, 'none');
    // process.exit is stubbed to return, so the write path would run if `fail` did not stop it.
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });
    let message = '';
    const write = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation((c) => ((message += String(c)), true));
    const saved = process.argv;
    process.argv = [
      'node',
      'cli-decisions',
      '--work-dir',
      tmp,
      'evidence',
      'facts',
      '--out',
      dir,
      'pr:1',
      'pr:99',
    ];
    try {
      await expect(Promise.resolve(buildDecisionsCli({ runner: gh }).parseAsync())).rejects.toThrow(
        'exit',
      );
    } finally {
      process.argv = saved;
      write.mockRestore();
      exit.mockRestore();
    }
    expect(message).toContain('pr:99: gh failed: no such thing');
    expect(existsSync(dir)).toBe(false);
  });
});
