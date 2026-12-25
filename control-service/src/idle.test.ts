import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { ControlEvent } from '@ai-sdlc/control-contract';
import { open } from './__test-helpers/client.js';
import { appendDecision, removeTmpDirs, tmpDir, writeRoster } from './__test-helpers/fixture.js';
import { quietMs } from './__test-helpers/settle.js';
import { isOrphaned, watchForOrphaning } from './orphan.js';
import { createReadCache, MAX_CACHED_MS } from './read-cache.js';
import { startControlService, type ControlService } from './server.js';
import { isViewFile } from './view-files.js';
import { startWatcher, type WatchDirectory, type Watcher } from './watcher.js';
import { defaultSeam, type WriteSeam } from './writes.js';

const DEBOUNCE = 250;
let service: ControlService | undefined;
let closeSocket: (() => void) | undefined;
let watcher: Watcher | undefined;

afterEach(async () => {
  vi.useRealTimers();
  closeSocket?.();
  await service?.close();
  watcher?.close();
  service = watcher = closeSocket = undefined;
});
afterAll(() => removeTmpDirs());

/**
 * Stands for the file system: nothing is reported until the test calls `changed`, so no result
 * depends on when (or whether) the host delivers a notification.
 */
function fakeWatch() {
  const watched = new Map<string, Parameters<WatchDirectory>[1]>();
  const watch: WatchDirectory = (dir, listener) => {
    watched.set(dir, listener);
    const handle = { on: () => handle, close: () => watched.delete(dir) };
    return handle as unknown as ReturnType<WatchDirectory>;
  };
  const changed = (file: string): void => {
    const dir = [...watched.keys()].find((d) => file.startsWith(d + path.sep));
    if (!dir) throw new Error(`nothing watches ${file}`);
    watched.get(dir)!('change', path.relative(dir, file));
  };
  return { watch, changed };
}

/** Puts the debounce and poll timers under the test's control; sockets stay real. */
function fakeTimers(): void {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
  });
}

/** Only what these tests read: no git repository and no knowledge index, which are slow to make. */
function bareProject() {
  const root = tmpDir('control-root-');
  const home = tmpDir('control-home-');
  const board = path.join(root, '.ai-sdlc', 'dispatch');
  for (const sub of ['queue', 'inflight', 'done', 'failed', 'landing']) {
    mkdirSync(path.join(board, sub), { recursive: true });
  }
  mkdirSync(path.join(root, 'backlog'));
  writeRoster(board, 2);
  appendDecision(root, 1);
  return { root, home, board, tokenFile: path.join(tmpDir('control-cfg-'), 'token') };
}

