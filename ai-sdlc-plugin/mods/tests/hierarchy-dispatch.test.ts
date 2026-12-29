import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  ACCEPTED_SHAPES,
  classify,
  deliverRotateRequests,
  isPlannerSender,
  kpiWakePrompts,
  newDispatchState,
  recordSend,
  renderBoard,
  reportHandlerError,
  tellPlanner,
} from '../../hooks/hierarchy/dispatch.ts';
import { ROSTER_SCRIPT } from '../../hooks/hierarchy/executor.ts';
import { registerStrict } from './stubs/hierarchy-strict-host.ts';

const env = (from: string, text: string) =>
  `<cross-session-message from="${from}" id="1"><agent-message kind="text">${text}</agent-message></cross-session-message>`;

const STATUS = {
  rows: [
    { entry: { role: 'operator-dispatch', name: 'operator-dispatch' }, state: 'busy' },
    { entry: { role: 'executor', name: 'executor-alpha' }, state: 'idle' },
    { entry: { role: 'executor', name: 'executor-beta' }, state: 'busy', inflightTask: 'AISDLC-7' },
  ],
  board: { queued: 2, inflight: 1, done: 5, failed: 1 },
  blocked: [{ taskId: 'AISDLC-9', reason: 'waits for 8' }],
};

const EMPTY_TICK = { blockers: [], ingested: [], verdicts: [], escalations: [], reports: [] };

function setup(
  tickResult: unknown = EMPTY_TICK,
  opts: {
    binDir?: string;
    tickFails?: boolean;
    status?: unknown;
    unreadable?: string[];
    reenter?: { exitCode: number; stdout?: string; stderr?: string };
    boardDir?: string;
    /** AISDLC-1550: session name -> role the roster file lists. */
    roster?: Record<string, string>;
    /** AISDLC-1678: the roster's running planner name. */
    rosterPlanner?: string;
    /** AISDLC-1550: what `status --json` prints instead of the fixture (or an exit failure). */
    statusStdout?: string;
    statusExit?: number;
  } = {},
  failSubs: Set<string> = new Set(),
) {
  const handlers = registerStrict(opts.boardDir ? { boardDir: opts.boardDir } : {});
  const kv = new Map<string, any>();
  let timer: (() => Promise<void>) | undefined;
  const runs: string[][] = [];
  let tickOut: unknown = tickResult;
  let failTick = opts.tickFails === true;
  const stores: Array<[string, any]> = [];
  const argvs: string[][] = [];
  const $: any = {
    env: {
      get: (k: string) =>
        k === 'HIERARCHY_ROLE'
          ? 'operator-dispatch'
          : k === 'CLAUDE_PROJECT_DIR'
            ? '/proj'
            : undefined,
    },
    session: {
      version: async () => '2.1.309',
      identity: async () => null,
      send: vi.fn(async (a: any) => {
        if (typeof a?.to !== 'string') throw new Error('send: to required');
      }),
      usage: vi.fn(),
      compact: vi.fn(),
    },
    store: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => {
        stores.push([k, v]);
        kv.set(k, v);
      },
    },
    command: { run: vi.fn(async () => undefined) },
    prompt: { submit: vi.fn(async () => undefined) },
    clock: {
      // The real host shape: every(ms, fn); an object first argument is refused (AISDLC-1082).
      every: vi.fn(async (ms: any, fn: any) => {
        if (typeof fn !== 'function') throw new TypeError('$.clock.every takes a function');
        if (typeof ms !== 'number') throw new Error('every: ms required');
        timer = fn;
      }),
    },
    ui: {
      open: vi.fn(async (a: any) => {
        if (typeof a?.id !== 'string') throw new Error('open: id required');
      }),
    },
    process: {
      run: vi.fn(async (a: any) => {
        // like the host: an argv list of strings, command first; { command, args } is rejected (AISDLC-1082)
        if (!Array.isArray(a) || a.length === 0 || a.some((x: unknown) => typeof x !== 'string'))
          throw new Error(
            'process.run: takes argv, a non-empty list of strings naming the command first',
          );
        runs.push(a.slice(1));
        argvs.push(a);
        const sub = a[2];
        if (a[1] === '-e' && String(a[2]).includes('.binDir'))
          return { exitCode: 0, stdout: opts.binDir ?? '' };
        if (a[1] === '-e' && String(a[2]).includes('R_OK'))
          return { exitCode: opts.unreadable?.includes(a[3]) ? 1 : 0, stdout: '' };
        if (sub === 'reenter' && opts.reenter) return { stdout: '', stderr: '', ...opts.reenter };
        if (typeof sub === 'string' && failSubs.has(sub))
          return { exitCode: 1, stdout: '', stderr: `${sub} exploded\n  at x` };
        if (sub === 'tick' && failTick)
          return { exitCode: 1, stdout: '', stderr: 'Cannot find module x\n    at foo' };
        if (sub === 'tick') {
          return tickOut === undefined
            ? { exitCode: 0, stdout: '' }
            : { exitCode: 0, stdout: JSON.stringify(tickOut) };
        }
        if (a[1] === '-e' && String(a[2]).includes('sessions') && a[4] === 'planner')
          return { exitCode: 0, stdout: opts.rosterPlanner ?? '' };
        if (a[1] === '-e' && String(a[2]).includes('sessions'))
          return { exitCode: 0, stdout: opts.roster?.[a[5]] ?? '' };
        if (sub === 'status' && (opts.statusStdout !== undefined || opts.statusExit))
          return {
            exitCode: opts.statusExit ?? 0,
            stdout: opts.statusStdout ?? '',
            stderr: 'boom',
          };
        if (sub === 'status') return { exitCode: 0, stdout: JSON.stringify(opts.status ?? STATUS) };
        if (sub === 'tick-failure')
          return {
            exitCode: 0,
            stdout: '{"count":3,"opened":true,"file":"/b/escalations/TICK-1.json"}',
          };
        if (sub === 'escalation-file')
          return { exitCode: 0, stdout: '{"file":"/b/escalations/x.json"}' };
        return { exitCode: 0, stdout: '[]' };
      }),
    },
  };
  const next = vi.fn(async (e: unknown) => e);
  return {
    $,
    handlers,
    kv,
    next,
    runs,
    setTick: (v: unknown) => (tickOut = v),
    setFail: (v: boolean) => (failTick = v),
    failSubs,
    stores,
    argvs,
    start: async () => {
      await handlers.get('session.start')($, { reason: 'startup' }, next);
      next.mockClear();
    },
    timer: () => timer!(),
    receive: (from: string, text: string) =>
      handlers.get('session.receive')($, { text: env(from, text) }, next),
    render: () => handlers.get('ui.render')($, {}, next),
  };
}
const sends = (s: ReturnType<typeof setup>) =>
  s.$.session.send.mock.calls.map((c: any[]) => c[0]).filter((a: any) => a?.to);
const submits = (s: ReturnType<typeof setup>) =>
  s.$.prompt.submit.mock.calls.filter((c: any[]) => c[0]?.text);

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

