import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONTRACT_VERSION,
  writeCallNames,
  type ControlClient,
  type WriteCallName,
} from '@ai-sdlc/control-contract';
import { open } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs, snapshot, type Fixture } from './__test-helpers/fixture.js';
import { startControlService, type ControlService } from './server.js';
import { defaultSeam, operatorIdentity, type WriteSeam } from './writes.js';
import { editorCommand, spawnDetached, terminalCommand, tmuxSocket } from './launch.js';

const OPERATOR = 'operator:dom';
const PASSING_LEDGER = {
  schemaVersion: 1,
  ref: 'test-decision',
  draftSha256: 'a'.repeat(64),
  researchedBy: 'test-research-agent',
  researchedAt: '2026-11-27T10:00:00Z',
  entries: [
    {
      id: 'f1',
      kind: 'fact',
      claim: 'the fixture command ran',
      status: 'checked',
      source: { command: 'true', output: 'ok', ranAt: '2026-11-27T10:00:00Z' },
    },
  ],
};

function storeLedger(root: string, id: string, ledger: unknown = PASSING_LEDGER): void {
  const dir = path.join(root, '.ai-sdlc', 'decisions', 'evidence');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(ledger));
}

/** The answered events of a root, timestamps removed so two roots compare equal. */
function answeredEvents(root: string): string[] {
  const dir = path.join(root, '.ai-sdlc', '_decisions', 'events');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.includes('__operator-answered__'))
    .map((f) =>
      readFileSync(path.join(dir, f), 'utf8').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<ts>'),
    );
}

const savedEnv = process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST;
beforeAll(() => {
  process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST = '1';
});
afterAll(() => {
  if (savedEnv === undefined) delete process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST;
  else process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST = savedEnv;
  removeTmpDirs();
});

interface Started {
  fx: Fixture;
  service: ControlService;
  client: ControlClient;
  close(): Promise<void>;
}
const toClose: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (toClose.length) await toClose.pop()!();
});

async function start(
  over: Parameters<typeof startControlService>[0] | object = {},
): Promise<Started> {
  const fx = createFixture();
  const service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    operator: OPERATOR,
    ...over,
  });
  const o = await open(service);
  await o.client.connect();
  const close = async () => {
    o.ws.close();
    await service.close();
  };
  toClose.push(close);
  return { fx, service, client: o.client, close };
}

/** A seam whose hierarchy functions only record their arguments. */
function stubSeam(): { seam: WriteSeam; calls: Array<[string, unknown[]]> } {
  const calls: Array<[string, unknown[]]> = [];
  const rec =
    <T>(name: string, result: T) =>
    (...args: unknown[]): T => {
      calls.push([name, args]);
      return result;
    };
  const seam: WriteSeam = {
    ...defaultSeam,
    writeDeps: ((target: { projectRoot: string }) => ({
      boardDir: path.join(target.projectRoot, '.ai-sdlc', 'dispatch'),
      cwd: target.projectRoot,
    })) as unknown as WriteSeam['writeDeps'],
    up: rec('up', Promise.resolve({ started: [], existing: [], warnings: ['w'] })) as never,
    down: rec('down', Promise.resolve({ stopped: [], refused: [] })) as never,
    restart: rec(
      'restart',
      Promise.resolve({ restarted: [], deferred: [], failed: [], skipped: [] }),
    ) as never,
    hold: rec('hold', { ok: true, held: { reason: 'r', by: OPERATOR } }) as never,
    resume: rec('resume', { ok: true, resumed: true }) as never,
  };
  return { seam, calls };
}

describe('the write calls are exactly the closed set (AC6)', () => {
  it('lists the calls of AISDLC-1565 and 1568 plus the terminal calls and the contract is 1.22.0', () => {
    expect([...writeCallNames].sort()).toEqual(
      [
        'decisions.answer',
        'decisions.requestResearch',
        'decisions.requestProposal',
        'decisions.acceptProposal',
        'decisions.discardProposal',
        'hierarchy.down',
        'hierarchy.hold',
        'hierarchy.openTerminal',
        'hierarchy.restart',
        'hierarchy.resume',
        'hierarchy.setLoadout',
        'hierarchy.up',
        'projects.add',
        'terminal.close',
        'terminal.input',
        'terminal.open',
        'terminal.resize',
        'transcripts.set',
        'worktrees.openInEditor',
      ].sort(),
    );
    expect(CONTRACT_VERSION).toBe('1.22.0');
  });

  it('serves a handler for each of them and none for anything a client may invent', async () => {
    const { client } = await start();
    for (const bad of ['pr.merge', 'settings.edit', 'backlog.create', 'hierarchy.send']) {
      await expect(client.call(bad as never, {} as never)).rejects.toMatchObject({
        code: 'unknown-call',
      });
    }
    const names: WriteCallName[] = [...writeCallNames];
    expect(names).toHaveLength(19);
  });
});