async function connected() {
  const fx = bareProject();
  const fs = fakeWatch();
  service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    debounceMs: DEBOUNCE,
    watch: fs.watch,
  });
  const events: ControlEvent[] = [];
  const o = await open(service, { onEvent: (e) => events.push(e) });
  closeSocket = () => o.ws.close();
  await o.client.connect();
  fakeTimers();
  /** Passes `ms`, then makes a round trip: what was sent before the answer has arrived. */
  const pass = async (ms: number): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
    await o.client.call('hierarchy.status', {}, service!.projectId);
  };
  return { fx, fs, events, pass, client: o.client };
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
    const { fx, fs, events, pass } = await connected();
    const lock = path.join(fx.root, '.ai-sdlc', '_decisions', 'events.jsonl.lock');
    for (const rel of UNREAD) {
      const file = path.join(fx.board, rel);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `{"n":"${rel}"}`);
      fs.changed(file);
    }
    writeFileSync(lock, '1');
    fs.changed(lock);
    await pass(quietMs(DEBOUNCE));
    expect(events).toEqual([]);
    for (const rel of UNREAD) {
      writeFileSync(path.join(fx.board, rel), `{"again":"${rel}"}`);
      fs.changed(path.join(fx.board, rel));
    }
    await pass(quietMs(DEBOUNCE));
    expect(events).toEqual([]);

    const written = Date.now();
    for (const n of [1, 2, 3]) {
      const file = path.join(fx.board, 'queue', `T-${n}.json`);
      writeFileSync(file, '{}');
      fs.changed(file);
    }
    while (events.length < 1 && Date.now() - written < quietMs(DEBOUNCE)) await pass(10);
    expect(Date.now() - written).toBeGreaterThanOrEqual(DEBOUNCE - 20);
    await pass(quietMs(DEBOUNCE));
    expect(events.map((e) => e.source)).toEqual(['board']);
  });

  it('answers a board read again after a change the views see', async () => {
    const { fx, fs, events, pass, client } = await connected();
    const count = async () =>
      (await client.call('hierarchy.boardCounts', {}, service!.projectId)).queued;
    const before = await count();
    expect(await count()).toBe(before);
    const file = path.join(fx.board, 'queue', 'AISDLC-9999.dispatch.json');
    writeFileSync(
      file,
      JSON.stringify({ taskId: 'AISDLC-9999', dispatchedAt: '2026-12-15T00:00:00Z' }),
    );
    fs.changed(file);
    await pass(DEBOUNCE);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(await count()).toBe(before + 1);
    const logDir = path.join(fx.root, '.ai-sdlc', '_decisions', 'events');
    const had = new Set(readdirSync(logDir));
    appendDecision(fx.root, 41);
    const added = readdirSync(logDir).filter((f) => f.endsWith('.json') && !had.has(f));
    expect(added).toHaveLength(1);
    const log = path.join(logDir, added[0]!);
    fs.changed(log);
    await pass(DEBOUNCE);
    expect(events.some((e) => e.source === 'decisions')).toBe(true);
  });

  it('reads again straight after a write call', async () => {
    const fx = bareProject();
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
      watch: fakeWatch().watch,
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
    const fx = bareProject();
    rmSync(path.join(fx.root, '.ai-sdlc', '_decisions'), { recursive: true, force: true });
    service = await startControlService({
      projectRoot: fx.root,
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
      watch: fakeWatch().watch,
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
    const fs = fakeWatch();
    const seen: string[] = [];
    fakeTimers();
    watcher = startWatcher({
      targets: [{ source: 'board', dir }],
      onChange: (s) => seen.push(s),
      debounceMs: 20,
      watch: fs.watch,
    });
    // Opening it to read would block this process until a writer came.
    expect(spawnSync('mkfifo', [path.join(dir, 'pipe.json')]).status).toBe(0);
    fs.changed(path.join(dir, 'pipe.json'));
    await vi.advanceTimersByTimeAsync(20);
    expect(seen.length).toBeGreaterThanOrEqual(1);
  });

  it('makes no event of a task file change, which only drops what was read', async () => {
    const dir = tmpDir('control-silent-');
    const fs = fakeWatch();
    const dirty: string[] = [];
    const seen: string[] = [];
    fakeTimers();
    watcher = startWatcher({
      targets: [{ source: 'board', dir, silent: true }],
      onChange: (s) => seen.push(s),
      onDirty: (s) => dirty.push(s),
      debounceMs: 20,
      watch: fs.watch,
    });
    writeFileSync(path.join(dir, 'task.md'), 'title: x');
    fs.changed(path.join(dir, 'task.md'));
    expect(dirty.length).toBeGreaterThanOrEqual(1);
    await vi.advanceTimersByTimeAsync(quietMs(100));
    expect(seen).toEqual([]);
  });

  it('reports a rewrite only when the content differs, within 1 s even while writing goes on', async () => {
    const dir = tmpDir('control-idle-');
    const file = path.join(dir, 'a.json');
    const fs = fakeWatch();
    const seen: number[] = [];
    fakeTimers();
    watcher = startWatcher({
      targets: [{ source: 'board', dir }],
      onChange: () => seen.push(Date.now()),
      watch: fs.watch,
    });
    const write = (text: string): void => {
      writeFileSync(file, text);
      fs.changed(file);
    };
    write('one');
    await vi.advanceTimersByTimeAsync(quietMs(400));
    expect(seen.length).toBeGreaterThanOrEqual(1);
    const after = seen.length;
    write('one');
    await vi.advanceTimersByTimeAsync(quietMs(800));
    expect(seen).toHaveLength(after);

    const started = Date.now();
    let n = 0;
    const writer = setInterval(() => write(`v${n++}`), 50);
    await vi.advanceTimersByTimeAsync(1000);
    clearInterval(writer);
    expect(seen.length).toBeGreaterThan(after);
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
    fakeTimers();
    const root = tmpDir('control-orphan-');
    const project = path.join(root, 'p');
    const registry = path.join(root, 'projects.json');
    mkdirSync(project);
    writeFileSync(registry, '{}');
    let told = 0;
    const stop = watchForOrphaning({ project, registry }, () => told++, 20);
    rmSync(project, { recursive: true });
    await vi.advanceTimersByTimeAsync(100);
    expect(told).toBe(0);
    rmSync(registry);
    await vi.advanceTimersByTimeAsync(40);
    expect(told).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(told).toBe(1);
    expect(isOrphaned({})).toBe(false);
    stop();
  });
});
