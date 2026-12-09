import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  assertDispatchModuleLoaded,
  checkoutHooksBuild,
  formatHooksBuild,
  formatModuleHealth,
  moduleHealthPath,
  readModuleHealth,
  hierarchyStoreKey,
  readModuleMeasure,
  readModuleRotatePending,
} from './module-health.js';
import type { HierarchyDeps, RosterEntry } from './types.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const dirs: string[] = [];
function board(): string {
  const d = mkdtempSync(path.join(os.tmpdir(), 'module-health-'));
  dirs.push(d);
  mkdirSync(path.join(d, 'handoff'));
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) removeFixtureDir(d);
});

const NOW = new Date('2026-10-23T12:00:00Z');
const dispatch = { name: 'p-dispatch', role: 'operator-dispatch', project: 'pp' } as RosterEntry;
const executor = { name: 'p-exec', role: 'executor', project: 'pp' } as RosterEntry;

function write(dir: string, name: string, body: unknown): void {
  writeFileSync(moduleHealthPath(dir, name), JSON.stringify(body));
}

describe('readModuleHealth', () => {
  it('is absent without a file or with an unreadable one', () => {
    const dir = board();
    expect(readModuleHealth(dir, executor, NOW)).toEqual({ state: 'absent' });
    writeFileSync(moduleHealthPath(dir, executor.name), 'not json');
    expect(readModuleHealth(dir, executor, NOW).state).toBe('absent');
    write(dir, executor.name, { state: 'weird' });
    expect(readModuleHealth(dir, executor, NOW).state).toBe('absent');
  });

  it('reports refused with its reason', () => {
    const dir = board();
    write(dir, executor.name, { state: 'refused', reason: 'primitive x is missing', at: NOW });
    const h = readModuleHealth(dir, executor, NOW);
    expect(formatModuleHealth(h)).toBe('refused: primitive x is missing');
  });

  it('reports loaded, and stale for a dispatch heartbeat older than two minutes', () => {
    const dir = board();
    write(dir, executor.name, { state: 'loaded', version: '2.1.0', at: '2026-01-01T00:00:00Z' });
    expect(formatModuleHealth(readModuleHealth(dir, executor, NOW))).toBe('loaded');
    write(dir, dispatch.name, { state: 'loaded', at: NOW.toISOString() });
    expect(readModuleHealth(dir, dispatch, NOW).state).toBe('loaded');
    write(dir, dispatch.name, { state: 'loaded', at: '2026-10-23T11:00:00Z' });
    expect(formatModuleHealth(readModuleHealth(dir, dispatch, NOW))).toMatch(
      /^stale: no heartbeat/,
    );
    write(dir, dispatch.name, { state: 'loaded' });
    expect(readModuleHealth(dir, dispatch, NOW).state).toBe('stale');
  });
});

describe('failing state (AISDLC-1358)', () => {
  it('readModuleHealth keeps failing with its reason, neither stale nor absent', () => {
    const dir = board();
    write(dir, dispatch.name, {
      state: 'failing',
      reason: 'Cannot find module',
      at: '2020-01-01T00:00:00Z',
    });
    const h = readModuleHealth(dir, dispatch, NOW);
    expect(h.state).toBe('failing');
    expect(formatModuleHealth(h)).toBe('failing: Cannot find module');
  });

  it('up throws the module error naming failing: <reason> and the fix line', async () => {
    const dir = board();
    write(dir, dispatch.name, { state: 'failing', reason: 'Cannot find module' });
    await expect(
      assertDispatchModuleLoaded(
        { boardDir: dir, now: () => NOW, sleep: async () => {} } as unknown as HierarchyDeps,
        [dispatch],
      ),
    ).rejects.toThrow(/p-dispatch MODULE failing: Cannot find module.*cli-hierarchy down/s);
  });
});

