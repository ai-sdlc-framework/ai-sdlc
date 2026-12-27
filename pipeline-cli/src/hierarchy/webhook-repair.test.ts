import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import type { HierarchyDeps } from './types.js';
import { forwarderLabel, forwarderPersistence, forwarderPlistPath } from './webhook-forwarder.js';
import {
  formatWebhookEscalationBody,
  runWebhookHealthTick,
  type WebhookEscalationInput,
} from './webhook-health.js';
import { makeWebhookRepair, redactSecrets } from './webhook-repair.js';
import { webhookSecretPath, writeWebhookSecretFile } from './webhook-secret.js';
import type { WebhookHealth } from './webhook.js';

let dir: string;
let home: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'whr-'));
  home = mkdtempSync(path.join(os.tmpdir(), 'whr-home-'));
});
afterEach(() => {
  removeFixtureDir(dir);
  removeFixtureDir(home);
});

const T0 = Date.parse('2026-11-02T12:00:00Z');
let nowMs = T0;
const at = (min: number): void => {
  nowMs = T0 + min * 60_000;
};

type Call = [string, readonly string[]];
const setup = (
  opts: {
    secret?: string;
    feed?: unknown;
    plist?: 'current' | 'old' | 'none';
    printOut?: string;
  } = {},
) => {
  nowMs = T0;
  const calls: Call[] = [];
  const secret = 'secret' in opts ? opts.secret : 'abc123';
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    ...(secret ? { AI_SDLC_WEBHOOK_SECRET: secret } : {}),
  };
  const deps = {
    boardDir: dir,
    cwd: dir,
    env,
    log: () => undefined,
    now: () => new Date(nowMs),
    isExecutable: (f: string) => f === '/usr/bin/gh',
    sleepMs: () => undefined,
    run: (f: string, a: readonly string[]): unknown => {
      calls.push([f, a]);
      if (f === 'gh' && a[0] === 'repo') return { status: 0, stdout: 'o/r\n', stderr: '' };
      if (f === 'gh') return { status: 0, stdout: '[]', stderr: '' };
      if (f === 'launchctl' && a[0] === 'print')
        return { status: 0, stdout: opts.printOut ?? 'state = running\n', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    },
  } as unknown as HierarchyDeps;
  const label = forwarderLabel(deps);
  const feed = 'feed' in opts ? opts.feed : { kind: 'gh-forward', agent: label };
  writeFileSync(
    path.join(dir, 'webhook.json'),
    JSON.stringify({ pid: 1, port: 9, ...(feed ? { feed } : {}) }),
  );
  const plistPath = forwarderPlistPath(deps, label);
  if (opts.plist && opts.plist !== 'none') {
    mkdirSync(path.dirname(plistPath), { recursive: true });
    // Render the current shape through an install into a scratch run, or write an old shape.
    writeFileSync(
      plistPath,
      opts.plist === 'old'
        ? '<plist><string>/usr/bin/env</string><string>--secret</string><string>abc123</string></plist>'
        : currentPlist(deps, label),
    );
  }
  return { deps, calls, label, plistPath };
};

import { agentPath, forwarderArgs, renderPlist } from './webhook-forwarder.js';
function currentPlist(deps: HierarchyDeps, label: string): string {
  const args = forwarderArgs('o/r', 9, 'abc123');
  args[0] = '/usr/bin/gh';
  return renderPlist(args, path.join(dir, 'webhook-forward.log'), agentPath(deps), label);
}

const reading = (
  over: Partial<WebhookHealth['signals']> = {},
  reason = 'no event for 45 min',
): WebhookHealth => ({
  class: 'down',
  since: new Date(nowMs).toISOString(),
  reasons: [reason],
  signals: {
    receiver: true,
    port: true,
    lastEventAgeMin: 45,
    prActivityWithoutEvent: true,
    prActivity: true,
    quiet: false,
    forwarder: 'alive',
    feed: 'gh-forward',
    ...over,
  },
});

const kicks = (calls: Call[]): Call[] =>
  calls.filter(([f, a]) => f === 'launchctl' && a[0] === 'kickstart');
const stateFile = (): string => readFileSync(path.join(dir, 'webhook-health.json'), 'utf-8');

