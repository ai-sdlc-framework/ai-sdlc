// AISDLC-1517: Claude Code keeps one plugin store file per plugin for the whole machine, so the hierarchy
// sessions of every project share it. These tests put two hosts of different projects on ONE store.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ROSTER_SCRIPT, hierarchyKey } from '../../hooks/hierarchy/executor.ts';
import { registerStrict } from './stubs/hierarchy-strict-host.ts';

const env = (from: string, text: string) =>
  `<cross-session-message from="${from}" id="1"><agent-message kind="text">${text}</agent-message></cross-session-message>`;

const EMPTY_TICK = { blockers: [], ingested: [], verdicts: [], escalations: [], reports: [] };
const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

interface HostOpts {
  role?: string;
  project: string;
  name: string;
  /** Roster rows: session name -> role. */
  roster: Record<string, string>;
}

/** One session of one project on the shared plugin store `kv`. */
function host(kv: Map<string, any>, o: HostOpts) {
  const planner = Object.entries(o.roster).find(([, r]) => r === 'planner')?.[0];
  const handlers = registerStrict({ ...(planner ? { plannerName: planner } : {}) });
  let timer: (() => Promise<void>) | undefined;
  const argvs: string[][] = [];
  let gate: Promise<void> | undefined;
  const $: any = {
    env: {
      get: (k: string) =>
        k === 'HIERARCHY_ROLE'
          ? (o.role ?? 'operator-dispatch')
          : k === 'AI_SDLC_HIERARCHY_SESSION'
            ? o.name
            : k === 'CLAUDE_PROJECT_DIR'
              ? `/work/${o.project}`
              : undefined,
    },
    session: {
      version: async () => '2.1.309',
      identity: async () => null,
      send: vi.fn(async () => undefined),
      usage: vi.fn(),
      compact: vi.fn(),
    },
    store: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, v),
    },
    command: { run: vi.fn(async () => undefined) },
    prompt: { submit: vi.fn(async () => undefined) },
    clock: {
      every: vi.fn(async (_ms: number, fn: () => Promise<void>) => {
        timer = fn;
      }),
    },
    ui: { open: vi.fn(async () => undefined) },
    process: {
      run: vi.fn(async (a: string[]) => {
        argvs.push(a);
        if (a[1] === '-e' && a[2] === ROSTER_SCRIPT) {
          return a[4] === 'project'
            ? { exitCode: 0, stdout: o.project }
            : { exitCode: 0, stdout: o.roster[a[5]] ?? '' };
        }
        if (a[1] === '-e') return { exitCode: 0, stdout: '' };
        const sub = a[2];
        if (sub === 'reconcile' && gate) await gate;
        if (sub === 'reenter') return { exitCode: 0, stdout: '{"ok":true}', stderr: '' };
        if (sub === 'tick') return { exitCode: 0, stdout: JSON.stringify(EMPTY_TICK) };
        if (sub === 'status') {
          const rows = Object.entries(o.roster).map(([name, role]) => ({
            entry: { name, role },
            state: 'idle',
          }));
          return { exitCode: 0, stdout: JSON.stringify({ rows, board: {}, blocked: [] }) };
        }
        return { exitCode: 0, stdout: '[]' };
      }),
    },
  };
  const next = vi.fn(async (e: unknown) => e);
  return {
    $,
    handlers,
    next,
    argvs,
    planner,
    start: async () => {
      await handlers.get('session.start')($, { reason: 'startup' }, next);
      await flush();
    },
    tick: () => timer!(),
    receive: (from: string, text: string) =>
      handlers.get('session.receive')($, { text: env(from, text) }, next),
    holdReconcile: () => {
      let release: () => void = () => {};
      gate = new Promise<void>((r) => (release = r));
      return () => {
        gate = undefined;
        release();
      };
    },
    sends: () => $.session.send.mock.calls.map((c: any[]) => c[0]).filter((a: any) => a?.to),
    reenters: () => argvs.filter((a) => a[1]?.endsWith('cli-dispatch.mjs') && a[2] === 'reenter'),
  };
}