describe('meta reports the operator the writes are recorded for', () => {
  it('names the operator', async () => {
    const { client } = await start();
    expect(await client.call('meta', {})).toMatchObject({ operator: OPERATOR });
  });

  it('derives the operator from the environment or the account', () => {
    expect(operatorIdentity({ AI_SDLC_OPERATOR: 'operator:ann' }, () => 'x')).toBe('operator:ann');
    expect(operatorIdentity({ AI_SDLC_OPERATOR: 'ann' }, () => 'x')).toBe('operator:ann');
    expect(operatorIdentity({}, () => 'bob')).toBe('operator:bob');
    expect(
      operatorIdentity({}, () => {
        throw new Error('no user');
      }),
    ).toBe('operator');
  });
});

describe('decisions.answer (AC3)', () => {
  const input = { decisionId: 'DEC-0001', optionId: 'a', rationale: 'because', by: OPERATOR };

  it('appends the same event as the seam function the CLI calls, for the same input', async () => {
    const { fx, client } = await start();
    const other = createFixture();
    storeLedger(fx.root, 'DEC-0001');
    storeLedger(other.root, 'DEC-0001');
    const via = await client.call('decisions.answer', input);
    expect(via).toMatchObject({ ok: true, decisionId: 'DEC-0001', chosenOptionId: 'a' });
    const direct = defaultSeam.answerDecision({
      projectRoot: other.root,
      decisionId: input.decisionId,
      optionId: input.optionId,
      by: input.by,
      rationale: input.rationale,
    });
    expect(direct.ok).toBe(true);
    const events = answeredEvents(fx.root);
    expect(events).toHaveLength(1);
    expect(answeredEvents(other.root)).toEqual(events);
    expect(events[0]).toContain('because');
    expect(events[0]).toContain(OPERATOR);
  });

  it('is refused with the same reasons as the CLI: no rationale, no passing ledger, no such record', async () => {
    const { fx, client } = await start();
    const refusal = async (over: object) => {
      const r = await client.call('decisions.answer', { ...input, ...over } as never);
      if (r.ok) throw new Error('expected a refusal');
      return r.reason;
    };
    // No passing ledger stored yet.
    expect(await refusal({})).toMatch(/refused, no passing evidence ledger/);
    storeLedger(fx.root, 'DEC-0001', { ...PASSING_LEDGER, entries: [] });
    expect(await refusal({})).toMatch(/no passing evidence ledger/);
    storeLedger(fx.root, 'DEC-0001');
    expect(await refusal({ decisionId: 'DEC-0999' })).toBe('decision not found: DEC-0999');
    expect(await refusal({ optionId: 'zzz' })).toMatch(/is not declared on DEC-0001/);
    expect(await refusal({ rationale: '   ' })).toBe(
      '--rationale is required: say why this option was chosen',
    );
    expect(await refusal({ decisionId: 'nope' })).toMatch(/invalid decision id/);
    expect(answeredEvents(fx.root)).toHaveLength(0);
  });

  it('refuses a by that is not the operator the service records, and writes nothing', async () => {
    const { fx, client } = await start();
    storeLedger(fx.root, 'DEC-0001');
    const r = await client.call('decisions.answer', { ...input, by: 'operator:someone-else' });
    expect(r).toMatchObject({ ok: false });
    expect(answeredEvents(fx.root)).toHaveLength(0);
  });

  it('refuses an empty rationale before it reaches the seam', async () => {
    const { client } = await start();
    await expect(
      client.call('decisions.answer', { ...input, rationale: '' }),
    ).rejects.toMatchObject({ code: 'invalid-params' });
  });

  it('turns an exception of the seam into a refusal the app shows', async () => {
    const { seam } = stubSeam();
    seam.answerDecision = (() => {
      throw new Error('disk full');
    }) as never;
    const { client } = await start({ seam });
    expect(await client.call('decisions.answer', input)).toEqual({
      ok: false,
      reason: 'disk full',
    });
  });

  it('passes an unblocked flag through when the answer released a parked task', async () => {
    const { seam } = stubSeam();
    seam.answerDecision = (() => ({
      ok: true,
      decisionId: 'DEC-0001',
      chosenOptionId: 'a',
      event: { type: 'x' },
      path: '/p',
      filed: false,
      unblocked: true,
    })) as never;
    const { client } = await start({ seam });
    expect(await client.call('decisions.answer', input)).toMatchObject({
      ok: true,
      unblocked: true,
    });
  });
});

