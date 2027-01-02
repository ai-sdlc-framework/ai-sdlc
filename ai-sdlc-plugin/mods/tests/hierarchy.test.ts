import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  APPEND_SCRIPT,
  BUSY_SCRIPT,
  EXECUTOR_HANDOFF_PROMPT,
  FILE_EXISTS_SCRIPT,
  HANDOFF_TURN_MAX_MS,
  beginRotation,
  LAST_REPLY_MAX_CHARS,
  LOG_MAX_LINES,
  RESUME_COMMAND,
  EXECUTOR_PLAN,
  rotationOnMeasure,
  rotationTurnEnd,
  ROTATION_TTL_MS,
  ROSTER_SCRIPT,
  ROTATION_KEY,
  hierarchyKey,
  VERSION_FLOOR,
  PRIMITIVES,
  WRITE_SCRIPT,
  atLeast,
  guard,
  innerText,
  measuredTokens,
  recognisedTokens,
  senderAddressOf,
  senderOf,
  resolveHandoffTarget,
  writeHandoffAsCode,
  writeReceipt,
  writeWatchdogReceipt,
} from '../../hooks/hierarchy/executor.ts';
import {
  DISPATCH_PRIMITIVES,
  recordReceivedSender,
  resolveBoardDir,
  writeModuleHealth,
} from '../../hooks/hierarchy/dispatch.ts';
import {
  HANDOFF_PROMPT,
  PLANNER_PLAN,
  PLANNER_RESUME_COMMAND,
  PLANNER_ROTATE_AT_TOKENS,
  PLANNER_TURN_STALE_MS,
  TRANSCRIPT_REPLY_SCRIPT,
  lastReplyKey,
  rotatePendingKey,
} from '../../hooks/hierarchy/planner.ts';
import { makeGitEnv } from '../../../pipeline-cli/src/__test-helpers/git-env.ts';
import { buildClaudeCommand, ROLE_PROMPT } from '../../../pipeline-cli/src/hierarchy/up.ts';
import { resolveThresholds } from '../../../pipeline-cli/src/hierarchy/thresholds.ts';
import { registerStrict } from './stubs/hierarchy-strict-host.ts';

const env = (from: string, text: string) =>
  `<cross-session-message from="${from}" id="1"><agent-message kind="text">${text}</agent-message></cross-session-message>`;

/** The reply to the roster read (AISDLC-1517), `node -e <ROSTER_SCRIPT> <roster> project|role <name>`; undefined for any other call. */
function rosterAnswer(a: any, roster?: Record<string, string>) {
  if (!Array.isArray(a) || a[1] !== '-e' || a[2] !== ROSTER_SCRIPT) return undefined;
  if (a[4] === 'project') return { exitCode: 0, stdout: 'proj' };
  const role =
    roster?.[a[5]] ?? (/(^|-)operator-dispatch(-\d+)?$/.test(a[5]) ? 'operator-dispatch' : '');
  return { exitCode: 0, stdout: role };
}

function setup(
  over: {
    role?: string | null;
    version?: string;
    drop?: string[];
    omit?: string;
    identity?: unknown;
    name?: string;
    task?: string;
    /** AI_SDLC_HIERARCHY_LAUNCH_PROMPT, as the launcher sets it. */
    launchPrompt?: string;
    board?: string;
    /** Roster roles by session name, as the roster file would give them (default: names shaped like a dispatch session). */
    roster?: Record<string, string>;
    /** CLAUDE_PROJECT_DIR; null leaves it unset. */
    projectDir?: string | null;
  } = {},
) {
  const handlers = registerStrict(over.board ? { boardDir: over.board } : {});
  const kv = new Map<string, any>();
  const drop = new Set(over.drop ?? []);
  const result = (name: string) => (drop.has(name) ? { drop: 'busy' } : undefined);
  const $: any = {
    env: {
      get: (k: string) =>
        k === 'HIERARCHY_ROLE'
          ? over.role === undefined
            ? 'executor'
            : over.role
          : k === 'AI_SDLC_HIERARCHY_SESSION'
            ? over.name
            : k === 'AI_SDLC_EXECUTOR_TASK'
              ? over.task
              : k === 'AI_SDLC_HIERARCHY_LAUNCH_PROMPT'
                ? over.launchPrompt
                : k === 'CLAUDE_PROJECT_DIR'
                  ? over.projectDir === null
                    ? undefined
                    : (over.projectDir ?? '/proj')
                  : undefined,
    },
    session: {
      version: async () => over.version ?? '2.1.309',
      identity: async () => over.identity ?? null,
      // like a typed host boundary: a payload without the field is rejected before any action
      compact: vi.fn(async (a: any) => {
        if (typeof a?.instructions !== 'string') throw new Error('compact: instructions required');
        return result('compact');
      }),
      send: vi.fn(),
      usage: vi.fn(),
    },
    store: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, v),
      delete: async (k: string) => void kv.delete(k),
    },
    command: {
      run: vi.fn(async (a: any) => {
        if (typeof a?.command !== 'string') throw new Error('command.run: command required');
        return result(a.command);
      }),
    },
    process: {
      run: vi.fn(async (a: any) => {
        if (!Array.isArray(a) || a.length === 0)
          throw new Error('process.run: takes argv, a non-empty list of strings');
        const roster = rosterAnswer(a, over.roster);
        if (roster) return roster;
        return { exitCode: 0, stdout: '' };
      }),
    },
    prompt: {
      submit: vi.fn(async (a: any) => {
        if (typeof a?.text !== 'string') throw new Error('prompt.submit: text required');
        return result('submit');
      }),
    },
  };
  if (over.omit) {
    const [a, b] = over.omit.split('.');
    delete $[a][b];
  }
  const next = vi.fn(async (e: unknown) => e);
  const start = () => handlers.get('session.start')($, { reason: 'startup' }, next);
  return { handlers, $, kv, next, start };
}

/** Keys of a session of the test session: project `proj`. */
const K = (name: string): string => hierarchyKey('proj', name);
const logOf = (kv: Map<string, any>) =>
  ([...kv.entries()].find(([k]) => /^hierarchy\/[^/]+\/log$/.test(k))?.[1] as string[]) ?? [];
// The gate probes each primitive with a bare string (rejected by the host); assertions look only at real calls.
const ran = (s: ReturnType<typeof setup>) =>
  s.$.command.run.mock.calls.map((c: any[]) => c[0]?.command).filter(Boolean);
const submits = (s: ReturnType<typeof setup>) =>
  s.$.prompt.submit.mock.calls.filter((c: any[]) => c[0]?.text);
const compacts = (s: ReturnType<typeof setup>) =>
  s.$.session.compact.mock.calls.filter((c: any[]) => c[0]?.instructions);

afterEach(() => vi.useRealTimers());

describe('hierarchy module: gate', () => {
  it('registers every hook up front and a session without a role passes events through', async () => {
    const s = setup({ role: null });
    await s.start();
    for (const h of ['turn.start', 'session.receive', 'turn.complete', 'session.measure'])
      expect(s.handlers.has(h)).toBe(true);
    expect(logOf(s.kv)).toEqual([]);
    expect(s.next).toHaveBeenCalled();
  });

  it('registers the executor hooks once and logs role, tier and identity', async () => {
    const s = setup({ identity: { user: 'dl' } });
    await s.start();
    await s.start();
    expect([...s.handlers.keys()].sort()).toEqual([
      'plugin.register',
      'prompt.submit',
      'session.measure',
      'session.receive',
      'session.start',
      'turn.complete',
      'turn.start',
      'ui.render',
    ]);
    expect(logOf(s.kv)[0]).toContain('role=executor tier=managed');
  });

  it.each([
    ['executor', PRIMITIVES],
    ['planner', PRIMITIVES],
    ['operator-dispatch', DISPATCH_PRIMITIVES],
  ])('the start line of the %s role names role, tier and guards', async (role, names) => {
    const s = setup({ role });
    // The dispatch role probes two primitives the executor never uses.
    Object.assign(s.$, { clock: { every: vi.fn() }, ui: { open: vi.fn() } });
    await s.start();
    expect(logOf(s.kv)[0]).toBe(
      `[hierarchy] role=${role} tier=user identity=none guards=version>=${VERSION_FLOOR},${names.join(',')}`,
    );
  });

  it('logs every registered module name, before and after start, and refuses none', async () => {
    const s = setup();
    const register = s.handlers.get('plugin.register');
    const admit = async () => ({ allow: true });
    expect(await register(s.$, { name: 'early-mod', tier: 'user' }, admit)).toEqual({
      allow: true,
    });
    await s.start();
    expect(await register(s.$, { name: 'late-mod', tier: 'managed' }, admit)).toEqual({
      allow: true,
    });
    expect(logOf(s.kv)[0]).toContain('role=executor');
    expect(logOf(s.kv)).toEqual(
      expect.arrayContaining([
        '[hierarchy] module registered name=early-mod tier=user',
        '[hierarchy] module registered name=late-mod tier=managed',
      ]),
    );
  });

  it('records a user tier without identity for the planner role', async () => {
    const s = setup({ role: 'planner' });
    await s.start();
    expect(logOf(s.kv)[0]).toContain('tier=user identity=none');
  });

  it('refuses below the version floor and names it', async () => {
    const s = setup({ version: '2.1.300' });
    await s.start();
    expect(await s.handlers.get('turn.start')(s.$, 'e', (x: any) => x)).toBe('e'); // not armed
    expect(logOf(s.kv)).toHaveLength(1);
    expect(logOf(s.kv)[0]).toContain(`floor ${VERSION_FLOOR}`);
  });

  it.each([
    'prompt.submit',
    'command.run',
    'session.compact',
    'session.usage',
    'session.send',
    'process.run',
  ])('refuses and names the missing primitive %s', async (omit) => {
    const s = setup({ omit });
    await s.start();
    expect(await s.handlers.get('turn.start')(s.$, 'e', (x: any) => x)).toBe('e'); // not armed
    const want = omit === 'session.usage' ? 'session.measure' : omit;
    expect(logOf(s.kv)[0]).toContain(`primitive ${want} is missing`);
    expect(logOf(s.kv)[0]).toContain(VERSION_FLOOR);
  });

  it('probes without acting: a host that rejects the probe still registers, nothing compacts or submits', async () => {
    const s = setup();
    await s.start();
    expect(s.handlers.has('turn.complete')).toBe(true);
    expect(compacts(s)).toEqual([]);
    expect(submits(s)).toEqual([]);
    expect(ran(s)).toEqual([]);
  });

  it('reads the role from the launcher env name, or the module option', async () => {
    const s = setup({ role: null });
    s.$.env = { get: (k: string) => (k === 'AI_SDLC_HIERARCHY_ROLE' ? 'executor' : undefined) };
    await s.start();
    expect(s.handlers.has('turn.start')).toBe(true);
  });

  it('takes the role from the module option, never from a record carried in the store', async () => {
    const a = setup({ role: null });
    const handlers = registerStrict({ role: 'executor' });
    await handlers.get('session.start')(a.$, {}, a.next);
    expect(handlers.has('turn.complete')).toBe(true);
    const b = setup({ role: null });
    b.kv.set(K(ROTATION_KEY), {
      role: 'executor',
      resume: RESUME_COMMAND,
      lastReply: 'r',
      at: Date.now(),
    });
    await b.start();
    expect(await b.handlers.get('turn.start')(b.$, 'e', (x: any) => x)).toBe('e'); // not armed
    // a session with no role has no roster, so no project and no key of its own to clear (AISDLC-1517)
    expect(b.kv.get(K(ROTATION_KEY))).toMatchObject({ role: 'executor' });
    expect(ran(b)).toEqual([]);
  });

  it('helpers parse versions, envelopes and measures', () => {
    expect(atLeast('v2.2.0', '2.1.307')).toBe(true);
    expect(atLeast('2.1.307', '2.1.307')).toBe(true);
    expect(atLeast('garbage', '2.1.307')).toBe(false);
    expect(senderOf(env('proj-operator-dispatch', 'x'))).toBe('proj-operator-dispatch');
    expect(senderOf('plain')).toBe('');
    expect(innerText(env('a', ' hi '))).toBe('hi');
    expect(measuredTokens({ tokens: 5 })).toBe(5);
    expect(measuredTokens({ usage: { input: 1, cacheRead: 2, output: 3 } })).toBe(6);
    expect(measuredTokens(undefined)).toBe(0);
    expect(measuredTokens({ context: { tokens: 154000, window: 200000, percent: 77 } })).toBe(
      154000,
    );
    expect(recognisedTokens({ event: 'x' })).toBeNull();
  });
});