const tick = (
  s: ReturnType<typeof setup>,
  h: WebhookHealth,
  filed: WebhookEscalationInput[],
  platform: NodeJS.Platform = 'darwin',
) =>
  runWebhookHealthTick({
    boardDir: dir,
    now: s.deps.now,
    health: () => h,
    escalate: (i) => {
      filed.push(i);
      return 'DEC-0900';
    },
    repair: makeWebhookRepair(s.deps, platform),
  });

describe('webhook self-repair (AISDLC-1299)', () => {
  it('with no recorded port installs nothing and reports the reason (AISDLC-1350 AC9)', () => {
    const t = setup({ feed: { kind: 'gh-forward', agent: 'x' }, plist: 'none' });
    const repair = makeWebhookRepair(t.deps, 'darwin');
    rmSync(path.join(dir, 'webhook.json'), { force: true });
    const r = repair.run();
    expect(r).toMatchObject({ action: 'blocked', ok: false });
    expect(r.detail).toMatch(/no receiver port is recorded/);
    expect(t.calls.some(([f]) => f === 'launchctl')).toBe(false);
  });

  it('a silent feed gets one kickstart -k and a recorded attempt, no decision (AC1)', () => {
    const s = setup({ plist: 'current' });
    const filed: WebhookEscalationInput[] = [];
    tick(s, reading(), filed);
    const k = kicks(s.calls);
    expect(k).toHaveLength(1);
    expect(k[0]![1]).toEqual(['kickstart', '-k', `gui/${process.getuid?.() ?? 0}/${s.label}`]);
    expect(filed).toHaveLength(0);
    expect(JSON.parse(stateFile()).attempts).toHaveLength(1);
  });

  it('limits to 3 kickstarts an hour, 5 minutes apart, then opens a decision with the attempts and log (AC2)', () => {
    const s = setup({ plist: 'current' });
    writeFileSync(
      path.join(dir, 'webhook-forward.log'),
      'websocket: close 1006 (abnormal closure)\n',
    );
    const filed: WebhookEscalationInput[] = [];
    tick(s, reading(), filed);
    at(2);
    tick(s, reading(), filed); // too soon
    expect(kicks(s.calls)).toHaveLength(1);
    at(6);
    tick(s, reading(), filed);
    at(12);
    tick(s, reading(), filed);
    expect(kicks(s.calls)).toHaveLength(3);
    expect(filed).toHaveLength(0);
    at(14); // third attempt is under 5 minutes old: still waiting
    tick(s, reading(), filed);
    expect(filed).toHaveLength(0);
    at(20);
    tick(s, reading(), filed);
    expect(kicks(s.calls)).toHaveLength(3);
    expect(filed).toHaveLength(1);
    expect(filed[0]!.body).toContain('kickstart ok');
    expect(filed[0]!.body).toContain('close 1006');
    at(25);
    tick(s, reading(), filed);
    expect(filed).toHaveLength(1);
  });

  it('a loaded, not running job triggers the repair with no PR activity (AC3)', () => {
    const s = setup({
      plist: 'current',
      printOut: 'state = spawn scheduled\n last exit code = 126\n',
    });
    const h = reading(
      { forwarder: 'dead', prActivity: false, quiet: true },
      'the forwarder is not running while the receiver is up',
    );
    h.class = 'degraded';
    const filed: WebhookEscalationInput[] = [];
    tick(s, h, filed);
    expect(kicks(s.calls)).toHaveLength(1);
    expect(filed).toHaveLength(0);
  });

  it('an out-of-date agent file is reinstalled with the secret set (AC4)', () => {
    const s = setup({ plist: 'old' });
    const filed: WebhookEscalationInput[] = [];
    tick(s, reading(), filed);
    expect(s.calls.some(([f, a]) => f === 'launchctl' && a[0] === 'bootstrap')).toBe(true);
    expect(JSON.parse(stateFile()).attempts[0].action).toBe('reinstall');
    expect(filed).toHaveLength(0);
  });

  it('an out-of-date agent file with no secret makes no launchctl call and opens the decision (AC4)', () => {
    const s = setup({ secret: undefined, plist: 'none' });
    const filed: WebhookEscalationInput[] = [];
    tick(s, reading(), filed);
    expect(s.calls.filter(([f]) => f === 'launchctl')).toHaveLength(0);
    expect(filed).toHaveLength(1);
    expect(filed[0]!.body).toContain('out of date');
    expect(filed[0]!.body).toContain('there is no webhook secret');
  });

  it('never writes the secret to the decision or the state file (AC5)', () => {
    const s = setup({ plist: 'current' });
    writeFileSync(
      path.join(dir, 'webhook-forward.log'),
      'gh webhook forward --secret abc123\nAI_SDLC_WEBHOOK_SECRET=abc123\nplain abc123 text\n',
    );
    const filed: WebhookEscalationInput[] = [];
    for (const m of [0, 6, 12, 20]) {
      at(m);
      tick(s, reading(), filed);
    }
    expect(filed).toHaveLength(1);
    expect(filed[0]!.body).not.toContain('abc123');
    expect(filed[0]!.body).toContain('[redacted]');
    expect(stateFile()).not.toContain('abc123');
  });

  it('an arriving event resets the attempts and closes the decision (AC6)', () => {
    const s = setup({ plist: 'current' });
    const filed: WebhookEscalationInput[] = [];
    for (const m of [0, 6, 12, 20]) {
      at(m);
      tick(s, reading(), filed);
    }
    const closeEpisode = vi.fn();
    const healthy = { ...reading(), class: 'healthy' as const, reasons: [] };
    healthy.signals = { ...healthy.signals, lastEventAt: s.deps.now().toISOString() };
    runWebhookHealthTick({
      boardDir: dir,
      now: s.deps.now,
      health: () => healthy,
      closeEpisode,
      repair: makeWebhookRepair(s.deps),
    });
    expect(closeEpisode).toHaveBeenCalledTimes(1);
    expect(JSON.parse(stateFile()).attempts).toBeUndefined();
    at(30);
    tick(s, reading(), filed);
    expect(kicks(s.calls)).toHaveLength(4);
  });

  it('status prints loaded, not running with the last exit (AC7)', () => {
    const s = setup({ printOut: 'state = spawn scheduled\n last exit code = 126\n' });
    expect(forwarderPersistence(s.deps, s.label, 'darwin')).toContain(
      'loaded, not running (last exit 126)',
    );
  });

  it('touches nothing for a tunnel, no feed or without launchd (AC8)', () => {
    for (const [feed, platform, signals] of [
      [{ kind: 'tunnel' }, 'darwin', { feed: 'tunnel' as const }],
      [{ kind: 'none' }, 'darwin', { feed: 'none' as const }],
      [undefined, 'darwin', {}],
      ['agent', 'linux', {}],
    ] as const) {
      const s = setup({
        feed: feed === 'agent' ? { kind: 'gh-forward', agent: 'x.y' } : feed,
        plist: 'current',
      });
      const filed: WebhookEscalationInput[] = [];
      tick(s, reading(signals), filed, platform);
      expect(s.calls.filter(([f]) => f === 'launchctl')).toHaveLength(0);
      expect(filed).toHaveLength(1);
      removeFixtureDir(path.join(dir, 'webhook-health.json'));
    }
  });

  it('records a failed kickstart and redacts text', () => {
    const s = setup({ plist: 'current' });
    (s.deps as { run: unknown }).run = (f: string, a: readonly string[]) =>
      f === 'launchctl' && a[0] === 'kickstart'
        ? { status: 113, stdout: '', stderr: 'no such abc123\n' }
        : { status: 0, stdout: '', stderr: '' };
    const r = makeWebhookRepair(s.deps).run();
    expect(r.ok).toBe(false);
    expect(r.detail).not.toContain('abc123');
    expect(redactSecrets('--secret=zzz x', [])).toBe('--secret=[redacted] x');
  });

  const ORPHAN = {
    id: 7,
    name: 'cli',
    config: { url: 'https://webhook-forwarder.github.com/hook' },
    last_response: { code: 404 },
  };
  type Reply = { status: number; stdout: string; stderr: string };
  const ok = (stdout = ''): Reply => ({ status: 0, stdout, stderr: '' });
  /** A repository with one forwarder hook; `before` is its old delivery code, `after` its new ping's. */
  const withHooks = (
    s: ReturnType<typeof setup>,
    opts: {
      before?: number;
      after?: number | null;
      list?: Reply;
      ping?: Reply;
      del?: Reply;
      deliveries?: Reply;
    } = {},
  ): void => {
    const hook = (code: number) => ({ ...ORPHAN, last_response: { code } });
    const base = (s.deps as { run: (f: string, a: readonly string[]) => unknown }).run;
    let pinged = false;
    (s.deps as { run: unknown }).run = (f: string, a: readonly string[]) => {
      if (f !== 'gh' || a[0] !== 'api') return base(f, a);
      s.calls.push([f, a]);
      if (a.includes('DELETE')) return opts.del ?? ok();
      if (a.includes('POST')) {
        pinged = true;
        return opts.ping ?? ok();
      }
      if (a[1]?.endsWith('/hooks'))
        return opts.list ?? ok(JSON.stringify([hook(opts.before ?? 404)]));
      if (a[1]?.endsWith('/deliveries')) {
        if (opts.deliveries) return opts.deliveries;
        const old = {
          id: 1,
          event: 'ping',
          delivered_at: '2026-12-01T00:00:00Z',
          status_code: 200,
        };
        const fresh = {
          id: 2,
          event: 'ping',
          delivered_at: '2026-12-24T01:58:49Z',
          status_code: opts.after ?? 404,
        };
        return ok(JSON.stringify(pinged && opts.after !== null ? [fresh, old] : [old]));
      }
      return ok(JSON.stringify(hook(opts.before ?? 404)));
    };
  };
  const writeLog = (text: string): void => {
    const file = path.join(dir, 'webhook-forward.log');
    writeFileSync(file, text);
    utimesSync(file, new Date(nowMs), new Date(nowMs));
  };
  const loop422 = (): void =>
    writeLog('Error: error creating webhook: HTTP 422: Hook already exists on this repository\n');
  const pings = (calls: Call[]): number => calls.filter(([, a]) => a.includes('POST')).length;
  const deletes = (calls: Call[]): number => calls.findIndex(([, a]) => a.includes('DELETE'));
  const kickIdx = (calls: Call[]): number =>
    calls.findIndex(([f, a]) => f === 'launchctl' && a[0] === 'kickstart');

  it('deletes a hook with a stale 200 that fails the ping, before the kickstart (AISDLC-1660 AC1)', () => {
    const s = setup({ plist: 'current' });
    withHooks(s, { before: 200, after: 404 });
    loop422();
    const r = makeWebhookRepair(s.deps).run();
    expect(r).toMatchObject({ action: 'kickstart', ok: true, removedHooks: 1 });
    expect(s.calls.some(([, a]) => a.includes('repos/o/r/hooks/7/pings'))).toBe(true);
    expect(deletes(s.calls)).toBeGreaterThan(-1);
    expect(deletes(s.calls)).toBeLessThan(kickIdx(s.calls));
    expect(r.detail).toContain('1 stale cli hook');
  });

  it('keeps a hook that answers the ping and says so (AISDLC-1660 AC2)', () => {
    const s = setup({ plist: 'current' });
    withHooks(s, { before: 200, after: 200 });
    loop422();
    const r = makeWebhookRepair(s.deps).run();
    expect(pings(s.calls)).toBe(1);
    expect(deletes(s.calls)).toBe(-1);
    expect(r.detail).toContain('answered the ping (200, delivered 2026-12-24T01:58:49Z)');
  });

  it('sends no ping and no delete when the log is not failing, also on reinstall (AISDLC-1660 AC3)', () => {
    for (const plist of ['current', 'old'] as const) {
      const s = setup({ plist });
      withHooks(s);
      writeLog('websocket: close 1006 (abnormal closure)\n');
      const r = makeWebhookRepair(s.deps).run();
      expect(r.ok).toBe(true);
      expect(pings(s.calls)).toBe(0);
      expect(deletes(s.calls)).toBe(-1);
      expect(r.hookNote).toContain('422 loop');
    }
  });

  it('puts each hook cleanup failure in the attempt detail (AISDLC-1660 AC4)', () => {
    const bad = (stderr: string): Reply => ({ status: 1, stdout: '', stderr });
    for (const [opts, want] of [
      [{ list: bad('HTTP 403') }, 'hook list failed: exit 1: HTTP 403'],
      [{ list: ok('not json') }, 'hook list reply could not be parsed'],
      [{ list: ok('{}') }, 'hook list reply could not be parsed'],
      [{ ping: bad('HTTP 500') }, 'ping of hook 7 failed: exit 1: HTTP 500'],
      [{ del: bad('HTTP 404') }, 'delete of hook 7 failed: exit 1: HTTP 404'],
    ] as const) {
      const s = setup({ plist: 'current' });
      withHooks(s, opts);
      loop422();
      const r = makeWebhookRepair(s.deps).run();
      expect(r.detail).toContain(want);
      expect(r.removedHooks).toBeUndefined();
    }
  });

  it('keeps the hook and says so when no new ping delivery appears (AISDLC-1713 AC3)', () => {
    const s = setup({ plist: 'current' });
    withHooks(s, { before: 404, after: null });
    loop422();
    const r = makeWebhookRepair(s.deps).run();
    expect(deletes(s.calls)).toBe(-1);
    expect(r.detail).toContain('ping has no recorded result');
  });

  it('keeps the hook when the delivery list fails or is unparsable (AISDLC-1713 AC6)', () => {
    for (const [deliveries, want] of [
      [{ status: 1, stdout: '', stderr: 'boom' }, 'delivery list failed: exit 1: boom'],
      [ok('nope'), 'delivery list reply could not be parsed'],
      [ok('{}'), 'delivery list reply could not be parsed'],
    ] as const) {
      const s = setup({ plist: 'current' });
      withHooks(s, { deliveries });
      loop422();
      expect(makeWebhookRepair(s.deps).run().detail).toContain(want);
      expect(deletes(s.calls)).toBe(-1);
      expect(pings(s.calls)).toBe(0);
    }
  });

  it('a second concurrent repair sends no ping and no delete (AISDLC-1713 AC4)', () => {
    const s = setup({ plist: 'current' });
    withHooks(s);
    loop422();
    writeFileSync(path.join(dir, 'webhook-hook-repair.lock'), '1');
    const r = makeWebhookRepair(s.deps).run();
    expect(r.detail).toContain('another hook repair');
    expect(pings(s.calls)).toBe(0);
    expect(deletes(s.calls)).toBe(-1);
  });

  it('takes over a stale lock and releases it after the repair', () => {
    const s = setup({ plist: 'current' });
    withHooks(s);
    loop422();
    const lock = path.join(dir, 'webhook-hook-repair.lock');
    writeFileSync(lock, '1');
    const old = new Date(nowMs - 10 * 60_000);
    utimesSync(lock, old, old);
    expect(makeWebhookRepair(s.deps).run().removedHooks).toBe(1);
    expect(existsSync(lock)).toBe(false);
  });

  it('an unresolved repository is reported', () => {
    const s = setup({ plist: 'current' });
    const base = (s.deps as { run: (f: string, a: readonly string[]) => unknown }).run;
    (s.deps as { run: unknown }).run = (f: string, a: readonly string[]) =>
      a[0] === 'repo' ? { status: 1, stdout: '', stderr: '' } : base(f, a);
    loop422();
    expect(makeWebhookRepair(s.deps).run().detail).toContain('cannot resolve the repository');
  });

  it('a failed kickstart with empty stderr records exit code and stdout (AISDLC-1660 AC5)', () => {
    const s = setup({ plist: 'current' });
    const base = (s.deps as { run: (f: string, a: readonly string[]) => unknown }).run;
    (s.deps as { run: unknown }).run = (f: string, a: readonly string[]) =>
      a[0] === 'kickstart'
        ? { status: 37, stdout: '\nOperation already in progress\n', stderr: '' }
        : base(f, a);
    expect(makeWebhookRepair(s.deps).run().detail).toContain(
      'failed: exit 37: Operation already in progress',
    );
  });

  it('the decision text claims removal only when a hook was removed (AISDLC-1660 AC6)', () => {
    for (const [after, claims] of [
      [404, true],
      [200, false],
    ] as const) {
      const s = setup({ plist: 'current' });
      withHooks(s, { after });
      loop422();
      const body = formatWebhookEscalationBody(reading(), {
        attempts: [makeWebhookRepair(s.deps).run()],
      });
      expect(body.includes('Self-repair removed 1 stale forwarder hook')).toBe(claims);
      expect(body.includes('removed no stale forwarder hook (hook 7 answered')).toBe(!claims);
    }
    expect(formatWebhookEscalationBody(reading())).toContain(
      'removed no stale forwarder hook (no hook check ran)',
    );
  });

  it('leaves a foreign or 2xx cli hook alone and a failing forwarder is eligible (AISDLC-1516)', () => {
    const s = setup({ plist: 'current' });
    const base = (s.deps as { run: (f: string, a: readonly string[]) => unknown }).run;
    (s.deps as { run: unknown }).run = (f: string, a: readonly string[]) =>
      f === 'gh' && a[0] === 'api' && a[1]?.endsWith('/hooks')
        ? {
            status: 0,
            stdout: JSON.stringify([
              {
                id: 1,
                name: 'web',
                config: { url: 'https://x.example' },
                last_response: { code: 500 },
              },
              { ...ORPHAN, id: 2, last_response: { code: 200 } },
              { ...ORPHAN, id: 3, config: { url: 'https://other.example' } },
            ]),
            stderr: '',
          }
        : base(f, a);
    makeWebhookRepair(s.deps).run();
    expect(deletes(s.calls)).toBe(-1);
    const h = reading({});
    h.class = 'down';
    h.signals.forwarderFailing = true;
    expect(makeWebhookRepair(s.deps, 'darwin').eligible(h)).toBe(true);
  });

  it('a record with feed none but this board agent plist is eligible and records gh-forward (AC2)', () => {
    const s = setup({ feed: { kind: 'none' }, plist: 'current' });
    writeFileSync(path.join(dir, 'webhook-forward.log'), 'HTTP 422: Hook already exists\n');
    const repair = makeWebhookRepair(s.deps, 'darwin');
    const h = reading({ feed: 'none', forwarder: 'unknown' });
    expect(repair.eligible(h)).toBe(true);
    const r = repair.run();
    expect(r.ok).toBe(true);
    expect(JSON.parse(readFileSync(path.join(dir, 'webhook.json'), 'utf-8')).feed).toEqual({
      kind: 'gh-forward',
      agent: s.label,
    });
  });

  const feedNow = (): unknown =>
    JSON.parse(readFileSync(path.join(dir, 'webhook.json'), 'utf-8')).feed;
  const dead = (): WebhookHealth => reading({ forwarder: 'dead' });

  it('adopts a running job for a gh-forward record with no agent, with no kickstart (AISDLC-1802)', () => {
    const s = setup({ feed: { kind: 'gh-forward' }, plist: 'current' });
    const repair = makeWebhookRepair(s.deps, 'darwin');
    expect(repair.eligible(dead())).toBe(true);
    expect(repair.run()).toMatchObject({ action: 'adopt', ok: true });
    expect(kicks(s.calls)).toHaveLength(0);
    expect(s.calls.some(([, a]) => a[0] === 'bootstrap')).toBe(false);
    expect(feedNow()).toEqual({ kind: 'gh-forward', agent: s.label });
  });

  it('kickstarts a job that is not running and records the label (AISDLC-1802)', () => {
    const s = setup({
      feed: { kind: 'gh-forward' },
      plist: 'current',
      printOut: 'state = spawn scheduled\n',
    });
    expect(makeWebhookRepair(s.deps, 'darwin').run()).toMatchObject({ action: 'kickstart' });
    expect(kicks(s.calls)).toHaveLength(1);
    expect(feedNow()).toEqual({ kind: 'gh-forward', agent: s.label });
  });

  it('records the label when the reinstalled job is not running yet (AISDLC-1802)', () => {
    const s = setup({ feed: { kind: 'gh-forward' }, plist: 'old', printOut: 'state = waiting\n' });
    expect(makeWebhookRepair(s.deps, 'darwin').run()).toMatchObject({
      action: 'reinstall',
      ok: false,
    });
    expect(feedNow()).toEqual({ kind: 'gh-forward', agent: s.label });
  });

  it('counts a 422 followed by the gh usage text as failing in the adopt path (AISDLC-1802)', () => {
    const s = setup({ feed: { kind: 'none' }, plist: 'current' });
    const usage = Array.from({ length: 20 }, (_, i) => `      --flag-${i}   usage`).join('\n');
    writeFileSync(
      path.join(dir, 'webhook-forward.log'),
      `Error: HTTP 422: Hook already exists\nUsage:\n${usage}\n`,
    );
    const h = reading({ feed: 'none', forwarder: 'unknown' });
    expect(makeWebhookRepair(s.deps, 'darwin').eligible(h)).toBe(true);
  });

  it('leaves a tunnel, a pid feed, a board without a plist and no-launchd alone (AISDLC-1802)', () => {
    const eligible = (
      feed: unknown,
      plist: 'current' | 'none',
      platform: NodeJS.Platform = 'darwin',
    ): boolean => {
      const s = setup({ feed, plist });
      const kind = (feed as { kind: 'tunnel' | 'gh-forward' }).kind;
      const h = reading({ feed: kind, forwarder: 'dead' });
      const result = makeWebhookRepair(s.deps, platform).eligible(h);
      rmSync(s.plistPath, { force: true });
      return result;
    };
    expect(eligible({ kind: 'tunnel' }, 'current')).toBe(false);
    expect(eligible({ kind: 'gh-forward', pid: 42 }, 'current')).toBe(false);
    expect(eligible({ kind: 'gh-forward' }, 'none')).toBe(false);
    expect(eligible({ kind: 'gh-forward' }, 'current', 'linux')).toBe(false);
  });

  it('a feed none record with no agent plist is not eligible', () => {
    const s = setup({ feed: { kind: 'none' }, plist: 'none' });
    expect(makeWebhookRepair(s.deps, 'darwin').eligible(reading({ feed: 'none' }))).toBe(false);
  });

  it('opens the decision only after attempts are used up, with no operator-only text (AC4)', () => {
    const s = setup({ plist: 'current' });
    const filed: WebhookEscalationInput[] = [];
    for (const m of [0, 6, 12]) {
      at(m);
      tick(s, reading(), filed);
      expect(filed).toHaveLength(0);
    }
    at(20);
    tick(s, reading(), filed);
    expect(filed).toHaveLength(1);
    expect(filed[0]!.body).not.toContain('operator only');
    expect(filed[0]!.body).toContain('Self-repair tried 3 time(s)');
  });
});

