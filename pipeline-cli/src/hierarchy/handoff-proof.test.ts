import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { listDecisions } from '../decisions/projection.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { HANDOFF_BEGIN, HANDOFF_END, writeHandoff } from './handoff.js';
import {
  appendRotationLog,
  checkHandoffProof,
  escalateUnprovenRotation,
  handoffWrittenSince,
  lastResumeHash,
  markRotation,
  resumeBlocks,
  resumeHash,
  rotationLogPath,
  rotationScope,
  withdrawGoneRotations,
  escalateUnclearedRotation,
} from './handoff-proof.js';
import { writeRoster } from './roster.js';
import { readRotateRequest, writeRotateRequest } from './rotate-request.js';
import {
  pendingOperatorQuestion,
  readDyingTranscript,
  recordDyingTranscript,
} from './transcript-recall.js';

let tmp: string;
let boardDir: string;
let file: string;
const T0 = new Date('2026-11-26T21:45:28.000Z');
const opts = () => ({ boardDir, now: () => T0, file });

const generated = (hash: string) =>
  [
    HANDOFF_BEGIN,
    `<!-- state-hash: ${hash.repeat(64).slice(0, 64)} -->`,
    '# Handoff',
    HANDOFF_END,
  ].join('\n');
const write = (body: string, mtime: Date) => {
  writeFileSync(file, body);
  utimesSync(file, mtime, mtime);
};
const after = new Date(T0.getTime() + 60_000);
const before = new Date(T0.getTime() - 60_000);

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'handoff-proof-'));
  boardDir = path.join(tmp, '.ai-sdlc', 'dispatch');
  mkdirSync(boardDir, { recursive: true });
  file = path.join(tmp, 'handoff.md');
});
afterEach(() => removeFixtureDir(tmp));

describe('resumeBlocks / resumeHash', () => {
  it('finds RESUME HERE sections outside the generated block only', () => {
    const text = [
      'title',
      HANDOFF_BEGIN,
      '## RESUME HERE inside the markers',
      HANDOFF_END,
      '## Notes',
      'x',
      '## RESUME HERE',
      'open rulings: none',
      '## Later',
    ].join('\n');
    expect(resumeBlocks(text)).toEqual(['## RESUME HERE\nopen rulings: none']);
    expect(resumeHash(text)).toMatch(/^[0-9a-f]{64}$/);
    expect(resumeHash('nothing')).toBeNull();
    expect(resumeHash('## RESUME HERE a\n## RESUME HERE b')).toBeNull();
  });

  it('ignores headings inside every generated block and counts one glued to a marker (AISDLC-1490)', () => {
    const text = [
      generated('a'),
      '## Notes',
      HANDOFF_BEGIN,
      '## RESUME HERE inside the second block',
      HANDOFF_END + '## RESUME HERE',
      'next: AISDLC-9',
    ].join('\n');
    expect(resumeBlocks(text)).toEqual(['## RESUME HERE\nnext: AISDLC-9']);
    expect(resumeBlocks(`${HANDOFF_END}\n## RESUME HERE\nx`)).toEqual(['## RESUME HERE\nx']);
  });
});

