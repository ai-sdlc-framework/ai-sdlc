import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ControlClient } from '@ai-sdlc/control-contract';
import { open, type Opened } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs, type Fixture } from './__test-helpers/fixture.js';
import { startControlService, type ControlService } from './server.js';

/** The drill-down reads of AISDLC-1568: ids from lists only, no path, a bound, and no event carries a log. */
let fx: Fixture;
let service: ControlService;
let a: Opened;
let b: Opened;
const SECRET = 'sk-live-SECRET-TOKEN-1234';

beforeAll(async () => {
  fx = createFixture();
  const { board } = fx;
  writeFileSync(
    path.join(board, 'failed', 'AISDLC-7.verdict.json'),
    JSON.stringify({
      outcome: 'failed',
      prUrl: 'https://example.test/pull/9',
      completedAt: '2026-12-10T00:00:00.000Z',
      notes: ['one', 'two', `printed ${SECRET}`, 'four'].join('\n'),
    }),
  );
  writeFileSync(
    path.join(board, 'done', 'AISDLC-8.verdict.json'),
    JSON.stringify({ outcome: 'done', notes: 'fine' }),
  );
  mkdirSync(path.join(board, 'escalations'), { recursive: true });
  const esc = (task: string, at: number, extra: object = {}) =>
    writeFileSync(
      path.join(board, 'escalations', `${task}-${at}.json`),
      JSON.stringify({
        taskId: task,
        message: `help ${task}`,
        createdAt: '2026-12-10T01:00:00.000Z',
        ...extra,
      }),
    );
  esc('AISDLC-7', 1000);
  esc('AISDLC-7', 2000);
  esc('AISDLC-9', 3000);
  esc('AISDLC-10', 4000);
  writeFileSync(path.join(board, 'escalations', 'AISDLC-9-3000.answered'), '');
  esc('AISDLC-11', 5000, { answeredAt: '2026-12-10T02:00:00.000Z' });
  service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    debounceMs: 20,
  });
  a = await open(service);
  b = await open(service);
  await a.client.connect();
  await b.client.connect();
});
afterAll(async () => {
  a.ws.close();
  b.ws.close();
  await service.close();
  removeTmpDirs();
});

const call = (c: ControlClient, name: string, params: unknown) =>
  (c as unknown as { call(n: string, p: unknown): Promise<unknown> }).call(name, params);

describe('hierarchy.verdict', () => {
  it('returns the verdict of a listed task', async () => {
    const r = await a.client.call('hierarchy.verdict', { taskId: 'AISDLC-7' });
    expect(r).toMatchObject({ ok: true, state: 'failed', kind: 'verdict', outcome: 'failed' });
    expect(await a.client.call('hierarchy.verdict', { taskId: 'AISDLC-8' })).toMatchObject({
      ok: true,
      state: 'done',
    });
  });
  it('refuses an id not on the board, and a path', async () => {
    expect(await a.client.call('hierarchy.verdict', { taskId: 'AISDLC-404' })).toEqual({
      ok: false,
      reason: 'not-in-list',
    });
    for (const bad of ['../../etc/passwd', '/etc/passwd', 'a\\b', '..', '.hidden', '~/x', 'C:x']) {
      expect(await a.client.call('hierarchy.verdict', { taskId: bad }), bad).toEqual({
        ok: false,
        reason: 'looks-like-a-path',
      });
    }
  });
  it('says no record for a queued item that has no verdict yet', async () => {
    writeFileSync(
      path.join(fx.board, 'queue', 'AISDLC-12.dispatch.json'),
      JSON.stringify({ taskId: 'AISDLC-12', schemaVersion: 'v1' }),
    );
    const r = await a.client.call('hierarchy.verdict', { taskId: 'AISDLC-12' });
    expect(r.ok).toBe(false);
  });
  it('refuses an id longer than the bound', async () => {
    await expect(
      a.client.call('hierarchy.verdict', { taskId: 'A'.repeat(65) }),
    ).rejects.toMatchObject({
      code: 'invalid-params',
    });
  });
});

