import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readCallNames, calls, type ControlClient } from '@ai-sdlc/control-contract';
import { open } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs, type Fixture } from './__test-helpers/fixture.js';
import { requestsFor } from './__test-helpers/requests.js';
import { fakeRunner } from './__test-helpers/run.js';
import { startControlService, type ControlService } from './server.js';

let fx: Fixture;
let service: ControlService;
let client: ControlClient;
let close: () => void;

beforeAll(async () => {
  fx = createFixture();
  service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    run: fakeRunner({ sessions: ['ai-sdlc-executor-aisdlc-1'] }).run,
  });
  const o = await open(service);
  client = o.client;
  close = () => o.ws.close();
  await client.connect();
});
afterAll(async () => {
  close();
  await service.close();
  removeTmpDirs();
});

const requests = () => requestsFor(fx);

describe('every read call of the seven seams, over one WebSocket connection (AC2)', () => {
  it('has a request and a response schema for every call, and a test request for each', () => {
    expect(Object.keys(requests()).sort()).toEqual([...readCallNames].sort());
    for (const name of readCallNames) {
      expect(calls[name].request).toBeDefined();
      expect(calls[name].response).toBeDefined();
    }
  });

  it.each(readCallNames)('%s returns a response that parses against its schema', async (name) => {
    const req = requests()[name];
    // The client parses the response with the call's schema; a mismatch rejects.
    const res = await client.call(name, req as never);
    expect(calls[name].response.safeParse(res).success).toBe(true);
  });

  it('serves the content of the fixture, not an empty shape', async () => {
    expect(await client.call('meta', {})).toMatchObject({
      contractVersion: '1.20.0',
      project: service.projectId,
    });
    expect((await client.call('hierarchy.roster', {})).total).toBe(2);
    expect((await client.call('hierarchy.status', {})).total).toBe(2);
    expect(await client.call('hierarchy.boardCounts', {})).toEqual({
      queued: 0,
      inflight: 0,
      done: 0,
      failed: 0,
    });
    expect((await client.call('hierarchy.heldPrs', {})).total).toBe(2);
    expect((await client.call('hierarchy.watchdog', {})).report?.rows).toEqual([]);
    expect(
      (await client.call('hierarchy.paneTail', requests()['hierarchy.paneTail'])).tail,
    ).toMatchObject({
      session: 'ai-sdlc-executor-aisdlc-1',
      truncated: true,
    });
    expect((await client.call('hierarchy.paneTail', { session: 'nobody' })).tail).toBeNull();
    expect((await client.call('decisions.list', {})).total).toBe(1);
    expect(await client.call('decisions.show', { decisionId: 'DEC-9999' })).toEqual({
      found: false,
      decisionId: 'DEC-9999',
    });
    expect((await client.call('knowledge.query', { text: 'gateways' })).total).toBe(4);
    expect((await client.call('knowledge.related', { id: 'n1', depth: 3 })).total).toBe(3);
    expect((await client.call('knowledge.graph', { id: 'n1', depth: 1 })).nodes).toEqual([
      'n1',
      'n2',
    ]);
    const g = await client.call('knowledge.graph', { id: 'n2', depth: 3, maxNodes: 3 });
    expect(g.nodes).toEqual(['n1', 'n2', 'n3']);
    expect(g.nodesLimited).toBe(true);
    expect(g.hidden).toBe(1);
    expect(g.summaries.map((x) => [x.id, x.distance])).toEqual([
      ['n1', 1],
      ['n2', 0],
      ['n3', 1],
    ]);
    expect(g.summaries[1]).toMatchObject({
      title: 'entry n2 about gateways',
      trunk: 'systems',
      type: 'fact',
      authority: 'inferred',
      confidence: 0.7,
      superseded: false,
      supersededBy: null,
    });
    const tree = await client.call('knowledge.tree', { trunk: 'systems', type: 'fact', limit: 3 });
    expect(tree.total).toBe(4);
    expect(tree.items.map((x) => x.id)).toEqual(['n1', 'n2', 'n3']);
    expect(tree.nextOffset).toBe(3);
    expect(tree.trunks.find((t) => t.trunk === 'systems')).toEqual({
      trunk: 'systems',
      count: 4,
      types: [{ type: 'fact', count: 4 }],
    });
    const one = (await client.call('knowledge.get', { id: 'n3' })).entry;
    expect(one).toMatchObject({ id: 'n3', value: 'entry n3 about gateways', source: 'src/n3.ts' });
    expect(one?.relations.map((r) => [r.id, r.direction])).toEqual([
      ['n4', 'out'],
      ['n2', 'in'],
    ]);
    expect((await client.call('knowledge.get', { id: 'nope' })).entry).toBeNull();
    expect((await client.call('backlog.list', { state: 'open' })).total).toBe(2);
    expect((await client.call('backlog.list', { state: 'completed' })).total).toBe(1);
    expect((await client.call('backlog.show', { taskId: 'nope' })).task).toBeNull();
    expect((await client.call('worktrees.list', {})).total).toBe(2);
    const sum = await client.call('worktrees.diffSummary', { worktree: fx.worktree });
    expect(sum).toMatchObject({ ok: true, totalFiles: 1 });
    expect(await client.call('worktrees.diffSummary', { worktree: '/not/a/worktree' })).toEqual({
      ok: false,
      reason: 'not-a-registered-worktree',
    });
    const diff = await client.call('worktrees.fileDiff', requests()['worktrees.fileDiff']);
    expect(diff).toMatchObject({ ok: true, binary: false, truncated: false });
    expect(await client.call('config.files', { name: '../secret' })).toEqual({
      ok: false,
      reason: 'not-a-config-file',
    });
    expect(await client.call('config.files', { name: 'pipeline.yaml' })).toMatchObject({
      ok: true,
      files: [{ name: 'pipeline.yaml' }],
    });
    expect((await client.call('rfcs.list', {})).total).toBe(2);
    expect(await client.call('rfcs.show', { id: 'RFC-9' })).toMatchObject({ ok: false });
    expect((await client.call('memory.list', {})).total).toBe(2);
    expect(await client.call('memory.show', { file: 'nope.md' })).toMatchObject({ ok: false });
  });

  it('reports a failing seam as an error response, and the connection stays usable', async () => {
    const { mkdirSync, mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const path = await import('node:path');
    const broken = mkdtempSync(path.join(tmpdir(), 'control-broken-'));
    mkdirSync(path.join(broken, '.ai-sdlc', 'dispatch'), { recursive: true });
    writeFileSync(path.join(broken, '.ai-sdlc', 'dispatch', 'hierarchy.json'), 'not json');
    const other = await startControlService({
      projectRoot: broken,
      port: 0,
      tokenFile: path.join(broken, 'cfg-token'),
      home: broken,
    });
    const o = await open(other);
    await expect(o.client.call('hierarchy.roster', {})).rejects.toMatchObject({
      code: 'failed',
      message: expect.stringContaining('not valid JSON'),
    });
    expect((await o.client.call('hierarchy.boardCounts', {})).queued).toBe(0);
    o.ws.close();
    await other.close();
    const { rmSync } = await import('node:fs');
    rmSync(broken, { recursive: true, force: true });
  });

  it('refuses a knowledge query when no index was built, and creates none', async () => {
    const { mkdtempSync, writeFileSync, mkdirSync, readdirSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const path = await import('node:path');
    const bare = mkdtempSync(path.join(tmpdir(), 'control-bare-'));
    mkdirSync(path.join(bare, '.ai-sdlc'));
    writeFileSync(path.join(bare, 'x'), 'x');
    const s = await startControlService({
      projectRoot: bare,
      port: 0,
      tokenFile: path.join(bare, 'cfg-token'),
      home: bare,
    });
    const o = await open(s);
    await expect(o.client.call('knowledge.query', { text: 'a' })).rejects.toMatchObject({
      code: 'failed',
      message: expect.stringContaining('retrieval index not found'),
    });
    expect(readdirSync(path.join(bare, '.ai-sdlc'))).toEqual([]);
    o.ws.close();
    await s.close();
    const { rmSync } = await import('node:fs');
    rmSync(bare, { recursive: true, force: true });
  });
});
