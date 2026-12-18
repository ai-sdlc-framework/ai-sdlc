import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { ControlEvent } from '@ai-sdlc/control-contract';
import { open } from './__test-helpers/client.js';
import {
  appendDecision,
  createFixture,
  removeTmpDirs,
  tmpDir,
  type Fixture,
} from './__test-helpers/fixture.js';
import { quiet, settle, sleep, until } from './__test-helpers/settle.js';
import { isOrphaned, watchForOrphaning } from './orphan.js';
import { createReadCache, MAX_CACHED_MS } from './read-cache.js';
import { startControlService, type ControlService } from './server.js';
import { isViewFile } from './view-files.js';
import { startWatcher, type Watcher } from './watcher.js';
import { defaultSeam, type WriteSeam } from './writes.js';

const DEBOUNCE = 250;
let service: ControlService | undefined;
let closeSocket: (() => void) | undefined;
let watcher: Watcher | undefined;

afterEach(async () => {
  closeSocket?.();
  await service?.close();
  watcher?.close();
  service = watcher = closeSocket = undefined;
});
afterAll(() => removeTmpDirs());

async function connected() {
  const fx: Fixture = createFixture();
  mkdirSync(path.join(fx.board, 'landing'), { recursive: true });
  service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    debounceMs: DEBOUNCE,
  });
  const events: ControlEvent[] = [];
  const o = await open(service, { onEvent: (e) => events.push(e) });
  closeSocket = () => o.ws.close();
  await o.client.connect();
  await settle(() => events.length, DEBOUNCE);
  events.length = 0;
  return { fx, events, client: o.client };
}

const UNREAD = [
  'gh-calls.jsonl',
  'tick-log.jsonl',
  'tick-running.json',
  'usage.json',
  'watchdog-report.json',
  'pr-snapshot.json',
  'reconcile.lock',
  'hierarchy.json.tmp-12-34',
  'log/reconcile.log',
  'handoff/module-x.json',
  'landing/planner-routes.json',
  'inflight/AISDLC-1.state.json',
];

