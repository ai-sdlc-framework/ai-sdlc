import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ControlCallError, type ControlEvent } from '@ai-sdlc/control-contract';
import { registerProject, serviceStateFilePath } from '@ai-sdlc/pipeline-cli/control-registry';
import { open, type Opened } from './__test-helpers/client.js';
import {
  appendDecision,
  createFixture,
  removeTmpDirs,
  tmpDir,
  type Fixture,
} from './__test-helpers/fixture.js';
import { fakeRunner } from './__test-helpers/run.js';
import { startControlService, type ControlService } from './server.js';

let a: Fixture;
let b: Fixture;
let registry: string;
let service: ControlService;
let o: Opened;
const events: ControlEvent[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 5000): Promise<void> {
  for (let waited = 0; !cond(); waited += 20) {
    if (waited > ms) throw new Error('timed out');
    await sleep(20);
  }
}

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
    debounceMs: 100,
    run: fakeRunner({ sessions: [] }).run,
  });
  o = await open(service, { onEvent: (e) => events.push(e) });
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
    const { projects } = await o.client.call('projects.list', {});
    const idB = projects.find((p) => p.root === b.root)!.id;
    const idA = projects.find((p) => p.root === a.root)!.id;
    await sleep(600);
    events.length = 0;
    const baseB = service.lastSeq(idB);
    const baseA = service.lastSeq(idA);
    writeFileSync(path.join(b.root, '.ai-sdlc', 'dispatch', 'queue', 'x.json'), '{}');
    await until(() => events.some((e) => e.project === idB));
    const ev = events.find((e) => e.project === idB)!;
    expect(ev).toMatchObject({ type: 'changed', source: 'board', seq: baseB + 1 });
    expect(events.some((e) => e.project === idA)).toBe(false);
    expect(service.lastSeq(idA)).toBe(baseA);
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