describe('hierarchy module: spawned executor (AISDLC-1075)', () => {
  it('with AI_SDLC_EXECUTOR_TASK set, starts the executor command at session start without a wake', async () => {
    const s = setup({ task: 'AISDLC-7' });
    await s.start();
    expect(ran(s)).toEqual([RESUME_COMMAND]);
  });

  it('without the variable, waits for a wake', async () => {
    const s = setup();
    await s.start();
    expect(ran(s)).toEqual([]);
  });

  it('logs a refused start', async () => {
    const s = setup({ task: 'AISDLC-7', drop: [RESUME_COMMAND] });
    await s.start();
    expect(logOf(s.kv).join('\n')).toContain('start for AISDLC-7 refused');
  });
});

describe('hierarchy launcher and module together: one start per pinned executor (AISDLC-1730)', () => {
  /** Run the launcher's command line with a stand-in `claude` that reports its env and arguments. */
  const launch = (over: { prompt?: string; taskId?: string; role?: 'executor' | 'planner' }) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'launch-'));
    const bin = path.join(dir, 'claude');
    writeFileSync(
      bin,
      `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ env: process.env, argv: process.argv.slice(2) }));\n`,
      { mode: 0o755 },
    );
    const role = over.role ?? 'executor';
    const command = buildClaudeCommand(bin, {
      role,
      name: `proj-${role}`,
      model: 'sonnet',
      permissionMode: 'bypassPermissions',
      prompt: over.prompt ?? ROLE_PROMPT[role],
      ...(over.taskId ? { taskId: over.taskId } : {}),
    });
    const out = JSON.parse(execFileSync('sh', ['-c', command], { env: makeGitEnv() }).toString());
    return { env: out.env as Record<string, string>, prompt: out.argv.at(-1) as string };
  };

  /** The prompts one pane receives: the launch prompt, then whatever the module runs at session start. */
  const startsFor = async (l: ReturnType<typeof launch>) => {
    const s = setup({
      task: l.env.AI_SDLC_EXECUTOR_TASK,
      launchPrompt: l.env.AI_SDLC_HIERARCHY_LAUNCH_PROMPT,
    });
    await s.start();
    const launched = l.prompt === ROLE_PROMPT.executor ? [RESUME_COMMAND] : [];
    return { s, starts: [...launched, ...ran(s)] };
  };

  it('a pinned executor launched with a prompt gets one start, and the skip is logged', async () => {
    const { s, starts } = await startsFor(launch({ taskId: 'AISDLC-7' }));
    expect(starts).toEqual([RESUME_COMMAND]);
    expect(ran(s)).toEqual([]);
    expect(logOf(s.kv).join('\n')).toContain('launch prompt starts AISDLC-7');
  });

  it('a wake before the launch turn ends starts nothing more', async () => {
    const { s } = await startsFor(launch({ taskId: 'AISDLC-7' }));
    await s.handlers.get('session.receive')(
      s.$,
      { text: env('proj-operator-dispatch', 'enqueue AISDLC-7') },
      s.next,
    );
    expect(ran(s)).toEqual([]);
  });

  it('a pinned executor launched without a prompt is started by the module', async () => {
    const { starts } = await startsFor(launch({ taskId: 'AISDLC-7', prompt: '' }));
    expect(starts).toEqual([RESUME_COMMAND]);
  });

  it('the launch prompt is on the command line whether or not the module loads', () => {
    expect(launch({ taskId: 'AISDLC-7' }).prompt).toBe(ROLE_PROMPT.executor);
  });

  it('unpinned executors and other roles keep their prompts', async () => {
    const unpinned = await startsFor(launch({}));
    expect(unpinned.starts).toEqual([RESUME_COMMAND]);
    expect(launch({ role: 'planner' }).prompt).toBe(ROLE_PROMPT.planner);
  });
});

const wakeLines2 = (s: ReturnType<typeof setup>) => logOf(s.kv).filter((l) => l.includes('wake '));

describe('hierarchy module: executor wake', () => {
  it('consumes an enqueue from dispatch and starts the executor command', async () => {
    const s = setup();
    await s.start();
    const recv = s.handlers.get('session.receive');
    const r = await recv(s.$, { text: env('proj-operator-dispatch', 'enqueue AISDLC-1') }, s.next);
    expect(r).toEqual({ consumed: 'hierarchy:enqueue' });
    expect(ran(s)).toEqual([RESUME_COMMAND]);
    // a second enqueue while the task runs is consumed without another submit
    await recv(s.$, { text: env('proj-operator-dispatch', 'enqueue AISDLC-2') }, s.next);
    expect(ran(s)).toHaveLength(1);
    expect(submits(s)).toEqual([]);
  });

  it('consumes enqueue and rotate wakes in idle, running and post-verdict phases without a prompt (AISDLC-1121)', async () => {
    const s = setup();
    await s.start();
    const recv = s.handlers.get('session.receive');
    const wake = (t: string) => ({ text: env('proj-operator-dispatch', t) });
    // idle
    expect(await recv(s.$, wake('rotate'), s.next)).toEqual({ consumed: 'hierarchy:rotate' });
    expect(await recv(s.$, wake('enqueue AISDLC-1'), s.next)).toEqual({
      consumed: 'hierarchy:enqueue',
    });
    // running
    expect(await recv(s.$, wake('rotate'), s.next)).toEqual({ consumed: 'hierarchy:rotate' });
    expect(await recv(s.$, wake('enqueue AISDLC-2'), s.next)).toEqual({
      consumed: 'hierarchy:enqueue',
    });
    // post-verdict: the turn ended
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
    expect(await recv(s.$, wake('rotate'), s.next)).toEqual({ consumed: 'hierarchy:rotate' });
    expect(await recv(s.$, wake('enqueue AISDLC-3'), s.next)).toEqual({
      consumed: 'hierarchy:enqueue',
    });
    // AISDLC-1448: the only prompt a rotate wake submits is the handoff turn
    expect(submits(s).every((c: any[]) => c[0].text === EXECUTOR_HANDOFF_PROMPT)).toBe(true);
    const lines = wakeLines2(s);
    expect(lines.filter((l) => l.includes('event=rotate'))).toHaveLength(3);
    expect(lines.filter((l) => l.includes('event=enqueue'))).toHaveLength(3);
  });

  it('an enqueue wake runs the executor command after a turn that ended without a marker (AISDLC-1107)', async () => {
    const s = setup();
    await s.start();
    const recv = s.handlers.get('session.receive');
    await recv(s.$, { text: env('proj-operator-dispatch', 'enqueue 1') }, s.next);
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('turn.complete')(s.$, { text: 'ready for the next task' }, s.next);
    await recv(s.$, { text: env('proj-operator-dispatch', 'enqueue 2') }, s.next);
    expect(ran(s)).toEqual([RESUME_COMMAND, RESUME_COMMAND]);
  });

  it('logs a refused wake, consumes status noise, passes everything else through', async () => {
    const s = setup();
    await s.start();
    const recv = s.handlers.get('session.receive');
    s.$.command.run.mockResolvedValueOnce({ drop: 'busy' });
    await recv(s.$, { text: env('proj-operator-dispatch', 'enqueue x') }, s.next);
    expect(logOf(s.kv).some((l) => l.includes('wake refused'))).toBe(true);
    expect(await recv(s.$, { text: env('proj-operator-dispatch', 'status ok') }, s.next)).toEqual({
      consumed: 'hierarchy:status',
    });
    const other = { text: env('proj-operator-dispatch', 'please look at this') };
    expect(await recv(s.$, other, s.next)).toBe(other);
    const stranger = { text: env('someone-else', 'enqueue x') };
    expect(await recv(s.$, stranger, s.next)).toBe(stranger);
    expect(ran(s)).toHaveLength(1);
  });
});

describe('hierarchy module: board busy predicate (AISDLC-1124)', () => {
  const held = (s: ReturnType<typeof setup>, task: string | null) =>
    s.$.process.run.mockImplementation(async (a: any) => {
      if (!Array.isArray(a) || a.length === 0) throw new Error('process.run: argv required');
      return rosterAnswer(a) ?? { exitCode: 0, stdout: JSON.stringify({ held: task }) + '\n' };
    });
  const wakeLines = (s: ReturnType<typeof setup>) => logOf(s.kv).filter((l) => l.includes('wake '));

  it('a backgrounded developer: session.start, enqueue and rotate each run nothing and log one skip', async () => {
    const s = setup({ task: 'AISDLC-7', name: 'exec-1' });
    held(s, 'AISDLC-7');
    await s.start();
    expect(ran(s)).toEqual([]);
    expect(wakeLines(s)).toHaveLength(1);
    expect(wakeLines(s)[0]).toContain(
      'worker=exec-1 event=session.start reason=board holds AISDLC-7',
    );
    // the main turn ended at once, as with a backgrounded developer
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
    const recv = s.handlers.get('session.receive');
    expect(
      await recv(s.$, { text: env('proj-operator-dispatch', 'enqueue AISDLC-8') }, s.next),
    ).toEqual({ consumed: 'hierarchy:enqueue' });
    expect(ran(s)).toEqual([]);
    expect(wakeLines(s)).toHaveLength(2);
    expect(wakeLines(s)[1]).toContain('event=enqueue');
    await s.handlers.get('session.measure')(s.$, { tokens: 130_000 }, s.next);
    expect(ran(s)).toEqual([]);
    expect(wakeLines(s)).toHaveLength(3);
    expect(wakeLines(s)[2]).toContain('event=rotate(session.measure)');
  });

  it('logs a run decision when the board holds nothing', async () => {
    const s = setup({ name: 'exec-1' });
    held(s, null);
    await s.start();
    await s.handlers.get('session.receive')(
      s.$,
      { text: env('proj-operator-dispatch', 'enqueue 1') },
      s.next,
    );
    expect(ran(s)).toEqual([RESUME_COMMAND]);
    expect(wakeLines(s)).toEqual([
      '[hierarchy] wake run: worker=exec-1 event=enqueue reason=board holds nothing',
    ]);
  });

  it('a session.start carrying an agentId never runs the pinned start', async () => {
    const s = setup({ task: 'AISDLC-7' });
    await s.handlers.get('session.start')(s.$, { reason: 'startup', agentId: 'sub' }, s.next);
    expect(ran(s)).toEqual([]);
    expect(s.next).toHaveBeenCalledTimes(1);
  });

  it('BUSY_SCRIPT names a non-terminal claim whatever its heartbeat age, and ignores done, aborted or other holders', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'busy-'));
    mkdirSync(path.join(dir, 'inflight'));
    const put = (id: string, worker: string, ago: number, phase?: string) => {
      writeFileSync(
        path.join(dir, 'inflight', `${id}.dispatch.json`),
        JSON.stringify({ dispatchedAt: new Date().toISOString() }),
      );
      writeFileSync(
        path.join(dir, 'inflight', `${id}.state.json`),
        JSON.stringify({
          workerId: worker,
          lastHeartbeat: new Date(Date.now() - ago).toISOString(),
          ...(phase ? { phase } : {}),
        }),
      );
    };
    const run = (name: string) =>
      JSON.parse(execFileSync('node', ['-e', BUSY_SCRIPT, dir, name], { encoding: 'utf8' })).held;
    put('AISDLC-1', 'w1', 60_000, 'awaiting-developer');
    put('AISDLC-2', 'w2', 31 * 60_000, 'awaiting-developer');
    put('AISDLC-3', 'w3', 60_000, 'done');
    put('AISDLC-4', 'w4', 60_000, 'aborted');
    expect(run('w1')).toBe('AISDLC-1');
    expect(run('w2')).toBe('AISDLC-2');
    expect(run('w3')).toBeNull();
    expect(run('w4')).toBeNull();
    expect(run('w5')).toBeNull();
    expect(
      JSON.parse(
        execFileSync('node', ['-e', BUSY_SCRIPT, '/nonexistent', 'w1'], { encoding: 'utf8' }),
      ).held,
    ).toBeNull();
  });

  it('an enqueue wake is a skip while the claim is awaiting-developer, turn idle and heartbeat stale (AISDLC-1226)', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'wake-'));
    mkdirSync(path.join(dir, 'inflight'));
    writeFileSync(path.join(dir, 'inflight', 'AISDLC-9.dispatch.json'), '{}');
    writeFileSync(
      path.join(dir, 'inflight', 'AISDLC-9.state.json'),
      JSON.stringify({
        workerId: 'w1',
        phase: 'awaiting-developer',
        lastHeartbeat: new Date(Date.now() - 45 * 60_000).toISOString(),
      }),
    );
    writeFileSync(
      path.join(dir, 'hierarchy.json'),
      JSON.stringify({
        sessions: [
          { name: 'ai-sdlc-operator-dispatch', role: 'operator-dispatch', project: 'proj' },
        ],
      }),
    );
    const s = setup({ name: 'w1', board: dir });
    s.$.process.run = vi.fn(async (a: string[]) => ({
      exitCode: 0,
      stdout: execFileSync(a[0], a.slice(1), { encoding: 'utf8' }),
    }));
    await s.start();
    const r = await s.handlers.get('session.receive')(
      s.$,
      { text: env('ai-sdlc-operator-dispatch', 'enqueue AISDLC-1') },
      vi.fn(),
    );
    expect(r).toEqual({ consumed: 'hierarchy:enqueue' });
    expect(ran(s)).toEqual([]);
  });
});