describe('up, down, restart, hold and resume call the seam functions (AC4)', () => {
  it('up passes the executor count', async () => {
    const { seam, calls } = stubSeam();
    const { client, fx } = await start({ seam });
    expect(await client.call('hierarchy.up', { executors: 2 })).toMatchObject({
      ok: true,
      warnings: ['w'],
    });
    await client.call('hierarchy.up', {});
    expect(calls.map(([n, a]) => [n, (a[1] as { executors: number }).executors])).toEqual([
      ['up', 2],
      ['up', 0],
    ]);
    expect((calls[0]![1][0] as { cwd: string }).cwd).toBe(fx.root);
  });

  it('refuses more executors than the bound before the seam', async () => {
    const { client } = await start();
    await expect(client.call('hierarchy.up', { executors: 99 })).rejects.toMatchObject({
      code: 'invalid-params',
    });
  });

  it('down stops one session or all', async () => {
    const { seam, calls } = stubSeam();
    const { client } = await start({ seam });
    await client.call('hierarchy.down', {});
    await client.call('hierarchy.down', { session: 'ai-sdlc-executor-aisdlc-1' });
    expect(calls.map(([n, a]) => [n, a[1]])).toEqual([
      ['down', {}],
      ['down', { role: 'ai-sdlc-executor-aisdlc-1' }],
    ]);
  });

  it('restart takes a session or all, and refuses neither', async () => {
    const { seam, calls } = stubSeam();
    const { client } = await start({ seam });
    await client.call('hierarchy.restart', { all: true });
    await client.call('hierarchy.restart', { session: 'executor-beta' });
    expect(await client.call('hierarchy.restart', {})).toEqual({
      ok: false,
      reason: 'name a session, or ask for all',
    });
    expect(calls.map(([n, a]) => [n, a[1]])).toEqual([
      ['restart', { all: true }],
      ['restart', { session: 'executor-beta' }],
    ]);
  });

  it('hold passes the reason and the operator, resume the operator', async () => {
    const { seam, calls } = stubSeam();
    const { client, fx } = await start({ seam });
    await client.call('hierarchy.hold', { reason: 'release freeze' });
    await client.call('hierarchy.resume', {});
    const board = path.join(fx.root, '.ai-sdlc', 'dispatch');
    expect(calls.map(([n, a]) => [n, (a[0] as { boardDir: string }).boardDir, a[1]])).toEqual([
      ['hold', board, { reason: 'release freeze', by: OPERATOR }],
      ['resume', board, { by: OPERATOR }],
    ]);
    await expect(client.call('hierarchy.hold', { reason: '' })).rejects.toMatchObject({
      code: 'invalid-params',
    });
  });

  it('a refused hierarchy call or a thrown error comes back as a reason', async () => {
    const { seam } = stubSeam();
    seam.down = (() => Promise.reject(new Error("no session named or with role 'x'"))) as never;
    const { client } = await start({ seam });
    expect(await client.call('hierarchy.down', { session: 'x' })).toEqual({
      ok: false,
      reason: "no session named or with role 'x'",
    });
  });

  it('writes the same hold records as the CLI function, with the operator as author', async () => {
    const { client, fx } = await start();
    const board = path.join(fx.root, '.ai-sdlc', 'dispatch');
    expect(await client.call('hierarchy.hold', { reason: 'freeze' })).toMatchObject({
      ok: true,
      held: { reason: 'freeze', by: OPERATOR },
    });
    expect(JSON.parse(readFileSync(path.join(board, '.hold'), 'utf8'))).toMatchObject({
      reason: 'freeze',
      by: OPERATOR,
    });
    expect(await client.call('hierarchy.resume', {})).toEqual({ ok: true, resumed: true });
    const log = readFileSync(path.join(board, 'hold-events.jsonl'), 'utf8').trim().split('\n');
    expect(log.map((l) => (JSON.parse(l) as { event: string; by: string }).by)).toEqual([
      OPERATOR,
      OPERATOR,
    ]);
  });
});

