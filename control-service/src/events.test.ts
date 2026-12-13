import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeEvent, controlEvent, type ControlEvent } from '@ai-sdlc/control-contract';
import { open } from './__test-helpers/client.js';
import {
  appendDecision,
  createFixture,
  removeTmpDirs,
  type Fixture,
} from './__test-helpers/fixture.js';
import { startControlService, type ControlService } from './server.js';
import { startWatcher } from './watcher.js';

let fx: Fixture;
let service: ControlService;
let base = 0;
const received: ControlEvent[][] = [[], []];
const sockets: { close(): void }[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 5000): Promise<void> {
  const step = 20;
  for (let waited = 0; !cond(); waited += step) {
    if (waited > ms) throw new Error('timed out waiting for an event');
    await sleep(step);
  }
}

beforeAll(async () => {
  fx = createFixture();
  mkdirSync(path.join(fx.root, 'artifacts', '_orchestrator'), { recursive: true });
  service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    debounceMs: 250,
  });
  for (const i of [0, 1]) {
    const o = await open(service, { onEvent: (e) => received[i]!.push(e) });
    sockets.push({ close: () => o.ws.close() });
    await o.client.connect();
  }
  // The file system may still report what the fixture just wrote: let it settle, then count from here.
  let seen = -1;
  while (seen !== received[0]!.length) {
    seen = received[0]!.length;
    await sleep(500);
  }
  base = service.lastSeq();
  received.forEach((r) => (r.length = 0));
});
afterAll(async () => {
  sockets.forEach((s) => s.close());
  await service.close();
  removeTmpDirs();
});

describe('change events (AC6)', () => {
  it('sends one event per change, naming the project, numbered by one, to every client', async () => {
    const events = received[0]!;

    writeFileSync(path.join(fx.board, 'queue', 'task.json'), '{}');
    await until(() => events.length >= 1);
    appendDecision(fx.root, 7);
    await until(() => events.length >= 2);
    appendFileSync(
      path.join(fx.root, 'artifacts', '_orchestrator', 'events-2026-12-13.jsonl'),
      '{"type":"x"}\n',
    );
    await until(() => events.length >= 3);
    // Nothing else arrives: each change produced exactly one event.
    await sleep(700);

    expect(events.map((e) => [e.source, e.seq])).toEqual([
      ['board', base + 1],
      ['decisions', base + 2],
      ['orchestrator', base + 3],
    ]);
    for (const e of events) expect(e.project).toBe(service.projectId);
    await until(() => received[1]!.length >= 3);
    expect(received[1]).toEqual(events);
  });

  it('coalesces a burst of writes under one source into one event', async () => {
    const events = received[0]!;
    const before = events.length;
    for (let i = 0; i < 10; i++) writeFileSync(path.join(fx.board, 'queue', `b${i}.json`), '{}');
    await until(() => events.length > before);
    await sleep(700);
    expect(events.length).toBe(before + 1);
    expect(events.at(-1)).toMatchObject({ source: 'board', seq: base + before + 1 });
  });

  it('has no field that can carry text: the event schema is strict and fixed', () => {
    expect(Object.keys(changeEvent.shape).sort()).toEqual(['project', 'seq', 'source', 'type']);
    const ok = { type: 'changed', project: 'p', seq: 1, source: 'board' };
    expect(controlEvent.safeParse(ok).success).toBe(true);
    for (const extra of ['text', 'pane', 'lines', 'state', 'file']) {
      expect(controlEvent.safeParse({ ...ok, [extra]: 'secret' }).success).toBe(false);
    }
    // Each field is an identifier, a number or a member of a closed set.
    expect(controlEvent.safeParse({ ...ok, source: 'pane' }).success).toBe(false);
    expect(controlEvent.safeParse({ ...ok, seq: 'one' }).success).toBe(false);
  });
});

describe('watcher', () => {
  it('waits for a directory that does not exist yet and reports its appearance, creating nothing', async () => {
    const root = path.join(fx.root, 'late');
    const seen: string[] = [];
    const w = startWatcher({
      targets: [{ source: 'orchestrator', dir: path.join(root, 'dir') }],
      onChange: (s) => seen.push(s),
      debounceMs: 20,
      retryMs: 30,
    });
    await sleep(120);
    expect(seen).toEqual([]);
    mkdirSync(path.join(root, 'dir'), { recursive: true });
    await until(() => seen.length >= 1);
    expect(seen).toEqual(['orchestrator']);
    w.close();
    mkdirSync(path.join(root, 'dir', 'x'));
    await sleep(150);
    expect(seen).toHaveLength(1);
  });
});