describe('an idle service (AISDLC-1638)', () => {
  it('sends nothing for writes to files no view reads, then one event per real burst', async () => {
    const { fx, events } = await connected();
    for (const rel of UNREAD) {
      const file = path.join(fx.board, rel);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `{"n":"${rel}"}`);
    }
    writeFileSync(path.join(fx.root, '.ai-sdlc', '_decisions', 'events.jsonl.lock'), '1');
    await quiet(DEBOUNCE * 4);
    // A directory made just now can be reported itself; no file above may add an event after it.
    events.length = 0;
    for (const rel of UNREAD) writeFileSync(path.join(fx.board, rel), `{"again":"${rel}"}`);
    await quiet(DEBOUNCE * 4);
    expect(events).toEqual([]);

    const written = Date.now();
    for (const n of [1, 2, 3]) writeFileSync(path.join(fx.board, 'queue', `T-${n}.json`), '{}');
    await until(() => events.length >= 1);
    expect(Date.now() - written).toBeGreaterThanOrEqual(DEBOUNCE - 20);
    await settle(() => events.length, DEBOUNCE);
    expect(events.map((e) => e.source)).toEqual(['board']);
  });

  it('answers a board read again after a change the views see', async () => {
    const { fx, events, client } = await connected();
    const count = async () =>
      (await client.call('hierarchy.boardCounts', {}, service!.projectId)).queued;
    const before = await count();
    expect(await count()).toBe(before);
    writeFileSync(
      path.join(fx.board, 'queue', 'AISDLC-9999.dispatch.json'),
      JSON.stringify({ taskId: 'AISDLC-9999', dispatchedAt: '2026-12-15T00:00:00Z' }),
    );
    await until(() => events.length >= 1);
    expect(await count()).toBe(before + 1);
    appendDecision(fx.root, 41);
    await until(() => events.some((e) => e.source === 'decisions'));
  });

  it('reads again straight after a write call', async () => {
    const fx = createFixture();
    const queued = path.join(fx.board, 'queue', 'AISDLC-9997.dispatch.json');
    // Stands for a write whose file notification has not been delivered yet.
    const hold = () => {
      writeFileSync(
        queued,
        JSON.stringify({ taskId: 'AISDLC-9997', dispatchedAt: '2026-12-15T00:00:00Z' }),
      );
      return { ok: true, held: { reason: 'r', by: 'operator:dom' } };
    };
    service = await startControlService({
      projectRoot: fx.root,
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
      seam: {
        ...defaultSeam,
        writeDeps: (() => ({})) as unknown as WriteSeam['writeDeps'],
        hold: hold as unknown as WriteSeam['hold'],
      },
    });
    const o = await open(service);
    closeSocket = () => o.ws.close();
    await o.client.connect();
    const project = service.projectId;
    const count = async () => (await o.client.call('hierarchy.boardCounts', {}, project)).queued;
    const before = await count();
    // Both frames leave together, so no file notification is handled between them.
    const written = o.client.call('hierarchy.hold', { reason: 'r' }, project);
    const [, after] = await Promise.all([written, count()]);
    expect(after).toBe(before + 1);
  });

  it('keeps no answer while a watched directory is missing', async () => {
    const fx = createFixture();
    rmSync(path.join(fx.root, '.ai-sdlc', '_decisions'), { recursive: true, force: true });
    service = await startControlService({
      projectRoot: fx.root,
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
    });
    const o = await open(service);
    closeSocket = () => o.ws.close();
    await o.client.connect();
    const count = async () =>
      (await o.client.call('hierarchy.boardCounts', {}, service!.projectId)).queued;
    const before = await count();
    writeFileSync(
      path.join(fx.board, 'queue', 'AISDLC-9998.dispatch.json'),
      JSON.stringify({ taskId: 'AISDLC-9998', dispatchedAt: '2026-12-15T00:00:00Z' }),
    );
    expect(await count()).toBe(before + 1);
  });

  it.skipIf(process.platform === 'win32')('never opens a FIFO under a watched folder', async () => {
    const dir = tmpDir('control-fifo-');
    const seen: string[] = [];
    watcher = startWatcher({
      targets: [{ source: 'board', dir }],
      onChange: (s) => seen.push(s),
      debounceMs: 20,
    });
    await sleep(100);
    // Opening it to read would block this process until a writer came.
    expect(spawnSync('mkfifo', [path.join(dir, 'pipe.json')]).status).toBe(0);
    await until(() => seen.length >= 1);
  });

  it('makes no event of a task file change, which only drops what was read', async () => {
    const dir = tmpDir('control-silent-');
    const dirty: string[] = [];
    const seen: string[] = [];
    watcher = startWatcher({
      targets: [{ source: 'board', dir, silent: true }],
      onChange: (s) => seen.push(s),
      onDirty: (s) => dirty.push(s),
      debounceMs: 20,
    });
    await sleep(100);
    writeFileSync(path.join(dir, 'task.md'), 'title: x');
    await until(() => dirty.length >= 1);
    await quiet(100);
    expect(seen).toEqual([]);
  });

  it('reports a rewrite only when the content differs, within 1 s even while writing goes on', async () => {
    const dir = tmpDir('control-idle-');
    const file = path.join(dir, 'a.json');
    const seen: number[] = [];
    watcher = startWatcher({
      targets: [{ source: 'board', dir }],
      onChange: () => seen.push(Date.now()),
    });
    await sleep(100);
    writeFileSync(file, 'one');
    await until(() => seen.length >= 1);
    await settle(() => seen.length, 400);
    const after = seen.length;
    writeFileSync(file, 'one');
    await quiet(800);
    expect(seen).toHaveLength(after);

    const started = Date.now();
    let n = 0;
    const writer = setInterval(() => writeFileSync(file, `v${n++}`), 50);
    try {
      await until(() => seen.length > after);
    } finally {
      clearInterval(writer);
    }
    expect(seen[after]! - started).toBeLessThan(1000);
  });

  it('knows which files the views read', () => {
    for (const rel of UNREAD) expect(isViewFile('board', rel)).toBe(false);
    for (const rel of [
      'queue',
      'queue/A.dispatch.json',
      'inflight/A.dispatch.json',
      'done/A.verdict.json',
      'failed/A.diagnostic.json',
      'escalations/A-1.answered',
      'landing/12.json',
      'research',
      'research/DEC-0001.json',
      'hierarchy.json',
      '.hold',
    ]) {
      expect(isViewFile('board', rel)).toBe(true);
    }
    expect(isViewFile('board', 'research/DEC-0001.json.tmp-1234')).toBe(false);
    expect(isViewFile('decisions', 'events.jsonl')).toBe(true);
    expect(isViewFile('decisions', 'events/a.json')).toBe(true);
    expect(isViewFile('decisions', 'events.jsonl.lock')).toBe(false);
    expect(isViewFile('decisions', 'notes.txt')).toBe(false);
    expect(isViewFile('orchestrator', 'events-2026-12-15.jsonl')).toBe(true);
  });
});

describe('read cache', () => {
  it('keeps board reads until cleared or too old, and never other reads', () => {
    let at = 0;
    let loads = 0;
    const cache = createReadCache(() => at);
    const read = (call: 'hierarchy.boardItems' | 'hierarchy.status') =>
      cache.read(call, {}, () => ++loads);
    expect([read('hierarchy.boardItems'), read('hierarchy.boardItems')]).toEqual([1, 1]);
    cache.clear();
    expect(read('hierarchy.boardItems')).toBe(2);
    cache.clear('orchestrator');
    cache.clear('decisions');
    expect(read('hierarchy.boardItems')).toBe(2);
    cache.clear('board');
    expect(read('hierarchy.boardItems')).toBe(3);
    at = MAX_CACHED_MS;
    expect(read('hierarchy.boardItems')).toBe(4);
    expect([read('hierarchy.status'), read('hierarchy.status')]).toEqual([5, 6]);
  });
});

describe('a service left behind', () => {
  it('is told once that its project and registry are gone', async () => {
    const root = tmpDir('control-orphan-');
    const project = path.join(root, 'p');
    const registry = path.join(root, 'projects.json');
    mkdirSync(project);
    writeFileSync(registry, '{}');
    let told = 0;
    const stop = watchForOrphaning({ project, registry }, () => told++, 20);
    rmSync(project, { recursive: true });
    await sleep(100);
    expect(told).toBe(0);
    rmSync(registry);
    await until(() => told === 1);
    await sleep(100);
    expect(told).toBe(1);
    expect(isOrphaned({})).toBe(false);
    stop();
  });
});