describe('the two launch calls (AC5)', () => {
  const launches = () => {
    const calls: Array<[string, readonly string[]]> = [];
    const launch = vi.fn((program: string, args: readonly string[]) => {
      calls.push([program, args]);
      return Promise.resolve({ ok: true as const });
    });
    return { calls, launch };
  };

  it('opens an entry of the worktree list in the editor with the entry own path', async () => {
    const { calls, launch } = launches();
    const { client, fx } = await start({ launch, platform: 'darwin', tmuxSocket: null });
    expect(await client.call('worktrees.openInEditor', { worktree: fx.worktree })).toEqual({
      ok: true,
    });
    expect(calls).toEqual([['open', ['-a', 'Visual Studio Code', fx.worktree]]]);
  });

  it('refuses a target that is not an entry of the worktree list, and starts nothing', async () => {
    const { calls, launch } = launches();
    const { client, fx } = await start({ launch, platform: 'linux', tmuxSocket: null });
    for (const worktree of [
      `${fx.worktree}/..`,
      `${fx.worktree}/changed.txt`,
      '/etc',
      '--help',
      '$(touch /tmp/x)',
      path.basename(fx.worktree),
    ]) {
      expect(await client.call('worktrees.openInEditor', { worktree })).toEqual({
        ok: false,
        reason: 'not-a-registered-worktree',
      });
    }
    expect(calls).toEqual([]);
  });

  it('opens a roster session in a terminal; the only client text in the arguments is the entry name', async () => {
    const { calls, launch } = launches();
    const { client } = await start({ launch, platform: 'linux', tmuxSocket: null });
    const name = 'ai-sdlc-executor-aisdlc-1';
    expect(await client.call('hierarchy.openTerminal', { session: name })).toEqual({ ok: true });
    expect(calls).toEqual([
      ['x-terminal-emulator', ['-e', 'tmux', 'attach-session', '-t', `=${name}`]],
    ]);
  });

  it('the macOS command has the = inside one quoted word and names a private socket (AC11)', async () => {
    const script = [
      '-e',
      'on run argv',
      '-e',
      'tell application "Terminal"',
      '-e',
      'activate',
      '-e',
      'do script ("tmux" & " attach-session -t " & quoted form of ("=" & item 1 of argv))',
      '-e',
      'end tell',
      '-e',
      'end run',
    ];
    expect(terminalCommand('ai-sdlc-executor-x-1', 'darwin')).toEqual({
      program: 'osascript',
      args: [...script, 'ai-sdlc-executor-x-1'],
    });
    const sock = '/tmp/cs-tmux-1/tmux-501/default';
    const priv = terminalCommand('ai-sdlc-executor-x-1', 'darwin', sock);
    expect(priv).toEqual({
      program: 'osascript',
      args: [
        ...script.slice(0, 7),
        'do script ("tmux -S " & quoted form of item 2 of argv & " attach-session -t " & quoted form of ("=" & item 1 of argv))',
        ...script.slice(8),
        'ai-sdlc-executor-x-1',
        sock,
      ],
    });
    // zsh sees `-t '=name'`: the = is never the first character of an unquoted word.
    expect(JSON.stringify(priv)).not.toContain('-t =');
    expect(terminalCommand('n', 'linux', sock)).toEqual({
      program: 'x-terminal-emulator',
      args: ['-e', 'tmux', '-S', sock, 'attach-session', '-t', '=n'],
    });
    expect(terminalCommand('n', 'linux', 'rel; rm')).toEqual({
      reason: 'the tmux socket path is not launchable',
    });
  });

  it('finds the socket of a private tmux server from the environment', () => {
    expect(tmuxSocket({ TMUX: '/tmp/a/default,123,0' }, 501)).toBe('/tmp/a/default');
    expect(tmuxSocket({ TMUX_TMPDIR: '/tmp/x' }, 501)).toBe('/tmp/x/tmux-501/default');
    expect(tmuxSocket({ TMUX_TMPDIR: '/tmp/x' }, undefined)).toBeUndefined();
    expect(tmuxSocket({}, 501)).toBeUndefined();
  });

  it('opens the session through the detected private socket', async () => {
    const { calls, launch } = launches();
    const { client } = await start({ launch, platform: 'linux', tmuxSocket: '/tmp/p/default' });
    await client.call('hierarchy.openTerminal', { session: 'ai-sdlc-executor-aisdlc-1' });
    expect(calls[0]![1]).toEqual([
      '-e',
      'tmux',
      '-S',
      '/tmp/p/default',
      'attach-session',
      '-t',
      '=ai-sdlc-executor-aisdlc-1',
    ]);
  });

  it('refuses a target that is not in the roster, and starts nothing', async () => {
    const { calls, launch } = launches();
    const { client } = await start({ launch, platform: 'darwin', tmuxSocket: null });
    for (const session of [
      'nope',
      'ai-sdlc-executor-aisdlc-1; rm -rf ~',
      '"; do shell script "x',
      '-t',
    ]) {
      expect(await client.call('hierarchy.openTerminal', { session })).toEqual({
        ok: false,
        reason: 'not-a-roster-session',
      });
    }
    expect(calls).toEqual([]);
  });

  it('on macOS the script is fixed text and the name is the one script argument', async () => {
    const { calls, launch } = launches();
    const { client } = await start({ launch, platform: 'darwin', tmuxSocket: null });
    const name = 'ai-sdlc-executor-aisdlc-2';
    await client.call('hierarchy.openTerminal', { session: name });
    const [program, args] = calls[0]!;
    expect(program).toBe('osascript');
    expect(args.at(-1)).toBe(name);
    expect(
      args
        .slice(0, -1)
        .filter((a) => a !== '-e')
        .join('\n'),
    ).not.toContain(name);
    expect(args.filter((a) => a.includes(name))).toEqual([name]);
  });

  it('refuses on a platform with no fixed program, and when the program cannot start', async () => {
    const { calls, launch } = launches();
    const { client, fx } = await start({ launch, platform: 'win32' });
    expect(await client.call('worktrees.openInEditor', { worktree: fx.worktree })).toEqual({
      ok: false,
      reason: 'opening an editor is not supported on win32',
    });
    expect(calls).toEqual([]);
    expect(editorCommand('relative/path', 'linux')).toEqual({
      reason: 'the worktree path is not absolute',
    });
    expect(terminalCommand('bad name', 'linux')).toEqual({
      reason: 'the session name is not launchable',
    });
    expect(terminalCommand('ok-name', 'win32')).toEqual({
      reason: 'opening a terminal is not supported on win32',
    });
    expect(editorCommand('/w', 'linux')).toEqual({ program: 'code', args: ['/w'] });
  });

  it('spawnDetached reports a program that does not exist, and starts one that does', async () => {
    const missing = await spawnDetached('/nonexistent/program-ai-sdlc', []);
    expect(missing).toMatchObject({ ok: false });
    expect(await spawnDetached(process.execPath, ['-e', '0'])).toEqual({ ok: true });
    expect(await spawnDetached(process.execPath, [])).toEqual({ ok: true });
  });
});

