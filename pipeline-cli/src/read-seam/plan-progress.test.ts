import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import * as reader from '../backlog/reader.js';
import { listRfcs, rfcDetail } from './rfcs.js';

vi.mock('../backlog/reader.js', async (original) => {
  const actual = await original<typeof import('../backlog/reader.js')>();
  return { ...actual, readBacklogTasks: vi.fn(actual.readBacklogTasks) };
});

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'plan-progress-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  while (dirs.length) removeFixtureDir(dirs.pop()!);
});

function put(root: string, file: string, body: string): void {
  mkdirSync(join(root, file, '..'), { recursive: true });
  writeFileSync(join(root, file), body);
}

function plan(root: string, n: number, lifecycle: string, questions: string[] = []): void {
  const oqs = questions.length ? `\n## Open Questions\n\n${questions.join('\n')}\n` : '';
  put(
    root,
    `spec/rfcs/RFC-${String(n).padStart(4, '0')}-p.md`,
    `---\ntitle: P${n}\nlifecycle: ${lifecycle}\n---\n# P\n${oqs}`,
  );
}

function task(root: string, id: string, rfc: number, extra = '', done = false): void {
  put(
    root,
    `backlog/${done ? 'completed' : 'tasks'}/${id} - t.md`,
    `---\nid: ${id}\ntitle: ${id}\nstatus: ${done ? 'Done' : 'To Do'}\nlabels:\n  - rfc-${String(rfc).padStart(4, '0')}\n${extra}---\n`,
  );
}

const board = '.ai-sdlc/dispatch';

function manifest(root: string, sub: string, taskId: string, extra: object = {}): void {
  put(
    root,
    `${board}/${sub}/${taskId}.dispatch.json`,
    JSON.stringify({ taskId, dispatchedAt: '2026-01-01T00:00:00Z', ...extra }),
  );
}

function verdict(root: string, sub: 'done' | 'failed', taskId: string): void {
  put(
    root,
    `${board}/${sub}/${taskId}.verdict.json`,
    JSON.stringify({ taskId, outcome: sub === 'done' ? 'success' : 'failed' }),
  );
}

function item(root: string, id: string) {
  const found = listRfcs(root).items.find((i) => i.id === id);
  if (!found) throw new Error(`no ${id}`);
  return found;
}