describe('dispatch registration order (AISDLC-1064)', () => {
  it('keeps the tick registered and running when ui.open never resolves, logging each step in order', async () => {
    const s = setup();
    s.$.ui.open = vi.fn(() => new Promise(() => {}));
    await s.start();
    await flush();
    expect(s.$.clock.every).toHaveBeenCalledWith(30000, expect.any(Function));
    expect(s.runs.some((a) => a[1] === 'tick')).toBe(true);
    const log = (s.kv.get('hierarchy/proj/log') as string[]).join('\n');
    const at = (t: string) => log.indexOf(t);
    expect(at('tick registered every 30000')).toBeGreaterThan(at('identity'));
    expect(at('first tick ran at')).toBeGreaterThan(at('tick registered'));
    expect(at('refreshPane ok')).toBeGreaterThan(-1);
    expect(log).not.toContain('ui.open ok');
    expect(s.kv.get('hierarchy/proj/dispatch-board')).toBeTruthy();
  }, 15000);

  it('logs a rejecting store.set and still completes registration', async () => {
    const s = setup();
    s.$.store.set = async () => {
      throw new Error('disk full');
    };
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await s.start();
    await flush();
    expect(s.$.clock.every).toHaveBeenCalled();
    expect(err.mock.calls.flat().join('\n')).toContain('tick registered every');
    err.mockRestore();
  });

  it('logs a failed ui.open and a hung status call without blocking', async () => {
    const s = setup();
    s.$.ui.open = vi.fn(async () => {
      throw new Error('no pane');
    });
    await s.start();
    await flush();
    expect((s.kv.get('hierarchy/proj/log') as string[]).join('\n')).toContain(
      'ui.open failed no pane',
    );
  });
});

