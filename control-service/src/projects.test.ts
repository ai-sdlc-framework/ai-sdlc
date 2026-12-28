import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ControlCallError, type ControlEvent } from '@ai-sdlc/control-contract';
import {
  readServiceState,
  registerProject,
  SERVICE_HEARTBEAT_MS,
  serviceStateFilePath,
} from '@ai-sdlc/pipeline-cli/control-registry';
import { open, type Opened } from './__test-helpers/client.js';
import {
  appendDecision,
  createFixture,
  removeTmpDirs,
  tmpDir,
  type Fixture,
} from './__test-helpers/fixture.js';
import { fakeRunner } from './__test-helpers/run.js';
import { settle, untilEvent } from './__test-helpers/settle.js';
import { startControlService, type ControlService } from './server.js';

let a: Fixture;
let b: Fixture;
let registry: string;
let service: ControlService;
let o: Opened;

const DEBOUNCE = 100;

beforeAll(async () => {
  a = createFixture();
  b = createFixture();
  registry = path.join(tmpDir('control-registry-'), 'projects.json');
  registerProject(registry, a.root);
  registerProject(registry, b.root);
  // Project b has a third decision, so the two projects differ.
  appendDecision(b.root, 2);
  service = await startControlService({
    registryFile: registry,
    port: 0,
    tokenFile: a.tokenFile,
    home: a.home,
    debounceMs: DEBOUNCE,
    run: fakeRunner({ sessions: [] }).run,
  });
  o = await open(service, { onEvent: () => undefined });
  await o.client.connect();
});
afterAll(async () => {
  o.ws.close();
  await service.close();
  removeTmpDirs();
});

describe('several projects (AC1)', () => {
  it('lists both projects and answers each read call for the named project', async () => {
    const { projects } = await o.client.call('projects.list', {});
    expect(projects.map((p) => p.root).sort()).toEqual([a.root, b.root].sort());
    expect(projects.every((p) => p.available)).toBe(true);
    const idA = projects.find((p) => p.root === a.root)!.id;
    const idB = projects.find((p) => p.root === b.root)!.id;
    expect(idA).not.toBe(idB);
    expect((await o.client.call('decisions.list', {}, idA)).total).toBe(1);
    expect((await o.client.call('decisions.list', {}, idB)).total).toBe(2);
    expect((await o.client.call('meta', {}, idB)).project).toBe(idB);
  });

  it('refuses a call that names no project, or one that is not served', async () => {
    await expect(o.client.call('decisions.list', {})).rejects.toMatchObject({
      code: 'bad-request',
    });
    const err = await o.client.call('decisions.list', {}, 'nope').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ControlCallError);
    expect((err as ControlCallError).code).toBe('unknown-project');
  });

  it('names the project in an event and numbers it by that project own sequence', async () => {
    // A service and two projects of its own: no write by another test can arrive in this window.
    const own: ControlEvent[] = [];
    const pa = createFixture();
    const pb = createFixture();
    const reg = path.join(tmpDir('control-registry-'), 'projects.json');
    registerProject(reg, pa.root);
    registerProject(reg, pb.root);
    const svc = await startControlService({
      registryFile: reg,
      port: 0,
      tokenFile: pa.tokenFile,
      home: pa.home,
      debounceMs: DEBOUNCE,
      run: fakeRunner({ sessions: [] }).run,
    });
    const op = await open(svc, { onEvent: (e) => own.push(e) });
    try {
      await op.client.connect();
      const { projects } = await op.client.call('projects.list', {});
      const idB = projects.find((p) => p.root === pb.root)!.id;
      const idA = projects.find((p) => p.root === pa.root)!.id;
      await settle(() => own.length, DEBOUNCE);
      own.length = 0;
      const baseB = svc.lastSeq(idB);
      const baseA = svc.lastSeq(idA);
      await untilEvent(
        () => own.some((e) => e.project === idB && e.seq > baseB),
        (n) =>
          writeFileSync(path.join(pb.root, '.ai-sdlc', 'dispatch', 'queue', `x${n}.json`), '{}'),
        DEBOUNCE,
      );
      await settle(() => own.length, DEBOUNCE);
      // The file system may report one write more than once, so count from the sequence, not the reports.
      const forB = own.filter((e) => e.project === idB);
      expect(forB.some((e) => e.type === 'changed' && e.source === 'board')).toBe(true);
      expect(forB.map((e) => e.seq)).toEqual(forB.map((_, i) => baseB + i + 1));
      // Project a is numbered by its own sequence, whatever b reports (a late report of a's fixture included).
      const forA = own.filter((e) => e.project === idA);
      expect(forA.map((e) => e.seq)).toEqual(forA.map((_, i) => baseA + i + 1));
    } finally {
      op.ws.close();
      await svc.close();
    }
  });

  it('serves a project registered while it runs, from its next call', async () => {
    const c = createFixture();
    registerProject(registry, c.root);
    const { projects } = await o.client.call('projects.list', {});
    expect(projects.map((p) => p.root)).toContain(c.root);
  });

  it('writes its state file beside the token', async () => {
    const file = serviceStateFilePath(path.dirname(a.tokenFile));
    expect(existsSync(file)).toBe(true);
  });
});