describe('assertDispatchModuleLoaded', () => {
  const depsFor = (dir: string, sleep = async () => {}): HierarchyDeps =>
    ({ boardDir: dir, now: () => NOW, sleep }) as unknown as HierarchyDeps;

  it('passes when the host is loaded', async () => {
    const dir = board();
    write(dir, dispatch.name, { state: 'loaded', at: NOW.toISOString() });
    await expect(assertDispatchModuleLoaded(depsFor(dir), [dispatch])).resolves.toBeUndefined();
  });

  it('throws naming the refusal and the fix when the host never loads', async () => {
    const dir = board();
    write(dir, dispatch.name, { state: 'refused', reason: 'validator refused' });
    let sleeps = 0;
    await expect(
      assertDispatchModuleLoaded(
        depsFor(dir, async () => void sleeps++),
        [dispatch],
      ),
    ).rejects.toThrow(/p-dispatch MODULE refused: validator refused.*cli-hierarchy down/s);
    expect(sleeps).toBe(12);
  });

  it('treats a missing file as absent', async () => {
    await expect(assertDispatchModuleLoaded(depsFor(board()), [dispatch])).rejects.toThrow(
      /MODULE absent/,
    );
  });

  it('succeeds when the module loads while waiting', async () => {
    const dir = board();
    await expect(
      assertDispatchModuleLoaded(
        depsFor(dir, async () => write(dir, dispatch.name, { state: 'loaded', at: NOW })),
        [dispatch],
      ),
    ).resolves.toBeUndefined();
  });
});

describe('plugin store fallback (AISDLC-1082)', () => {
  it('reads the mirrored store key when the board file is absent, and prefers the board file', () => {
    const b = board();
    const store = board();
    const rec = { state: 'loaded', at: NOW.toISOString() };
    writeFileSync(path.join(store, 'a.json'), 'not json');
    writeFileSync(
      path.join(store, 'b.json'),
      JSON.stringify({ 'hierarchy/pp/health/p-exec': rec }),
    );
    writeFileSync(
      path.join(store, 'c.json'),
      JSON.stringify({ store: { 'hierarchy/pp/health/p-dispatch': rec } }),
    );
    expect(readModuleHealth(b, executor, NOW, [store]).state).toBe('loaded');
    expect(readModuleHealth(b, dispatch, NOW, [store]).state).toBe('loaded');
    expect(readModuleHealth(b, { name: 'other', role: 'executor' }, NOW, [store]).state).toBe(
      'absent',
    );
    expect(readModuleHealth(b, executor, NOW, ['/nonexistent-dir']).state).toBe('absent');
    write(b, 'p-exec', { state: 'refused', reason: 'x' });
    expect(readModuleHealth(b, executor, NOW, [store]).state).toBe('refused');
  });
});

describe('store keys carry the project (AISDLC-1517)', () => {
  it("does not read another project's record of the same session name", () => {
    const b = board();
    const store = board();
    writeFileSync(
      path.join(store, 'a.json'),
      JSON.stringify({
        'hierarchy/other/health/p-exec': { state: 'loaded', at: NOW.toISOString() },
      }),
    );
    expect(readModuleHealth(b, executor, NOW, [store]).state).toBe('absent');
    expect(readModuleHealth(b, { ...executor, project: 'other' }, NOW, [store]).state).toBe(
      'loaded',
    );
    // a roster entry with no project reads as the repository basename of the board
    expect(readModuleHealth(b, { name: 'p-exec', role: 'executor' }, NOW, [store]).state).toBe(
      'absent',
    );
    expect(hierarchyStoreKey('', 'log')).toBe('hierarchy/unscoped/log');
  });
});

