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

vi.mock('../decisions/projection.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../decisions/projection.js')>();
  return {
    ...real,
    listDecisions: () => ({
      skipped: 0,
      skippedFiles: [],
      decisions: LIFECYCLES.map((lifecycle, i) => {
        const id = `DEC-000${i + 1}`;
        const d = real
          .foldDecisionEvents([
            makeDecisionOpenedEvent({
              decisionId: id,
              source: 'ad-hoc',
              scope: 'workspace',
              summary: `is ${lifecycle}`,
              options: [{ id: 'a', description: 'a' }],
              now: new Date(Date.UTC(2026, 0, i + 1)),
            }),
          ])
          .get(id)!;
        return { ...d, status: { ...d.status, lifecycle } };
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
