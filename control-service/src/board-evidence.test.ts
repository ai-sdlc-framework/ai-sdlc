import { createHash } from 'node:crypto';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ControlClient, type ControlEvent } from '@ai-sdlc/control-contract';
import { open } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs, snapshot, type Fixture } from './__test-helpers/fixture.js';
import { settle, untilEvent } from './__test-helpers/settle.js';
import { startControlService, type ControlService } from './server.js';

let fx: Fixture;
let service: ControlService;
let client: ControlClient;
let close: () => void;

const DEBOUNCE = 100;

function put(sub: string, name: string, body: unknown, ageSeconds = 0): void {
  const file = path.join(fx.board, sub, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(body));
  const at = new Date(Date.now() - ageSeconds * 1000);
  utimesSync(file, at, at);
}

const manifest = (taskId: string, over: Record<string, unknown> = {}) => ({
  schemaVersion: 'v1',
  taskId,
  branch: `ai-sdlc/${taskId}`,
  worktree: `.worktrees/${taskId}`,
  baseSha: 'abc',
  workerKind: 'any',
  dispatchedAt: '2026-12-13T00:00:00.000Z',
  dispatchedBy: 'test',
  spec: { taskFile: `backlog/tasks/${taskId} - task.md`, verifyCommands: [] },
  ...over,
});

const verdict = (taskId: string, over: Record<string, unknown> = {}) => ({
  schemaVersion: 'v1',
  taskId,
  outcome: 'success',
  completedAt: '2026-12-13T00:00:00.000Z',
  workerId: 'w',
  ...over,
});

const ledger = (over: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  ref: 'DEC-0001',
  draftSha256: 'a'.repeat(64),
  researchedBy: 'Explore (sonnet)',
  researchedAt: '2026-12-13T00:00:00.000Z',
  entries: [
    {
      id: 'f1',
      claim: 'The README names a project',
      kind: 'fact',
      status: 'checked',
      source: { file: 'README.md', line: 1, quote: 'a project' },
    },
    {
      id: 'f2',
      claim: 'A quote that is not in the file',
      kind: 'fact',
      status: 'checked',
      source: { file: 'README.md', line: 1, quote: 'not there at all' },
    },
  ],
  ...over,
});