describe('hierarchy.escalations and hierarchy.escalation', () => {
  it('lists the unanswered escalations, one per task, newest first', async () => {
    const r = await a.client.call('hierarchy.escalations', {});
    expect(r.items.map((e) => e.taskId)).toEqual(['AISDLC-10', 'AISDLC-7']);
    expect(r.items[1]).toMatchObject({ file: 'AISDLC-7-2000.json', answered: false });
    expect(r.total).toBe(2);
  });
  it('returns the newest file of a listed task, and an answered one marks itself', async () => {
    expect(await a.client.call('hierarchy.escalation', { taskId: 'AISDLC-7' })).toMatchObject({
      ok: true,
      file: 'AISDLC-7-2000.json',
      answered: false,
      truncated: false,
    });
    expect(await a.client.call('hierarchy.escalation', { taskId: 'AISDLC-9' })).toMatchObject({
      ok: true,
      answered: true,
    });
  });
  it('refuses an id with no file, and a path', async () => {
    expect(await a.client.call('hierarchy.escalation', { taskId: 'AISDLC-404' })).toEqual({
      ok: false,
      reason: 'not-in-list',
    });
    expect(await a.client.call('hierarchy.escalation', { taskId: '../x' })).toEqual({
      ok: false,
      reason: 'looks-like-a-path',
    });
  });
});

describe('hierarchy.logTail', () => {
  it('returns the last lines of a listed task, bounded', async () => {
    const r = await a.client.call('hierarchy.logTail', { taskId: 'AISDLC-7', lines: 2 });
    expect(r).toMatchObject({ ok: true, lines: [`printed ${SECRET}`, 'four'], truncated: true });
  });
  it('refuses an id not on the board and a path', async () => {
    expect(await a.client.call('hierarchy.logTail', { taskId: 'AISDLC-404' })).toMatchObject({
      ok: false,
      reason: 'not-in-list',
    });
    expect(await a.client.call('hierarchy.logTail', { taskId: '..\\..\\x' })).toMatchObject({
      ok: false,
      reason: 'looks-like-a-path',
    });
  });
  it('is returned to the asking connection only and appears in no event (AC5)', async () => {
    const seenA: string[] = [];
    const seenB: string[] = [];
    a.ws.on('message', (d) => seenA.push(d.toString()));
    b.ws.on('message', (d) => seenB.push(d.toString()));
    const before = seenB.length;
    const r = await a.client.call('hierarchy.logTail', { taskId: 'AISDLC-7' });
    expect(JSON.stringify(r)).toContain(SECRET);
    // Change the board so an event is sent to both clients.
    writeFileSync(path.join(fx.board, 'failed', 'AISDLC-13.verdict.json'), '{}');
    const events = (m: string[]) => m.filter((x) => x.includes('"kind":"event"')).length;
    for (
      let waited = 0;
      (events(seenA) === 0 || events(seenB) === 0) && waited < 5000;
      waited += 50
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      writeFileSync(path.join(fx.board, 'failed', `AISDLC-1${waited}.verdict.json`), '{}');
    }
    expect(seenA.some((m) => m.includes('"kind":"event"'))).toBe(true);
    expect(seenB.some((m) => m.includes('"kind":"event"'))).toBe(true);
    expect(seenB.slice(before).join('\n')).not.toContain(SECRET);
    expect(seenB.slice(before).join('\n')).not.toContain('printed');
    expect(seenA.filter((m) => m.includes('"kind":"event"')).join('\n')).not.toContain(SECRET);
  });
  it('raw call helper reaches the service', async () => {
    await expect(call(a.client, 'hierarchy.logTail', { taskId: 5 })).rejects.toMatchObject({
      code: 'invalid-params',
    });
  });
});
