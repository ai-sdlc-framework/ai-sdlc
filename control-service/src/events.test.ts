import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { changeEvent, controlEvent, type ControlEvent } from '@ai-sdlc/control-contract';
import { open } from './__test-helpers/client.js';
import {
  appendDecision,
  createFixture,
  removeTmpDirs,
  tmpDir,
  type Fixture,
} from './__test-helpers/fixture.js';
import { quiet, settle, sleep, until, untilEvent } from './__test-helpers/settle.js';
import { startControlService, type ControlService } from './server.js';
import { startWatcher } from './watcher.js';

const DEBOUNCE = 250;

interface Run {
  fx: Fixture;
  service: ControlService;
  base: number;
  received: ControlEvent[][];
}
const sockets: { close(): void }[] = [];
let service: ControlService | undefined;

/** A service of its own per test, so no earlier test's write can arrive in this test's window. */
async function fresh(): Promise<Run> {
  const fx = createFixture();
  mkdirSync(path.join(fx.root, 'artifacts', '_orchestrator'), { recursive: true });
  const svc = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    debounceMs: DEBOUNCE,
  });
  service = svc;
  const received: ControlEvent[][] = [[], []];
  for (const i of [0, 1]) {
    const o = await open(svc, { onEvent: (e) => received[i]!.push(e) });
    sockets.push({ close: () => o.ws.close() });
    await o.client.connect();
  }
  // The file system may still report what the fixture just wrote: let it settle, then count from here.
  await settle(() => received[0]!.length, DEBOUNCE);
  const base = svc.lastSeq();
  received.forEach((r) => (r.length = 0));
  return { fx, service: svc, base, received };
}

afterEach(async () => {
  sockets.splice(0).forEach((s) => s.close());
  await service?.close();
  service = undefined;
});
afterAll(() => removeTmpDirs());

describe('change events (AC6)', () => {
  // The file system reports a write when it chooses: under load it reports late (seconds), and a
  // single write can be reported in two batches further apart than the debounce. These tests assert
  // what the service guarantees (each change is reported under its source, numbered by one, the
  // same to every client, a burst coalesced) and not how many reports the file system makes.
  it('sends an event per change, naming the project, numbered by one, to every client', async () => {
    const { fx, service, base, received } = await fresh();
    const events = received[0]!;
    const seenSource = (s: string) => events.some((e) => e.source === s);

    await untilEvent(
      () => seenSource('board'),
      (n) => writeFileSync(path.join(fx.board, 'queue', `task${n}.json`), '{}'),
      DEBOUNCE,
    );
    await untilEvent(
      () => seenSource('decisions'),
      (n) => appendDecision(fx.root, 7 + n),
      DEBOUNCE,
    );
    await untilEvent(
      () => seenSource('orchestrator'),
      () =>
        appendFileSync(
          path.join(fx.root, 'artifacts', '_orchestrator', 'events-2026-12-13.jsonl'),
          '{"type":"x"}\n',
        ),
      DEBOUNCE,
    );
    await settle(() => events.length, DEBOUNCE);

    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => base + i + 1));
    // Which source is reported first is the file system's call (a late fixture report can lead).
    expect([...new Set(events.map((e) => e.source))].sort()).toEqual([
      'board',
      'decisions',
      'orchestrator',
    ]);
    for (const e of events) expect(e.project).toBe(service.projectId);
    await until(() => received[1]!.length >= events.length);
    expect(received[1]).toEqual(events);
  });

  it('coalesces a burst of writes under one source into fewer events than writes', async () => {
    const { fx, base, received } = await fresh();
    const events = received[0]!;
    const writes = 10;
    const board = () => events.filter((e) => e.source === 'board');
    await untilEvent(
      () => board().length >= 1,
      (n) => {
        for (let i = 0; i < writes; i++)
          writeFileSync(path.join(fx.board, 'queue', `b${n}-${i}.json`), '{}');
      },
      DEBOUNCE,
    );
    await settle(() => events.length, DEBOUNCE);
    // Fixture writes may still be reported late, under other sources: count only the board's.
    expect(board().length).toBeLessThan(writes);
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => base + i + 1));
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
    const root = path.join(tmpDir('control-late-'), 'late');
    const seen: string[] = [];
    const w = startWatcher({
      targets: [{ source: 'orchestrator', dir: path.join(root, 'dir') }],
      onChange: (s) => seen.push(s),
      debounceMs: 20,
      retryMs: 30,
    });
    await sleep(30 * 4); // four retry periods: the directory was looked for and is still missing
    expect(seen).toEqual([]);
    mkdirSync(path.join(root, 'dir'), { recursive: true });
    await until(() => seen.length >= 1);
    expect(seen).toEqual(['orchestrator']);
    w.close();
    mkdirSync(path.join(root, 'dir', 'x'));
    await quiet(20);
    expect(seen).toHaveLength(1);
  });
});