describe('handoffWrittenSince (AISDLC-1448 AC-1)', () => {
  it('an unchanged RESUME block is not proven', () => {
    write(`${generated('a')}\n## RESUME HERE\nold\n`, before);
    const { since } = markRotation('planner', 'planner', opts());
    write(`${generated('a')}\n## RESUME HERE\nold\n`, after);
    expect(handoffWrittenSince('planner', 'planner', since, opts())).toBe(false);
    expect(checkHandoffProof('planner', 'planner', since, opts()).reason).toContain('unchanged');
  });

  it('a regenerated state block only is not proven', () => {
    write(`${generated('a')}\n## RESUME HERE\nold\n`, before);
    const { since } = markRotation('planner', 'planner', opts());
    write(`${generated('b')}\n## RESUME HERE\nold\n`, after);
    expect(handoffWrittenSince('planner', 'planner', since, opts())).toBe(false);
  });

  it('two RESUME blocks are not proven', () => {
    write(`${generated('a')}\n## RESUME HERE\nold\n`, before);
    const { since } = markRotation('planner', 'planner', opts());
    write(`${generated('a')}\n## RESUME HERE\nold\n## RESUME HERE\nnew\n`, after);
    expect(checkHandoffProof('planner', 'planner', since, opts()).reason).toContain('2 RESUME');
  });

  it('a new block written after since is proven', () => {
    write(`${generated('a')}\n## RESUME HERE\nold\n`, before);
    const { since } = markRotation('planner', 'planner', opts());
    write(`${generated('a')}\n## RESUME HERE\nnew: OQ-3 answered B\n`, after);
    expect(handoffWrittenSince('planner', 'planner', since, opts())).toBe(true);
    expect(checkHandoffProof('planner', 'planner', since, opts())).not.toHaveProperty(
      'markerProblems',
    );
  });

  it('names extra generated blocks and unpaired markers (AISDLC-1490)', () => {
    write(`${generated('a')}\n## RESUME HERE\nold\n`, before);
    const { since } = markRotation('planner', 'planner', opts());
    write(`${generated('a')}\n${generated('b')}\n${HANDOFF_END}\n## RESUME HERE\nnew\n`, after);
    expect(checkHandoffProof('planner', 'planner', since, opts())).toMatchObject({
      proven: true,
      markerProblems: ['extra generated block at line 5', 'unpaired end marker at line 9'],
    });
  });

  it('a new block whose file is not newer than since is not proven', () => {
    write('no block yet\n', before);
    const { since, resumeHash: base } = markRotation('planner', 'planner', opts());
    expect(base).toBeNull();
    write('## RESUME HERE\nnew\n', before);
    expect(checkHandoffProof('planner', 'planner', since, opts()).reason).toContain('not modified');
  });

  it('refuses without a request, a missing file, or an invalid since', () => {
    expect(checkHandoffProof('planner', 'planner', T0.toISOString(), opts()).reason).toContain(
      'no rotation request',
    );
    writeRotateRequest(boardDir, 'planner', T0);
    expect(checkHandoffProof('planner', 'planner', T0.toISOString(), opts()).reason).toContain(
      'no rotation request',
    );
    writeRotateRequest(boardDir, 'planner', T0, null);
    expect(checkHandoffProof('planner', 'planner', T0.toISOString(), opts()).reason).toContain(
      'does not exist',
    );
    expect(checkHandoffProof('planner', 'planner', 'nope', opts()).reason).toContain('invalid');
  });

  it('markRotation keeps an unsatisfied request and replaces a satisfied one', () => {
    write('## RESUME HERE\nold\n', before);
    const first = markRotation('executor', 'ex-1', opts());
    const later = { ...opts(), now: () => after };
    expect(markRotation('executor', 'ex-1', later).since).toBe(first.since);
    write('## RESUME HERE\nnew\n', after);
    const next = markRotation('executor', 'ex-1', later);
    expect(next.since).toBe(after.toISOString());
    expect(readRotateRequest(boardDir, 'ex-1')?.resumeHash).toBe(next.resumeHash);
  });
});