describe('repair with a secret file (AISDLC-1705)', () => {
  const FILE_SECRET = 'f'.repeat(64);
  const withFile = (secret: string | undefined, plistSecretValue: string) => {
    const s = setup({ secret, plist: 'none' });
    mkdirSync(path.dirname(webhookSecretPath(s.deps)!), { recursive: true });
    writeWebhookSecretFile(webhookSecretPath(s.deps)!, FILE_SECRET);
    const args = forwarderArgs('o/r', 9, plistSecretValue);
    args[0] = '/usr/bin/gh';
    mkdirSync(path.dirname(s.plistPath), { recursive: true });
    writeFileSync(
      s.plistPath,
      renderPlist(args, path.join(dir, 'webhook-forward.log'), agentPath(s.deps), s.label),
    );
    return s;
  };

  it('a process with an old variable keeps the agent file and only restarts it', () => {
    const s = withFile('old-value', FILE_SECRET);
    const attempt = makeWebhookRepair(s.deps, 'darwin').run();
    expect(attempt).toMatchObject({ action: 'kickstart', ok: true });
    expect(readFileSync(s.plistPath, 'utf-8')).toContain(FILE_SECRET);
    expect(readFileSync(s.plistPath, 'utf-8')).not.toContain('old-value');
  });

  it('rewrites an agent file that holds the old value, with no variable set', () => {
    const s = withFile(undefined, 'old-value');
    const attempt = makeWebhookRepair(s.deps, 'darwin').run();
    expect(attempt).toMatchObject({ action: 'reinstall', ok: true });
    expect(readFileSync(s.plistPath, 'utf-8')).toContain(FILE_SECRET);
  });

  it('keeps the file secret out of the log tail and the attempt', () => {
    const s = withFile(undefined, 'old-value');
    writeFileSync(path.join(dir, 'webhook-forward.log'), `using ${FILE_SECRET} now\n`);
    const repair = makeWebhookRepair(s.deps, 'darwin');
    expect(repair.logTail()).toBe('using [redacted] now');
    expect(JSON.stringify(repair.run())).not.toContain(FILE_SECRET);
  });

  it('is blocked, naming the reason, when the file is refused', () => {
    const s = withFile(undefined, FILE_SECRET);
    chmodSync(webhookSecretPath(s.deps)!, 0o644);
    const attempt = makeWebhookRepair(s.deps, 'darwin').run();
    expect(attempt.action).toBe('blocked');
    expect(attempt.detail).toContain('group or others can read it');
  });
});