describe('hierarchy module: socket-path envelope (AISDLC-1090)', () => {
  const sock = (name: string, text: string) =>
    `<cross-session-message from="uds:/tmp/cc-socks/1.sock" from-name="${name}" from-mode="bypass">${text}</cross-session-message>`;

  it('consumes enqueue and rotate whose sender is only in from-name', async () => {
    const s = setup();
    await s.start();
    const recv = s.handlers.get('session.receive');
    const next = vi.fn();
    const r = await recv(
      s.$,
      { text: sock('ai-sdlc-operator-dispatch', 'enqueue AISDLC-1') },
      next,
    );
    expect(r).toEqual({ consumed: 'hierarchy:enqueue' });
    expect(ran(s)).toEqual([RESUME_COMMAND]);
    expect(next).not.toHaveBeenCalled();
    const m = { text: sock('ai-sdlc-operator-dispatch', 'rotate') };
    expect(await recv(s.$, m, next)).toEqual({ consumed: 'hierarchy:rotate' });
    expect(next).not.toHaveBeenCalled();
  });

  it('splits the sender name from the socket address and records the address', async () => {
    const raw = sock('ai-sdlc-operator-dispatch', 'hi');
    expect(senderOf(raw)).toBe('ai-sdlc-operator-dispatch');
    expect(senderAddressOf(raw)).toBe('uds:/tmp/cc-socks/1.sock');
    expect(senderAddressOf(env('plain', 'x'))).toBe('plain');
    expect(senderAddressOf('no envelope')).toBe('');
    const calls: Array<{ command: string; args: string[] }> = [];
    await recordReceivedSender(async (a) => void calls.push(a), '/b', 'me', raw);
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toContain('/b/handoff/received-me.json');
    expect(calls[0].args).toContain('uds:/tmp/cc-socks/1.sock');
  });

  it('writes both handoff files under the project board when boardDir is undefined (AISDLC-1181)', async () => {
    const proj = mkdtempSync(path.join(os.tmpdir(), 'proj-'));
    mkdirSync(path.join(proj, '.git'));
    const sub = path.join(proj, '.claude', 'memory');
    mkdirSync(sub, { recursive: true });
    const prevCwd = process.cwd();
    const { CLAUDE_PROJECT_DIR: prevEnv } = process.env;
    delete process.env.CLAUDE_PROJECT_DIR;
    process.chdir(sub);
    try {
      const calls: Array<{ command: string; args: string[] }> = [];
      // Really executes the root lookup in the subdirectory; records the write calls.
      const run = async (a: { command: string; args: string[] }) => {
        if (a.args[1].includes('.git')) {
          return {
            stdout: execFileSync(a.command, a.args, { cwd: sub, env: makeGitEnv() }).toString(),
          };
        }
        calls.push(a);
        return {};
      };
      await recordReceivedSender(run, undefined, 'me', sock('x', 'hi'));
      await writeModuleHealth(run, undefined, 'me', { state: 'loaded' });
      expect(calls).toHaveLength(2);
      for (const c of calls) {
        const file = c.args[2];
        expect(path.isAbsolute(file)).toBe(true);
        expect(file).toBe(
          path.join(realpathSync(proj), '.ai-sdlc', 'dispatch', 'handoff', path.basename(file)),
        );
      }
      // Env wins without spawning; a relative boardDir resolves to nothing, so nothing is written.
      expect(await resolveBoardDir(run, undefined, '/p')).toBe('/p/.ai-sdlc/dispatch');
      expect(await resolveBoardDir(run, '/b', '/p')).toBe('/b');
      expect(await resolveBoardDir(run, 'rel', '/p')).toBeUndefined();
      expect(await resolveBoardDir(async () => ({ stdout: '' }))).toBeUndefined();
      const before = calls.length;
      await recordReceivedSender(calls.push.bind(calls) as never, 'rel', 'me', sock('x', 'hi'));
      await writeModuleHealth(async () => ({}), undefined, 'me', { state: 'loaded' });
      expect(calls).toHaveLength(before);
    } finally {
      process.chdir(prevCwd);
      if (prevEnv === undefined) delete process.env.CLAUDE_PROJECT_DIR;
      else process.env.CLAUDE_PROJECT_DIR = prevEnv;
    }
  });

  it('registers and writes module health with no process global (AISDLC-1205)', async () => {
    const s = setup();
    const get = s.$.env.get;
    s.$.env.get = (k: string) => (k === 'CLAUDE_PROJECT_DIR' ? '/proj' : get(k));
    const real = globalThis.process;
    vi.stubGlobal('process', undefined);
    try {
      expect(globalThis.process).toBeUndefined();
      await s.start();
    } finally {
      vi.stubGlobal('process', real);
    }
    const writes = s.$.process.run.mock.calls
      .map((c: any[]) => c[0])
      .filter((a: any) => Array.isArray(a) && String(a[3] ?? '').includes('module-'));
    expect(writes.length).toBeGreaterThan(0);
    expect(writes[0][3]).toBe('/proj/.ai-sdlc/dispatch/handoff/module-executor.json');
  });

  it('has no bare process global in the hierarchy module sources (AISDLC-1205)', () => {
    const dir = path.resolve(__dirname, '../../hooks/hierarchy');
    const offenders: string[] = [];
    for (const f of readdirSync(dir).filter((n) => /\.tsx?$/.test(n))) {
      readFileSync(path.join(dir, f), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          // Child-process script strings are quoted constants; `$.process.run` is a host primitive.
          if (/^\s*(\/\/|\*|\/\*)/.test(line) || /^\s*"/.test(line)) return;
          if (/(^|[^$.\w'"])process\.(env|cwd|argv|stdout|exit)\b/.test(line))
            offenders.push(`${f}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(offenders).toEqual([]);
  });

  it('passes a non-dispatch sender through unchanged, for executor and planner', async () => {
    const s = setup();
    await s.start();
    const e = { text: sock('someone-else', 'enqueue x') };
    expect(await s.handlers.get('session.receive')(s.$, e, s.next)).toBe(e);
    expect(ran(s)).toEqual([]);
    const p = setup({ role: 'planner', name: 'proj-planner' });
    await p.start();
    const recv = p.handlers.get('session.receive');
    if (recv) {
      const m = { text: sock('someone-else', 'hello') };
      expect(await recv(p.$, m, p.next)).toBe(m);
    }
  });
});

/**
 * AISDLC-1466: the module's `process.run` stands in for pipeline-cli and the board. The project root lookup
 * returns `/proj`, `cli-bin.json` names `binDir`, `handoff write` fails `writeFails` times and then prints
 * the handoff file, the existence check passes unless `fileMissing`, `handoff asking` reports an operator
 * question, and the transcript script returns `reply`.
 */
const BOARD = '/proj/.ai-sdlc/dispatch';
const BIN_DIR = '/opt/ai-sdlc/node_modules/@ai-sdlc/pipeline-cli/bin';
const BIN = `${BIN_DIR}/cli-hierarchy.mjs`;
interface CliFake {
  asking: boolean;
  reply: string;
  writeFails: number;
  fileMissing: boolean;
  /** The path `handoff mark` decides for the rotation (AISDLC-1575); '' prints none. */
  markFile: string;
  binDir: string;
  root: string;
  calls: string[][];
}
function cliFake(s: ReturnType<typeof setup>, over: Partial<CliFake> = {}): CliFake {
  const f: CliFake = {
    asking: false,
    reply: '',
    writeFails: 0,
    fileMissing: false,
    markFile: '',
    binDir: BIN_DIR,
    root: '/proj',
    calls: [],
    ...over,
  };
  s.$.process.run.mockImplementation(async (a: any) => {
    if (!Array.isArray(a) || a.length === 0) throw new Error('process.run: takes argv');
    f.calls.push(a);
    const roster = rosterAnswer(a);
    if (roster) return roster;
    if (a[1] === '-e' && String(a[2]).includes("'.git'")) return { exitCode: 0, stdout: f.root };
    if (a[1] === '-e' && String(a[3] ?? '').endsWith('/handoff/cli-bin.json'))
      return { exitCode: 0, stdout: f.binDir };
    if (a[1] === '-e' && a[2] === FILE_EXISTS_SCRIPT)
      return { exitCode: f.fileMissing ? 1 : 0, stdout: '' };
    const action = a[2] === 'handoff' ? a[3] : '';
    if (action === 'write') {
      if (f.writeFails > 0) {
        f.writeFails--;
        return { exitCode: 1, stdout: '', stderr: 'board unreadable\nmore' };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({ ok: true, file: `${BOARD}/handoff/x.md` }) + '\n',
      };
    }
    if (action === 'mark')
      return { exitCode: 0, stdout: JSON.stringify({ ok: true, file: f.markFile || undefined }) };
    if (action === 'asking')
      return { exitCode: f.asking ? 0 : 1, stdout: JSON.stringify({ pending: f.asking }) };
    if (a[1] === '-e' && a[2] === TRANSCRIPT_REPLY_SCRIPT)
      return { exitCode: 0, stdout: JSON.stringify({ reply: f.reply }) + '\n' };
    return { exitCode: 0, stdout: '' };
  });
  return f;
}
const handoffCalls = (f: CliFake, action: string) =>
  f.calls.filter((a) => a[2] === 'handoff' && a[3] === action);

describe('hierarchy module: rotation', () => {
  async function verdict(s: ReturnType<typeof setup>) {
    await s.start();
    await s.handlers.get('turn.complete')(s.$, { text: 'done' }, s.next);
    await s.handlers.get('session.measure')(s.$, { tokens: 130_000 }, s.next);
  }
  const handoffEnds = async (s: ReturnType<typeof setup>) => {
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
  };

  it('submits the handoff prompt, then writes the handoff as code and clears at its turn end (AISDLC-1466)', async () => {
    const s = setup();
    const f = cliFake(s);
    await verdict(s);
    expect(submits(s).map((c: any[]) => c[0].text)).toEqual([EXECUTOR_HANDOFF_PROMPT]);
    expect(ran(s)).toEqual([]);
    expect(handoffCalls(f, 'write')).toEqual([]);
    await handoffEnds(s);
    expect(handoffCalls(f, 'write')).toEqual([
      [
        'node',
        BIN,
        'handoff',
        'write',
        '--role',
        'executor',
        '--name',
        'executor',
        '--board-dir',
        BOARD,
      ],
    ]);
    expect(ran(s)).toEqual(['clear']);
    expect(s.kv.get(K(ROTATION_KEY))).toMatchObject({
      role: 'executor',
      resume: RESUME_COMMAND,
      lastReply: 'done',
    });
    // no RESUME-hash proof stands in front of the clear any more
    expect(handoffCalls(f, 'verify')).toEqual([]);
    expect(handoffCalls(f, 'mark')).toEqual([]);
  });

  it('resumes from the first hook of the new session, since session.start does not fire after a clear', async () => {
    const s = setup();
    cliFake(s);
    await verdict(s);
    await handoffEnds(s);
    await s.handlers.get('session.measure')(s.$, { tokens: 10 }, s.next);
    expect(ran(s)).toEqual(['clear', RESUME_COMMAND]);
    expect(s.kv.get(K(ROTATION_KEY))).toBeNull();
    // run once only
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    expect(ran(s)).toHaveLength(2);
  });

  it('does not resume from a stale record, and session.start clears a stale one', async () => {
    vi.useFakeTimers();
    const s = setup();
    cliFake(s);
    await verdict(s);
    await handoffEnds(s);
    vi.setSystemTime(Date.now() + ROTATION_TTL_MS + 1000);
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    expect(ran(s)).toEqual(['clear']);
    const t = setup();
    t.kv.set(K(ROTATION_KEY), { role: 'executor', resume: RESUME_COMMAND, at: Date.now() });
    await t.start();
    expect(t.kv.get(K(ROTATION_KEY))).toBeNull();
    expect(ran(t)).toEqual([]);
  });

  it('does not rotate on a reply line that looks like the old verdict marker (AISDLC-1107)', async () => {
    const s = setup();
    await s.start();
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('turn.complete')(s.$, { text: '[executor] verdict reported' }, s.next);
    expect(ran(s)).toEqual([]);
    expect(submits(s)).toEqual([]);
  });

  it('compacts with the hierarchy summary prompt when the clear is dropped', async () => {
    const s = setup({ drop: ['clear'] });
    cliFake(s);
    await verdict(s);
    await handoffEnds(s);
    expect(compacts(s)).toHaveLength(1);
    expect(compacts(s)[0][0].instructions).toContain('hierarchy executor');
    expect(ran(s)).not.toContain('exit');
    expect(s.kv.get(K(ROTATION_KEY))).toBeNull();
  });

  it('ends the session on a second failure, also when the calls throw', async () => {
    const s = setup({ drop: ['clear'] });
    cliFake(s);
    s.$.session.compact.mockRejectedValue(new Error('boom'));
    await verdict(s);
    await handoffEnds(s);
    expect(ran(s)).toEqual(['clear', 'exit']);
    expect(logOf(s.kv).some((l) => l.includes('ending the session'))).toBe(true);
  });

  it('never rotates mid-task: a measure over the threshold waits for the last turn', async () => {
    const s = setup();
    cliFake(s);
    await s.start();
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('turn.start')(s.$, { agentId: 'sub' }, s.next);
    await s.handlers.get('session.measure')(s.$, { tokens: 130_000 }, s.next);
    expect(submits(s)).toEqual([]);
    await s.handlers.get('turn.complete')(s.$, { agentId: 'sub', text: 'sub done' }, s.next);
    expect(submits(s)).toEqual([]);
    await s.handlers.get('turn.complete')(s.$, { text: 'still working' }, s.next);
    expect(submits(s)).toHaveLength(1);
    expect(ran(s)).toEqual([]);
  });

  it('an idle session over the threshold gets the handoff prompt first, not an immediate clear', async () => {
    const s = setup();
    cliFake(s);
    await s.start();
    await s.handlers.get('session.measure')(s.$, { tokens: 1000 }, s.next);
    expect(submits(s)).toEqual([]);
    await s.handlers.get('session.measure')(s.$, { tokens: 120_000 }, s.next);
    expect(submits(s)).toHaveLength(1);
    expect(ran(s)).toEqual([]);
  });

  it('rotates on the real session.measure shape and a reply-less turn.complete (AISDLC-1100)', async () => {
    const s = setup();
    cliFake(s);
    await s.start();
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('session.measure')(
      s.$,
      { context: { tokens: 125_000, window: 200_000, percent: 62 } },
      s.next,
    );
    expect(submits(s)).toEqual([]);
    await s.handlers.get('turn.complete')(
      s.$,
      { event: 'turn.complete', reason: 'end_turn', turnId: 't1', usage: {} },
      s.next,
    );
    expect(submits(s)).toHaveLength(1);
    expect(s.kv.get(K('measure/executor'))).toMatchObject({ tokens: 125_000 });
  });

  it('logs an unrecognised measure payload once instead of reading it silently as 0', async () => {
    const s = setup();
    await s.start();
    await s.handlers.get('session.measure')(s.$, { weird: 1 }, s.next);
    await s.handlers.get('session.measure')(s.$, { weird: 2 }, s.next);
    expect(logOf(s.kv).filter((l) => l.includes('not recognised'))).toHaveLength(1);
  });

  it('a handoff turn the model ignores or interrupts still writes the handoff and clears; no resubmit (AISDLC-1466 AC-1)', async () => {
    const s = setup();
    const f = cliFake(s);
    await verdict(s);
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('turn.complete')(s.$, { reason: 'interrupted' }, s.next);
    expect(submits(s)).toHaveLength(1);
    expect(handoffCalls(f, 'write')).toHaveLength(1);
    expect(ran(s)).toEqual(['clear']);
  });

  it('a refused handoff prompt goes straight to the code-run write and the clear (AISDLC-1466 AC-1)', async () => {
    const s = setup({ drop: ['submit'] });
    const f = cliFake(s);
    await verdict(s);
    expect(handoffCalls(f, 'write')).toHaveLength(1);
    expect(ran(s)).toEqual(['clear']);
    expect(logOf(s.kv).some((l) => l.includes('handoff turn refused'))).toBe(true);
  });

  it('a handoff turn still running after 5 minutes is cut off: the next measure writes and clears', async () => {
    vi.useFakeTimers();
    const s = setup();
    const f = cliFake(s);
    await verdict(s);
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('session.measure')(s.$, { tokens: 131_000 }, s.next);
    expect(ran(s)).toEqual([]);
    vi.setSystemTime(Date.now() + HANDOFF_TURN_MAX_MS + 1000);
    await s.handlers.get('session.measure')(s.$, { tokens: 131_000 }, s.next);
    expect(handoffCalls(f, 'write')).toHaveLength(1);
    expect(ran(s)).toEqual(['clear']);
    // a rotate wake during a handoff turn waits for that turn's end
    const t = setup();
    const g = cliFake(t);
    await verdict(t);
    vi.setSystemTime(Date.now() + HANDOFF_TURN_MAX_MS + 1000);
    await t.handlers.get('session.receive')(
      t.$,
      { text: env('proj-operator-dispatch', 'rotate') },
      t.next,
    );
    expect(handoffCalls(g, 'write')).toHaveLength(0);
    await t.handlers.get('turn.complete')(t.$, {}, t.next);
    expect(handoffCalls(g, 'write')).toHaveLength(1);
  });

  it('a handoff file that does not exist after a zero exit is a failed write', async () => {
    const s = setup();
    const f = cliFake(s, { fileMissing: true });
    await verdict(s);
    await handoffEnds(s);
    expect(handoffCalls(f, 'write')).toHaveLength(2);
    expect(ran(s)).toEqual([]);
    expect(logOf(s.kv).some((l) => l.includes(`handoff file missing: ${BOARD}/handoff/x.md`))).toBe(
      true,
    );
  });

  it('the executor handoff prompt records RESUME HERE through the command (AISDLC-1718)', () => {
    expect(EXECUTOR_HANDOFF_PROMPT).toContain("--resume-file - <<'RESUME'");
    expect(EXECUTOR_HANDOFF_PROMPT).toContain('do not edit the handoff file');
    expect(EXECUTOR_HANDOFF_PROMPT).not.toContain('rewrite');
  });

  it('a new rotate wake retries a failed handoff write', async () => {
    const s = setup();
    const f = cliFake(s, { writeFails: 2 });
    await verdict(s);
    await handoffEnds(s);
    expect(handoffCalls(f, 'write')).toHaveLength(2);
    expect(ran(s)).toEqual([]);
    // an armed ceiling does not restart the rotation on every measure
    await s.handlers.get('session.measure')(s.$, { tokens: 140_000 }, s.next);
    expect(submits(s)).toHaveLength(1);
    await s.handlers.get('session.receive')(
      s.$,
      { text: env('proj-operator-dispatch', 'rotate') },
      s.next,
    );
    expect(submits(s)).toHaveLength(2);
    await handoffEnds(s);
    expect(ran(s)).toEqual(['clear']);
  });

  it('a pending operator question defers the rotation to the turn end after the answer', async () => {
    const s = setup();
    const f = cliFake(s, { asking: true });
    await s.start();
    await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
    expect(submits(s)).toEqual([]);
    expect(logOf(s.kv).some((l) => l.includes('operator question is pending'))).toBe(true);
    expect(handoffCalls(f, 'asking')[0]).toEqual(
      expect.arrayContaining([BIN, '--board-dir', BOARD]),
    );
    f.asking = false;
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
    expect(submits(s)).toHaveLength(1);
    expect(ran(s)).toEqual([]);
  });
});

describe('hierarchy module: absolute handoff bin and board (AISDLC-1466 AC-2)', () => {
  const projectEnv = (s: ReturnType<typeof setup>, dir: string | undefined) => {
    const get = s.$.env.get;
    s.$.env.get = (k: string) => (k === 'CLAUDE_PROJECT_DIR' ? dir : get(k));
  };
  const rotateOnce = async (s: ReturnType<typeof setup>) => {
    await s.start();
    await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
  };
  const relativeBin = (f: CliFake) =>
    f.calls.filter((a) => a.includes('pipeline-cli/bin/cli-hierarchy.mjs'));

  for (const role of ['planner', 'executor']) {
    it(`${role}: empty options and a cwd outside the project still pass an absolute bin and --board-dir`, async () => {
      const s = setup({ role, name: `ent-${role}` });
      projectEnv(s, '/proj');
      // the cwd root lookup finds nothing: the session runs outside the project
      const f = cliFake(s, { root: '' });
      await rotateOnce(s);
      const writes = handoffCalls(f, 'write');
      expect(writes).toHaveLength(1);
      expect(writes[0][1]).toBe(BIN);
      expect(writes[0].slice(-2)).toEqual(['--board-dir', BOARD]);
      for (const c of f.calls.filter((a) => a[2] === 'handoff')) {
        expect(path.isAbsolute(c[1])).toBe(true);
        expect(path.isAbsolute(c[c.indexOf('--board-dir') + 1])).toBe(true);
      }
      expect(relativeBin(f)).toEqual([]);
      expect(ran(s)).toEqual(['clear']);
    });
  }

  it('without cli-bin.json the bin is the project checkout one, absolute; never repo-relative', async () => {
    const s = setup();
    projectEnv(s, '/proj');
    const f = cliFake(s, { binDir: '', root: '' });
    await rotateOnce(s);
    expect(handoffCalls(f, 'write')[0][1]).toBe('/proj/pipeline-cli/bin/cli-hierarchy.mjs');
  });

  it('resolves the board from the cwd root when no env is set, and a relative binDir against it', async () => {
    const s = setup();
    const f = cliFake(s, { binDir: 'node_modules/.bin' });
    await rotateOnce(s);
    expect(handoffCalls(f, 'write')[0][1]).toBe('/proj/node_modules/.bin/cli-hierarchy.mjs');
    expect(handoffCalls(f, 'write')[0].slice(-1)).toEqual([BOARD]);
  });

  it('nothing resolves: no handoff call runs, nothing is cleared, and the reason is logged', async () => {
    const s = setup({ projectDir: null });
    const f = cliFake(s, { root: '' });
    await rotateOnce(s);
    expect(f.calls.filter((a) => a[2] === 'handoff')).toEqual([]);
    expect(ran(s)).toEqual([]);
    expect(logOf(s.kv).some((l) => l.includes('no absolute board directory resolved'))).toBe(true);
    // a custom absolute board with no project root and no cli-bin.json has no bin
    const t = setup({ board: '/custom/board', projectDir: null });
    const g = cliFake(t, { binDir: '' });
    await rotateOnce(t);
    expect(g.calls.filter((a) => a[2] === 'handoff')).toEqual([]);
    expect(logOf(t.kv).some((l) => l.includes('no cli-hierarchy bin resolved'))).toBe(true);
  });

  it('resolveHandoffTarget caches the board and bin, and a host without process.run writes nothing', async () => {
    const run = vi.fn(async (a: { command: string; args: string[] }) =>
      String(a.args[2] ?? '').endsWith('cli-bin.json') ? { stdout: BIN_DIR } : { stdout: '' },
    );
    const st: any = { boardDir: '/b' };
    expect(await resolveHandoffTarget(run, st)).toEqual({ board: '/b', bin: BIN });
    const n = run.mock.calls.length;
    expect(await resolveHandoffTarget(run, st)).toEqual({ board: '/b', bin: BIN });
    expect(run.mock.calls.length).toBe(n);
    const s = setup();
    await s.start();
    const st2: any = { pendingRotate: false, lastReply: '' };
    const ports = {
      storeGet: async () => undefined,
      storeSet: async () => undefined,
      runCommand: async () => undefined,
      compact: async () => undefined,
      submit: async () => undefined,
    };
    expect(await writeHandoffAsCode(ports, st2, 'executor')).toEqual({
      ok: false,
      reason: 'handoff write exited 1: the host has no process.run',
    });
  });

  it('the file-exists script exits 0 for a present file and 1 for a missing one', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'exists-'));
    const file = path.join(dir, 'h.md');
    writeFileSync(file, 'x');
    expect(() => execFileSync('node', ['-e', FILE_EXISTS_SCRIPT, file])).not.toThrow();
    expect(() => execFileSync('node', ['-e', FILE_EXISTS_SCRIPT, `${file}.nope`])).toThrow();
  });
});

describe('hierarchy module: planner role (AISDLC-1036)', () => {
  const planner = () => setup({ role: 'planner', name: 'proj-planner' });
  // The module has no fs: the transcript read is a process.run whose stdout is {"reply": text}.
  const turn = async (s: ReturnType<typeof setup>) => {
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
  };

  it('registers the planner hooks and nothing for the executor wake', async () => {
    const s = planner();
    await s.start();
    for (const h of ['turn.start', 'session.receive', 'turn.complete', 'session.measure'])
      expect(s.handlers.has(h)).toBe(true);
    expect(logOf(s.kv)[0]).toContain('role=planner');
  });

  it('at 150k submits the handoff prompt, writes the handoff as code, clears, and shows the stored last reply', async () => {
    const s = planner();
    const f = cliFake(s, { reply: 'ruling recorded' });
    await s.start();
    await turn(s);
    expect(s.kv.get(K(lastReplyKey('proj-planner')))).toBe('ruling recorded');
    await s.handlers.get('session.measure')(s.$, { tokens: PLANNER_ROTATE_AT_TOKENS }, s.next);
    expect(submits(s).map((c: any[]) => c[0].text)).toEqual([HANDOFF_PROMPT]);
    expect(ran(s)).toEqual([]);
    f.reply = '/memory/handoff.md';
    await turn(s);
    expect(handoffCalls(f, 'write')[0]).toEqual(
      expect.arrayContaining(['--role', 'planner', '--name', 'proj-planner', '--board-dir', BOARD]),
    );
    expect(ran(s)).toEqual(['clear']);
    expect(s.kv.get(K(ROTATION_KEY))).toMatchObject({
      role: 'planner',
      resume: PLANNER_RESUME_COMMAND,
    });
    // the new session: the resume command receives the stored reply, not the handoff turn's path
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    expect(s.$.command.run).toHaveBeenLastCalledWith({
      command: PLANNER_RESUME_COMMAND,
      args: 'last-reply: ruling recorded',
    });
    expect(s.kv.get(K(lastReplyKey('proj-planner')))).toBe('ruling recorded');
  });

  it('never rotates mid-turn: a measure during a turn waits for turn.complete', async () => {
    const s = planner();
    cliFake(s);
    await s.start();
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
    expect(submits(s)).toEqual([]);
    // a subagent's turn does not end the main thread's turn
    await s.handlers.get('turn.complete')(s.$, { agentId: 'a1', text: 'x' }, s.next);
    expect(submits(s)).toEqual([]);
    await s.handlers.get('turn.complete')(s.$, { text: 'final' }, s.next);
    expect(submits(s)).toHaveLength(1);
    expect(ran(s)).toEqual([]);
    await turn(s);
    expect(ran(s)).toEqual(['clear']);
  });

  it('a turn older than 30 minutes gets the handoff prompt, never an immediate clear (AISDLC-1448)', async () => {
    vi.useFakeTimers();
    const s = planner();
    cliFake(s);
    await s.start();
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
    expect(submits(s)).toEqual([]);
    vi.setSystemTime(Date.now() + PLANNER_TURN_STALE_MS + 1000);
    await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
    expect(submits(s)).toHaveLength(1);
    expect(ran(s)).toEqual([]);
  });

  it('prints one operator line and flags rotate pending when a mid-turn measure crosses (AC-5)', async () => {
    const s = planner();
    cliFake(s);
    await s.start();
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await s.handlers.get('session.measure')(s.$, { tokens: 162_000 }, s.next);
    await s.handlers.get('session.measure')(s.$, { tokens: 163_000 }, s.next);
    const lines = logOf(s.kv).filter((l) => l.includes('rotating at end of this turn'));
    expect(lines).toEqual([
      '[hierarchy] planner: context 162k, rotating at end of this turn; handoff routine runs first',
    ]);
    expect(s.kv.get(K(rotatePendingKey('proj-planner')))).toMatchObject({ pending: true });
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
    await turn(s);
    err.mockRestore();
    expect(s.kv.get(K(rotatePendingKey('proj-planner')))).toBeNull();
  });

  describe('one handoff path, the latest reply, one prompt, no fresh-session rotation (AISDLC-1575)', () => {
    const PINNED = '/proj/.claude/memory/project_planner_handoff_2026_12_12.md';

    it('the prompt, the session edit and handoff write all use the path decided before midnight (AC-2)', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-12T23:59:50.000Z'));
      const s = planner();
      const f = cliFake(s, { reply: 'last', markFile: PINNED });
      await s.start();
      await turn(s);
      await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
      vi.setSystemTime(new Date('2026-12-13T00:00:20.000Z'));
      const prompt = submits(s)[0][0].text as string;
      expect(prompt).toContain(`--pin "${PINNED}"`);
      expect(prompt).toContain(`handoff file of this rotation is ${PINNED}`);
      await turn(s);
      const write = handoffCalls(f, 'write')[0];
      expect(write.slice(write.indexOf('--pin'), write.indexOf('--pin') + 2)).toEqual([
        '--pin',
        PINNED,
      ]);
      expect(ran(s)).toEqual(['clear']);
    });

    it('a rotation whose path cannot be decided still prompts, without a pin', async () => {
      const s = planner();
      const f = cliFake(s);
      await s.start();
      await turn(s);
      await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
      expect(submits(s)[0][0].text).toBe(HANDOFF_PROMPT);
      await turn(s);
      expect(handoffCalls(f, 'write')[0]).not.toContain('--pin');
    });

    it('last-reply carries the text read at rotation time, not the older turn-end capture (AC-5)', async () => {
      const s = planner();
      const f = cliFake(s, { reply: 'OQ-1 noted: A' });
      await s.start();
      await turn(s);
      expect(s.kv.get(K(lastReplyKey('proj-planner')))).toBe('OQ-1 noted: A');
      // the long turn went on; the turn-end capture is older than the session's last text
      f.reply = 'OQ-8 noted: H, all eight recorded';
      await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
      f.reply = '/memory/handoff.md';
      await turn(s);
      await s.handlers.get('turn.start')(s.$, {}, s.next);
      expect(s.$.command.run).toHaveBeenLastCalledWith({
        command: PLANNER_RESUME_COMMAND,
        args: 'last-reply: OQ-8 noted: H, all eight recorded',
      });
    });

    it('last-reply is omitted, never an older one, when the transcript cannot be read (AC-5)', async () => {
      const s = planner();
      const f = cliFake(s, { reply: 'OQ-1 noted: A' });
      await s.start();
      await turn(s);
      f.reply = '';
      await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
      await turn(s);
      await s.handlers.get('turn.start')(s.$, {}, s.next);
      expect(s.$.command.run).toHaveBeenLastCalledWith({ command: PLANNER_RESUME_COMMAND });
      expect(s.kv.get(K(lastReplyKey('proj-planner')))).toBeNull();
    });

    it('the transcript script finds the last text of a long turn beyond a megabyte of tool output (AC-5)', () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'tr-long-'));
      const proj = path.join(dir, 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'));
      mkdirSync(proj, { recursive: true });
      const rec = (type: string, content: unknown) =>
        JSON.stringify({ type, message: { role: type, content } });
      const text = (t: string) => rec('assistant', [{ type: 'text', text: t }]);
      writeFileSync(
        path.join(proj, 'long.jsonl'),
        [
          text('OQ-1 noted: A'),
          text('OQ-7 noted: G'),
          text('OQ-8 noted: H'),
          ...Array.from({ length: 3 }, () =>
            rec('user', [{ type: 'tool_result', content: 'x'.repeat(700_000) }]),
          ),
        ].join('\n'),
      );
      const out = execFileSync('node', ['-e', TRANSCRIPT_REPLY_SCRIPT, 'long'], {
        env: { ...process.env, CLAUDE_CONFIG_DIR: dir },
      }).toString();
      expect(JSON.parse(out)).toEqual({ reply: 'OQ-8 noted: H' });
    });

    it('three triggers within one second submit one handoff prompt (AC-6)', async () => {
      const s = planner();
      cliFake(s);
      await s.start();
      await turn(s);
      await Promise.all([
        s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next),
        s.handlers.get('session.measure')(s.$, { tokens: 201_000 }, s.next),
        s.handlers.get('session.measure')(s.$, { tokens: 202_000 }, s.next),
      ]);
      expect(submits(s)).toHaveLength(1);
      expect(logOf(s.kv).some((l) => l.includes('this trigger is ignored'))).toBe(true);
    });

    it('a rotation and a turn end firing together submit one prompt (AC-6)', async () => {
      const s = planner();
      cliFake(s);
      await s.start();
      await s.handlers.get('turn.start')(s.$, {}, s.next);
      await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
      await Promise.all([
        s.handlers.get('turn.complete')(s.$, {}, s.next),
        s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next),
        s.handlers.get('turn.complete')(s.$, {}, s.next),
      ]);
      expect(submits(s)).toHaveLength(1);
    });

    it('a cleared session whose last measure was over the threshold is not rotated at 65k (AC-7)', async () => {
      const s = planner();
      cliFake(s);
      await s.start();
      await turn(s);
      await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
      await turn(s);
      expect(ran(s)).toEqual(['clear']);
      expect(submits(s)).toHaveLength(1);
      // the new session: one turn at 65k tokens
      await s.handlers.get('turn.start')(s.$, {}, s.next);
      await s.handlers.get('session.measure')(s.$, { tokens: 65_421 }, s.next);
      await s.handlers.get('turn.complete')(s.$, {}, s.next);
      expect(submits(s)).toHaveLength(1);
      expect(s.kv.get(K(rotatePendingKey('proj-planner')))).toBeNull();
    });

    it('a rotation started in the old session never acts after the clear (AC-7)', async () => {
      const st: any = { pendingRotate: true, lastReply: '', boardDir: BOARD, projectDir: '/proj' };
      const submitted: string[] = [];
      const ports = {
        storeGet: async () => undefined,
        storeSet: async () => undefined,
        runCommand: async () => undefined,
        compact: async () => undefined,
        submit: async (a: { text: string }) => void submitted.push(a.text),
        runProcess: async (a: { command: string; args: string[] }) => {
          // the clear lands while the rotation reads `handoff mark`
          if (a.args[1] === 'handoff') st.sessionEpoch = 1;
          return {
            exitCode: a.args[1] === 'handoff' && a.args[2] === 'asking' ? 1 : 0,
            stdout: '',
          };
        },
      };
      await beginRotation(ports, st, { ...PLANNER_PLAN });
      expect(submitted).toEqual([]);
      expect(st.handoffTurnPending).toBeUndefined();
    });
  });

  it('the handoff prompt names what the RESUME block must hold', () => {
    for (const needle of [
      'open rulings',
      'owed items',
      'absolute path',
      'decision id',
      'scheduled jobs',
      'peer waits',
      'RESUME HERE',
    ])
      expect(HANDOFF_PROMPT).toContain(needle);
  });

  it('truncates the carried last reply to the documented cap', async () => {
    const s = planner();
    cliFake(s, { reply: 'x'.repeat(LAST_REPLY_MAX_CHARS + 500) });
    await s.start();
    await turn(s);
    await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
    await turn(s);
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    const args = s.$.command.run.mock.calls.at(-1)[0].args as string;
    expect(args.length).toBe('last-reply: '.length + LAST_REPLY_MAX_CHARS);
  });

  it('a refused planner handoff prompt still writes the handoff as code and clears (AISDLC-1466 AC-1)', async () => {
    const s = setup({ role: 'planner', name: 'proj-planner', drop: ['submit'] });
    const f = cliFake(s);
    await s.start();
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
    expect(ran(s)).toEqual([]);
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
    expect(handoffCalls(f, 'write')).toHaveLength(1);
    expect(ran(s)).toEqual(['clear']);
    expect(s.kv.get(K(rotatePendingKey('proj-planner')))).toBeNull();
  });

  it('an interrupted planner handoff turn still writes the handoff and clears (AISDLC-1466 AC-1)', async () => {
    const s = planner();
    const f = cliFake(s);
    await s.start();
    await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('turn.complete')(s.$, { reason: 'interrupted' }, s.next);
    expect(submits(s)).toHaveLength(1);
    expect(handoffCalls(f, 'write')).toHaveLength(1);
    expect(ran(s)).toEqual(['clear']);
  });

  it('a planner handoff turn past 5 minutes is cut off by a measure', async () => {
    vi.useFakeTimers();
    const s = planner();
    const f = cliFake(s);
    await s.start();
    await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    vi.setSystemTime(Date.now() + HANDOFF_TURN_MAX_MS + 1000);
    await s.handlers.get('session.measure')(s.$, { tokens: 201_000 }, s.next);
    expect(handoffCalls(f, 'write')).toHaveLength(1);
    expect(ran(s)).toEqual(['clear']);
    expect(s.kv.get(K(rotatePendingKey('proj-planner')))).toBeNull();
  });

  it('reads no reply when the transcript is unreadable', async () => {
    const s = planner();
    await s.start();
    await turn(s);
    expect(s.kv.get(K(lastReplyKey('proj-planner')))).toBeUndefined();
    s.$.process.run.mockImplementation(async () => {
      throw new Error('boom');
    });
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
    expect(s.kv.get(K(lastReplyKey('proj-planner')))).toBeUndefined();
  });

  it('the transcript script returns the newest assistant text', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'tr-'));
    const proj = path.join(dir, 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'));
    mkdirSync(proj, { recursive: true });
    const rec = (type: string, content: unknown) =>
      JSON.stringify({ type, message: { role: type, content } });
    writeFileSync(
      path.join(proj, 'sess.jsonl'),
      [
        rec('assistant', [{ type: 'text', text: 'older' }]),
        rec('assistant', [{ type: 'text', text: 'last words' }, { type: 'tool_use' }]),
        rec('assistant', [{ type: 'tool_use' }]),
        rec('user', 'hello "assistant"'),
        'not json "assistant"',
      ].join('\n'),
    );
    for (const id of ['sess', '']) {
      const out = execFileSync('node', ['-e', TRANSCRIPT_REPLY_SCRIPT, id], {
        env: { ...process.env, CLAUDE_CONFIG_DIR: dir },
      }).toString();
      expect(JSON.parse(out)).toEqual({ reply: 'last words' });
    }
    const none = execFileSync('node', ['-e', TRANSCRIPT_REPLY_SCRIPT, ''], {
      env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(dir, 'missing') },
    }).toString();
    expect(JSON.parse(none)).toEqual({ reply: '' });
  });

  it('keeps a planner rotation record when session.start fires after the clear, resuming once (AC-4)', async () => {
    const s = planner();
    cliFake(s);
    await s.start();
    await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
    await turn(s);
    expect(s.kv.get(K(ROTATION_KEY))).toMatchObject({ role: 'planner' });
    await s.start();
    const resumes = () => ran(s).filter((c: string) => c === PLANNER_RESUME_COMMAND);
    expect(resumes()).toHaveLength(1);
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    expect(resumes()).toHaveLength(1);
  });

  it('a rotate wake mid-turn schedules the rotation and flags it', async () => {
    const s = planner();
    cliFake(s);
    await s.start();
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    const out = await s.handlers.get('session.receive')(
      s.$,
      { text: env('proj-operator-dispatch', 'rotate') },
      s.next,
    );
    expect(out).toEqual({ consumed: 'hierarchy:rotate' });
    expect(s.kv.get(K(rotatePendingKey('proj-planner')))).toMatchObject({ pending: true });
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
    expect(submits(s)).toHaveLength(1);
  });

  it('a rotate wake on an idle planner submits the handoff prompt first, not an immediate clear', async () => {
    const s = planner();
    cliFake(s);
    await s.start();
    await s.handlers.get('session.receive')(
      s.$,
      { text: env('proj-operator-dispatch', 'rotate') },
      s.next,
    );
    expect(submits(s)).toHaveLength(1);
    expect(ran(s)).toEqual([]);
  });

  it('replays 2026-11-26: a queued rotate and an unanswered AskUserQuestion past the grace never clear (AISDLC-1448)', async () => {
    vi.useFakeTimers();
    const s = planner();
    const f = cliFake(s, { asking: true });
    await s.start();
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('session.receive')(
      s.$,
      { text: env('proj-operator-dispatch', 'rotate') },
      s.next,
    );
    for (let i = 0; i < 8; i++) {
      vi.setSystemTime(Date.now() + 10 * 60 * 1000);
      await s.handlers.get('session.measure')(s.$, { tokens: 151_000 }, s.next);
    }
    expect(submits(s)).toEqual([]);
    expect(ran(s)).toEqual([]);
    // the operator answers; the turn ends; the handoff prompt goes in right after
    f.asking = false;
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
    expect(submits(s).map((c: any[]) => c[0].text)).toEqual([HANDOFF_PROMPT]);
    expect(ran(s)).toEqual([]);
  });

  it('ignores a measure under the threshold', async () => {
    const s = planner();
    await s.start();
    await s.handlers.get('session.measure')(s.$, { tokens: 1000 }, s.next);
    expect(ran(s)).toEqual([]);
    expect(submits(s)).toEqual([]);
  });

  it('falls back to compact, then ends the session, through the shared rotation', async () => {
    const s = setup({ role: 'planner', name: 'proj-planner', drop: ['clear'] });
    cliFake(s);
    await s.start();
    await s.handlers.get('session.measure')(s.$, { tokens: 200_000 }, s.next);
    await turn(s);
    expect(compacts(s)).toHaveLength(1);
    expect(compacts(s)[0][0].instructions).toContain('planner');
    const t = setup({ role: 'planner', drop: ['clear', 'compact'] });
    cliFake(t);
    await t.start();
    await t.handlers.get('session.measure')(t.$, { tokens: 200_000 }, t.next);
    await turn(t);
    expect(ran(t)).toEqual(['clear', 'exit']);
  });

  it('passes rulings and escalations through unchanged and consumes status noise from dispatch', async () => {
    const s = planner();
    await s.start();
    const recv = (from: string, text: string) =>
      s.handlers.get('session.receive')(s.$, { text: env(from, text) }, s.next);
    const ruling = env(
      'proj-operator-dispatch',
      'escalation: .ai-sdlc/dispatch/escalations/DEC-1.md',
    );
    const out = await s.handlers.get('session.receive')(s.$, { text: ruling }, s.next);
    expect(out).toEqual({ text: ruling });
    const r2 = await recv('proj-operator-dispatch', 'ruling needed: DEC-0300');
    expect(r2.text).toContain('ruling needed: DEC-0300');
    expect(await recv('proj-operator-dispatch', 'status: tick 4 idle')).toEqual({
      consumed: 'hierarchy:status',
    });
    expect(await recv('proj-operator-dispatch', 'ack')).toEqual({ consumed: 'hierarchy:status' });
    // status text from anyone else is not noise
    expect((await recv('someone-else', 'status: urgent')).text).toContain('status: urgent');
  });

  it('a receive failure never swallows the message', async () => {
    const s = planner();
    await s.start();
    s.$.store.get = async () => {
      throw new Error('boom');
    };
    const out = await s.handlers.get('session.receive')(s.$, { text: 'plain' }, s.next);
    expect(out).toEqual({ text: 'plain' });
  });
});

describe('version guard (AISDLC-1062)', () => {
  const present = {
    'prompt.submit': true,
    'command.run': true,
    'session.compact': true,
    'session.measure': true,
    'session.send': true,
    'process.run': true,
  };
  const obj = (VERSION: string) => ({
    version: { VERSION, BUILD_TIME: '2026-10-01T00:00:00Z', GIT_SHA: 'abc' },
  });
  it('accepts the string form and the 2.1.309 object form', () => {
    expect(guard('2.1.309', present)).toBeNull();
    expect(guard(obj('2.1.309'), present)).toBeNull();
    expect(guard({ version: '2.1.309' }, present)).toBeNull();
    expect(guard({ VERSION: '2.1.309' }, present)).toBeNull();
  });
  it('refuses a version below the floor without printing [object Object]', () => {
    const line = guard(obj('2.1.300'), present)!;
    expect(line).toContain('2.1.300');
    expect(line).not.toContain('[object Object]');
  });
  it('refuses null and an object without a version, naming keys', () => {
    expect(guard(null, present)).toContain('unknown');
    const line = guard({ foo: 1, bar: 2 }, present)!;
    expect(line).toContain('{foo,bar}');
    expect(line).not.toContain('[object Object]');
  });
  it('does not match the build date', () => {
    expect(atLeast({ version: { BUILD_TIME: '2026.10.23' } }, '2.1.307')).toBe(false);
  });
  it('names a missing primitive with the extracted version', () => {
    const line = guard(obj('2.1.309'), { ...present, 'session.send': false })!;
    expect(line).toContain('session.send');
    expect(line).toContain('2.1.309');
  });
});

describe('hierarchy module: configured rotation thresholds (AISDLC-1163)', () => {
  const writeConfig = (body: string): string => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'thr-'));
    writeFileSync(path.join(dir, 'config.json'), body);
    return dir;
  };
  // process.run executes the real node one-liner, so the module and the file are exercised together.
  const withBoard = (s: ReturnType<typeof setup>) => {
    // the dispatch role also probes the timer and the pane
    s.$.clock = {
      every: vi.fn(async (ms: any, fn: any) => {
        if (typeof fn !== 'function') throw new TypeError('$.clock.every takes a function');
      }),
    };
    s.$.ui = { open: vi.fn(async () => undefined) };
    s.$.process.run.mockImplementation(async (a: any) => {
      if (!Array.isArray(a) || a.length === 0) throw new Error('argv required');
      if (a[0] !== 'node' || !String(a[2]).includes('contextThresholds'))
        return { exitCode: 0, stdout: '' };
      try {
        return { exitCode: 0, stdout: execFileSync(a[0], a.slice(1), { encoding: 'utf-8' }) };
      } catch {
        return { exitCode: 1, stdout: '' };
      }
    });
  };
  const cases: Array<[string, string, number, number]> = [
    ['planner', 'proj-planner', 150_000, 61_000],
    ['executor', 'ex-1', 120_000, 61_000],
    ['operator-dispatch', 'dispatch', 120_000, 61_000],
  ];
  for (const [role, name, fallback, configured] of cases) {
    const boot = async (body: string | null) => {
      const dir = body === null ? mkdtempSync(path.join(os.tmpdir(), 'thr-')) : writeConfig(body);
      const s = setup({ role, name });
      withBoard(s);
      // the registration options carry the board dir
      const h = registerStrict({ boardDir: dir });
      const start = () => h.get('session.start')(s.$, { reason: 'startup' }, s.next);
      await start();
      return { s, h };
    };
    // AISDLC-1448: a planner or executor rotation starts with the handoff prompt, the dispatch one with a clear
    const rotated = (x: { s: ReturnType<typeof setup> }) =>
      x.s.$.command.run.mock.calls.some((c: any[]) => c[0]?.command === 'clear') ||
      x.s.$.prompt.submit.mock.calls.some((c: any[]) => typeof c[0]?.text === 'string');
    const measure = async (x: any, tokens: number) =>
      x.h.get('session.measure')(x.s.$, { tokens }, x.s.next);

    it(`${role}: a configured threshold rotates there, not at the constant`, async () => {
      const x = await boot(JSON.stringify({ contextThresholds: { [role]: configured } }));
      expect(logOf(x.s.kv).some((l) => l.includes(`role=${role} tokens=${configured}`))).toBe(true);
      await measure(x, configured - 1);
      expect(rotated(x)).toBe(false);
      await measure(x, configured);
      expect(rotated(x)).toBe(true);
    });
    for (const [label, body] of [
      ['absent', null],
      ['malformed', '{nope'],
      ['invalid value', JSON.stringify({ contextThresholds: { [role]: -5 } })],
    ] as Array<[string, string | null]>) {
      it(`${role}: ${label} config falls back to ${fallback}`, async () => {
        const x = await boot(body);
        expect(logOf(x.s.kv).some((l) => l.includes(`role=${role} tokens=${fallback}`))).toBe(true);
        await measure(x, fallback - 1);
        expect(rotated(x)).toBe(false);
        await measure(x, fallback);
        expect(rotated(x)).toBe(true);
      });
    }
  }

  it('the module and cli-hierarchy status resolve the same thresholds for one config file', async () => {
    const dir = writeConfig(
      JSON.stringify({
        contextThresholds: { planner: 70_000, executor: 'x', 'operator-dispatch': 90_000 },
      }),
    );
    const expected = resolveThresholds(dir);
    for (const [role, name] of [
      ['planner', 'proj-planner'],
      ['executor', 'ex-1'],
      ['operator-dispatch', 'dispatch'],
    ] as const) {
      const s = setup({ role, name });
      withBoard(s);
      const h = registerStrict({ boardDir: dir });
      await h.get('session.start')(s.$, { reason: 'startup' }, s.next);
      expect(logOf(s.kv).some((l) => l.includes(`role=${role} tokens=${expected[role]}`))).toBe(
        true,
      );
    }
  });
});

describe('received log script (AISDLC-1392)', () => {
  it('stores the sender name with its address and replaces an earlier address of the same name', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'recv-'));
    const run = async (a: { command: string; args: string[] }) =>
      void execFileSync(a.command, a.args);
    const msg = (addr: string, name: string) =>
      `<cross-session-message from="${addr}" from-name="${name}" id="1">x</cross-session-message>`;
    await recordReceivedSender(run, dir, 'me', msg('uds:/tmp/cc-socks/1.sock', 'peer'));
    await recordReceivedSender(run, dir, 'me', msg('uds:/tmp/cc-socks/2.sock', 'other'));
    await recordReceivedSender(run, dir, 'me', msg('uds:/tmp/cc-socks/3.sock', 'peer'));
    await recordReceivedSender(run, dir, 'me', env('uds:/tmp/cc-socks/4.sock', 'x'));
    expect(JSON.parse(readFileSync(path.join(dir, 'handoff', 'received-me.json'), 'utf8'))).toEqual(
      [
        { address: 'uds:/tmp/cc-socks/2.sock', name: 'other' },
        { address: 'uds:/tmp/cc-socks/3.sock', name: 'peer' },
        { address: 'uds:/tmp/cc-socks/4.sock' },
      ],
    );
  });
});

describe('rotation log, receipts and unsent control words (AISDLC-1464)', () => {
  const boardWrites = (s: ReturnType<typeof setup>, suffix: string): any[] =>
    s.$.process.run.mock.calls
      .map((c: any[]) => c[0])
      .filter((a: any) => Array.isArray(a) && a[1] === '-e' && String(a[3]).endsWith(suffix))
      .map((a: any) => JSON.parse(String(a[4])));

  // AISDLC-1466: the handoff turn ends, the module writes the handoff as code, then clears.
  const rotateAndEnd = async (s: ReturnType<typeof setup>, tokens = 130_000) => {
    await s.start();
    await s.handlers.get('session.measure')(s.$, { tokens }, s.next);
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
  };

  it('appends one rotation log line per attempt: clear, compact fallback, exit fallback', async () => {
    const s = setup({ board: '/b', name: 'exec-1' });
    cliFake(s);
    await rotateAndEnd(s);
    expect(boardWrites(s, '/b/log/rotations.jsonl')).toEqual([
      expect.objectContaining({
        role: 'executor',
        session: 'exec-1',
        tokens: 130_000,
        handoffOk: true,
        clearOk: true,
        fallback: 'none',
        reason:
          'the handoff turn ended; handoff written to /proj/.ai-sdlc/dispatch/handoff/x.md; cleared',
      }),
    ]);
    const c = setup({ board: '/b', drop: ['clear'] });
    cliFake(c);
    await rotateAndEnd(c);
    expect(boardWrites(c, '/b/log/rotations.jsonl')).toEqual([
      expect.objectContaining({ handoffOk: true, clearOk: false, fallback: 'compact' }),
    ]);
    const x = setup({ board: '/b', drop: ['clear', 'compact'] });
    cliFake(x);
    await rotateAndEnd(x);
    expect(boardWrites(x, '/b/log/rotations.jsonl')).toEqual([
      expect.objectContaining({ clearOk: false, fallback: 'exit' }),
    ]);
  });

  it('a model that ignores the handoff prompt still logs handoffOk and clearOk, planner and executor (AISDLC-1466 AC-1)', async () => {
    for (const role of ['planner', 'executor']) {
      const s = setup({ role, name: `ent-${role}`, board: '/b' });
      cliFake(s);
      await rotateAndEnd(s, 250_000);
      expect(ran(s)).toEqual(['clear']);
      expect(boardWrites(s, '/b/log/rotations.jsonl')).toEqual([
        expect.objectContaining({ role, handoffOk: true, clearOk: true, tokens: 250_000 }),
      ]);
    }
  });

  it('a failed write is retried once; a retry that succeeds clears', async () => {
    const s = setup({ board: '/b' });
    const f = cliFake(s, { writeFails: 1 });
    await rotateAndEnd(s);
    expect(handoffCalls(f, 'write')).toHaveLength(2);
    expect(ran(s)).toEqual(['clear']);
    expect(boardWrites(s, '/b/log/rotations.jsonl')).toEqual([
      expect.objectContaining({
        handoffOk: false,
        clearOk: false,
        reason: 'retrying: handoff write exited 1: board unreadable',
      }),
      expect.objectContaining({ handoffOk: true, clearOk: true }),
    ]);
  });

  it('two failed writes never clear: the session compacts at 1.5x the threshold, and exits if refused (AISDLC-1466 AC-3)', async () => {
    const s = setup({ board: '/b' });
    const f = cliFake(s, { writeFails: 2 });
    await rotateAndEnd(s);
    expect(handoffCalls(f, 'write')).toHaveLength(2);
    expect(ran(s)).toEqual([]);
    await s.handlers.get('session.measure')(s.$, { tokens: 179_999 }, s.next);
    expect(compacts(s)).toEqual([]);
    await s.handlers.get('session.measure')(s.$, { tokens: 180_000 }, s.next);
    expect(compacts(s)).toHaveLength(1);
    expect(ran(s)).toEqual([]);
    const lines = boardWrites(s, '/b/log/rotations.jsonl');
    expect(lines.map((l: any) => [l.handoffOk, l.clearOk, l.fallback])).toEqual([
      [false, false, 'none'],
      [false, false, 'none'],
      [false, false, 'compact'],
    ]);
    expect(lines.map((l: any) => l.reason)).toEqual([
      'retrying: handoff write exited 1: board unreadable',
      'handoff write failed twice (handoff write exited 1: board unreadable); not clearing, compacting at 1.5x the threshold',
      'context 180000 reached the 1.5x ceiling with no handoff written; compacted',
    ]);
    // a refused compaction at the ceiling ends the session; a context already past it acts at once
    const x = setup({ board: '/b', drop: ['compact'] });
    cliFake(x, { writeFails: 2 });
    await rotateAndEnd(x, 200_000);
    expect(ran(x)).toEqual(['exit']);
    expect(boardWrites(x, '/b/log/rotations.jsonl').at(-1)).toMatchObject({
      fallback: 'exit',
      reason:
        'context 200000 reached the 1.5x ceiling with no handoff written; compaction refused, ending the session for cli-hierarchy up',
    });
  });

  it('logs the planner rotation with its last measured tokens', async () => {
    const s = setup({ role: 'planner', name: 'proj-planner', board: '/b' });
    cliFake(s);
    await rotateAndEnd(s, PLANNER_ROTATE_AT_TOKENS);
    expect(boardWrites(s, '/b/log/rotations.jsonl')).toEqual([
      expect.objectContaining({
        role: 'planner',
        session: 'proj-planner',
        tokens: PLANNER_ROTATE_AT_TOKENS,
        clearOk: true,
      }),
    ]);
  });

  it('a relative board option resolves nothing: no handoff write, no clear, no log line', async () => {
    const s = setup({ board: 'relative/board' });
    cliFake(s);
    await rotateAndEnd(s);
    expect(ran(s)).not.toContain('clear');
    expect(boardWrites(s, 'rotations.jsonl')).toEqual([]);
  });

  it('planner and executor consume a rotate from dispatch and write a consumed receipt', async () => {
    for (const role of ['planner', 'executor']) {
      const s = setup({ role, name: `proj-${role}`, board: '/b' });
      await s.start();
      s.next.mockClear();
      const out = await s.handlers.get('session.receive')(
        s.$,
        { text: env('proj-operator-dispatch', 'rotate') },
        s.next,
      );
      expect(out).toEqual({ consumed: 'hierarchy:rotate' });
      expect(s.next).not.toHaveBeenCalled();
      expect(boardWrites(s, `/b/handoff/receipt-proj-${role}.json`)).toEqual([
        expect.objectContaining({
          session: `proj-${role}`,
          from: 'proj-operator-dispatch',
          text: 'rotate',
          outcome: 'consumed',
          consumed: 'hierarchy:rotate',
        }),
      ]);
    }
  });

  it('the planner records a receipt for a watchdog report message id when its prompt is submitted (AISDLC-1525)', async () => {
    const s = setup({ role: 'planner', name: 'proj-planner', board: '/b' });
    await s.start();
    const text = env(
      'proj-operator-dispatch',
      '[watchdog-report 1765000000000-ab12cd] row pr-to-merge: item pr-1, 7200s old',
    );
    await s.handlers.get('session.receive')(s.$, { text }, s.next);
    expect(boardWrites(s, '/b/handoff/watchdog-receipts/1765000000000-ab12cd.json')).toEqual([
      expect.objectContaining({ id: '1765000000000-ab12cd', session: 'proj-planner' }),
    ]);
    // a message without the token, and one the module consumed, record none
    const run = vi.fn(async () => ({ exitCode: 0, stdout: '' }));
    await writeWatchdogReceipt(run, { boardDir: '/b' }, 'p', env('x', 'hello'), undefined);
    await writeWatchdogReceipt(run, { boardDir: '/b' }, 'p', text, {
      consumed: 'hierarchy:status',
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('a dispatch message forwarded to the model gets a forwarded receipt; peer or unsent text gets none', async () => {
    const s = setup({ role: 'planner', name: 'proj-planner', board: '/b' });
    await s.start();
    await s.handlers.get('session.receive')(
      s.$,
      { text: env('proj-operator-dispatch', 'executor-1 is idle') },
      s.next,
    );
    expect(boardWrites(s, '/b/handoff/receipt-proj-planner.json')).toEqual([
      expect.objectContaining({ from: 'proj-operator-dispatch', outcome: 'forwarded' }),
    ]);
    // a peer's message never overwrites the receipt of the dispatch send
    await s.handlers.get('session.receive')(s.$, { text: env('proj-executor-1', 'hello') }, s.next);
    await s.handlers.get('session.receive')(s.$, { text: 'plain text' }, s.next);
    expect(boardWrites(s, '/b/handoff/receipt-proj-planner.json')).toHaveLength(1);
  });

  it('writes no receipt for a session name that is not a safe file name', async () => {
    const run = vi.fn(async () => ({ exitCode: 0, stdout: '' }));
    await writeReceipt(run, { boardDir: '/b' }, '../x', env('proj-operator-dispatch', 'rotate'), {
      consumed: 'hierarchy:rotate',
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('a bare rotate with no dispatch sender never reaches the model as operator input', async () => {
    for (const role of ['planner', 'executor']) {
      const s = setup({ role, name: `proj-${role}` });
      await s.start();
      s.next.mockClear();
      const out = await s.handlers.get('session.receive')(s.$, { text: 'rotate' }, s.next);
      expect(out).toEqual({ consumed: 'hierarchy:unsent-control' });
      expect(s.next).not.toHaveBeenCalled();
      expect(ran(s)).not.toContain('clear');
      expect(logOf(s.kv).some((l) => l.includes('no dispatch sender was dropped'))).toBe(true);
      // ordinary operator-looking text still reaches the model
      await s.handlers.get('session.receive')(s.$, { text: 'rotate the data keys' }, s.next);
      expect(s.next).toHaveBeenCalledTimes(1);
    }
  });

  it('the board-file scripts write and append the named file', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'rotlog-'));
    const log = path.join(dir, 'log', 'rotations.jsonl');
    execFileSync('node', ['-e', APPEND_SCRIPT, log, '{"a":1}']);
    execFileSync('node', ['-e', APPEND_SCRIPT, log, '{"a":2}']);
    expect(readFileSync(log, 'utf8')).toBe('{"a":1}\n{"a":2}\n');
    const receipt = path.join(dir, 'handoff', 'receipt-x.json');
    execFileSync('node', ['-e', WRITE_SCRIPT, receipt, '{"b":1}']);
    execFileSync('node', ['-e', WRITE_SCRIPT, receipt, '{"b":2}']);
    expect(readFileSync(receipt, 'utf8')).toBe('{"b":2}');
  });
});

describe('hierarchy module: a full plugin store (AISDLC-1704)', () => {
  const rotations = (f: CliFake): any[] =>
    f.calls
      .filter((a) => a[1] === '-e' && String(a[3]).endsWith('/log/rotations.jsonl'))
      .map((a) => JSON.parse(String(a[4])));
  const full = (s: ReturnType<typeof setup>) => {
    s.$.store.set = async () => {
      throw new Error('the store would be 4195191 characters, over the 4194304 limit');
    };
  };
  const turn = async (s: ReturnType<typeof setup>) => {
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    await s.handlers.get('turn.complete')(s.$, {}, s.next);
  };
  const measure = (s: ReturnType<typeof setup>, tokens: number) =>
    s.handlers.get('session.measure')(s.$, { tokens }, s.next);

  it('log keeps the newest lines per key and trims an older longer list on the first append', async () => {
    const s = setup();
    const old = Array.from({ length: 5000 }, (_, i) => `line ${i}`);
    s.kv.set(K('log'), old);
    await s.start();
    const lines = logOf(s.kv);
    expect(lines).toHaveLength(LOG_MAX_LINES);
    expect(lines).not.toContain('line 0');
    expect(lines).toContain('line 4999');
    expect(lines.at(-1)).toContain('registered role=executor');
  });

  it('removes the unscoped log key at session start and no other key', async () => {
    const s = setup();
    s.kv.set('hierarchy/log', ['old']);
    s.kv.set('hierarchy/other/log', ['kept']);
    const removed = vi.spyOn(s.$.store, 'delete');
    await s.start();
    expect(removed.mock.calls).toEqual([['hierarchy/log']]);
    expect(s.kv.has('hierarchy/log')).toBe(false);
    expect(s.kv.get('hierarchy/other/log')).toEqual(['kept']);
  });

  it('an executor rotation still clears once, resumes, and records the refused write', async () => {
    const s = setup();
    const f = cliFake(s);
    full(s);
    await s.start();
    await measure(s, 130_000);
    await turn(s);
    await measure(s, 10);
    expect(submits(s)).toHaveLength(1);
    expect(ran(s)).toEqual(['clear', RESUME_COMMAND]);
    expect(rotations(f)).toEqual([
      expect.objectContaining({
        role: 'executor',
        clearOk: true,
        reason: expect.stringContaining('plugin store write refused: the store would be'),
      }),
    ]);
  });

  it('a planner rotation still clears once and resumes with the last reply', async () => {
    const s = setup({ role: 'planner', name: 'proj-planner' });
    const f = cliFake(s, { reply: 'ruling recorded' });
    full(s);
    await s.start();
    await turn(s);
    await measure(s, PLANNER_ROTATE_AT_TOKENS);
    await turn(s);
    await s.handlers.get('turn.start')(s.$, {}, s.next);
    expect(submits(s)).toHaveLength(1);
    expect(ran(s)).toEqual(['clear', PLANNER_RESUME_COMMAND]);
    expect(s.$.command.run).toHaveBeenLastCalledWith({
      command: PLANNER_RESUME_COMMAND,
      args: 'last-reply: ruling recorded',
    });
    expect(rotations(f)).toEqual([
      expect.objectContaining({
        role: 'planner',
        clearOk: true,
        reason: expect.stringContaining('plugin store write refused'),
      }),
    ]);
  });

  it('a compact fallback on a full store is recorded too', async () => {
    const s = setup({ drop: ['clear'] });
    const f = cliFake(s);
    full(s);
    await s.start();
    await measure(s, 130_000);
    await turn(s);
    expect(compacts(s)).toHaveLength(1);
    expect(rotations(f)).toEqual([
      expect.objectContaining({
        fallback: 'compact',
        reason: expect.stringContaining('plugin store write refused'),
      }),
    ]);
  });

  describe('a clear step that throws', () => {
    const failing = () => {
      const submit = vi.fn(async (_a: { text: string }) => ({}));
      const runCommand = vi.fn(async (_a: { command: string }) => ({}));
      const lines: any[] = [];
      const ports = {
        storeGet: async () => undefined,
        storeSet: async () => undefined,
        compact: async () => ({}),
        submit,
        runCommand,
        runProcess: async (a: { command: string; args: string[] }) => {
          if (a.args[0] === '-e' && String(a.args[2]).endsWith('/log/rotations.jsonl'))
            lines.push(JSON.parse(String(a.args[3])));
          if (a.args[1] === 'handoff' && a.args[2] === 'write')
            return { exitCode: 0, stdout: JSON.stringify({ file: '/b/handoff/x.md' }) };
          return { exitCode: a.args[2] === 'asking' ? 1 : 0, stdout: '' };
        },
      };
      // The record cannot be built, so the clear step throws.
      const plan = {
        ...PLANNER_PLAN,
        pinHandoffPath: false,
        get resume(): string {
          throw new Error('boom');
        },
      };
      const state: any = {
        pendingRotate: false,
        lastReply: '',
        boardDir: '/b',
        cliBin: '/bin/cli-hierarchy.mjs',
      };
      return { ports, plan, state, submit, runCommand, lines };
    };

    it('submits no second handoff prompt and records one line with the reason', async () => {
      const t = failing();
      await beginRotation(t.ports, t.state, t.plan);
      await rotationTurnEnd(t.ports, t.state, t.plan).catch(() => undefined);
      for (const tokens of [200_000, 210_000]) {
        if (!(await rotationOnMeasure(t.ports, t.state, t.plan, tokens)))
          await beginRotation(t.ports, t.state, t.plan);
      }
      await beginRotation(t.ports, t.state, t.plan);
      expect(t.submit).toHaveBeenCalledTimes(1);
      expect(t.runCommand).not.toHaveBeenCalled();
      expect(t.state.resumePending).toBe(false);
      expect(t.lines).toHaveLength(1);
      expect(t.lines[0]).toMatchObject({
        clearOk: false,
        reason: expect.stringContaining('the clear step failed: boom'),
      });
    });

    it('a measure under the threshold (a new context) allows the next rotation', async () => {
      const t = failing();
      await beginRotation(t.ports, t.state, t.plan);
      await rotationTurnEnd(t.ports, t.state, t.plan);
      await rotationOnMeasure(t.ports, t.state, t.plan, 0);
      expect(t.state.clearFailed).toBe(true);
      await rotationOnMeasure(t.ports, t.state, t.plan, 1_000);
      await beginRotation(t.ports, t.state, t.plan);
      expect(t.submit).toHaveBeenCalledTimes(2);
    });
  });

  it.each(['executor', 'planner'])(
    'a new rotate request unblocks a %s after a failed clear step',
    async (role) => {
      const s = setup({ role, name: `proj-${role}` });
      cliFake(s);
      await s.start();
      const plan = role === 'planner' ? PLANNER_PLAN : EXECUTOR_PLAN;
      const command = plan.resume;
      let throws = true;
      Object.defineProperty(plan, 'resume', {
        configurable: true,
        enumerable: true,
        get: () => {
          if (!throws) return command;
          throws = false;
          throw new Error('boom');
        },
      });
      try {
        await measure(s, 200_000);
        await turn(s);
        await measure(s, 210_000);
        expect(submits(s)).toHaveLength(1);
        await s.handlers.get('session.receive')(
          s.$,
          { text: env('proj-operator-dispatch', 'rotate') },
          s.next,
        );
        expect(submits(s)).toHaveLength(2);
      } finally {
        Object.defineProperty(plan, 'resume', {
          configurable: true,
          enumerable: true,
          writable: true,
          value: command,
        });
      }
    },
  );
});