describe('rotation baseline matches what a handoff write carries over (AISDLC-1448 round 1)', () => {
  it('lastResumeHash hashes the last block and is null without one', () => {
    expect(lastResumeHash('nothing')).toBeNull();
    expect(lastResumeHash('## RESUME HERE a\n## RESUME HERE b')).toBe(
      lastResumeHash('## RESUME HERE b'),
    );
  });

  it('a missing dated planner file takes its baseline from the inherited handoff', () => {
    // Board at <repo>/.ai-sdlc/dispatch; planner handoffs live in <repo>/.claude/memory.
    const memory = path.join(tmp, '.claude', 'memory');
    mkdirSync(memory, { recursive: true });
    const yesterday = path.join(memory, 'project_planner_handoff_2026_11_25.md');
    writeFileSync(yesterday, `${generated('a')}\n## RESUME HERE\nyesterday's notes\n`);
    const plannerOpts = { boardDir, now: () => T0 };
    const { since, resumeHash: base } = markRotation('planner', 'planner', plannerOpts);
    expect(base).not.toBeNull();
    // The handoff turn runs `handoff write` and is interrupted before the RESUME edit: today's
    // file now exists with the inherited block and a newer mtime.
    const later = { ...plannerOpts, now: () => after, archive: false };
    const written = writeHandoff({ role: 'planner', ...later });
    expect(written.file).toContain('project_planner_handoff_2026_11_26.md');
    utimesSync(written.file, after, after);
    expect(checkHandoffProof('planner', 'planner', since, later).reason).toContain('unchanged');
    // A real rewrite is proven.
    const text = readFileSync(written.file, 'utf-8').replace("yesterday's notes", 'OQ-3: B');
    writeFileSync(written.file, text);
    utimesSync(written.file, after, after);
    expect(handoffWrittenSince('planner', 'planner', since, later)).toBe(true);
  });

  it('a file with two blocks takes the last one, which rollArchive keeps', () => {
    const memory = path.join(tmp, '.claude', 'memory');
    mkdirSync(memory, { recursive: true });
    const today = path.join(memory, 'project_planner_handoff_2026_11_26.md');
    writeFileSync(today, `${generated('a')}\n## RESUME HERE\nolder\n\n## RESUME HERE\nlatest\n`);
    utimesSync(today, before, before);
    const plannerOpts = { boardDir, now: () => T0 };
    const { since, resumeHash: base } = markRotation('planner', 'planner', plannerOpts);
    expect(base).toBe(lastResumeHash('## RESUME HERE\nlatest'));
    const later = { ...plannerOpts, now: () => after };
    writeHandoff({ role: 'planner', ...later });
    utimesSync(today, after, after);
    expect(readFileSync(today, 'utf-8')).not.toContain('older');
    expect(checkHandoffProof('planner', 'planner', since, later).reason).toContain('unchanged');
  });

  it('no block anywhere gives a null baseline', () => {
    expect(markRotation('planner', 'planner', { boardDir, now: () => T0 }).resumeHash).toBeNull();
  });
});

describe('unproven rotation alerts (AISDLC-1448)', () => {
  it('appends to rotation.log under the board', () => {
    appendRotationLog(boardDir, T0, 'handoff unproven; not clearing planner');
    expect(readFileSync(rotationLogPath(boardDir), 'utf-8')).toBe(
      `${T0.toISOString()} handoff unproven; not clearing planner\n`,
    );
  });

  it('files one session-rotation escalation and reuses it', () => {
    const id = escalateUnprovenRotation(tmp, 'proj-planner', 'unchanged', T0);
    expect(escalateUnprovenRotation(tmp, 'proj-planner', 'unchanged', T0)).toBe(id);
    const open = listDecisions({ workDir: tmp }).decisions.filter(
      (d) => d.metadata.scope === rotationScope('proj-planner'),
    );
    expect(open).toHaveLength(1);
  });
});

