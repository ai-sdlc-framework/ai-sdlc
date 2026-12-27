import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildIdOf } from './code-build.js';
import { formatSchedulerStatus, schedulerStatus, schedulerUp } from './reconcile-scheduler.js';
import { formatWebhookStatus, readState, recordFeed, webhookStatus } from './webhook.js';
import { healthLines } from './orient.js';
import type { HierarchyDeps } from './types.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let board: string;
beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'code-build-'));
});
afterEach(() => removeFixtureDir(board));

function deps(build: string | undefined): HierarchyDeps {
  return {
    boardDir: board,
    cwd: board,
    binPath: '/opt/cli/bin/cli-hierarchy.mjs',
    env: { AI_SDLC_WEBHOOK_SECRET: 's' },
    now: () => new Date('2026-01-01T00:00:00Z'),
    log: () => {},
    isAlive: () => true,
    buildId: () => build,
    probeWebhookIdentity: () => ({ repo: null, boardDir: board }),
  } as unknown as HierarchyDeps;
}

const write = (file: string, value: unknown) =>
  writeFileSync(path.join(board, file), JSON.stringify(value));

describe('scheduler code version (AISDLC-1780)', () => {
  const start = (build: string) => schedulerUp(deps(build), () => 4242);

  it('records the CLI path and the build at start', () => {
    start('aaa');
    const s = JSON.parse(readFileSync(path.join(board, 'reconcile-scheduler.json'), 'utf-8'));
    expect(s).toEqual({ pid: 4242, cli: '/opt/cli/bin/cli-dispatch.mjs', build: 'aaa' });
  });

  it('reports a scheduler of an older build and names the restart command', () => {
    start('aaa');
    const s = schedulerStatus(deps('bbb'));
    expect(s).toEqual({ state: 'up', pid: 4242, code: 'old' });
    expect(formatSchedulerStatus(s)).toContain('OLD CODE');
    expect(formatSchedulerStatus(s)).toContain('cli-hierarchy restart --all');
    const orient = healthLines({
      scheduler: s,
      webhook: { state: 'off', reason: 'no secret' },
      rows: [],
    } as unknown as Parameters<typeof healthLines>[0]);
    expect(orient[0]).toContain('OLD CODE');
  });

  it('reports a scheduler of the current build as up', () => {
    start('aaa');
    expect(formatSchedulerStatus(schedulerStatus(deps('aaa')))).toBe('scheduler: up (pid 4242)');
  });

  it('reports a state file without the new fields as unknown', () => {
    write('reconcile-scheduler.json', { pid: 4242 });
    const s = schedulerStatus(deps('aaa'));
    expect(s).toEqual({ state: 'up', pid: 4242, code: 'unknown' });
    expect(formatSchedulerStatus(s)).toBe('scheduler: up (pid 4242), code version unknown');
  });

  it('reports unknown when the current build cannot be read', () => {
    start('aaa');
    expect(schedulerStatus(deps(undefined))).toMatchObject({ code: 'unknown' });
  });
});

describe('webhook receiver code version (AISDLC-1780)', () => {
  const up = (build: string | undefined) => webhookStatus(deps(build));
  const state = (extra: object) => write('webhook.json', { pid: 7, port: 9, ...extra });

  it('reports old, current and unknown', () => {
    state({ build: 'aaa', cli: '/x' });
    expect(formatWebhookStatus(up('bbb'))).toContain('cli-hierarchy restart --all');
    expect(formatWebhookStatus(up('aaa'))).not.toContain('OLD CODE');
    state({});
    expect(formatWebhookStatus(up('aaa'))).toContain('code version unknown');
  });

  it('keeps the record when the feed is rewritten', () => {
    state({ build: 'aaa', cli: '/x' });
    recordFeed(board, { kind: 'none' });
    expect(readState(board)).toMatchObject({ build: 'aaa', cli: '/x' });
  });
});

describe('buildIdOf', () => {
  it('follows the code content and ignores tests and declarations', () => {
    const root = path.join(board, 'dist');
    mkdirSync(path.join(root, 'sub'), { recursive: true });
    writeFileSync(path.join(root, 'sub', 'a.js'), 'one');
    const first = buildIdOf(root);
    writeFileSync(path.join(root, 'sub', 'a.js'), 'one');
    writeFileSync(path.join(root, 'a.test.js'), 'x');
    writeFileSync(path.join(root, 'a.d.ts'), 'x');
    expect(buildIdOf(root)).toBe(first);
    writeFileSync(path.join(root, 'sub', 'a.js'), 'two');
    expect(buildIdOf(root)).not.toBe(first);
  });

  it('is undefined without code to read, and defined for the loaded build', () => {
    expect(buildIdOf(path.join(board, 'absent'))).toBeUndefined();
    expect(buildIdOf(board)).toBeUndefined();
    expect(buildIdOf()).toMatch(/^[0-9a-f]{16}$/);
  });
});