describe('dispatch host (AISDLC-1035)', () => {
  it('arms one timer, opens the pane, and never submits a prompt over a simulated hour', async () => {
    const s = setup();
    await s.start();
    expect(s.$.clock.every).toHaveBeenCalledWith(30000, expect.any(Function));
    expect(s.$.ui.open).toHaveBeenCalledWith(expect.objectContaining({ id: 'board' }));
    // an hour of ticks at the default interval plus mixed events
    for (let i = 0; i < 120; i++) {
      await s.timer();
      if (i % 10 === 0) await s.receive('executor-alpha', 'verdict AISDLC-5 success');
      if (i % 15 === 0) await s.receive('executor-alpha', 'status idle');
      if (i % 20 === 0) await s.receive('executor-alpha', 'landed #12');
      if (i % 30 === 0) await s.receive('someone', 'planner: need a ruling');
      if (i % 40 === 0) await s.receive('someone', 'gibberish with AISDLC-3');
    }
    expect(submits(s)).toHaveLength(0);
    expect(s.runs.filter((a) => a[1] === 'tick').length).toBeGreaterThanOrEqual(120);
  });

  it('consumes a verdict, applies it with cli-dispatch and refreshes the pane', async () => {
    const s = setup();
    await s.start();
    await flush(); // AISDLC-1064: registration fires its first tick and pane refresh unawaited
    const r = await s.receive('executor-alpha', 'verdict AISDLC-5 success');
    expect(r).toEqual({ consumed: 'hierarchy:verdict' });
    expect(s.next).not.toHaveBeenCalled();
    const collect = s.runs.find(
      (a) => a[0].includes('cli-dispatch') && a[1] === 'collect-verdicts',
    );
    expect(collect).toBeTruthy();
    expect(s.runs.some((a) => a[1] === 'tick')).toBe(true);
  });

  it('consumes a PR-landed message with reconcile and a status message with a pane refresh only', async () => {
    const s = setup();
    await s.start();
    await flush(); // AISDLC-1064: registration fires its first tick and pane refresh unawaited
    expect(await s.receive('executor-alpha', 'landed #42')).toEqual({
      consumed: 'hierarchy:landed',
    });
    expect(s.runs.find((a) => a[1] === 'reconcile' && a.includes('--pr'))).toEqual(
      expect.arrayContaining(['reconcile', '--pr', '42']),
    );
    s.runs.length = 0;
    expect(await s.receive('executor-alpha', 'status idle')).toEqual({
      consumed: 'hierarchy:status',
    });
    // board-file writes (`node -e`, the AISDLC-1464 receipt) aside, only the pane refresh runs
    expect(s.runs.filter((a) => a[0] !== '-e').every((a) => a[1] === 'status')).toBe(true);
    expect((await s.render()).text).toContain('status from executor-alpha');
  });

  it('forwards a planner-addressed message to the planner roster name', async () => {
    const s = setup();
    await s.start();
    expect(await s.receive('executor-beta', 'planner: which branch?')).toEqual({
      consumed: 'hierarchy:planner',
    });
    expect(sends(s)).toEqual([{ to: 'planner', text: 'from executor-beta: which branch?' }]);
    expect(s.next).not.toHaveBeenCalled();
  });

  it('writes an escalation file and sends one message for an unclassified tick result', async () => {
    const s = setup({
      ...EMPTY_TICK,
      escalations: [{ taskId: 'AISDLC-8', message: 'odd failure' }],
    });
    await s.start();
    await s.timer();
    const esc = s.runs.find((a) => a[1] === 'escalation-file')!;
    expect(esc).toEqual(
      expect.arrayContaining(['--task-id', 'AISDLC-8', '--message', 'odd failure']),
    );
    const out = sends(s);
    expect(out).toHaveLength(1);
    expect(out[0].to).toBe('planner');
    expect(out[0].text).toContain('/b/escalations/x.json');
    expect(submits(s)).toHaveLength(0);
  });

  it('sends the planner nothing for a repeat the CLI folded (AISDLC-1655)', async () => {
    const s = setup();
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    const run = s.$.process.run.getMockImplementation()!;
    s.$.process.run.mockImplementation(async (a: any) =>
      a[2] === 'escalation-file'
        ? { exitCode: 0, stdout: JSON.stringify({ file: '/b/e.json', quiet: true }) }
        : run(a),
    );
    await s.receive('executor-alpha', 'still refusing AISDLC-3');
    expect(sends(s)).toHaveLength(0);
  });

  it('pins an absolute --board-dir and --work-dir to the project on every call (AISDLC-1514)', async () => {
    const s = setup();
    await s.start();
    await s.timer();
    const cli = s.argvs.filter((a) => /cli-[a-z-]+\.mjs$/.test(String(a[1])));
    expect(cli.length).toBeGreaterThan(0);
    for (const a of cli) {
      expect(a[a.indexOf('--board-dir') + 1], a.join(' ')).toBe('/proj/.ai-sdlc/dispatch');
    }
    const tick = s.argvs.find((a) => a[2] === 'tick')!;
    expect(tick[tick.indexOf('--work-dir') + 1]).toBe('/proj');
  });

  it('tells the planner once after 3 identical consecutive refusals (AISDLC-1514)', async () => {
    const s = setup();
    await s.start();
    const real = s.$.process.run.getMockImplementation()!;
    s.$.process.run.mockImplementation(async (a: any) =>
      a[2] === 'tick'
        ? { exitCode: 1, stdout: '', stderr: 'cli-hierarchy tick: refused; wrong board\n' }
        : real(a),
    );
    const refusals = () => sends(s).filter((x: any) => /refused 3 times/.test(x.text));
    await s.timer();
    await s.timer();
    expect(refusals()).toHaveLength(0);
    await s.timer();
    expect(refusals()).toHaveLength(1);
    expect(refusals()[0].text).toContain('refused; wrong board');
    await s.timer();
    expect(refusals()).toHaveLength(1);
  });

  it('escalates a tick that returns no result and a message of an unknown shape', async () => {
    const s = setup();
    await s.start();
    s.setTick(undefined);
    await s.timer();
    expect(s.runs.some((a) => a[1] === 'tick-failure')).toBe(true);
    s.runs.length = 0;
    await s.receive('executor-alpha', 'what is AISDLC-3 doing');
    expect(s.runs.some((a) => a[1] === 'escalation-file' && a.includes('AISDLC-3'))).toBe(true);
  });

  it.each(['what is the working directory', 'what is AISDLC-3 doing'])(
    'replies to an unclassified planner message and writes no file: %s (AISDLC-1831)',
    async (text) => {
      const s = setup();
      await s.start();
      await flush();
      s.$.session.send.mockClear();
      expect(await s.receive('planner', text)).toEqual({ consumed: 'hierarchy:unknown' });
      expect(sends(s)).toEqual([{ to: 'planner', text: expect.stringMatching(/^not acted on:/) }]);
      expect(s.runs.some((a) => a[1] === 'escalation-file')).toBe(false);
      expect((await s.render()).text).toContain('unclassified message from planner not acted on');
    },
  );

  it('writes the file when the reply to the planner fails (AISDLC-1831)', async () => {
    const s = setup();
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    s.$.session.send.mockRejectedValueOnce(new Error('no such session'));
    await s.receive('planner', 'what is the working directory');
    const esc = s.runs.filter((a) => a[1] === 'escalation-file');
    expect(esc).toHaveLength(1);
    expect(esc[0]).toContain('unclassified message from planner: what is the working directory');
  });

  it.each(['executor-alpha', 'someone'])(
    'writes the file for an unclassified message from %s (AISDLC-1831)',
    async (from) => {
      const s = setup();
      await s.start();
      await flush();
      s.$.session.send.mockClear();
      await s.receive(from, 'what is the working directory');
      expect(s.runs.filter((a) => a[1] === 'escalation-file')).toHaveLength(1);
      expect(sends(s).some((a: any) => a.text.startsWith('not acted on'))).toBe(false);
    },
  );

  it('names the exit code or signal and the duration of a failed tick (AISDLC-1382)', async () => {
    const s = setup();
    await s.start();
    s.setTick(undefined);
    await s.timer();
    const msg = (argv: string[]) => JSON.parse(argv[argv.indexOf('--cause') + 1]).message as string;
    const empty = s.runs.find((a) => a[1] === 'tick-failure')!;
    expect(msg(empty)).toMatch(
      /^cli-hierarchy tick did not return a result: no output \(exit code 0, after \d+\.\ds\)$/,
    );
    s.runs.length = 0;
    const run = s.$.process.run;
    s.$.process.run = vi.fn(async (a: string[]) =>
      a[2] === 'tick' ? { exitCode: null, signal: 'SIGKILL', stdout: '', stderr: '' } : run(a),
    );
    await s.timer();
    const killed = s.runs.find((a) => a[1] === 'tick-failure');
    expect(msg(killed!)).toMatch(/signal SIGKILL, after/); // every failure is reported; the CLI keeps one record
    s.$.process.run = vi.fn(async (a: string[]) =>
      a[2] === 'tick' ? { exitCode: null, signal: 'SIGKILL', stdout: '', stderr: 'oom' } : run(a),
    );
    await s.timer();
    const oom = s.runs.filter((a) => a[1] === 'tick-failure').at(-1)!;
    expect(msg(oom)).toMatch(/: oom \(signal SIGKILL, after \d+\.\ds\)$/);
  });

  it('names a rejected process run instead of a made-up exit code 1 (AISDLC-1479)', async () => {
    const s = setup();
    await s.start();
    const run = s.$.process.run;
    s.$.process.run = vi.fn(async (a: string[]) => {
      if (a[2] === 'tick') throw new Error('timed out after 30000ms');
      return run(a);
    });
    s.runs.length = 0;
    await s.timer();
    const msg = (argv: string[]) => JSON.parse(argv[argv.indexOf('--cause') + 1]).message as string;
    const esc = s.runs.find((a) => a[1] === 'tick-failure')!;
    expect(msg(esc)).toMatch(
      /^cli-hierarchy tick did not return a result: process run rejected: timed out after 30000ms \(after \d+\.\ds\)$/,
    );
    expect(msg(esc)).not.toContain('exit code 1');
    expect(msg(esc)).not.toContain('no output');
    const health = s.stores.filter(([k]) => k.startsWith('hierarchy/proj/health/')).at(-1)?.[1];
    expect(health).toMatchObject({
      state: 'failing',
      reason: 'process run rejected: timed out after 30000ms',
    });
    expect(health.reason).not.toContain('exit code 1');
    expect(health.reason).not.toContain('no output');
  });

  it('still reports a child that exits 1 with empty output as no output, exit code 1 (AISDLC-1479)', async () => {
    const s = setup();
    await s.start();
    const run = s.$.process.run;
    s.$.process.run = vi.fn(async (a: string[]) =>
      a[2] === 'tick' ? { exitCode: 1, stdout: '', stderr: '' } : run(a),
    );
    s.runs.length = 0;
    await s.timer();
    const msg = (argv: string[]) => JSON.parse(argv[argv.indexOf('--cause') + 1]).message as string;
    const esc = s.runs.find((a) => a[1] === 'tick-failure')!;
    expect(msg(esc)).toMatch(
      /^cli-hierarchy tick did not return a result: no output \(exit code 1, after \d+\.\ds\)$/,
    );
  });

  it('names a rejected reconcile run in the health reason (AISDLC-1479)', async () => {
    const s = setup();
    await s.start();
    const run = s.$.process.run;
    s.$.process.run = vi.fn(async (a: string[]) => {
      if (a[2] === 'reconcile') throw 'killed';
      if (a[2] === 'sweep') throw new Error('');
      return run(a);
    });
    await s.timer();
    const health = s.stores.filter(([k]) => k.startsWith('hierarchy/proj/health/')).at(-1)?.[1];
    expect(health).toMatchObject({
      state: 'failing',
      reason:
        'reconcile failed: process run rejected: killed; cli-ci sweep failed: process run rejected: no message',
    });
  });

  it('classifies an executor status line with a doubled sender prefix (AISDLC-1382)', async () => {
    const s = setup();
    await s.start();
    s.runs.length = 0;
    const from = 'ai-sdlc-executor-aisdlc-1374';
    expect(await s.receive(from, `${from}: AISDLC-1374 success, PR 2919, decisions none`)).toEqual({
      consumed: 'hierarchy:verdict',
    });
    expect(s.runs.some((a) => a[1] === 'escalation-file')).toBe(false);
    expect(s.runs.some((a) => a[1] === 'collect-verdicts')).toBe(true);
    expect(classify('AISDLC-1374 failed, PR 2919')).toMatchObject({
      kind: 'verdict',
      taskId: 'AISDLC-1374',
    });
    expect(classify('AISDLC-1374 is odd')).toMatchObject({ kind: 'unknown' });
  });

  it('escalates a persistent tick failure once and runs reconcile and sweep after a good tick', async () => {
    const s = setup();
    await s.start();
    await s.timer();
    expect(s.runs.some((a) => a[0].endsWith('cli-dispatch.mjs') && a[1] === 'reconcile')).toBe(
      true,
    );
    expect(s.runs.some((a) => a[0].endsWith('cli-ci.mjs') && a[1] === 'sweep')).toBe(true);
    s.setTick(undefined);
    s.runs.length = 0;
    await s.timer();
    await s.timer();
    await s.timer();
    // AISDLC-1577: each failure goes to the one record (the CLI opens the file at the third), never to a file per failure.
    expect(s.runs.filter((a) => a[1] === 'tick-failure')).toHaveLength(3);
    expect(s.runs.filter((a) => a[1] === 'escalation-file')).toHaveLength(0);
  });

  it('sends the full stderr, the stdout tail and the line the parse failed on (AISDLC-1577)', async () => {
    const s = setup();
    await s.start();
    const run = s.$.process.run;
    const stdout = `[step-0-sweep] x: keep-unsaved at /w; not removed\n${'y'.repeat(3000)}\nnot json`;
    s.$.process.run = vi.fn(async (a: string[]) =>
      a[2] === 'tick' ? { exitCode: 0, stdout, stderr: 'warn one\nwarn two' } : run(a),
    );
    s.runs.length = 0;
    await s.timer();
    const call = s.runs.find((a) => a[1] === 'tick-failure')!;
    const cause = JSON.parse(call[call.indexOf('--cause') + 1]);
    expect(cause.stderr).toBe('warn one\nwarn two');
    expect(cause.stdoutTail).toHaveLength(2000);
    expect(cause.parseFailedLine).toBe('not json');
  });

  describe('reconcile cadence follows webhook health (AISDLC-1379)', () => {
    const reconciles = (s: ReturnType<typeof setup>) =>
      s.runs.filter((a) => a[0].endsWith('cli-dispatch.mjs') && a[1] === 'reconcile').length;
    const sweeps = (s: ReturnType<typeof setup>) =>
      s.runs.filter((a) => a[0].endsWith('cli-ci.mjs') && a[1] === 'sweep').length;

    it('healthy with no wake: the timer skips reconcile and sweep until the slow interval passes, a newer wake runs it', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2026-11-23T00:00:00Z'));
        const s = setup({ ...EMPTY_TICK, webhookGate: { class: 'healthy', wakeAtMs: 1000 } });
        await s.start();
        await flush();
        s.runs.length = 0;
        for (let i = 0; i < 10; i++) {
          vi.advanceTimersByTime(30_000);
          await s.timer();
        }
        expect(reconciles(s)).toBe(0);
        expect(sweeps(s)).toBe(0);
        s.setTick({ ...EMPTY_TICK, webhookGate: { class: 'healthy', wakeAtMs: 2000 } });
        await s.timer();
        expect(reconciles(s)).toBe(1);
        vi.advanceTimersByTime(15 * 60_000);
        await s.timer();
        expect(reconciles(s)).toBe(2);
        expect(sweeps(s)).toBe(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('down, none, or an absent gate: reconcile runs on every timer fire', async () => {
      for (const gate of [
        { class: 'down', wakeAtMs: 1 },
        { class: 'none', wakeAtMs: null },
        undefined,
      ]) {
        const s = setup({ ...EMPTY_TICK, ...(gate ? { webhookGate: gate } : {}) });
        await s.start();
        await flush();
        s.runs.length = 0;
        await s.timer();
        await s.timer();
        await s.timer();
        expect(reconciles(s)).toBe(3);
      }
    });
  });

  it('renders roster, queue, inflight, done, failed and blockers, refreshed on tick and event', async () => {
    const s = setup({ ...EMPTY_TICK, blockers: ['gh quota low'] });
    await s.start();
    await flush(); // AISDLC-1514: the board is resolved before each call
    expect((await s.render()).lines).toMatchInlineSnapshot(`
      [
        "== roster ==",
        "operator-dispatch operator-dispatch busy",
        "executor executor-alpha idle",
        "executor executor-beta busy inflight AISDLC-7",
        "== queue ==",
        "queued 2",
        "== inflight ==",
        "inflight 1",
        "executor-beta: AISDLC-7",
        "== done ==",
        "done 5",
        "== failed ==",
        "failed 1",
        "== blockers ==",
        "gh quota low",
        "AISDLC-9: waits for 8",
        "== events ==",
        "tick: 0 ingested, 0 verdicts,",
      ]
    `);
    await s.timer();
    const text = (await s.render()).text as string;
    expect(text).toContain('gh quota low');
    expect(text).toContain('== events ==');
    await s.receive('executor-alpha', 'status ok');
    expect((await s.render()).text as string).toContain('status from executor-alpha');
  });

  it('wakes one idle executor per ingested task with a single send each', async () => {
    const s = setup({ ...EMPTY_TICK, ingested: [{ file: 'b', tasks: ['AISDLC-20'] }] });
    await s.start();
    await s.timer();
    expect(sends(s)).toEqual([{ to: 'executor-alpha', text: 'enqueue AISDLC-20' }]);
  });

  it('never sends enqueue to a dynamic executor named for a task (AISDLC-1543)', async () => {
    const s = setup({
      ...EMPTY_TICK,
      eligibleQueued: ['AISDLC-31'],
      idleExecutors: ['ai-sdlc-executor-aisdlc-1505', 'executor-alpha'],
    });
    await s.start();
    await s.timer();
    expect(sends(s)).toEqual([{ to: 'executor-alpha', text: 'enqueue AISDLC-31' }]);
  });

  it('wakes a waiting dynamic executor for its own task only, backing off one tick (AISDLC-1689)', async () => {
    const name = 'ai-sdlc-executor-aisdlc-31';
    const s = setup({
      ...EMPTY_TICK,
      eligibleQueued: ['AISDLC-31'],
      idleExecutors: ['executor-alpha'],
      waitingExecutors: [{ name, taskId: 'AISDLC-31' }],
    });
    await s.start();
    await s.timer();
    expect(sends(s)).toEqual([{ to: name, text: 'enqueue AISDLC-31' }]);
    s.$.session.send.mockClear();
    await s.timer();
    expect(sends(s)).toEqual([]);
    await s.timer();
    expect(sends(s)).toEqual([{ to: name, text: 'enqueue AISDLC-31' }]);
  });

  it('wakes idle executors on a tick with eligible queued work and no ingest, backing off one tick (AISDLC-1089)', async () => {
    const s = setup({
      ...EMPTY_TICK,
      eligibleQueued: ['AISDLC-31', 'AISDLC-32'],
      idleExecutors: ['executor-alpha', 'executor-gamma'],
    });
    await s.start();
    await s.timer();
    expect(sends(s)).toEqual([
      { to: 'executor-alpha', text: 'enqueue AISDLC-31' },
      { to: 'executor-gamma', text: 'enqueue AISDLC-32' },
    ]);
    s.$.session.send.mockClear();
    await s.timer();
    expect(sends(s)).toEqual([]);
    await s.timer();
    expect(sends(s).map((a: any) => a.to)).toEqual(['executor-alpha', 'executor-gamma']);
  });

  it('a lifted hold clears the back-off so idle executors are woken at once (AISDLC-1089)', async () => {
    const base = {
      ...EMPTY_TICK,
      eligibleQueued: ['AISDLC-31'],
      idleExecutors: ['executor-alpha'],
    };
    const s = setup(base);
    await s.start();
    await s.timer();
    s.$.session.send.mockClear();
    s.setTick({ ...base, holdLifted: true });
    await s.timer();
    expect(sends(s)).toEqual([{ to: 'executor-alpha', text: 'enqueue AISDLC-31' }]);
  });

  it('does not wake without idle executors or while held (AISDLC-1089)', async () => {
    const s = setup({ ...EMPTY_TICK, eligibleQueued: ['AISDLC-31'], idleExecutors: [] });
    await s.start();
    await s.timer();
    expect(sends(s)).toEqual([]);
    s.setTick({
      ...EMPTY_TICK,
      held: { reason: 'x' },
      ingested: [{ file: 'b', tasks: ['AISDLC-5'] }],
      idleExecutors: ['executor-alpha'],
    });
    await s.timer();
    expect(sends(s)).toEqual([]);
  });

  it('forwards reports and a changed blocker list to the planner once', async () => {
    const s = setup({ ...EMPTY_TICK, blockers: ['b1'], reports: [{ text: 'weekly' }, 'plain'] });
    await s.start();
    await s.timer();
    await s.timer();
    const texts = sends(s).map((a: any) => a.text);
    expect(texts.filter((t: string) => t.startsWith('blockers changed'))).toHaveLength(1);
    expect(texts).toContain('weekly');
    expect(texts).toContain('plain');
  });

  it('rotates at 120k tokens', async () => {
    const s = setup();
    await s.start();
    const m = s.handlers.get('session.measure');
    await m(s.$, { contextTokens: 10 }, s.next);
    expect(s.$.command.run).not.toHaveBeenCalled();
    await m(s.$, { contextTokens: 130_000 }, s.next);
    expect(s.$.command.run).toHaveBeenCalledWith({ command: 'clear' });
  });

  it('refuses a host missing a primitive and passes through before the gate enables it', async () => {
    const t = setup();
    delete t.$.clock.every;
    await t.start();
    expect((t.kv.get('hierarchy/proj/log') as string[]).join()).toContain('clock.every');
    const u = setup();
    await u.start();
    u.handlers.get('session.receive'); // registered once enabled
    expect(u.handlers.has('ui.render')).toBe(true);
  });

  it('keeps a slow tick from overlapping the next and survives a failed receive', async () => {
    const s = setup();
    await s.start();
    s.runs.length = 0;
    await Promise.all([s.timer(), s.timer()]);
    expect(s.runs.filter((a) => a[1] === 'tick')).toHaveLength(1);
    s.$.process.run.mockImplementation(async () => {
      throw new Error('boom');
    });
    expect(await s.receive('executor-alpha', 'landed #1')).toEqual({
      consumed: 'hierarchy:landed',
    });
  });

  it('delivers a recorded rotate request through session.send once per request and records the send (AISDLC-1464)', async () => {
    const s = setup({ ...EMPTY_TICK, rotateRequests: { 'proj-planner': '2026-11-27T00:00:00Z' } });
    await s.start();
    await s.timer();
    await s.timer();
    expect(sends(s).filter((a: any) => a.text === 'rotate')).toEqual([
      { to: 'proj-planner', text: 'rotate' },
    ]);
    // the send record `cli-hierarchy status` compares with the receiver's receipt
    const record = s.argvs.find(
      (a) =>
        a[1] === '-e' &&
        String(a[3]).endsWith('/proj/.ai-sdlc/dispatch/handoff/sent-proj-planner.json'),
    );
    expect(JSON.parse(String(record?.[4]))).toMatchObject({
      to: 'proj-planner',
      text: 'rotate',
      ok: true,
    });
    // a newer request for the same session is delivered again
    s.setTick({ ...EMPTY_TICK, rotateRequests: { 'proj-planner': '2026-11-27T01:00:00Z' } });
    await s.timer();
    expect(sends(s).filter((a: any) => a.text === 'rotate')).toHaveLength(2);
  });

  it('retries a refused rotate request on the next tick and ignores a malformed list (AISDLC-1464)', async () => {
    const s = setup({ ...EMPTY_TICK, rotateRequests: { 'proj-planner': 'x', bad: 7 } });
    await s.start();
    s.$.session.send.mockImplementationOnce(async () => ({ drop: 'busy' }));
    await s.timer();
    await s.timer();
    expect(sends(s).filter((a: any) => a.text === 'rotate')).toHaveLength(2);
    expect(sends(s).some((a: any) => a.to === 'bad')).toBe(false);
  });

  it('delivers a queued message once, marks it delivered and retries a refused one (AISDLC-1446)', async () => {
    const msg = {
      id: '1764493200000-abc123',
      to: 'proj-planner',
      text: 'operator veto: x',
      at: 't',
    };
    const s = setup({
      ...EMPTY_TICK,
      messageRequests: [
        msg,
        { id: '../evil', to: 'proj-planner', text: 'x' },
        { id: '1-a', to: 7, text: 'x' },
        null,
      ],
    });
    await s.start();
    s.$.session.send.mockImplementationOnce(async () => ({ drop: 'busy' }));
    await s.timer();
    const delivered = () =>
      s.argvs.filter(
        (a) =>
          a[1] === '-e' &&
          String(a[3]).endsWith(
            '/proj/.ai-sdlc/dispatch/message-requests/1764493200000-abc123.delivered',
          ),
      );
    expect(delivered()).toHaveLength(0);
    await s.timer();
    await s.timer();
    expect(sends(s).filter((a: any) => a.text === 'operator veto: x')).toEqual([
      { to: 'proj-planner', text: 'operator veto: x' },
      { to: 'proj-planner', text: 'operator veto: x' },
    ]);
    expect(delivered()).toHaveLength(1);
    expect(sends(s).some((a: any) => a.text === 'x')).toBe(false);
    s.setTick({ ...EMPTY_TICK, messageRequests: 'not a list' });
    await s.timer();
    expect(sends(s).filter((a: any) => a.text === 'operator veto: x')).toHaveLength(2);
  });

  it('never sends rotate to its own session, and records no send for an unsafe name (AISDLC-1464)', async () => {
    const send = vi.fn(async () => undefined);
    const runProcess = vi.fn(async () => ({ exitCode: 0, stdout: '' }));
    const p: any = {
      send,
      runProcess,
      storeGet: async () => undefined,
      storeSet: async () => undefined,
      runCommand: async () => undefined,
      uiOpen: async () => undefined,
    };
    const state = {
      ...newDispatchState({ boardDir: '/b' }),
      sessionName: 'proj-operator-dispatch',
    };
    await deliverRotateRequests(p, state, { 'proj-operator-dispatch': 'x', 'proj-planner': 'y' });
    expect(send.mock.calls).toEqual([[{ to: 'proj-planner', text: 'rotate' }]]);
    runProcess.mockClear();
    await recordSend(p, state, '../x', 'rotate', true, new Date().toISOString());
    expect(runProcess).not.toHaveBeenCalled();
  });

  it('classifies message shapes', () => {
    expect(classify('verdict AISDLC-1.2 failed')).toMatchObject({
      kind: 'verdict',
      taskId: 'AISDLC-1.2',
    });
    expect(classify('PR landed #5')).toMatchObject({ kind: 'landed', pr: '5' });
    expect(classify('to planner: hi')).toEqual({ kind: 'planner', text: 'hi' });
    expect(classify('verdict without id')).toMatchObject({ kind: 'unknown' });
    expect(renderBoard(null, [], [])).toContain('(no sessions)');
  });
});

describe('reconcile and sweep failures reach the heartbeat (AISDLC-1357)', () => {
  const lastHealth = (s: ReturnType<typeof setup>): any =>
    s.stores.filter(([k]) => k.startsWith('hierarchy/proj/health/')).at(-1)?.[1];

  it('records each failure with its first error line and a later success clears it', async () => {
    const s = setup();
    await s.start();
    s.failSubs.add('reconcile');
    await s.timer();
    expect(lastHealth(s)).toMatchObject({
      state: 'failing',
      reason: 'reconcile failed: reconcile exploded',
    });
    s.failSubs.clear();
    s.failSubs.add('sweep');
    await s.timer();
    expect(lastHealth(s)).toMatchObject({
      state: 'failing',
      reason: 'cli-ci sweep failed: sweep exploded',
    });
    s.failSubs.clear();
    await s.timer();
    expect(lastHealth(s).state).toBe('loaded');
  });
});

describe('heartbeat reports the last tick result (AISDLC-1358)', () => {
  const healths = (s: ReturnType<typeof setup>) =>
    s.stores.filter(([k]) => k.startsWith('hierarchy/proj/health/')).map(([, v]) => v);
  const lastHealth = (s: ReturnType<typeof setup>) => healths(s).at(-1);

  it('a failing tick writes no loaded record before it and writes failing with the first error line', async () => {
    const s = setup(EMPTY_TICK, { tickFails: true });
    await s.start();
    const before = healths(s).length;
    await s.timer();
    const after = healths(s).slice(before);
    expect(after.map((h: any) => h.state)).toEqual(['failing']);
    expect(after[0].reason).toBe('Cannot find module x');
  });

  it('a tick that returns a result writes loaded; a later failure replaces it with failing', async () => {
    const s = setup();
    await s.start();
    await s.timer();
    expect(lastHealth(s).state).toBe('loaded');
    s.setFail(true);
    await s.timer();
    expect(lastHealth(s)).toMatchObject({ state: 'failing', reason: 'Cannot find module x' });
  });

  it('runs the bins from the directory recorded in cli-bin.json', async () => {
    const s = setup(EMPTY_TICK, { binDir: '/inst/pipeline-cli/bin' });
    await s.start();
    await s.timer();
    const tickRun = s.argvs.filter((a) => a[2] === 'tick').at(-1);
    expect(tickRun?.[1]).toBe('/inst/pipeline-cli/bin/cli-hierarchy.mjs');
    expect(lastHealth(s).state).toBe('loaded');
  });

  it('keeps the repository-relative bin path with no record', async () => {
    const s = setup();
    await s.start();
    await s.timer();
    expect(s.argvs.some((a) => a[1] === 'pipeline-cli/bin/cli-hierarchy.mjs')).toBe(true);
  });
});

describe('reenter request from the planner (AISDLC-1488)', () => {
  const reenterRuns = (s: ReturnType<typeof setup>) =>
    s.argvs.filter((a) => a[1]?.endsWith('cli-dispatch.mjs') && a[2] === 'reenter');

  it('classifies each flag form of the documented grammar', () => {
    const args = (t: string) => {
      const c = classify(t);
      return c.kind === 'reenter' ? c.request.args : c;
    };
    expect(args('reenter 3219')).toEqual(['3219']);
    expect(args('reenter #3216 --executor-round')).toEqual(['3216', '--executor-round']);
    expect(args('reenter AISDLC-1481 --developer-round')).toEqual([
      'AISDLC-1481',
      '--developer-round',
    ]);
    expect(args('reenter 3203 --decision DEC-0462')).toEqual(['3203', '--decision', 'DEC-0462']);
    expect(
      args('reenter 3223 --developer-round --note-file /tmp/ruling.md --decision DEC-1'),
    ).toEqual([
      '3223',
      '--developer-round',
      '--note-file',
      '/tmp/ruling.md',
      '--decision',
      'DEC-1',
    ]);
    const c = classify('reenter 3223 --note-file /tmp/n.md');
    expect(c.kind === 'reenter' && c.request.noteFile).toBe('/tmp/n.md');
  });

  it('refuses a malformed request in classify with the reason', () => {
    const reason = (t: string) => {
      const c = classify(t);
      return c.kind === 'reenter-refused' ? c.reason : c.kind;
    };
    expect(reason('reenter')).toMatch(/pull request number or a task id/);
    expect(reason('reenter main')).toMatch(/not a pull request number/);
    expect(reason('reenter 12 --note fix it')).toBe('unknown argument --note');
    expect(reason('reenter 12 --executor-round --developer-round')).toMatch(/pass one of/);
    expect(reason('reenter 12 --decision DEC-1 --decision DEC-2')).toBe('--decision given twice');
    expect(reason('reenter 12 --decision later')).toMatch(/DEC-NNNN/);
    expect(reason('reenter 12 --note-file notes/r.md')).toMatch(/absolute path/);
    expect(reason('reenter 12 --note-file')).toMatch(/absolute path/);
    expect(reason('reenter 12\nand also this')).toMatch(/single line/);
    expect(classify('reentered the queue').kind).toBe('unknown');
  });

  it('runs cli-dispatch reenter with the request arguments, the board dir and the work dir, and replies', async () => {
    const s = setup(EMPTY_TICK, {
      reenter: { exitCode: 0, stdout: '{"ok":true,"kind":"manifest","taskId":"AISDLC-9"}\n' },
      boardDir: '/b/dispatch',
    });
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    const r = await s.receive(
      'planner',
      'reenter 3223 --developer-round --note-file /tmp/ruling.md --decision DEC-0462',
    );
    expect(r).toEqual({ consumed: 'hierarchy:reenter' });
    const run = reenterRuns(s);
    expect(run).toHaveLength(1);
    expect(run[0]!.slice(2)).toEqual([
      'reenter',
      '3223',
      '--developer-round',
      '--note-file',
      '/tmp/ruling.md',
      '--decision',
      'DEC-0462',
      '--board-dir',
      '/b/dispatch',
      '--work-dir',
      '/proj',
    ]);
    expect(sends(s)).toEqual([
      {
        to: 'planner',
        text: 'reenter 3223 ran: {"ok":true,"kind":"manifest","taskId":"AISDLC-9"}',
      },
    ]);
    expect((await s.render()).text).toContain('reenter 3223 for planner: ran');
    expect(submits(s)).toHaveLength(0);
  });

  it('replies with the refusal or error text of the CLI', async () => {
    const s = setup(EMPTY_TICK, {
      reenter: { exitCode: 1, stderr: 'cli-dispatch reenter: loop guard: rebase@abc x2\n' },
    });
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    await s.receive('planner', 'reenter 3219 --executor-round');
    expect(sends(s)).toEqual([
      {
        to: 'planner',
        text: 'reenter 3219 failed: cli-dispatch reenter: loop guard: rebase@abc x2',
      },
    ]);
    expect((await s.render()).text).toContain('reenter 3219 for planner: failed');
  });

  it('accepts the planner by its roster entry when the name differs from plannerName', async () => {
    const status = {
      ...STATUS,
      rows: [
        ...STATUS.rows,
        { entry: { role: 'planner', name: 'ai-sdlc-planner' }, state: 'busy' },
      ],
    };
    const s = setup(EMPTY_TICK, {
      status,
      reenter: {
        exitCode: 0,
        stdout: '{"ok":true,"kind":"machine"}',
        stderr: 'cli-dispatch reenter: --developer-round ignored\nmore',
      },
    });
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    await s.receive('ai-sdlc-planner', 'reenter 3216 --developer-round');
    expect(reenterRuns(s)).toHaveLength(1);
    expect(sends(s)).toEqual([
      {
        to: 'ai-sdlc-planner',
        text: 'reenter 3216 ran: {"ok":true,"kind":"machine"} (cli-dispatch reenter: --developer-round ignored)',
      },
    ]);
  });

  it('AISDLC-1550: accepts a planner the roster file lists when status --json is unparseable', async () => {
    const s = setup(EMPTY_TICK, {
      roster: { 'ai-sdlc-planner': 'planner' },
      statusStdout: '{"rows":[{"entry":',
      reenter: { exitCode: 0, stdout: '{"ok":true}' },
    });
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    await s.receive('ai-sdlc-planner', 'reenter 3216 --developer-round');
    expect(reenterRuns(s)).toHaveLength(1);
  });

  it('AISDLC-1550: accepts a roster planner when status --json fails outright', async () => {
    const s = setup(EMPTY_TICK, {
      roster: { 'ai-sdlc-planner': 'planner' },
      statusExit: 1,
      reenter: { exitCode: 0, stdout: '{"ok":true}' },
    });
    await s.start();
    await flush();
    await s.receive('ai-sdlc-planner', 'reenter 3216 --developer-round');
    expect(reenterRuns(s)).toHaveLength(1);
  });

  it('AISDLC-1550: refuses a sender the roster lists as another role when status is unusable', async () => {
    const s = setup(EMPTY_TICK, { roster: { 'executor-alpha': 'executor' }, statusExit: 1 });
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    await s.receive('executor-alpha', 'reenter 3216 --executor-round');
    expect(reenterRuns(s)).toHaveLength(0);
    expect(sends(s).at(-1)!.text).toMatch(/^reenter refused: only the planner session/);
  });

  it('AISDLC-1550: an unusable status --json is logged each time and told to the planner once', async () => {
    const s = setup(EMPTY_TICK, { statusStdout: 'not json' });
    await s.start();
    await flush();
    await s.timer();
    await s.timer();
    const told = sends(s).filter(
      (m: any) => m.to === 'planner' && /status --json is unusable/.test(m.text),
    );
    expect(told).toHaveLength(1);
    const logs = [...s.kv.entries()]
      .filter(([k]) => k.endsWith('log'))
      .flatMap(([, v]) => v as string[]);
    expect(logs.filter((l) => /status --json unusable/.test(l)).length).toBeGreaterThan(1);
  });

  it('refuses a request from any other sender and tells that sender', async () => {
    const s = setup();
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    await s.receive('executor-alpha', 'reenter 3216 --executor-round');
    expect(reenterRuns(s)).toHaveLength(0);
    const out = sends(s);
    expect(out).toHaveLength(1);
    expect(out[0].to).toBe('executor-alpha');
    expect(out[0].text).toMatch(/^reenter refused: only the planner session \(planner\)/);
    expect(s.runs.some((a) => a[1] === 'escalation-file')).toBe(false);
  });

  it('refuses an unknown flag and a relative or unreadable note file back to the planner', async () => {
    const s = setup(EMPTY_TICK, { unreadable: ['/tmp/missing.md'] });
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    await s.receive('planner', 'reenter 3216 --push-only');
    await s.receive('planner', 'reenter 3216 --note-file ruling.md');
    await s.receive('planner', 'reenter 3216 --note-file /tmp/missing.md');
    await s.receive('planner', 'reenter 3216 --work-dir /tmp/elsewhere');
    expect(reenterRuns(s)).toHaveLength(0);
    const texts = sends(s).map((a: any) => `${a.to}|${a.text}`);
    expect(texts).toEqual([
      expect.stringMatching(
        /^planner\|reenter refused: unknown argument --push-only\. Accepted: reenter </,
      ),
      expect.stringMatching(/^planner\|reenter refused: --note-file needs an absolute path/),
      expect.stringMatching(
        /^planner\|reenter refused: --note-file \/tmp\/missing\.md is not a readable/,
      ),
      expect.stringMatching(/^planner\|reenter refused: unknown argument --work-dir\./),
    ]);
  });

  it('never runs inside a tick: a request during a tick waits and runs when the tick ends', async () => {
    const s = setup();
    await s.start();
    await flush();
    const run = s.$.process.run;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let order: string[] = [];
    s.$.process.run = vi.fn(async (a: string[]) => {
      if (a[2] === 'reconcile') {
        order.push('reconcile');
        await gate;
      }
      if (a[2] === 'reenter') order.push('reenter');
      return run(a);
    });
    order = [];
    const ticking = s.timer();
    await flush();
    expect(order).toEqual(['reconcile']);
    await s.receive('planner', 'reenter 3203 --decision DEC-0462');
    expect(order).toEqual(['reconcile']);
    expect((await s.render()).text).toContain('waits for the tick');
    release();
    await ticking;
    expect(order).toEqual(['reconcile', 'reenter']);
  });

  it('a tick that fires while a reenter runs is skipped', async () => {
    const s = setup();
    await s.start();
    await flush();
    const run = s.$.process.run;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    s.$.process.run = vi.fn(async (a: string[]) => {
      if (a[2] === 'reenter') await gate;
      return run(a);
    });
    const pending = s.receive('planner', 'reenter 3203');
    await flush();
    const before = s.runs.filter((a) => a[1] === 'tick').length;
    await s.timer();
    expect(s.runs.filter((a) => a[1] === 'tick').length).toBe(before);
    release();
    await pending;
  });

  it('tells the planner an unclassified message was not acted on, with the accepted shapes', async () => {
    const s = setup();
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    await s.receive('planner', 'please reenter 3219 with an executor round');
    const out = sends(s);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({
      to: 'planner',
      text: `not acted on: the dispatch host runs only these message shapes: ${ACCEPTED_SHAPES}`,
    });
    expect(ACCEPTED_SHAPES).toContain('reenter <pr|task-id>');
    s.$.session.send.mockClear();
    await s.receive('executor-alpha', 'what is AISDLC-3 doing');
    expect(sends(s)).toHaveLength(1);
  });
});

describe('every reenter request gets one reply (AISDLC-1498)', () => {
  const reenterRuns = (s: ReturnType<typeof setup>) =>
    s.argvs.filter((a) => a[1]?.endsWith('cli-dispatch.mjs') && a[2] === 'reenter');
  const QUEUE_KEY = 'hierarchy/proj/dispatch-reenter-queue';
  const gateReconcile = (s: ReturnType<typeof setup>) => {
    const run = s.$.process.run;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    s.$.process.run = vi.fn(async (a: string[]) => {
      if (a[2] === 'reconcile') await gate;
      return run(a);
    });
    return release;
  };

  it('replies queued at once, stores the request, and runs it after the tick', async () => {
    const s = setup(EMPTY_TICK, { reenter: { exitCode: 0, stdout: '{"ok":true}' } });
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    const release = gateReconcile(s);
    const ticking = s.timer();
    await flush();
    await s.receive('planner', 'reenter 3203');
    expect(sends(s)).toEqual([
      { to: 'planner', text: 'reenter 3203 queued behind the running tick' },
    ]);
    expect(s.kv.get(QUEUE_KEY)).toHaveLength(1);
    release();
    await ticking;
    expect(reenterRuns(s)).toHaveLength(1);
    // AISDLC-1827: the queued request states the project directory too.
    expect(reenterRuns(s)[0]!.slice(-2)).toEqual(['--work-dir', '/proj']);
    expect(s.kv.get(QUEUE_KEY)).toEqual([]);
    expect(sends(s)[1]).toEqual({ to: 'planner', text: 'reenter 3203 ran: {"ok":true}' });
  });

  it('AISDLC-1518: a reenter refused on the held reconcile lock stays queued and answers once, on the next tick', async () => {
    const s = setup(EMPTY_TICK, {
      reenter: {
        exitCode: 1,
        stderr: 'cli-dispatch reenter: refused; a reconcile pass still holds x/reconcile.lock',
      },
    });
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    await s.receive('planner', 'reenter 3290');
    // Not dropped, and no final result line yet.
    expect(s.kv.get(QUEUE_KEY)).toHaveLength(1);
    expect(sends(s).map((m) => m.text)).toEqual([
      'reenter 3290 queued: a reconcile pass holds the lock; it runs on the next tick',
    ]);
    const stillHeld = reenterRuns(s).length;
    await s.timer();
    expect(reenterRuns(s).length).toBe(stillHeld + 1);
    expect(s.kv.get(QUEUE_KEY)).toHaveLength(1);
    expect(sends(s)).toHaveLength(1);
  });

  it('lists a queued request with its age in the pane', async () => {
    const s = setup();
    await s.start();
    await flush();
    const release = gateReconcile(s);
    const ticking = s.timer();
    await flush();
    await s.receive('planner', 'reenter 3203');
    const lines = renderBoard(
      STATUS,
      [],
      [],
      s.kv.get(QUEUE_KEY),
      Date.parse(s.kv.get(QUEUE_KEY)[0].at) + 42_000,
    );
    expect(lines).toContain('== reenter queue ==');
    expect(lines).toContain('reenter 3203 from planner queued 42s ago');
    expect((await s.render()).text).toContain('reenter 3203 from planner queued');
    release();
    await ticking;
  });

  it('runs a request a reload left in the store when the module loads', async () => {
    const s = setup(EMPTY_TICK, { reenter: { exitCode: 0, stdout: '{"ok":true}' } });
    s.kv.set(QUEUE_KEY, [
      {
        sender: 'planner',
        request: { target: '3203', args: ['3203'] },
        at: new Date().toISOString(),
      },
    ]);
    await s.start();
    await flush();
    expect(reenterRuns(s)).toHaveLength(1);
    expect(sends(s)).toContainEqual({ to: 'planner', text: 'reenter 3203 ran: {"ok":true}' });
    expect(s.kv.get(QUEUE_KEY)).toEqual([]);
  });

  it('reportHandlerError replies and escalates for reenter and other messages', async () => {
    const s = setup();
    await s.start();
    await flush();
    s.$.session.send.mockClear();
    const send = s.$.session.send;
    const p: any = {
      storeGet: async () => undefined,
      storeSet: async () => undefined,
      runCommand: async () => undefined,
      runProcess: (a: any) => s.$.process.run([a.command, ...a.args]),
      send: (a: any) => send(a),
      uiOpen: async () => undefined,
    };
    const st = newDispatchState();
    await reportHandlerError(p, st, env('planner', 'reenter 3203'), new Error('boom\nstack'));
    expect(s.runs.some((a) => a[1] === 'escalation-file')).toBe(true);
    expect(sends(s).filter((a: any) => a.text === 'reenter 3203 failed: boom')).toHaveLength(1);
    await reportHandlerError(p, st, env('planner', 'reenter'), 'bad');
    await reportHandlerError(p, st, env('executor-alpha', 'hello'), 'bad');
    expect(sends(s).map((a: any) => a.text)).toEqual(
      expect.arrayContaining(['reenter failed: bad', 'message failed: bad']),
    );
    send.mockRejectedValue(new Error('down'));
    await expect(reportHandlerError(p, st, 'plain', 'x')).resolves.toBeUndefined();
  });

  it('the dispatch session writes a receipt for an inbound message from the planner', async () => {
    const s = setup();
    await s.start();
    await flush();
    await s.receive('planner', 'status ping');
    const writes = s.$.process.run.mock.calls
      .map((c: any[]) => c[0])
      .filter((a: any) => a[1] === '-e' && String(a[3]).includes('handoff/receipt-'));
    expect(writes).toHaveLength(1);
    expect(JSON.parse(String(writes[0][4]))).toEqual(
      expect.objectContaining({
        from: 'planner',
        outcome: 'consumed',
        consumed: 'hierarchy:status',
      }),
    );
  });
});

describe('KPI episode wake (AISDLC-1533)', () => {
  const wake = (kind: string, id = 'DEC-0500') => ({
    kind,
    kpi: 'time-to-land',
    decisionId: id,
    owner: 'operator-dispatch',
    reading: 'p90 30h',
    target: '24',
    prs: ['open #7 task/x: DRAFT, age 30h'],
    ackBy: '2026-03-01T04:00:00.000Z',
    ...(kind === 'reopened' ? { reopenOf: 'DEC-0400' } : {}),
  });

  it('decides one prompt per opened, reopened and unacknowledged wake, and none otherwise', () => {
    expect(kpiWakePrompts({ kpiWakes: [wake('opened')] })).toHaveLength(1);
    expect(kpiWakePrompts({ kpiWakes: [wake('reopened')] })[0]).toContain('reopened DEC-0400');
    expect(kpiWakePrompts({ kpiWakes: [wake('unacknowledged')] })[0]).toContain(
      'still unacknowledged',
    );
    expect(
      kpiWakePrompts({ kpiWakes: [wake('opened', 'DEC-1'), wake('unacknowledged', 'DEC-2')] }),
    ).toHaveLength(2);
    // nothing else wakes the model: not a verdict, an escalation, a report or a PR routed to the planner
    expect(
      kpiWakePrompts({
        ...EMPTY_TICK,
        verdicts: [{ taskId: 'AISDLC-1' }],
        escalations: [{ taskId: 'AISDLC-8', message: 'odd failure' }],
        reports: ['reconciler routed a PR to you: #5'],
        routedToPlanner: [{ pr: 5, waitMs: 1, reason: 'x' }],
        humanAttention: [{ pr: 6 }],
      }),
    ).toEqual([]);
    expect(kpiWakePrompts(undefined)).toEqual([]);
    expect(kpiWakePrompts({ kpiWakes: [wake('closed'), null, { kind: 'opened' }] })).toEqual([]);
  });

  it('the prompt carries the numbers, the driving PRs and the record command', () => {
    const [text] = kpiWakePrompts({ kpiWakes: [wake('opened')] }, '/bins/cli-decisions.mjs');
    expect(text).toContain('DEC-0500');
    expect(text).toContain('p90 30h');
    expect(text).toContain('open #7 task/x');
    expect(text).toContain('node /bins/cli-decisions.mjs kpi-ack DEC-0500 --cause <ci|');
    expect(text.startsWith('/')).toBe(false);
  });

  it('a tick that reports wakes submits one prompt each', async () => {
    const s = setup({
      ...EMPTY_TICK,
      kpiWakes: [wake('opened', 'DEC-0500'), wake('unacknowledged', 'DEC-0501')],
    });
    await s.start();
    await s.timer();
    const sent = submits(s).map((c: any[]) => c[0].text as string);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain('DEC-0500');
    expect(sent[1]).toContain('DEC-0501');
  });

  it('logs a refused submit and keeps ticking', async () => {
    const s = setup({ ...EMPTY_TICK, kpiWakes: [wake('opened')] });
    s.$.prompt.submit = vi.fn(async (a: any) => {
      if (typeof a?.text !== 'string') return undefined;
      throw new Error('session busy');
    });
    await s.start();
    await s.timer();
    expect((s.kv.get('hierarchy/proj/log') as string[]).join('\n')).toContain(
      'kpi wake prompt.submit failed',
    );
    await s.timer();
  });
});

describe('dispatch lines go to the roster planner (AISDLC-1678)', () => {
  const roster = { rosterPlanner: 'proj-planner', roster: { 'proj-planner': 'planner' } };
  const tickWith = { ...EMPTY_TICK, escalations: [{ taskId: 'AISDLC-3', message: 'odd' }] };

  it('sends escalation, tick-failure and forwarded lines to the project-qualified name', async () => {
    const s = setup(tickWith, roster);
    await s.start();
    await flush();
    await s.receive('proj-executor-alpha', 'planner: need a ruling');
    s.setFail(true);
    await s.timer();
    const to = sends(s).map((a: any) => a.to);
    const text = sends(s)
      .map((a: any) => a.text)
      .join('\n');
    expect(text).toContain('escalation for AISDLC-3');
    expect(text).toContain('need a ruling');
    expect(text).toContain('dispatch ticks are failing');
    expect([...new Set(to)]).toEqual(['proj-planner']);
  });

  it('keeps a configured plannerName and still accepts the roster planner as sender', async () => {
    const state = newDispatchState({ plannerName: 'chosen' });
    const send = vi.fn(async () => undefined);
    const runProcess = vi.fn(async (a: any) => ({
      stdout: a.args[3] === 'role' ? 'planner' : 'proj-planner',
    }));
    const p: any = { send, runProcess, storeGet: async () => undefined, storeSet: async () => {} };
    state.boardDir = '/b';
    await tellPlanner(p, state, 'x');
    expect(send).toHaveBeenCalledWith({ to: 'chosen', text: 'x' });
    expect(await isPlannerSender(p, state, 'proj-planner')).toBe(true);
    expect(await isPlannerSender(p, state, 'chosen')).toBe(true);
  });

  it('falls back to the literal planner when the roster names none', async () => {
    const s = setup(tickWith);
    await s.start();
    await flush();
    expect(sends(s).map((a: any) => a.to)).toContain('planner');
  });

  it('reads the running planner from a real roster file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'roster-'));
    const file = path.join(dir, 'hierarchy.json');
    writeFileSync(
      file,
      JSON.stringify({
        sessions: [
          { role: 'planner', name: 'old-planner', status: 'down' },
          { role: 'planner', name: 'proj-planner', status: 'running' },
        ],
      }),
    );
    const read = () =>
      execFileSync(process.execPath, ['-e', ROSTER_SCRIPT, file, 'planner', ''], {
        encoding: 'utf8',
      });
    expect(read()).toBe('proj-planner');
    writeFileSync(file, JSON.stringify({ sessions: [] }));
    expect(read()).toBe('');
    rmSync(dir, { recursive: true, force: true });
  });
});