describe('withdrawGoneRotations (AISDLC-1770)', () => {
  const entry = (name: string, taskId?: string) => ({
    name,
    role: 'executor' as const,
    tmuxSession: name,
    tmuxWindow: name,
    paneId: '',
    pid: 1,
    model: 'sonnet',
    permissionMode: 'default',
    startedAt: T0.toISOString(),
    status: 'running' as const,
    ...(taskId ? { taskId } : {}),
  });
  const roster = (...sessions: ReturnType<typeof entry>[]) =>
    writeRoster(boardDir, { schemaVersion: 'v1', sessions });
  const lifecycle = (id: string) =>
    listDecisions({ workDir: tmp }).decisions.find((d) => d.metadata.id === id)?.status.lifecycle;
  const events = (id: string) =>
    listDecisions({ workDir: tmp }).decisions.find((d) => d.metadata.id === id)?.decisionLog.length;

  it('withdraws once when the session has left the roster, and keeps a live one', () => {
    const gone = escalateUnprovenRotation(tmp, 'executor-alpha', 'unchanged', T0);
    const alive = escalateUnprovenRotation(tmp, 'executor-beta', 'unchanged', T0);
    roster(entry('executor-beta'));

    expect(withdrawGoneRotations(tmp, boardDir, T0)).toEqual([gone]);
    expect(lifecycle(gone)).toBe('withdrawn');
    expect(lifecycle(alive)).toBe('open');
    const written = events(gone);
    expect(withdrawGoneRotations(tmp, boardDir, T0)).toEqual([]);
    expect(events(gone)).toBe(written);
  });

  it('withdraws once when the session is under its threshold again (AISDLC-1793)', () => {
    const under = escalateUnprovenRotation(tmp, 'executor-alpha', 'unchanged', T0);
    const over = escalateUnclearedRotation(tmp, 'executor-beta', T0);
    roster(entry('executor-alpha'), entry('executor-beta'));
    const measured = () => new Set(['executor-alpha']);

    expect(withdrawGoneRotations(tmp, boardDir, T0, measured)).toEqual([under]);
    expect(lifecycle(over)).toBe('open');
    const written = events(under);
    expect(withdrawGoneRotations(tmp, boardDir, T0, measured)).toEqual([]);
    expect(events(under)).toBe(written);
  });

  it('does not measure the sessions when no rotation decision is open', () => {
    roster(entry('executor-alpha'));
    let reads = 0;
    withdrawGoneRotations(tmp, boardDir, T0, () => {
      reads++;
      return new Set();
    });
    expect(reads).toBe(0);
  });

  it('withdraws when the task of the session has a success verdict', () => {
    const name = 'ai-sdlc-executor-aisdlc-7';
    const id = escalateUnprovenRotation(tmp, name, 'unchanged', T0);
    roster(entry(name, 'AISDLC-7'));
    expect(withdrawGoneRotations(tmp, boardDir, T0)).toEqual([]);

    mkdirSync(path.join(boardDir, 'done'), { recursive: true });
    const verdict = (completedAt: Date) =>
      writeFileSync(
        path.join(boardDir, 'done', 'AISDLC-7.verdict.json'),
        JSON.stringify({
          schemaVersion: 'v1',
          taskId: 'AISDLC-7',
          outcome: 'success',
          workerId: name,
          completedAt: completedAt.toISOString(),
        }),
      );
    // A verdict of an earlier attempt says nothing about this session.
    verdict(new Date(T0.getTime() - 60_000));
    expect(withdrawGoneRotations(tmp, boardDir, T0)).toEqual([]);

    verdict(T0);
    expect(withdrawGoneRotations(tmp, boardDir, T0)).toEqual([id]);
  });

  it('keeps every decision when the roster is missing or has a rejected entry', () => {
    const id = escalateUnprovenRotation(tmp, 'executor-alpha', 'unchanged', T0);
    expect(withdrawGoneRotations(tmp, boardDir, T0)).toEqual([]);
    writeFileSync(
      path.join(boardDir, 'hierarchy.json'),
      JSON.stringify({ schemaVersion: 'v1', sessions: [{}] }),
    );
    expect(withdrawGoneRotations(tmp, boardDir, T0)).toEqual([]);
    expect(lifecycle(id)).toBe('open');
  });
});

describe('pending operator question and dying transcript (AISDLC-1448)', () => {
  const rec = (role: string, content: unknown) =>
    JSON.stringify({ type: role, message: { role, content } });

  it('is pending while an AskUserQuestion has no tool_result', () => {
    const t = path.join(tmp, 't.jsonl');
    const ask = rec('assistant', [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion' }]);
    writeFileSync(t, `${ask}\nnot json tool_use\n`);
    expect(pendingOperatorQuestion(t)).toBe(true);
    writeFileSync(t, `${ask}\n${rec('user', [{ type: 'tool_result', tool_use_id: 'q1' }])}\n`);
    expect(pendingOperatorQuestion(t)).toBe(false);
    expect(pendingOperatorQuestion(undefined)).toBe(false);
    expect(pendingOperatorQuestion(path.join(tmp, 'missing.jsonl'))).toBe(false);
  });

  it('records the dying transcript and reads it back', () => {
    expect(recordDyingTranscript(boardDir, 'planner', {}, T0)).toBeUndefined();
    recordDyingTranscript(boardDir, 'planner', { file: '/t/old.jsonl', sessionId: 'old' }, T0);
    expect(readDyingTranscript(boardDir, 'planner')).toEqual({
      file: '/t/old.jsonl',
      sessionId: 'old',
      at: T0.toISOString(),
    });
    expect(readDyingTranscript(boardDir, 'nobody')).toBeUndefined();
  });
});