function putLedger(id: string, text: string): void {
  const dir = path.join(fx.root, '.ai-sdlc', 'decisions', 'evidence');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${id}.json`), text);
}

beforeAll(async () => {
  fx = createFixture();
  mkdirSync(path.join(fx.root, 'backlog', 'tasks'), { recursive: true });
  // A queued task whose task file cannot be read is held (AISDLC-1982), so each one has a file.
  for (const [id, title] of [
    ['AISDLC-20', 'A held task'],
    ['AISDLC-21', 'A free task'],
  ]) {
    writeFileSync(
      path.join(fx.root, 'backlog', 'tasks', `${id} - task.md`),
      `---\nid: ${id}\ntitle: '${title}'\n---\n`,
    );
  }
  service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    debounceMs: DEBOUNCE,
  });
  const o = await open(service, { onEvent: () => undefined });
  close = () => o.ws.close();
  client = o.client;
  await client.connect();
});
afterAll(async () => {
  close();
  await service.close();
  removeTmpDirs();
});

describe('decisions.evidence (AC1)', () => {
  it('returns the claims, sources, results and overall result of a ledger', async () => {
    putLedger('DEC-0001', JSON.stringify(ledger()));
    const r = await client.call('decisions.evidence', { decisionId: 'DEC-0001' });
    if (r.status !== 'ledger') throw new Error('expected a ledger');
    expect(r.researchedBy).toBe('Explore (sonnet)');
    expect(r.claims.map((c) => [c.id, c.kind, c.result])).toEqual([
      ['f1', 'fact', 'passed'],
      ['f2', 'fact', 'failed'],
    ]);
    expect(r.claims[0]!.source).toEqual({ file: 'README.md', line: 1, quote: 'a project' });
    expect(r.ok).toBe(false);
    expect(r.failures.length).toBeGreaterThan(0);
  });

  it('returns falsifiedBy and restsOn of an assumption, within their bounds', async () => {
    const base = ledger().entries[0];
    putLedger(
      'DEC-0001',
      JSON.stringify(
        ledger({
          entries: [
            base,
            {
              id: 'a1',
              claim: 'It stays small',
              kind: 'assumption',
              status: 'assumed',
              restsOn: Array.from({ length: 80 }, (_, i) => (i === 0 ? 'f1' : `x${i}`)),
              falsifiedBy: 'y'.repeat(5000),
            },
            { id: 'a2', claim: 'No extras', kind: 'assumption', restsOn: [7, 'f1'] },
          ],
        }),
      ),
    );
    const r = await client.call('decisions.evidence', { decisionId: 'DEC-0001' });
    if (r.status !== 'ledger') throw new Error('expected a ledger');
    const [fact, a1, a2] = r.claims;
    expect(fact).not.toHaveProperty('falsifiedBy');
    expect(fact).not.toHaveProperty('restsOn');
    expect(a1!.falsifiedBy).toHaveLength(1000);
    expect(a1!.restsOn).toHaveLength(50);
    expect(a1!.restsOn![0]).toBe('f1');
    expect(a2!.restsOn).toEqual(['f1']);
    expect(a2).not.toHaveProperty('falsifiedBy');
  });

  it('marks a claim passed when the checker finds nothing wrong with it', async () => {
    putLedger('DEC-0001', JSON.stringify(ledger({ entries: [ledger().entries[0]] })));
    const r = await client.call('decisions.evidence', { decisionId: 'DEC-0001' });
    if (r.status !== 'ledger') throw new Error('expected a ledger');
    const failed = r.failures.filter((f) => f.entry === 'f1');
    expect(failed).toEqual([]);
    expect(r.claims[0]).toMatchObject({ id: 'f1', result: 'passed' });
  });

  it('returns an explicit no-ledger result, not an error', async () => {
    expect(await client.call('decisions.evidence', { decisionId: 'DEC-0002' })).toEqual({
      status: 'no-ledger',
      decisionId: 'DEC-0002',
      draft: null,
    });
    expect(await client.call('decisions.evidence', { decisionId: '../../etc/passwd' })).toEqual({
      status: 'no-ledger',
      decisionId: '../../etc/passwd',
      draft: null,
    });
  });

  it('returns the stored draft of a decision, and null for one without (AISDLC-1664)', async () => {
    const draft = 'What to pick.\n';
    const draftSha256 = createHash('sha256').update('What to pick.').digest('hex');
    putLedger('DEC-0006', JSON.stringify(ledger({ draft, draftSha256 })));
    putLedger('DEC-0007', JSON.stringify(ledger()));
    const read = async (decisionId: string) =>
      (await client.call('decisions.evidence', { decisionId })).draft;
    expect(await read('DEC-0006')).toBe(draft);
    expect(await read('DEC-0007')).toBeNull();
  });

  it('returns a typed error naming the decision for a malformed ledger', async () => {
    putLedger('DEC-0003', '{ not json');
    putLedger('DEC-0004', '[1,2]');
    const a = await client.call('decisions.evidence', { decisionId: 'DEC-0003' });
    expect(a).toMatchObject({ status: 'malformed', decisionId: 'DEC-0003' });
    expect(a.status === 'malformed' && a.message).toContain('DEC-0003');
    const b = await client.call('decisions.evidence', { decisionId: 'DEC-0004' });
    expect(b).toMatchObject({ status: 'malformed', decisionId: 'DEC-0004' });
  });

  it('reports a ledger whose entries are not objects without crashing', async () => {
    putLedger('DEC-0005', JSON.stringify({ entries: [1, { id: 'x' }] }));
    const r = await client.call('decisions.evidence', { decisionId: 'DEC-0005' });
    if (r.status !== 'ledger') throw new Error('expected a ledger');
    expect(r.ok).toBe(false);
    expect(r.claims).toHaveLength(2);
    expect(r.claims[0]).toMatchObject({ id: '#1', result: 'failed' });
  });
});

describe('hierarchy.boardItems (AC2, AC3, AC6)', () => {
  it('lists queued, inflight, done and failed items with their fields, newest done first, paged', async () => {
    put('queue', 'AISDLC-20.dispatch.json', manifest('AISDLC-20', { after: ['AISDLC-19'] }));
    put('queue', 'AISDLC-21.dispatch.json', manifest('AISDLC-21'));
    put('inflight', 'AISDLC-22.dispatch.json', manifest('AISDLC-22', { workerId: 'exec-1' }));
    put('done', 'AISDLC-30.verdict.json', verdict('AISDLC-30', { prUrl: 'https://x/pull/1' }), 300);
    put('done', 'AISDLC-31.verdict.json', verdict('AISDLC-31', { notes: 'ok' }), 100);
    put('done', 'AISDLC-32.verdict.json', verdict('AISDLC-32'), 200);
    put(
      'failed',
      'AISDLC-40.verdict.json',
      verdict('AISDLC-40', { outcome: 'failed', notes: 'tests red', prUrl: 'https://x/pull/2' }),
    );
    put(
      'failed',
      'AISDLC-41.diagnostic.json',
      verdict('AISDLC-41', { outcome: 'stale-worker' }),
      50,
    );

    const all = await client.call('hierarchy.boardItems', {});
    expect(all.total).toBe(8);
    const byId = new Map(all.items.map((i) => [i.taskId, i]));
    expect(byId.get('AISDLC-20')).toMatchObject({
      state: 'queued',
      title: 'A held task',
      held: true,
      waitsOn: ['AISDLC-19'],
    });
    expect(byId.get('AISDLC-20')!.heldReason).toBeTruthy();
    expect(byId.get('AISDLC-21')!.held).toBeUndefined();
    expect(byId.get('AISDLC-22')).toMatchObject({ state: 'inflight', executor: 'exec-1' });
    expect(byId.get('AISDLC-40')).toMatchObject({
      state: 'failed',
      outcome: 'failed',
      notes: 'tests red',
      prUrl: 'https://x/pull/2',
    });

    const done = await client.call('hierarchy.boardItems', { state: 'done' });
    expect(done.items.map((i) => i.taskId)).toEqual(['AISDLC-31', 'AISDLC-32', 'AISDLC-30']);
    expect(done.items[0]).toMatchObject({ notes: 'ok' });

    const first = await client.call('hierarchy.boardItems', { state: 'done', limit: 2 });
    expect(first.items.map((i) => i.taskId)).toEqual(['AISDLC-31', 'AISDLC-32']);
    expect(first.cursor).toBe('2');
    const second = await client.call('hierarchy.boardItems', {
      state: 'done',
      limit: 2,
      cursor: first.cursor!,
    });
    expect(second.items.map((i) => i.taskId)).toEqual(['AISDLC-30']);
    expect(second.cursor).toBeNull();

    const failed = await client.call('hierarchy.boardItems', { state: 'failed' });
    expect(failed.items.map((i) => i.taskId)).toEqual(['AISDLC-40', 'AISDLC-41']);
  });

  it('shows a blocked manifest as a held queued item with its reason', async () => {
    put('blocked', 'AISDLC-50.dispatch.json', manifest('AISDLC-50', { blockedBy: 'DEC-0100' }));
    const r = await client.call('hierarchy.boardItems', { state: 'queued' });
    const item = r.items.find((i) => i.taskId === 'AISDLC-50');
    expect(item).toMatchObject({ state: 'queued', held: true });
    expect(item!.heldReason).toContain('DEC-0100');
  });

  it('sends a change to the board directory as an event, and the list read after it shows it', async () => {
    // A service of its own: an earlier test's late write cannot count as this test's event.
    const own = createFixture();
    const events: ControlEvent[] = [];
    const svc = await startControlService({
      projectRoot: own.root,
      port: 0,
      tokenFile: own.tokenFile,
      home: own.home,
      debounceMs: DEBOUNCE,
    });
    const o = await open(svc, { onEvent: (e) => events.push(e) });
    try {
      await o.client.connect();
      await settle(() => events.length, DEBOUNCE);
      events.length = 0;
      const file = path.join(own.board, 'done', 'AISDLC-60.verdict.json');
      mkdirSync(path.dirname(file), { recursive: true });
      await untilEvent(
        () => events.some((e) => e.source === 'board'),
        () => writeFileSync(file, JSON.stringify(verdict('AISDLC-60'))),
        DEBOUNCE,
      );
      const r = await o.client.call('hierarchy.boardItems', { state: 'done', limit: 1 });
      expect(r.items[0]!.taskId).toBe('AISDLC-60');
    } finally {
      o.ws.close();
      await svc.close();
    }
  });

  it('writes no file for either call', async () => {
    const before = snapshot(fx.root);
    await client.call('hierarchy.boardItems', {});
    await client.call('decisions.evidence', { decisionId: 'DEC-0001' });
    await client.call('decisions.evidence', { decisionId: 'DEC-0003' });
    expect(snapshot(fx.root)).toEqual(before);
  });
});