describe('plan stage and next step', () => {
  it('derives every stage', () => {
    const root = tmp();
    plan(root, 1, 'Superseded');
    plan(root, 2, 'Implemented');
    plan(root, 3, 'Draft', ['1. OQ-1 — done?\n   **Resolution:** yes', '2. OQ-2 — **which** way?']);
    task(root, 'T-3', 3);
    plan(root, 4, 'Signed Off');
    task(root, 'T-4', 4);
    plan(root, 5, 'Draft');
    plan(root, 6, 'Signed Off');
    plan(root, 7, 'Draft');
    task(root, 'T-7', 7, '', true);
    plan(root, 8, 'Signed Off');
    task(root, 'T-8', 8, '', true);

    expect(item(root, 'RFC-0001')).toMatchObject({ stage: 'retired', next: { kind: 'none' } });
    expect(item(root, 'RFC-0002')).toMatchObject({ stage: 'implemented', next: { kind: 'none' } });
    expect(item(root, 'RFC-0003')).toMatchObject({
      stage: 'decide',
      openQuestions: 1,
      taskTotal: 1,
      landedCount: 0,
      next: { kind: 'answer-question', id: 'OQ-2', text: 'Answer OQ-2: which way?' },
    });
    expect(item(root, 'RFC-0004')).toMatchObject({
      stage: 'building',
      next: { kind: 'queue-task', id: 'T-4' },
    });
    expect(item(root, 'RFC-0005')).toMatchObject({
      stage: 'no-tasks',
      next: { kind: 'sign-off' },
    });
    expect(item(root, 'RFC-0006')).toMatchObject({
      stage: 'no-tasks',
      next: { kind: 'file-tasks' },
    });
    expect(item(root, 'RFC-0007')).toMatchObject({
      stage: 'close',
      taskTotal: 1,
      landedCount: 1,
      next: { kind: 'sign-off' },
    });
    expect(item(root, 'RFC-0008')).toMatchObject({
      stage: 'close',
      next: { kind: 'mark-implemented' },
    });
  });

  it('picks the building step in order: failed, running, ready, not queued, blocked', () => {
    const root = tmp();
    plan(root, 1, 'Signed Off');
    task(root, 'T-1', 1, 'blocked:\n  reason: waits for legal\n');
    const next = () => item(root, 'RFC-0001').next;
    expect(next()).toEqual({
      kind: 'blocked-task',
      id: 'T-1',
      text: 'T-1 is blocked: waits for legal',
    });
    task(root, 'T-2', 1);
    expect(next()).toMatchObject({ kind: 'queue-task', id: 'T-2' });
    task(root, 'T-3', 1);
    manifest(root, 'queue', 'T-3');
    expect(next()).toMatchObject({ kind: 'claim-task', id: 'T-3' });
    task(root, 'T-4', 1);
    manifest(root, 'inflight', 'T-4');
    expect(next()).toMatchObject({ kind: 'running-task', id: 'T-4', text: 'T-4 is running' });
    task(root, 'T-5', 1);
    verdict(root, 'failed', 'T-5');
    expect(next()).toMatchObject({ kind: 'failed-task', id: 'T-5' });
  });

  it('reads held, parked, delivered and requeued board states', () => {
    const root = tmp();
    for (const n of [1, 2, 3, 4, 5]) {
      plan(root, n, 'Signed Off');
      task(root, `T-${n}`, n, n === 5 ? 'dispatchable: false\n' : '');
    }
    manifest(root, 'queue', 'T-1', { after: ['T-9'] });
    manifest(root, 'blocked', 'T-2', { block: { reason: 'planner park' } });
    verdict(root, 'done', 'T-3');
    verdict(root, 'failed', 'T-4');
    manifest(root, 'queue', 'T-4');
    expect(item(root, 'RFC-0001').next.text).toBe('T-1 is blocked: task T-9 is not on the board');
    expect(item(root, 'RFC-0002').next.text).toBe('T-2 is blocked: planner park');
    expect(item(root, 'RFC-0003').next.text).toBe('T-3 is waiting to land');
    expect(item(root, 'RFC-0004').next.kind).toBe('claim-task');
    expect(item(root, 'RFC-0005').next.text).toBe('T-5 is blocked: not dispatchable');
  });

  it('keeps an implemented plan with open follow-up tasks implemented', () => {
    const root = tmp();
    plan(root, 1, 'Implemented', ['1. Q1 — later?']);
    task(root, 'T-1', 1);
    verdict(root, 'failed', 'T-1');
    expect(item(root, 'RFC-0001')).toMatchObject({
      stage: 'implemented',
      taskTotal: 1,
      landedCount: 0,
      next: { kind: 'none' },
    });
    expect(listRfcs(root).nextPlanId).toBeNull();
  });

  it('returns the same counts, stage and next step from list and detail', () => {
    const root = tmp();
    plan(root, 1, 'Signed Off');
    task(root, 'T-1', 1);
    task(root, 'T-2', 1, '', true);
    manifest(root, 'inflight', 'T-1');
    plan(root, 2, 'Draft', ['1. Q1 — why?']);
    put(root, '.ai-sdlc/adopter-authoring.yaml', 'plans:\n  docsDir: docs\n');
    put(root, 'docs/doc-1 - D.md', '---\nid: doc-1\ntitle: D\n---\n');
    for (const listed of listRfcs(root).items) {
      const detail = rfcDetail(root, listed.id);
      if (!detail.ok) throw new Error('expected ok');
      const { taskTotal, landedCount, stage, next } = listed;
      expect(detail).toMatchObject({ taskTotal, landedCount, stage });
      expect(detail.next).toEqual(next);
    }
  });

  it('reads the backlog once per list call', () => {
    const root = tmp();
    for (const n of [1, 2, 3]) {
      plan(root, n, 'Signed Off');
      task(root, `T-${n}`, n);
      manifest(root, 'queue', `T-${n}`, { after: ['T-9'] });
    }
    vi.mocked(reader.readBacklogTasks).mockClear();
    expect(listRfcs(root).total).toBe(3);
    expect(reader.readBacklogTasks).toHaveBeenCalledTimes(1);
  });

  it('counts stages over all plans when the page is cut, without retired plans', () => {
    const root = tmp();
    plan(root, 1, 'Superseded');
    plan(root, 2, 'Implemented');
    plan(root, 3, 'Draft');
    plan(root, 4, 'Draft', ['1. Q1 — why?']);
    plan(root, 5, 'Signed Off');
    task(root, 'T-5', 5);
    const page = listRfcs(root, { limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(5);
    expect(page.stages).toEqual({
      implemented: 1,
      decide: 1,
      building: 1,
      'no-tasks': 1,
      close: 0,
    });
  });

  it('chooses the next plan: failed task, open question, ready to build, ready to close', () => {
    const root = tmp();
    const nextId = () => listRfcs(root, { limit: 1 }).nextPlanId;
    plan(root, 1, 'Draft');
    expect(nextId()).toBeNull();
    plan(root, 2, 'Signed Off');
    task(root, 'T-2', 2, '', true);
    expect(nextId()).toBe('RFC-0002');
    plan(root, 3, 'Signed Off');
    task(root, 'T-3', 3);
    expect(nextId()).toBe('RFC-0003');
    plan(root, 4, 'Draft', ['1. Q1 — why?']);
    expect(nextId()).toBe('RFC-0004');
    plan(root, 5, 'Signed Off');
    task(root, 'T-5', 5);
    verdict(root, 'failed', 'T-5');
    expect(nextId()).toBe('RFC-0005');
  });

  it('does not fail on a missing or broken board directory', () => {
    const root = tmp();
    plan(root, 1, 'Signed Off');
    task(root, 'T-1', 1);
    expect(item(root, 'RFC-0001').next.kind).toBe('queue-task');
    put(root, board, 'not a directory');
    expect(item(root, 'RFC-0001').next.kind).toBe('queue-task');
    expect(rfcDetail(root, 'RFC-0001')).toMatchObject({ next: { kind: 'queue-task' } });
  });
});