describe('readModuleMeasure (AISDLC-1100)', () => {
  it('reads the module last measure from the store and ignores a missing or malformed one', () => {
    const dir = board();
    expect(readModuleMeasure([dir], 'pp', 'p-exec')).toBeUndefined();
    writeFileSync(
      path.join(dir, 'a.json'),
      JSON.stringify({ 'hierarchy/pp/measure/p-exec': { tokens: 154000, at: 'x' } }),
    );
    writeFileSync(
      path.join(dir, 'b.json'),
      JSON.stringify({ 'hierarchy/pp/measure/p-bad': { tokens: 'n' } }),
    );
    expect(readModuleMeasure([dir], 'pp', 'p-exec')).toEqual({ tokens: 154000, at: 'x' });
    expect(readModuleMeasure([dir], 'pp', 'p-bad')).toBeUndefined();
  });
});

describe('readModuleRotatePending (AISDLC-1159)', () => {
  it('is true only while the module holds a deferred rotation', () => {
    const dir = board();
    expect(readModuleRotatePending([dir], 'pp', 'p-plan')).toBe(false);
    writeFileSync(
      path.join(dir, 'a.json'),
      JSON.stringify({ 'hierarchy/pp/rotate-pending/p-plan': { pending: true, at: 'x' } }),
    );
    expect(readModuleRotatePending([dir], 'pp', 'p-plan')).toBe(true);
    writeFileSync(
      path.join(dir, 'a.json'),
      JSON.stringify({ 'hierarchy/pp/rotate-pending/p-plan': null }),
    );
    expect(readModuleRotatePending([dir], 'pp', 'p-plan')).toBe(false);
  });
});

describe('readModuleHealth failure entry (AISDLC-1357)', () => {
  it('returns a failing record with its reason and formats it for the MODULE column', () => {
    const b = board();
    writeFileSync(
      moduleHealthPath(b, 'p-dispatch'),
      JSON.stringify({ state: 'failing', reason: 'reconcile failed: boom', at: NOW.toISOString() }),
    );
    const h = readModuleHealth(b, dispatch, NOW, []);
    expect(h).toMatchObject({ state: 'failing', reason: 'reconcile failed: boom' });
    expect(formatModuleHealth(h)).toBe('failing: reconcile failed: boom');
  });
});

describe('hooks build (AISDLC-1541)', () => {
  it('reads the build from the heartbeat', () => {
    const b = board();
    write(b, dispatch.name, { state: 'loaded', build: 3, at: NOW.toISOString() });
    expect(readModuleHealth(b, dispatch, NOW, []).build).toBe(3);
    write(b, dispatch.name, { state: 'loaded', build: 'x', at: NOW.toISOString() });
    expect(readModuleHealth(b, dispatch, NOW, []).build).toBeUndefined();
  });

  it('reads the checkout build from executor.ts, undefined when unreadable', () => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'hooks-build-'));
    dirs.push(d);
    expect(checkoutHooksBuild(d)).toBeUndefined();
    const h = path.join(d, 'ai-sdlc-plugin', 'hooks', 'hierarchy');
    mkdirSync(h, { recursive: true });
    writeFileSync(path.join(h, 'executor.ts'), 'export const HOOKS_MODULE_BUILD = 7;\n');
    expect(checkoutHooksBuild(d)).toBe(7);
    writeFileSync(path.join(h, 'executor.ts'), 'nothing\n');
    expect(checkoutHooksBuild(d)).toBeUndefined();
  });

  it('flags a host older than the checkout, or one that predates the field', () => {
    expect(formatHooksBuild('d', { state: 'loaded', build: 1 }, 2)).toMatch(/STALE.*restart d/);
    expect(formatHooksBuild('d', { state: 'loaded' }, 2)).toMatch(/unknown.*STALE/);
    const ok = formatHooksBuild('d', { state: 'loaded', build: 2, version: '2.1.400' }, 2);
    expect(ok).toBe('hooks build: d loaded 2, host 2.1.400, checkout 2');
    expect(formatHooksBuild('d', { state: 'loaded', build: 2 }, undefined)).toBe(
      'hooks build: d loaded 2',
    );
    expect(formatHooksBuild('d', { state: 'absent' }, 2)).toBeUndefined();
  });
});
