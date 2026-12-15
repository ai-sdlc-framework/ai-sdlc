import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { ControlEvent } from '@ai-sdlc/control-contract';
import { readRegistry, registerProject } from '@ai-sdlc/pipeline-cli/control-registry';
import { open } from './__test-helpers/client.js';
import { createFixture, git, removeTmpDirs, snapshot, tmpDir } from './__test-helpers/fixture.js';
import { fakeRunner } from './__test-helpers/run.js';
import { startControlService, type ControlService } from './server.js';
import { defaultSeam, folderRefusal } from './writes.js';

afterAll(() => removeTmpDirs());
const toClose: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (toClose.length) await toClose.pop()!();
});

async function start(over: object = {}) {
  const fx = createFixture();
  const registry = path.join(tmpDir('control-registry-'), 'projects.json');
  registerProject(registry, fx.root);
  const events: ControlEvent[] = [];
  const service: ControlService = await startControlService({
    registryFile: registry,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    debounceMs: 50,
    run: fakeRunner({ sessions: [] }).run,
    ...over,
  });
  const o = await open(service, { onEvent: (e) => events.push(e) });
  await o.client.connect();
  toClose.push(async () => {
    o.ws.close();
    await service.close();
  });
  return { fx, registry, client: o.client, events };
}

const refusalOf = async (
  client: Awaited<ReturnType<typeof start>>['client'],
  root: string,
): Promise<string> => {
  const r = await client.call('projects.add', { root });
  if (r.ok) throw new Error('expected a refusal');
  return r.reason;
};

describe('projects.add', () => {
  it('registers a project folder, serves it from the next call and emits an event for it', async () => {
    const { client, registry, events } = await start();
    const other = createFixture();
    const before = snapshot(other.root);
    const r = await client.call('projects.add', { root: other.root });
    expect(r).toMatchObject({
      ok: true,
      added: true,
      project: { root: other.root, available: true },
    });
    if (!r.ok) throw new Error('refused');
    expect(readRegistry(registry)).toContain(other.root);
    const { projects } = await client.call('projects.list', {});
    expect(projects.map((p) => p.id)).toContain(r.project.id);
    // No file under the added project changed.
    expect(snapshot(other.root)).toEqual(before);
    await new Promise((res) => setTimeout(res, 100));
    expect(events.some((e) => e.project === r.project.id)).toBe(true);
  });

  it('answers added: false for a root that is registered, with no event', async () => {
    const { client, fx, events } = await start();
    const r = await client.call('projects.add', { root: fx.root });
    expect(r).toMatchObject({ ok: true, added: false, project: { root: fx.root } });
    await new Promise((res) => setTimeout(res, 100));
    expect(events.filter((e) => e.seq === 1 && e.source === 'board').length).toBe(0);
  });

  it('refuses each unusable folder with its own reason, and writes no registry entry', async () => {
    const { client, registry } = await start();
    const before = readFileSync(registry, 'utf8');
    const file = path.join(tmpDir(), 'a-file');
    writeFileSync(file, 'x');
    const noGit = tmpDir();
    mkdirSync(path.join(noGit, '.ai-sdlc'));
    const inner = path.join(createFixture().root, 'sub');
    mkdirSync(path.join(inner, '.ai-sdlc'), { recursive: true });
    const noConfig = tmpDir();
    git(noConfig, 'init', '-q');
    const reasons = [
      await refusalOf(client, 'relative/path'),
      await refusalOf(client, path.join(noGit, 'missing')),
      await refusalOf(client, file),
      await refusalOf(client, noGit),
      await refusalOf(client, inner),
      await refusalOf(client, noConfig),
    ];
    expect(new Set(reasons).size).toBe(4);
    expect(reasons[0]).toMatch(/absolute/);
    expect(reasons[1]).toBe(reasons[2]);
    expect(reasons[3]).toBe(reasons[4]);
    expect(reasons[5]).toBe('This folder is not an ai-sdlc project: it has no .ai-sdlc folder.');
    for (const r of reasons) expect(r).not.toMatch(/cli-|pnpm|npx|git init|--/);
    expect(readFileSync(registry, 'utf8')).toBe(before);
  });

  it('writes the registry only through the seam', async () => {
    const calls: string[] = [];
    const seam = {
      ...defaultSeam,
      registerProject: ((file: string, root: string) => {
        calls.push(`${file}|${root}`);
        return registerProject(file, root);
      }) as typeof registerProject,
    };
    const { client, registry } = await start({ seam });
    const other = createFixture();
    await client.call('projects.add', { root: other.root });
    expect(calls).toEqual([`${registry}|${other.root}`]);
  });

  it('refuses when the service keeps no registry, and turns a seam exception into a reason', async () => {
    const fx = createFixture();
    const bare = await startControlService({
      projectRoot: fx.root,
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
    });
    const o = await open(bare);
    await o.client.connect();
    expect(await refusalOf(o.client, fx.root)).toBe('This service keeps no project list.');
    o.ws.close();
    await bare.close();

    const seam = {
      ...defaultSeam,
      registerProject: (() => {
        throw new Error('disk full');
      }) as typeof registerProject,
    };
    const { client } = await start({ seam });
    expect(await refusalOf(client, createFixture().root)).toBe('disk full');
  });

  it('folderRefusal accepts a project folder and keeps the file system as it was', () => {
    const fx = createFixture();
    expect(folderRefusal(fx.root)).toBeNull();
    expect(existsSync(path.join(fx.root, '.ai-sdlc'))).toBe(true);
  });
});