const AI = {
  name: 'ai-sdlc-operator-dispatch',
  project: 'ai-sdlc',
  roster: {
    'ai-sdlc-operator-dispatch': 'operator-dispatch',
    'ai-sdlc-planner': 'planner',
    'ai-sdlc-executor-1': 'executor',
  },
};
const ARC = {
  name: 'arcana-website-operator-dispatch',
  project: 'arcana-website',
  roster: {
    'arcana-website-operator-dispatch': 'operator-dispatch',
    'arcana-website-planner': 'planner',
    'ai-sdlc-executor-arc-1': 'executor',
  },
};
const QUEUE = (project: string) => hierarchyKey(project, 'dispatch-reenter-queue');

describe('two dispatch hosts of different projects on one plugin store (AISDLC-1517)', () => {
  it('a reenter queued by the ai-sdlc planner is run by the ai-sdlc host only, and replied to its planner', async () => {
    const kv = new Map<string, any>();
    const a = host(kv, AI);
    const b = host(kv, ARC);
    await a.start();
    await b.start();
    a.$.session.send.mockClear();
    b.$.session.send.mockClear();
    const release = a.holdReconcile();
    const ticking = a.tick();
    await flush();
    await a.receive('ai-sdlc-planner', 'reenter 3203');
    expect(kv.get(QUEUE('ai-sdlc'))).toHaveLength(1);
    // the other host's tick ends first and drains its own queue
    await b.tick();
    await flush();
    expect(b.reenters()).toEqual([]);
    expect(b.sends().filter((s: any) => s.to === 'ai-sdlc-planner')).toEqual([]);
    expect(kv.get(QUEUE('ai-sdlc'))).toHaveLength(1);
    release();
    await ticking;
    expect(a.reenters()).toHaveLength(1);
    expect(a.sends()).toContainEqual({
      to: 'ai-sdlc-planner',
      text: 'reenter 3203 ran: {"ok":true}',
    });
    expect(kv.get(QUEUE('ai-sdlc'))).toEqual([]);
  });

  it('every key either host writes carries its own project and none is a fixed hierarchy key', async () => {
    const kv = new Map<string, any>();
    const a = host(kv, AI);
    const b = host(kv, ARC);
    await a.start();
    await b.start();
    await a.tick();
    await b.tick();
    const keys = [...kv.keys()];
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) expect(k).toMatch(/^hierarchy\/(ai-sdlc|arcana-website)\//);
    expect(keys.some((k) => k.startsWith('hierarchy/ai-sdlc/'))).toBe(true);
    expect(keys.some((k) => k.startsWith('hierarchy/arcana-website/'))).toBe(true);
    expect(kv.get(hierarchyKey('ai-sdlc', 'dispatch-board'))).toBeTruthy();
    expect(kv.get(hierarchyKey('arcana-website', 'dispatch-board'))).toBeTruthy();
  });

  it("a session start of one project does not clear another project's rotation record", async () => {
    const kv = new Map<string, any>();
    const rec = { role: 'executor', resume: 'x', at: Date.now() };
    kv.set(hierarchyKey('ai-sdlc', 'rotation'), rec);
    await host(kv, ARC).start();
    expect(kv.get(hierarchyKey('ai-sdlc', 'rotation'))).toEqual(rec);
  });

  it('does not run an entry left under the old fixed key; drops it and tells its own planner once', async () => {
    const kv = new Map<string, any>();
    kv.set('hierarchy/dispatch-reenter-queue', [
      { sender: 'ai-sdlc-planner', request: { target: '1406', args: ['1406'] }, at: 'x' },
    ]);
    const b = host(kv, ARC);
    await b.start();
    expect(b.reenters()).toEqual([]);
    expect(kv.get('hierarchy/dispatch-reenter-queue')).toBeNull();
    const told = b.sends();
    expect(told).toHaveLength(1);
    expect(told[0].to).toBe('arcana-website-planner');
    expect(told[0].text).toContain('old shared store key');
  });

  it('drops a queued control line whose sender is not its roster planner, telling only its own planner', async () => {
    const kv = new Map<string, any>();
    kv.set(QUEUE('arcana-website'), [
      { sender: 'ai-sdlc-planner', request: { target: '1406', args: ['1406'] }, at: 'x' },
    ]);
    const b = host(kv, ARC);
    await b.start();
    expect(b.reenters()).toEqual([]);
    expect(kv.get(QUEUE('arcana-website'))).toEqual([]);
    expect(b.sends()).toHaveLength(1);
    expect(b.sends()[0].to).toBe('arcana-website-planner');
    expect(b.sends()[0].text).toContain('ai-sdlc-planner');
    expect(b.sends().some((s: any) => s.to === 'ai-sdlc-planner')).toBe(false);
  });

  it('still runs a queued reenter from its own planner after the tick and replies', async () => {
    const kv = new Map<string, any>();
    kv.set(QUEUE('arcana-website'), [
      { sender: 'arcana-website-planner', request: { target: '7', args: ['7'] }, at: 'x' },
    ]);
    const b = host(kv, ARC);
    await b.start();
    expect(b.reenters()).toHaveLength(1);
    expect(b.sends()).toContainEqual({
      to: 'arcana-website-planner',
      text: 'reenter 7 ran: {"ok":true}',
    });
  });
});