describe('a registered root that is gone (AC2)', () => {
  it('is listed as unavailable and the other project still works', async () => {
    const gone = createFixture();
    registerProject(registry, gone.root);
    rmSync(gone.root, { recursive: true, force: true });
    const { projects } = await o.client.call('projects.list', {});
    const entry = projects.find((p) => p.root === gone.root)!;
    expect(entry.available).toBe(false);
    const err = await o.client.call('decisions.list', {}, entry.id).catch((e: unknown) => e);
    expect((err as ControlCallError).code).toBe('project-unavailable');
    const idA = projects.find((p) => p.root === a.root)!.id;
    expect((await o.client.call('decisions.list', {}, idA)).total).toBe(1);
  });

  it('serves a project whose root does not exist at start', async () => {
    const reg = path.join(tmpDir('control-registry-'), 'projects.json');
    mkdirSync(path.dirname(reg), { recursive: true });
    writeFileSync(
      reg,
      JSON.stringify({ schemaVersion: 'v1', projects: [{ root: '/nonexistent/aisdlc-1561' }] }),
    );
    const s = await startControlService({
      registryFile: reg,
      port: 0,
      tokenFile: path.join(tmpDir('control-cfg-'), 'token'),
      home: tmpDir('control-home-'),
    });
    try {
      expect(s.projects()).toEqual([
        { id: 'aisdlc-1561', root: '/nonexistent/aisdlc-1561', available: false },
      ]);
      expect(s.projectId).toBe('aisdlc-1561');
      expect(s.lastSeq('nope')).toBe(0);
    } finally {
      await s.close();
    }
  });
});

describe('the sign of life of a running service', () => {
  const start = async () => {
    const tokenFile = path.join(tmpDir('control-cfg-'), 'token');
    const service = await startControlService({
      port: 0,
      tokenFile,
      home: path.dirname(tokenFile),
    });
    return { service, file: serviceStateFilePath(path.dirname(tokenFile)) };
  };

  it('refreshes lastSeenAt on each timer run, also after sleep, and never after close', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-13T04:00:00.000Z'));
      const { service, file } = await start();
      expect(readServiceState(file)?.lastSeenAt).toBe('2026-12-13T04:00:00.000Z');
      vi.advanceTimersByTime(SERVICE_HEARTBEAT_MS);
      expect(readServiceState(file)?.lastSeenAt).toBe('2026-12-13T04:00:30.000Z');
      // The machine sleeps: the clock moves on while no timer runs.
      vi.setSystemTime(new Date('2026-12-13T12:00:00.000Z'));
      expect(readServiceState(file)?.lastSeenAt).toBe('2026-12-13T04:00:30.000Z');
      vi.advanceTimersByTime(SERVICE_HEARTBEAT_MS);
      expect(readServiceState(file)).toMatchObject({
        startedAt: '2026-12-13T04:00:00.000Z',
        lastSeenAt: '2026-12-13T12:00:30.000Z',
      });
      await service.close();
      vi.advanceTimersByTime(SERVICE_HEARTBEAT_MS * 3);
      expect(existsSync(file)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not let the timer keep the process alive', async () => {
    const spy = vi.spyOn(globalThis, 'setInterval');
    const { service } = await start();
    try {
      const at = spy.mock.calls.findIndex(([, ms]) => ms === SERVICE_HEARTBEAT_MS);
      const timer = spy.mock.results[at]?.value as NodeJS.Timeout;
      expect(timer.hasRef()).toBe(false);
    } finally {
      spy.mockRestore();
      await service.close();
    }
  });

  it('keeps running when a heartbeat write fails', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const { service, file } = await start();
      // A directory in the way makes the rename fail.
      rmSync(file);
      mkdirSync(path.join(file, 'in-the-way'), { recursive: true });
      expect(() => vi.advanceTimersByTime(SERVICE_HEARTBEAT_MS)).not.toThrow();
      rmSync(file, { recursive: true });
      vi.advanceTimersByTime(SERVICE_HEARTBEAT_MS);
      expect(readServiceState(file)?.lastSeenAt).toBeDefined();
      await service.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
