import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { readCallNames, createControlClient } from '@ai-sdlc/control-contract';
import { transportOf } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs, snapshot, type Fixture } from './__test-helpers/fixture.js';
import { requestsFor } from './__test-helpers/requests.js';
import { writeRun } from './__test-helpers/runs.js';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));

let fx: Fixture;
beforeAll(() => {
  fx = createFixture();
  // Something for the extension calls to list, there before the first snapshot.
  writeFileSync(path.join(fx.root, 'CLAUDE.md'), 'rules\n');
});
afterAll(() => removeTmpDirs());

describe('the service process changes no file under the project (AC8)', () => {
  it('serves every read call once from a separate process and leaves the tree as it was', async () => {
    expect(
      existsSync(MAIN),
      'run the build first: pnpm --filter @ai-sdlc/control-service build',
    ).toBe(true);
    // So that the three run calls read a record and transcripts.
    writeRun(fx.home, fx.root);
    const before = {
      project: snapshot(fx.root),
      home: snapshot(fx.home),
      worktree: snapshot(path.dirname(fx.worktree)),
    };

    const added = createFixture();
    const addedBefore = snapshot(added.root);
    const registry = path.join(fx.home, 'projects.json');
    const child = spawn(
      process.execPath,
      [
        MAIN,
        '--project',
        fx.root,
        '--registry',
        registry,
        '--port',
        '0',
        '--token-file',
        fx.tokenFile,
      ],
      {
        env: {
          PATH: process.env.PATH,
          HOME: fx.home,
          AI_SDLC_LOG_DIR: process.env.AI_SDLC_LOG_DIR,
        },
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    );
    const exited = new Promise<number | null>((resolve) => child.once('exit', (c) => resolve(c)));
    const first = await new Promise<string>((resolve, reject) => {
      child.stdout.once('data', (d) => resolve(d.toString()));
      child.once('error', reject);
    });
    const { listening } = JSON.parse(first) as { listening: { port: number; address: string } };
    expect(listening.address).toBe('127.0.0.1');
    const token = readFileSync(fx.tokenFile, 'utf8').trim();

    const ws = new WebSocket(`ws://127.0.0.1:${listening.port}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    const client = createControlClient(transportOf(ws));
    await client.connect();
    const requests = requestsFor(fx);
    for (const name of readCallNames) {
      const answer = await client.call(name, requests[name] as never);
      if (name.startsWith('runs.')) expect(answer, name).toMatchObject({ ok: true });
    }
    // A show of a real item of each listed kind, not only of the unknown id above (AISDLC-1910).
    const listed = await client.call('extensions.list', {});
    if (!listed.ok) throw new Error(listed.reason);
    expect(listed.items.length).toBeGreaterThan(0);
    for (const item of listed.items) {
      const shown = await client.call('extensions.show', { kind: item.kind, id: item.id });
      expect(shown.ok).toBe(true);
    }
    // The one write the service makes on its own account: the registry, under its config dir.
    const addResult = await client.call('projects.add', { root: added.root });
    expect(addResult).toMatchObject({ ok: true, added: true });
    expect(readFileSync(registry, 'utf8')).toContain(added.root);
    ws.close();
    child.kill('SIGTERM');
    expect(await exited).toBe(0);

    expect(snapshot(fx.root)).toEqual(before.project);
    expect(snapshot(added.root)).toEqual(addedBefore);
    // With a transcript in the home the service also measures the transcripts' size for itself.
    const own = (k: string): boolean =>
      k.endsWith('projects.json') || k.includes(path.join('.ai-sdlc', 'transcripts') + path.sep);
    expect(Object.keys(snapshot(fx.home)).filter((k) => !own(k))).toEqual(Object.keys(before.home));
    expect(snapshot(path.dirname(fx.worktree))).toEqual(before.worktree);
  });
});