describe("control lines are checked against the session's own roster (AISDLC-1517)", () => {
  const lookalike = 'ai-sdlc-operator-dispatch';

  it('an executor refuses enqueue from a dispatch-shaped name that is not on its roster', async () => {
    const kv = new Map<string, any>();
    const e = host(kv, {
      role: 'executor',
      name: 'ai-sdlc-executor-arc-1',
      project: 'arcana-website',
      roster: ARC.roster,
    });
    await e.start();
    expect(await e.receive(lookalike, 'enqueue AISDLC-1')).toEqual({
      consumed: 'hierarchy:refused-control',
    });
    expect(e.$.command.run.mock.calls.filter((c: any[]) => c[0]?.command)).toEqual([]);
    expect(
      (kv.get(hierarchyKey('arcana-website', 'log')) as string[]).some((l) =>
        l.includes(`enqueue from ${lookalike} refused`),
      ),
    ).toBe(true);
    // its own dispatch session is accepted
    expect(await e.receive('arcana-website-operator-dispatch', 'enqueue AISDLC-1')).toEqual({
      consumed: 'hierarchy:enqueue',
    });
  });

  it('the planner refuses rotate from a dispatch-shaped name that is not on its roster', async () => {
    const kv = new Map<string, any>();
    const pl = host(kv, {
      role: 'planner',
      name: 'arcana-website-planner',
      project: 'arcana-website',
      roster: ARC.roster,
    });
    await pl.start();
    expect(await pl.receive(lookalike, 'rotate')).toEqual({
      consumed: 'hierarchy:refused-control',
    });
    expect(pl.$.prompt.submit.mock.calls.filter((c: any[]) => c[0]?.text)).toEqual([]);
    expect(pl.$.command.run.mock.calls.filter((c: any[]) => c[0]?.command)).toEqual([]);
    expect(await pl.receive('arcana-website-operator-dispatch', 'rotate')).toEqual({
      consumed: 'hierarchy:rotate',
    });
  });
});

describe('no fixed hierarchy key remains in the module source (AISDLC-1517)', () => {
  const dir = fileURLToPath(new URL('../../hooks/hierarchy/', import.meta.url));
  const files = readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f));

  it('has no string literal naming a hierarchy/ store key outside the key helper and the legacy name', () => {
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const src = readFileSync(path.join(dir, f), 'utf8');
      const code = src
        .split('\n')
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join('\n');
      const hits = [...code.matchAll(/['"`]hierarchy\/[^'"`]*['"`]/g)].map((m) => m[0]);
      const allowed =
        f === 'executor.ts'
          ? [
              '`hierarchy/${project || UNSCOPED_PROJECT}/${name}`',
              "'hierarchy/dispatch-reenter-queue'",
              "'hierarchy/log'", // AISDLC-1704: named only to delete it
            ]
          : [];
      expect(
        hits.filter((h) => !allowed.includes(h)),
        f,
      ).toEqual([]);
    }
  });

  it('builds the key of every $.store call through hierarchyKey, bar the one legacy read', () => {
    for (const f of files) {
      const src = readFileSync(path.join(dir, f), 'utf8');
      for (const m of src.matchAll(/\$\.store\.(?:get|set)\(([^)]*)/g)) {
        const arg = m[1]!.trim();
        const ok = arg.startsWith('hierarchyKey(') || arg.startsWith('LEGACY_REENTER_QUEUE_KEY');
        expect(ok, `${f}: $.store call with key ${arg}`).toBe(true);
      }
    }
  });
});