describe('writes by the service change only what the CLI would', () => {
  let fx: Fixture;
  beforeEach(() => {
    fx = createFixture();
  });

  it('a read-only call leaves the tree as it was, a refused write too', async () => {
    const service = await startControlService({
      projectRoot: fx.root,
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
      operator: OPERATOR,
    });
    const o = await open(service);
    await o.client.connect();
    const before = snapshot(fx.root);
    expect(await o.client.call('hierarchy.restart', {})).toMatchObject({ ok: false });
    expect(
      await o.client.call('decisions.answer', {
        decisionId: 'DEC-0001',
        optionId: 'a',
        rationale: 'x',
        by: 'operator:other',
      }),
    ).toMatchObject({ ok: false });
    expect(snapshot(fx.root)).toEqual(before);
    o.ws.close();
    await service.close();
  });
});

describe('loadout calls (AISDLC-1742)', () => {
  it('sets through the seam as the operator, refuses with the reason, and restarts stale sessions only', async () => {
    const stub = stubSeam();
    stub.seam.setLoadout = ((_deps: unknown, req: { on: boolean }, by: string) => {
      stub.calls.push(['setLoadout', [req, by]]);
      if (!req.on) throw new Error('the ai-sdlc plugin cannot be switched off');
    }) as WriteSeam['setLoadout'];
    stub.seam.restartLoadout = (() => ({
      restarting: ['a'],
      waiting: ['b'],
    })) as WriteSeam['restartLoadout'];
    const { client } = await start({ seam: stub.seam });
    const change = { role: 'executor', kind: 'plugin', name: 'slack@slack' } as const;
    expect(await client.call('hierarchy.setLoadout', { ...change, on: true })).toEqual({
      ok: true,
    });
    expect(stub.calls.at(-1)).toEqual(['setLoadout', [{ ...change, on: true }, OPERATOR]]);
    expect(await client.call('hierarchy.setLoadout', { ...change, on: false })).toEqual({
      ok: false,
      reason: 'the ai-sdlc plugin cannot be switched off',
    });
    expect(await client.call('hierarchy.restart', { loadout: true })).toEqual({
      ok: true,
      restarting: ['a'],
      waiting: ['b'],
    });
    expect(stub.calls.map(([n]) => n)).not.toContain('restart');
  });
});
