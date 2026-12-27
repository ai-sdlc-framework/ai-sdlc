/**
 * AISDLC-1701: `list`, `orient` and the open/settled page split treat every closed
 * lifecycle alike. No event moves a decision to `archived` yet, so the list is stubbed.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildDecisionsCli, listDecisionsPage } from './decisions.js';
import { runHierarchyCli } from './hierarchy.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const LIFECYCLES = ['open', 'answered', 'superseded', 'archived', 'withdrawn'] as const;

/** When set, the listed decisions, in place of one per lifecycle. */
const stub = vi.hoisted(() => ({
  rows: null as null | { n: number; lifecycle: string; updated: number; timebox?: boolean }[],
}));

vi.mock('../decisions/projection.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../decisions/projection.js')>();
  return {
    ...real,
    listDecisions: () => ({
      skipped: 0,
      skippedFiles: [],
      decisions: (
        stub.rows ??
        LIFECYCLES.map((lifecycle, i) => ({ n: i + 1, lifecycle, updated: i + 1, timebox: false }))
      ).map(({ n, lifecycle, updated, timebox }) => {
        const id = `DEC-${String(n).padStart(4, '0')}`;
        const d = real
          .foldDecisionEvents([
            makeDecisionOpenedEvent({
              decisionId: id,
              source: 'ad-hoc',
              scope: 'workspace',
              summary: `is ${lifecycle}`,
              options: [{ id: 'a', description: 'a' }],
              now: new Date(Date.UTC(2026, 0, n)),
            }),
          ])
          .get(id)!;
        return {
          ...d,
          metadata: { ...d.metadata, updated: new Date(Date.UTC(2026, 1, updated)).toISOString() },
          status: {
            ...d.status,
            lifecycle: lifecycle as typeof d.status.lifecycle,
            ...(timebox ? { timeboxExpiresAt: '2026-01-01T00:00:00.000Z' } : {}),
          },
        };
      }),
    }),
  };
});

const savedArgv = process.argv;
const savedFlag = process.env.AI_SDLC_DECISION_CATALOG;
let tmp: string;
let out: string[];

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cli-dec-closed-'));
  out = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((c) => {
    out.push(String(c));
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  process.env.AI_SDLC_DECISION_CATALOG = 'experimental';
});

afterEach(() => {
  stub.rows = null;
  process.argv = savedArgv;
  if (savedFlag === undefined) delete process.env.AI_SDLC_DECISION_CATALOG;
  else process.env.AI_SDLC_DECISION_CATALOG = savedFlag;
  vi.restoreAllMocks();
  removeFixtureDir(tmp);
});

async function list(...args: string[]): Promise<string> {
  out = [];
  process.argv = ['node', 'cli-decisions', '--work-dir', tmp, 'list', ...args];
  await buildDecisionsCli().parseAsync();
  return out.join('');
}

describe('closed decisions are not shown as open (AISDLC-1701)', () => {
  it('list hides all four closed lifecycles and counts them', async () => {
    const json = JSON.parse(await list('--format', 'json'));
    expect(json.decisions.map((d: { metadata: { id: string } }) => d.metadata.id)).toEqual([
      'DEC-0001',
    ]);
    expect(json.hiddenSettled).toBe(4);
    expect(await list('--format', 'table')).toContain('(4 settled decision(s) hidden; pass --all');
  });

  it('list --all shows them', async () => {
    const json = JSON.parse(await list('--all', '--format', 'json'));
    expect(json.decisions).toHaveLength(LIFECYCLES.length);
    expect(json.hiddenSettled).toBe(0);
  });

  it('the page puts every closed decision under settled, after the open one', () => {
    const page = listDecisionsPage({ projectRoot: tmp, limit: 1 });
    expect(page.items.map((d) => d.status.lifecycle)).toEqual(['open']);
    expect(page.total).toBe(LIFECYCLES.length);
  });

  it('the state filter keeps one half, and total and the cursor follow it (AISDLC-1703)', () => {
    const open = listDecisionsPage({ projectRoot: tmp, state: 'open', limit: 1 });
    expect(open.items.map((d) => d.status.lifecycle)).toEqual(['open']);
    expect(open.total).toBe(1);
    expect(open.nextCursor).toBeNull();

    const closed = listDecisionsPage({ projectRoot: tmp, state: 'closed', limit: 3 });
    expect(closed.total).toBe(4);
    expect(closed.nextCursor).toBe('3');
    const rest = listDecisionsPage({
      projectRoot: tmp,
      state: 'closed',
      cursor: closed.nextCursor!,
    });
    expect([...closed.items, ...rest.items].map((d) => d.status.lifecycle).sort()).toEqual([
      'answered',
      'archived',
      'superseded',
      'withdrawn',
    ]);
  });

  it('orient counts and lists only the open decision', async () => {
    const lines: string[] = [];
    const code = await runHierarchyCli(['orient', '--role', 'planner'], {
      boardDir: tmp,
      cwd: tmp,
      env: {},
      resolveRoot: (c: string) => c,
      run: () => ({ status: 1, stdout: '', stderr: '' }),
      registryDir: join(tmp, 'sessions'),
      resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
      loadPolicy: () => ({ forcePushMode: 'lease' as const, operational: [] }),
      now: () => new Date('2026-01-10T00:00:00.000Z'),
      log: (l: string) => lines.push(l),
    });
    expect(code).toBe(0);
    const text = lines.join('\n');
    expect(text).toContain('decisions: 1 open');
    expect(text).toContain('DEC-0001');
    for (const id of ['DEC-0002', 'DEC-0003', 'DEC-0004', 'DEC-0005']) {
      expect(text).not.toContain(id);
    }
  });
});

describe('closed decisions are listed by last change (AISDLC-1764)', () => {
  const ids = (page: { items: { metadata: { id: string } }[] }) =>
    page.items.map((d) => d.metadata.id);

  it('puts the newest change first, also when an older one has a timebox', () => {
    stub.rows = [
      { n: 1, lifecycle: 'answered', updated: 1, timebox: true },
      { n: 2, lifecycle: 'answered', updated: 3 },
      { n: 3, lifecycle: 'withdrawn', updated: 2 },
    ];
    expect(ids(listDecisionsPage({ projectRoot: tmp, state: 'closed' }))).toEqual([
      'DEC-0002',
      'DEC-0003',
      'DEC-0001',
    ]);
  });

  it('breaks a tie by the highest id number, and pages return each decision once', () => {
    stub.rows = [9999, 2, 10000, 10].map((n) => ({ n, lifecycle: 'answered', updated: 1 }));
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = listDecisionsPage({ projectRoot: tmp, state: 'closed', limit: 1, cursor });
      seen.push(...ids(page));
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(seen).toEqual(['DEC-10000', 'DEC-9999', 'DEC-0010', 'DEC-0002']);
  });

  it('keeps the urgency order of open decisions, ahead of the closed ones', () => {
    stub.rows = [
      { n: 1, lifecycle: 'open', updated: 1 },
      { n: 2, lifecycle: 'answered', updated: 9 },
      { n: 3, lifecycle: 'open', updated: 5 },
      { n: 4, lifecycle: 'open', updated: 2, timebox: true },
    ];
    // Urgency first, then oldest opened; the last change does not move an open one.
    const open = ['DEC-0004', 'DEC-0001', 'DEC-0003'];
    expect(ids(listDecisionsPage({ projectRoot: tmp, state: 'open' }))).toEqual(open);
    expect(ids(listDecisionsPage({ projectRoot: tmp }))).toEqual([...open, 'DEC-0002']);
  });
});
