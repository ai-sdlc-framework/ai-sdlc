import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { runningTickStep } from '../hierarchy/tick-log.js';
import { tmpdir } from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { EventEmitter } from 'node:events';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  recordDyingTranscript,
  renderBriefBlock,
  stripGitRedirects,
  writeRoster,
  type CommandRunner,
  type HierarchyDeps,
  type IdentityDeps,
  type RosterEntry,
} from '../hierarchy/index.js';
import { createSocketSender } from '../hierarchy/send.js';
import { readRotateRequests } from '../hierarchy/rotate-request.js';
import { processStartOf, resolveSessionSocket } from '../hierarchy/send-resolve.js';
import { collectVerdicts, writeVerdict } from '../dispatch/board.js';
import {
  defaultBoardDir,
  defaultHierarchyDeps,
  projectCwd,
  firstPositional,
  runHierarchyCli,
} from './hierarchy.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { legacyOpenedEvent } from '../__test-helpers/opened-event.js';
import { appendDecisionEvent } from '../decisions/event-log.js';
import { makeGitEnv } from '../__test-helpers/git-env.js';
import { runCapabilityLiveness } from '../orchestrator/capability-liveness.js';

// AISDLC-1442: a tick runs capability liveness; here it must never file into the real catalog.
vi.mock('../orchestrator/capability-liveness.js', () => ({
  runCapabilityLiveness: vi.fn(() => ({ degraded: [], filed: [] })),
}));

// AISDLC-1698: records detached spawns, so a test can see whether a tick started an ingest.
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

// AISDLC-1647: a tick backs up the board; here it goes to a temp dir, never the real home.
const backups = vi.hoisted(() => ({ dir: '' }));
vi.mock('../dispatch/board-recovery.js', async (original) => ({
  ...(await original<typeof import('../dispatch/board-recovery.js')>()),
  backupDirFor: () => backups.dir,
  // AISDLC-1694: the detached backup child writes into the temp dir while teardown removes it.
  launchBoardBackupDetached: vi.fn(),
}));

let tmp: string;
let logs: string[];
let calls: string[][];

function overrides(over: Partial<HierarchyDeps> = {}): Partial<HierarchyDeps> {
  const run: CommandRunner = (_f, args) => {
    calls.push([...args]);
    return { status: 1, stdout: '', stderr: '' };
  };
  return {
    run,
    resolveRoot: (c) => c,
    loadPolicy: () => ({ forcePushMode: 'lease', operational: [] }),
    env: {},
    boardDir: path.join(tmp, 'dispatch'),
    registryDir: path.join(tmp, 'sessions'),
    settingsFiles: [path.join(tmp, 'settings.json')],
    userSettingsFile: path.join(tmp, 'settings.json'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
    log: (l) => logs.push(l),
    sleep: async () => {},
    pollAttempts: 1,
    ...over,
  };
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'hierarchy-cli-'));
  backups.dir = path.join(tmp, 'board-backups');
  logs = [];
  calls = [];
});

afterEach(() => {
  removeFixtureDir(tmp);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('runHierarchyCli', () => {
  it('prints usage for help forms', async () => {
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    for (const argv of [[], ['help'], ['--help'], ['up', '--help']]) {
      expect(await runHierarchyCli(argv, overrides())).toBe(0);
    }
    expect(write.mock.calls[0]?.[0]).toContain('Usage: cli-hierarchy');
  });

  it('webhook help names every feed flag and the prerequisites', async () => {
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    await runHierarchyCli(['help'], overrides());
    const text = String(write.mock.calls[0]?.[0]);
    expect(text).toContain('--feed <kind>');
    expect(text).toContain('--feed-pid <pid>');
    expect(text).toContain('--feed-agent <label>');
    expect(text).toContain('gh webhook');
  });

  it('rejects unknown commands', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['bogus'], overrides())).toBe(2);
  });

  it('up refuses with exit 1 and prints the settings change when the setting is missing', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['up', '--executors', '2'], overrides())).toBe(1);
    expect(String(err.mock.calls[0]?.[0])).toContain('"crossSessionInbound": "accept"');
    expect(calls.some((a) => a[0] === 'new-session')).toBe(false);
  });

  it('up refuses a sixth executor', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['up', '--executors', '6'], overrides())).toBe(1);
    expect(String(err.mock.calls[0]?.[0])).toContain('a sixth');
  });

  it('up reports a tmux failure with exit 1', async () => {
    writeFileSync(
      path.join(tmp, 'settings.json'),
      JSON.stringify({ crossSessionInbound: 'accept' }),
    );
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const code = await runHierarchyCli(
      ['up', '--executors', '0', '--no-planner', '--planner-model', 'x', '--attach'],
      overrides(),
    );
    expect(code).toBe(1);
    expect(String(err.mock.calls[0]?.[0])).toContain('could not start');
  });

  it('down exits 1 when it refuses a session that up did not start, and sends nothing', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const boardDir = path.join(tmp, 'dispatch');
    writeRoster(boardDir, {
      schemaVersion: 'v1',
      sessions: [
        {
          role: 'executor',
          name: 'executor-alpha',
          tmuxSession: 'executor-alpha',
          tmuxWindow: 'executor-alpha',
          paneId: '',
          pid: 1,
          model: 'sonnet',
          permissionMode: 'default',
          startedAt: '2026-10-03T12:00:00.000Z',
          status: 'running',
        },
      ],
    });
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      // the personal session exists with the agent's window, but has no ownership option
      if (args[0] === 'list-windows') return { status: 0, stdout: 'executor-alpha\n', stderr: '' };
      return { status: 1, stdout: '', stderr: 'unknown option' };
    };
    expect(await runHierarchyCli(['down'], overrides({ run }))).toBe(1);
    expect(calls.some((c) => c[0] === 'send-keys' || c[0] === 'kill-window')).toBe(false);
    expect(logs.some((l) => l.includes("not stopping 'executor-alpha'"))).toBe(true);
  });

  it('up exits 1 naming the module state when the dispatch host never reports loaded (AISDLC-1061)', async () => {
    writeFileSync(
      path.join(tmp, 'settings.json'),
      JSON.stringify({ crossSessionInbound: 'accept' }),
    );
    let started = false;
    const run: CommandRunner = (_f, args) => {
      if (args[0] === 'new-session') started = true;
      if (args[0] === 'has-session') return { status: started ? 0 : 1, stdout: '', stderr: '' };
      if (args[0] === 'display-message') return { status: 0, stdout: '%1 4242\n', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    };
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const code = await runHierarchyCli(
      ['up', '--executors', '0', '--no-planner', '--no-vscode-tasks'],
      overrides({ run, env: {}, cwd: path.join(tmp, 'repo') }),
    );
    expect(code).toBe(1);
    expect(String(err.mock.calls[0]?.[0])).toContain('MODULE absent');
  });

  it('up prints the board rebuild hint for an empty board beside completed tasks (AISDLC-1130)', async () => {
    const repo = path.join(tmp, 'repo2');
    mkdirSync(path.join(repo, 'backlog', 'completed'), { recursive: true });
    writeFileSync(path.join(repo, 'backlog', 'completed', 'aisdlc-1 - done.md'), '');
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    await runHierarchyCli(
      ['up', '--executors', '0', '--no-planner', '--no-vscode-tasks', '--no-module-check'],
      overrides({ cwd: repo }),
    );
    err.mockRestore();
    expect(logs.some((l) => l.includes('rebuild --from-github'))).toBe(true);
    expect(calls.some((c) => c[0] === 'new-session' && c.includes('rebuild'))).toBe(false);
  });

  it('up --attach returns the exit code of the attach', async () => {
    writeFileSync(
      path.join(tmp, 'settings.json'),
      JSON.stringify({ crossSessionInbound: 'accept' }),
    );
    let started = false;
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      if (args[0] === 'new-session') started = true;
      if (args[0] === 'has-session') return { status: started ? 0 : 1, stdout: '', stderr: '' };
      if (args[0] === 'display-message') return { status: 0, stdout: '%1 4242\n', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    };
    const attached: string[][] = [];
    const code = await runHierarchyCli(
      ['up', '--executors', '0', '--no-planner', '--attach', '--no-module-check'],
      overrides({
        run,
        env: {},
        cwd: path.join(tmp, 'repo'),
        attach: (a) => {
          attached.push([...a]);
          return 4;
        },
      }),
    );
    expect(code).toBe(4);
    // Names are qualified with the project: the basename of the working directory.
    const project = 'repo';
    expect(attached).toEqual([['attach-session', '-t', `=${project}-operator-dispatch`]]);
  });

  it('up passes --planner-permission-mode to the planner and prints the --allow-planner-bypass deprecation', async () => {
    writeFileSync(
      path.join(tmp, 'settings.json'),
      JSON.stringify({ crossSessionInbound: 'accept' }),
    );
    let started = false;
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      if (args[0] === 'new-session') started = true;
      if (args[0] === 'has-session') return { status: started ? 0 : 1, stdout: '', stderr: '' };
      if (args[0] === 'display-message') return { status: 0, stdout: '%1 4242\n', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    };
    const code = await runHierarchyCli(
      [
        'up',
        '--executors',
        '0',
        '--planner-permission-mode',
        'default',
        '--allow-planner-bypass',
        '--no-vscode-tasks',
        '--no-module-check',
      ],
      overrides({ run, env: {}, cwd: path.join(tmp, 'repo') }),
    );
    expect(code).toBe(0);
    const plannerStart = calls.flat().filter((a) => a.includes('/ai-sdlc planner'));
    expect(plannerStart.join(' ')).toContain("--permission-mode 'default'");
    expect(logs.some((l) => l.includes('--allow-planner-bypass has no effect'))).toBe(true);
  });

  it('up regenerates .vscode/tasks.json unless --no-vscode-tasks is given', async () => {
    writeFileSync(
      path.join(tmp, 'settings.json'),
      JSON.stringify({ crossSessionInbound: 'accept' }),
    );
    const repo = path.join(tmp, 'repo');
    const run: CommandRunner = (_f, args) => {
      if (args[0] === 'has-session') return { status: 1, stdout: '', stderr: '' };
      if (args[0] === 'display-message') return { status: 0, stdout: '%1 4242\n', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    };
    const base = ['up', '--executors', '0', '--no-planner'];
    // The roster needs a live window to survive; a successful fake tmux covers that.
    const live: CommandRunner = (f, a, o) =>
      a[0] === 'has-session' && started ? { status: 0, stdout: '', stderr: '' } : run(f, a, o);
    let started = false;
    const spawning: CommandRunner = (f, a, o) => {
      if (a[0] === 'new-session') started = true;
      return live(f, a, o);
    };
    await runHierarchyCli(
      [...base, '--no-vscode-tasks'],
      overrides({ run: spawning, env: {}, cwd: repo }),
    );
    expect(existsSync(path.join(repo, '.vscode', 'tasks.json'))).toBe(false);
    started = false;
    await runHierarchyCli(base, overrides({ run: spawning, env: {}, cwd: repo }));
    expect(existsSync(path.join(repo, '.vscode', 'tasks.json'))).toBe(true);
  });

  it('status prints an empty roster as text and json', async () => {
    // AISDLC-1442: the judgment line reads the artifacts dir; keep it off the real repo's log.
    vi.stubEnv('ARTIFACTS_DIR', path.join(tmp, 'artifacts'));
    // AISDLC-1818: the KPI lines read the decision catalog of the cwd; keep it off the real one.
    expect(await runHierarchyCli(['status'], overrides({ cwd: tmp }))).toBe(0);
    expect(logs).toEqual([
      'no sessions in the roster',
      'webhook: off (no secret)',
      'scheduler: off',
      expect.stringMatching(
        /^worktrees: \d+ \(\d+ still eligible for removal, \d+ last removal failed, \d+ kept with unsaved work\)$/,
      ),
      'last tick: never',
      'context clear thresholds (tokens): planner 150000, operator-dispatch 120000, executor 120000',
      'judgment: DOWN since unknown (no judgment records)',
      'EXECUTOR CAP 0 (executors.max 3, board ceiling none, pacer allowance unlimited, load headroom 0, idle CPU not measured over 5 min yet, 15% needed; limited by load headroom)',
      'unowned PRs: 0',
    ]);
    logs.length = 0;
    expect(await runHierarchyCli(['status', '--json'], overrides({ cwd: tmp }))).toBe(0);
    expect(JSON.parse(logs[0] as string).rows).toEqual([]);
  });

  it('status --json carries the held PRs read beside the rest (AISDLC-1838)', async () => {
    const run: CommandRunner = (file, args) =>
      file === 'gh' && String(args[1]).includes('ai-sdlc%2Fhold')
        ? {
            status: 0,
            stdout: JSON.stringify([
              { number: 5, state: 'open', updated_at: '2026-12-06T10:00:00Z', pull_request: {} },
            ]),
            stderr: '',
          }
        : { status: 1, stdout: '', stderr: '' };
    expect(await runHierarchyCli(['status', '--json'], overrides({ cwd: tmp, run }))).toBe(0);
    expect(JSON.parse(logs[0] as string).heldPrs).toEqual([
      { pr: 5, state: 'open', updatedAt: '2026-12-06T10:00:00Z' },
    ]);
  });

  it('status shows the KPI line of an open episode in the project of the cwd', async () => {
    vi.stubEnv('ARTIFACTS_DIR', path.join(tmp, 'artifacts'));
    appendDecisionEvent(
      legacyOpenedEvent({
        decisionId: 'DEC-0001',
        source: 'ad-hoc',
        scope: 'kpi:time-to-land',
        summary: 'KPI time-to-land past target',
        body: 'Target: 1; owner operator-dispatch; closes after 4h within target.',
        options: [{ id: 'recovered', description: 'r' }],
        by: 'operator-dispatch',
      }),
      { workDir: tmp },
    );
    expect(await runHierarchyCli(['status'], overrides({ cwd: tmp }))).toBe(0);
    expect(logs).toContainEqual(
      expect.stringMatching(/^KPI time-to-land: breached, episode DEC-0001 open /),
    );
  });

  it('status lists held verify slots and prints nothing extra when empty', async () => {
    const board = fs.mkdtempSync(path.join(tmpdir(), 'hier-slots-'));
    // slots count per host (AISDLC-1769): this directory stands in for it, not the board's own
    vi.stubEnv('AI_SDLC_VERIFY_SLOTS_ROOT', board);
    const slot = path.join(board, 'verify-slots', 'slot-0');
    fs.mkdirSync(slot, { recursive: true });
    fs.writeFileSync(path.join(slot, 'pid'), String(process.pid));
    // AISDLC-1413: the exclusive marker too, with a pid now owned by a different process
    const excl = path.join(board, 'verify-slots', 'exclusive');
    fs.mkdirSync(excl, { recursive: true });
    fs.writeFileSync(path.join(excl, 'pid'), String(process.pid));
    const rec = {
      pid: process.pid,
      startTime: 'Sat Jan  1 00:00:00 2000',
      command: 'next-step --task AISDLC-1392',
      taskId: 'AISDLC-1392',
      takenAt: Date.now() - 3_600_000,
      heartbeatAt: Date.now(),
    };
    fs.writeFileSync(path.join(excl, 'holder.json'), JSON.stringify(rec));
    expect(await runHierarchyCli(['status'], overrides())).toBe(0);
    const lines = logs.filter((l) => l.startsWith('verify '));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(
      new RegExp(
        `^verify exclusive pid ${process.pid}, started Sat Jan {2}1 00:00:00 2000, command "next-step --task AISDLC-1392", task AISDLC-1392, held for 1h 0m at .* PID REUSED`,
      ),
    );
    expect(lines[1]).toMatch(
      new RegExp(`^verify slot-0 pid ${process.pid}, started unknown, .*held for \\d+s at `),
    );
    logs.length = 0;
    expect(await runHierarchyCli(['status', '--json'], overrides())).toBe(0);
    const json = JSON.parse(logs[0] as string).verifySlots;
    expect(json).toHaveLength(2);
    expect(json[0]).toMatchObject({ name: 'exclusive', state: 'reused', taskId: 'AISDLC-1392' });
    vi.unstubAllEnvs();
  });

  it('status lists slow spans of the last hour and timings reports them (AISDLC-1414)', async () => {
    const file = path.join(tmp, 'timings.jsonl');
    const prev = process.env.AI_SDLC_TIMINGS_FILE;
    process.env.AI_SDLC_TIMINGS_FILE = file;
    try {
      const now = new Date('2026-11-25T12:00:00.000Z');
      const at = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
      const rows = [
        {
          v: 1,
          kind: 'command',
          name: 'cli-file',
          sub: 'task',
          startedAt: at(20),
          durationMs: 898_000,
          exitCode: 0,
          pid: 1,
        },
        {
          v: 1,
          kind: 'gate',
          name: 'typecheck',
          startedAt: at(5),
          durationMs: 30_000,
          exitCode: 0,
          pid: 2,
        },
      ];
      writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
      expect(await runHierarchyCli(['status'], overrides({ now: () => now }))).toBe(0);
      const i = logs.findIndex((l) => l.startsWith('slow spans in the last hour'));
      expect(logs[i]).toBe('slow spans in the last hour (over 2m 0s): 1');
      expect(logs[i + 1]).toContain('command cli-file task, 14m 58s, exit 0');
      logs.length = 0;
      expect(await runHierarchyCli(['status', '--json'], overrides({ now: () => now }))).toBe(0);
      expect(JSON.parse(logs[0] as string).slowSpans).toHaveLength(1);

      logs.length = 0;
      expect(
        await runHierarchyCli(['timings', '--json', '--top', '1'], overrides({ now: () => now })),
      ).toBe(0);
      const report = JSON.parse(logs[0] as string);
      expect(report.groups.map((g: { key: string }) => g.key)).toEqual([
        'command cli-file task',
        'gate typecheck',
      ]);
      expect(report.slowest).toHaveLength(1);
      const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      try {
        expect(
          await runHierarchyCli(['timings', '--since', '1h'], overrides({ now: () => now })),
        ).toBe(0);
        expect(String(out.mock.calls[0]?.[0])).toContain('gate typecheck');
        expect(await runHierarchyCli(['timings', '--since', 'soon'], overrides())).toBe(2);
        expect(await runHierarchyCli(['timings', '--top', '0'], overrides())).toBe(2);
        expect(String(err.mock.calls.at(-1)?.[0])).toContain('usage: timings');
      } finally {
        out.mockRestore();
        err.mockRestore();
      }
    } finally {
      if (prev === undefined) delete process.env.AI_SDLC_TIMINGS_FILE;
      else process.env.AI_SDLC_TIMINGS_FILE = prev;
    }
  });

  it('webhook status and usage errors', async () => {
    expect(await runHierarchyCli(['webhook', 'status'], overrides())).toBe(0);
    expect(logs[0]).toMatch(/^webhook: off \(no secret\)\npersisted: no \(/);
    logs.length = 0;
    expect(await runHierarchyCli(['webhook', 'status', '--json'], overrides())).toBe(0);
    expect(JSON.parse(logs[0] as string)).toMatchObject({ state: 'off', reason: 'no secret' });
    expect(JSON.parse(logs[0] as string).persisted).toMatch(/^persisted: no/);
    expect(await runHierarchyCli(['webhook', 'down'], overrides())).toBe(0);
    expect(await runHierarchyCli(['webhook', 'up'], overrides())).toBe(0);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['webhook'], overrides())).toBe(2);
  });

  it('webhook rotate-secret exits 1 with a message when there is no supervised feed', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['webhook', 'rotate-secret'], overrides())).toBe(1);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('supervised gh-forward');
  });

  it('webhook status reports off (not running) with a secret and no receiver', async () => {
    const env = { AI_SDLC_WEBHOOK_SECRET: 'x' };
    expect(await runHierarchyCli(['webhook', 'status'], overrides({ env }))).toBe(0);
    expect(logs[0]).toMatch(/^webhook: down \(receiver process is not running\)\npersisted: no/);
  });

  it('down reports an unknown role with exit 1', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['down', '--role', 'executor-beta'], overrides())).toBe(1);
  });

  it('down <name> and down --role <name> select the same single session (AISDLC-1106)', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const a = await runHierarchyCli(['down', 'executor-beta'], overrides());
    const b = await runHierarchyCli(['down', '--role', 'executor-beta'], overrides());
    expect([a, b]).toEqual([1, 1]);
    expect(logs).toEqual([]);
  });

  it('a bare down from a roster session refuses with exit 2 naming down <name> and restart <name>', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const identity: IdentityDeps = {
      readSessions: () => [
        { name: 'operator-dispatch', role: 'operator-dispatch', pid: 400, status: 'running' },
      ],
      parentPid: (pid) => (pid === 500 ? 400 : null),
      comm: (pid) => (pid === 400 ? 'claude' : 'zsh'),
      startPid: 500,
    };
    const code = await runHierarchyCli(['down'], overrides(), { identity });
    expect(code).toBe(2);
    const msg = String(err.mock.calls[0]?.[0]);
    expect(msg).toContain('down <name>');
    expect(msg).toContain('restart <name>');
    // naming oneself is refused too
    expect(await runHierarchyCli(['down', 'operator-dispatch'], overrides(), { identity })).toBe(1);
  });

  it('down with an empty roster succeeds', async () => {
    expect(await runHierarchyCli(['down'], overrides())).toBe(0);
  });
});

function seedRoster(): void {
  writeRoster(path.join(tmp, 'dispatch'), {
    schemaVersion: 'v1',
    sessions: [
      {
        role: 'planner',
        name: 'planner',
        tmuxSession: 'planner',
        tmuxWindow: 'planner',
        paneId: '',
        pid: 1,
        model: 'fable',
        permissionMode: 'default',
        startedAt: '2026-10-03T12:00:00.000Z',
        status: 'running',
      },
    ],
  });
}

describe('runHierarchyCli attach and terminals', () => {
  it('attach runs the interactive command for a roster name and returns its exit code', async () => {
    seedRoster();
    const attachCalls: string[][] = [];
    const run: CommandRunner = (_f, args) => ({
      status: args[0] === 'has-session' ? 0 : 1,
      stdout: '',
      stderr: '',
    });
    const over = overrides({
      run,
      env: { TMUX: '/tmp/tmux-1/default,1,0' },
      attach: (a) => {
        attachCalls.push([...a]);
        return 0;
      },
    });
    expect(await runHierarchyCli(['attach', 'planner'], over)).toBe(0);
    // The name may come after flags too.
    const board = path.join(tmp, 'dispatch');
    expect(await runHierarchyCli(['attach', '--board-dir', board, 'planner'], over)).toBe(0);
    expect(attachCalls).toEqual([
      ['switch-client', '-t', '=planner'],
      ['switch-client', '-t', '=planner'],
    ]);
  });

  it('attach without a name exits 2, with an unknown name exits 1 and lists the roster', async () => {
    seedRoster();
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['attach'], overrides())).toBe(2);
    expect(await runHierarchyCli(['attach', 'executor-zeta'], overrides())).toBe(1);
    const last = err.mock.calls[err.mock.calls.length - 1];
    expect(String(last?.[0])).toContain('valid names: planner');
  });

  it('terminals needs --vscode, and --vscode --print prints the tasks', async () => {
    seedRoster();
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['terminals'], overrides())).toBe(2);
    expect(String(err.mock.calls[0]?.[0])).toContain('terminals needs --vscode');
    expect(await runHierarchyCli(['terminals', '--vscode', '--print'], overrides())).toBe(0);
    const doc = JSON.parse(logs.join('\n')) as { tasks: { label: string }[] };
    expect(doc.tasks.map((t) => t.label)).toEqual(['planner', 'hierarchy: open all agents']);
  });

  it('terminals --vscode --out writes the file and refuses a second write without --force', async () => {
    seedRoster();
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const out = path.join(tmp, 'out');
    expect(await runHierarchyCli(['terminals', '--vscode', '--out', out], overrides())).toBe(0);
    expect(existsSync(path.join(out, 'tasks.json'))).toBe(true);
    expect(await runHierarchyCli(['terminals', '--vscode', '--out', out], overrides())).toBe(1);
    expect(
      await runHierarchyCli(['terminals', '--vscode', '--out', out, '--force'], overrides()),
    ).toBe(0);
  });

  it('firstPositional skips flags and their values', () => {
    expect(firstPositional(['attach', 'planner'])).toBe('planner');
    expect(firstPositional(['attach', '--board-dir', 'x', 'planner'])).toBe('planner');
    expect(firstPositional(['attach', '--json', '--x'])).toBeUndefined();
    expect(firstPositional(['attach'])).toBeUndefined();
  });
});

describe('projectCwd (AISDLC-1552)', () => {
  it('takes the project root of the board when the directory is outside it', () => {
    const root = fs.mkdtempSync(path.join(tmpdir(), 'proj-'));
    fs.mkdirSync(path.join(root, 'backlog'));
    const board = path.join(root, '.ai-sdlc', 'dispatch');
    expect(projectCwd('/', board)).toBe(root);
    expect(projectCwd(path.join(root, 'sub'), board)).toBe(path.join(root, 'sub'));
    expect(projectCwd('/', undefined)).toBe('/');
    expect(projectCwd('/', path.join(tmp, 'board'))).toBe('/');
  });
});

describe('defaultHierarchyDeps', () => {
  it('derives paths from the config directory and board flag', () => {
    const prev = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'cfg');
    try {
      const d = defaultHierarchyDeps({ 'board-dir': path.join(tmp, 'board') });
      expect(d.registryDir).toBe(path.join(tmp, 'cfg', 'sessions'));
      expect(d.userSettingsFile).toBe(path.join(tmp, 'cfg', 'settings.json'));
      expect(d.boardDir).toBe(path.join(tmp, 'board'));
      expect(d.settingsFiles).toHaveLength(4);
      expect(d.now()).toBeInstanceOf(Date);
      d.log('');
    } finally {
      if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = prev;
    }
  });
});

describe('defaultBoardDir (AISDLC-1504)', () => {
  it('resolves from the main checkout root in a subdirectory and a linked worktree', () => {
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'hier-root-')));
    const git = (args: string[], cwd: string) => execFileSync('git', args, { cwd, stdio: 'pipe' });
    git(['init', '-q', '-b', 'main'], repo);
    git(
      ['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x'],
      repo,
    );
    const sub = path.join(repo, 'advisory');
    fs.mkdirSync(sub);
    expect(defaultBoardDir(sub)).toBe(path.join(repo, '.ai-sdlc/dispatch'));
    const wt = path.join(repo, '.worktrees-x');
    git(['worktree', 'add', '-q', '-b', 'b', wt], repo);
    expect(defaultBoardDir(wt)).toBe(path.join(repo, '.ai-sdlc/dispatch'));
  });

  it('falls back to the current directory outside a git checkout', () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'hier-nogit-')));
    expect(defaultBoardDir(dir)).toBe(path.join(dir, '.ai-sdlc/dispatch'));
  });
});

describe('clear, tick and route-decision', () => {
  const entry = (role: RosterEntry['role'], name: string): RosterEntry => ({
    role,
    name,
    tmuxSession: 'ai-sdlc-hierarchy',
    tmuxWindow: name,
    paneId: '%3',
    pid: 1,
    model: 'sonnet',
    permissionMode: 'bypassPermissions',
    startedAt: '2026-09-30T12:00:00.000Z',
    status: 'running',
  });

  /** A calling session that resolves to the given roster entry; no real pid is looked up. */
  const asCaller = (role: RosterEntry['role'], name: string = role): IdentityDeps => ({
    readSessions: () => [{ name, role, pid: 400, status: 'running' }],
    parentPid: (pid) => (pid === 500 ? 400 : null),
    comm: (pid) => (pid === 400 ? 'claude' : 'zsh'),
    startPid: 500,
  });
  const dispatchCaller = { identity: asCaller('operator-dispatch') };
  /** Policy stand-in so no test reads the real repository's policy. */
  const lease = {
    forcePushMode: 'never' as const,
    protectedBranches: [] as string[],
    ownWorktree: () => 'not a test worktree',
  };

  it('clear needs a session name', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['clear'], overrides(), dispatchCaller)).toBe(2);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('a session name is required');
    expect(calls).toEqual([]);
  });

  it('clear refuses a name the roster cannot address and writes no request', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['clear', 'executor-alpha'], overrides(), dispatchCaller)).toBe(1);
    expect(String(err.mock.calls[0]?.[0])).toContain(
      "cli-hierarchy clear: refusing to send to 'executor-alpha'",
    );
    expect(readRotateRequests(path.join(tmp, 'dispatch'))).toEqual({});
    expect(calls).toEqual([]);
  });

  it('clear of an executor records the rotate request and sends no keys (AISDLC-1465)', async () => {
    const board = path.join(tmp, 'dispatch');
    writeRoster(board, {
      schemaVersion: 'v1',
      sessions: [
        entry('operator-dispatch', 'operator-dispatch'),
        entry('executor', 'executor-alpha'),
      ],
    });
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      return { status: 0, stdout: '', stderr: '' };
    };
    expect(
      await runHierarchyCli(['clear', 'executor-alpha'], overrides({ run }), dispatchCaller),
    ).toBe(0);
    expect(calls.filter((c) => c[0] === 'send-keys')).toEqual([]);
    expect(readRotateRequests(board)['executor-alpha']).toBeTruthy();
    expect(JSON.parse(logs.at(-1) as string)).toEqual({
      ok: true,
      rotateRequested: 'executor-alpha',
    });
  });

  it('clear of a planner with no socket address records the rotate request and types nothing (AISDLC-1464)', async () => {
    const board = path.join(tmp, 'dispatch');
    writeRoster(board, {
      schemaVersion: 'v1',
      sessions: [entry('operator-dispatch', 'operator-dispatch'), entry('planner', 'planner')],
    });
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      return { status: 0, stdout: '', stderr: '' };
    };
    const sendBrief = vi.fn();
    const sendSocket = vi.fn();
    expect(
      await runHierarchyCli(['clear', 'planner'], overrides({ run }), {
        ...dispatchCaller,
        sendBrief,
        sendSocket,
      }),
    ).toBe(0);
    expect(calls.filter((c) => c[0] === 'send-keys')).toEqual([]);
    expect(sendBrief).not.toHaveBeenCalled();
    expect(sendSocket).not.toHaveBeenCalled();
    expect(readRotateRequests(board).planner).toBeTruthy();
    expect(JSON.parse(logs.at(-1) as string)).toEqual({ ok: true, rotateRequested: 'planner' });
  });

  /** Every file under the board, so a refused command can be shown to have written nothing. */
  const boardListing = () =>
    existsSync(path.join(tmp, 'dispatch'))
      ? readdirSync(path.join(tmp, 'dispatch'), { recursive: true }).map(String).sort()
      : [];

  function seedBoardWithBrief(): void {
    const board = path.join(tmp, 'dispatch');
    writeRoster(board, {
      schemaVersion: 'v1',
      sessions: [
        entry('operator-dispatch', 'operator-dispatch'),
        entry('executor', 'executor-alpha'),
        entry('planner', 'planner'),
      ],
    });
    mkdirSync(path.join(board, 'briefs'), { recursive: true });
    writeFileSync(
      path.join(board, 'briefs', 'b.md'),
      renderBriefBlock([{ task: 'AISDLC-1', after: [], wave: 1 }]),
    );
  }

  const refusedCommands: [string, string[]][] = [
    ['tick', ['tick', '--worker', 'operator-dispatch']],
    ['tick without --worker', ['tick']],
    ['clear', ['clear', 'executor-alpha', '--worker', 'operator-dispatch']],
    [
      'route-decision',
      [
        'route-decision',
        '--decision-id',
        'DEC-0001',
        '--route',
        'operational',
        '--to',
        'operator-dispatch',
        '--worker',
        'operator-dispatch',
      ],
    ],
  ];

  it.each(refusedCommands)(
    '%s refuses an executor that passes the dispatch name as --worker and does nothing',
    async (_label, argv) => {
      seedBoardWithBrief();
      const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const before = boardListing();
      const events: unknown[] = [];
      const gitCalls: string[][] = [];
      const enqueued: unknown[] = [];
      const code = await runHierarchyCli(argv, overrides({ emit: (e) => events.push(e) }), {
        identity: asCaller('executor', 'executor-alpha'),
        lease,
        operational: new Set(['clear-executor-context', 'requeue']),
        gitRun: (_f, args) => {
          gitCalls.push([...args]);
          return { status: 0, stdout: '', stderr: '' };
        },
        enqueue: (entries) => {
          enqueued.push(entries);
          return [];
        },
      });
      expect(code).toBe(1);
      expect(String(err.mock.calls.at(-1)?.[0])).toContain('only the dispatch session');
      expect(calls).toEqual([]);
      expect(gitCalls).toEqual([]);
      expect(enqueued).toEqual([]);
      expect(events).toEqual([]);
      expect(logs).toEqual([]);
      expect(boardListing()).toEqual(before);
    },
  );

  it.each([
    ['a planner', asCaller('planner', 'planner')],
    ['an unresolvable caller', { ...asCaller('operator-dispatch'), readSessions: () => [] }],
    [
      'a caller whose process is not claude',
      { ...asCaller('operator-dispatch'), comm: () => 'zsh' },
    ],
  ])('tick refuses %s and writes nothing', async (_label, identity) => {
    seedBoardWithBrief();
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const before = boardListing();
    const enqueued: unknown[] = [];
    const code = await runHierarchyCli(['tick', '--worker', 'operator-dispatch'], overrides(), {
      identity,
      lease,
      operational: new Set<string>(),
      enqueue: (entries) => {
        enqueued.push(entries);
        return [];
      },
    });
    expect(code).toBe(1);
    expect(enqueued).toEqual([]);
    expect(calls).toEqual([]);
    expect(boardListing()).toEqual(before);
  });

  describe('playbook (AISDLC-918)', () => {
    const run = async (
      args: string[],
      operational: string[],
      gitCalls: string[][] = [],
    ): Promise<number> => {
      seedBoardWithBrief();
      return runHierarchyCli(['playbook', '--worker', 'operator-dispatch', ...args], overrides(), {
        identity: asCaller('operator-dispatch'),
        operational: new Set(operational),
        lease: { ...lease, forcePushMode: 'leaseOnOwnBranch' as const, ownWorktree: () => null },
        gitRun: (_f, a) => {
          gitCalls.push([...a]);
          return {
            status: 0,
            stdout: a[0] === 'branch' ? 'ai-sdlc/aisdlc-9-slug\n' : '',
            stderr: '',
          };
        },
      });
    };
    const seedFailure = (): void => {
      writeVerdict(path.join(tmp, 'dispatch'), {
        schemaVersion: 'v1',
        taskId: 'AISDLC-9',
        outcome: 'failed',
        completedAt: '2026-09-30T12:00:00.000Z',
        workerId: 'executor-alpha',
      });
    };

    it('refuses an action that is not a playbook step, and a missing task', async () => {
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      expect(await run(['--task', 'AISDLC-9', '--action', 'merge'], [])).toBe(2);
      expect(await run(['--action', 'rebase-push'], [])).toBe(2);
    });

    it('exits 1 for a task id with no failure record', async () => {
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      expect(await run(['--task', 'AISDLC-404', '--action', 'rebase-push'], ['requeue'])).toBe(1);
    });

    it('refuses a step the role is not granted', async () => {
      seedFailure();
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const git: string[][] = [];
      expect(
        await run(
          ['--task', 'AISDLC-9', '--action', 'rebase-push', '--work-dir', tmp],
          ['rebase-own-branch'],
          git,
        ),
      ).toBe(1);
      expect(JSON.parse(logs.at(-1) as string).outcome.result).toBe('escalated');
      expect(git).toEqual([]);
    });

    it('runs the named step and reports it', async () => {
      seedFailure();
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      mkdirSync(path.join(tmp, '.worktrees', 'aisdlc-9'), { recursive: true });
      const git: string[][] = [];
      expect(
        await run(
          ['--task', 'AISDLC-9', '--action', 'rebase-push', '--work-dir', tmp],
          ['rebase-own-branch', 'lease-push-own-branch'],
          git,
        ),
      ).toBe(0);
      expect(JSON.parse(logs.at(-1) as string)).toMatchObject({
        ok: true,
        outcome: { action: 'rebase-push', result: 'done' },
      });
      expect(git.some((a) => a[0] === 'push' && a.includes('--force-with-lease'))).toBe(true);
    });
  });

  describe('playbook finishes a repaired push (AISDLC-1156)', () => {
    const HEAD = 'a'.repeat(40);
    const go = async (
      verify: { ok: boolean; reason?: string },
      ghDraft = true,
    ): Promise<number> => {
      seedBoardWithBrief();
      const boardDir = path.join(tmp, 'dispatch');
      writeVerdict(boardDir, {
        schemaVersion: 'v1',
        taskId: 'AISDLC-9',
        outcome: 'failed',
        cause: 'push-non-fast-forward',
        completedAt: '2026-11-02T12:00:00.000Z',
        workerId: 'executor-alpha',
        signedAt: '2026-11-02T11:00:00.000Z',
        prNumber: 2282,
      });
      mkdirSync(path.join(tmp, '.worktrees', 'aisdlc-9'), { recursive: true });
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      return runHierarchyCli(
        [
          'playbook',
          '--worker',
          'operator-dispatch',
          '--task',
          'AISDLC-9',
          '--action',
          'rebase-push',
          '--work-dir',
          tmp,
        ],
        overrides(),
        {
          identity: asCaller('operator-dispatch'),
          operational: new Set(['rebase-own-branch', 'lease-push-own-branch']),
          lease: { ...lease, forcePushMode: 'leaseOnOwnBranch' as const, ownWorktree: () => null },
          gitRun: (_f, a) => ({
            status: 0,
            stdout:
              a[0] === 'branch'
                ? 'ai-sdlc/aisdlc-9-slug\n'
                : a[0] === 'rev-parse'
                  ? `${HEAD}\n`
                  : '',
            stderr: '',
          }),
          verifyAttestation: () => verify,
          ghRun: (_f, a) => ({
            status: 0,
            stdout: a[1] === 'view' ? JSON.stringify({ isDraft: ghDraft }) : '',
            stderr: '',
          }),
        },
      );
    };

    it('delivers: writes a success verdict and moves the failed one to history', async () => {
      expect(await go({ ok: true })).toBe(0);
      const boardDir = path.join(tmp, 'dispatch');
      expect(JSON.parse(logs.at(-1) as string).outcome).toMatchObject({ delivered: true });
      const done = collectVerdicts(boardDir).filter((v) => v.taskId === 'AISDLC-9');
      expect(done).toHaveLength(1);
      expect(done[0]).toMatchObject({ outcome: 'success', prNumber: 2282, commitSha: HEAD });
      expect(existsSync(path.join(boardDir, 'failed', 'history'))).toBe(true);
    });

    it('escalates and keeps the failed verdict when verification fails', async () => {
      expect(await go({ ok: false, reason: 'bad' })).toBe(1);
      const left = collectVerdicts(path.join(tmp, 'dispatch')).filter(
        (v) => v.taskId === 'AISDLC-9',
      );
      expect(left.map((v) => v.outcome)).toEqual(['failed']);
    });
  });

  describe('status --check (AISDLC-1156)', () => {
    it('exits 1 only when a stuck entry is older than the threshold', async () => {
      const boardDir = path.join(tmp, 'dispatch');
      writeVerdict(boardDir, {
        schemaVersion: 'v1',
        taskId: 'AISDLC-1153',
        outcome: 'failed',
        cause: 'push-non-fast-forward',
        completedAt: '2026-01-01T00:00:00.000Z',
        workerId: 'executor-alpha',
        signedAt: '2026-01-01T00:00:00.000Z',
        prNumber: 2282,
      });
      expect(await runHierarchyCli(['status'], overrides())).toBe(0);
      expect(logs.some((l) => l.startsWith('stuck:'))).toBe(true);
      expect(await runHierarchyCli(['status', '--check'], overrides())).toBe(1);
    });

    it('exits 0 with --check when nothing is stuck', async () => {
      expect(await runHierarchyCli(['status', '--check'], overrides())).toBe(0);
    });
  });

  describe('idle hibernation and self-clear (no tmux)', () => {
    it('tick reports identity, handoff, selfClear and the wake interval', async () => {
      seedBoardWithBrief();
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const code = await runHierarchyCli(
        ['tick', '--worker', 'operator-dispatch', '--work-dir', tmp],
        overrides({ env: {} }),
        {
          identity: asCaller('operator-dispatch'),
          lease,
          operational: new Set<string>(),
          enqueue: () => [],
        },
      );
      expect(code).toBe(0);
      const out = JSON.parse(logs.at(-1) as string);
      expect(out.identity).toEqual({ name: 'operator-dispatch', planner: 'planner' });
      // generated from board and catalog state, not read from a hand-written memory file
      expect(out.handoff).toContain('# Handoff: operator-dispatch (operator-dispatch)');
      expect(out.handoff).toContain('Resume command: `/ai-sdlc operator-dispatch`');
      expect(out.nextWakeSec).toBe(30);
      expect(out.selfClear.available).toBe(false);
      expect(out.selfClear.reason).toContain('cli-hierarchy up');
      // AISDLC-1464: pending rotate requests ride on the tick result for the dispatch module to send
      expect(out.rotateRequests).toEqual({});
    });

    it('a recorded clear request rides on the next tick result (AISDLC-1464)', async () => {
      seedBoardWithBrief();
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const caller = { identity: asCaller('operator-dispatch') };
      expect(await runHierarchyCli(['clear', 'planner'], overrides({ env: {} }), caller)).toBe(0);
      const code = await runHierarchyCli(
        ['tick', '--worker', 'operator-dispatch', '--work-dir', tmp],
        overrides({ env: {} }),
        { ...caller, lease, operational: new Set<string>(), enqueue: () => [] },
      );
      expect(code).toBe(0);
      const out = JSON.parse(logs.at(-1) as string);
      expect(Object.keys(out.rotateRequests)).toEqual(['planner']);
    });

    it('the tick records a CPU reading (AISDLC-1808)', async () => {
      seedBoardWithBrief();
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const resources = () => ({
        availableBytes: null,
        loadAvg1: 0,
        cpus: 4,
        cpuTimes: { idle: 1, total: 2 },
      });
      await runHierarchyCli(
        ['tick', '--worker', 'operator-dispatch', '--work-dir', tmp],
        overrides({ env: {}, resources }),
        {
          identity: asCaller('operator-dispatch'),
          lease,
          operational: new Set<string>(),
          enqueue: () => [],
        },
      );
      const stored = fs.readFileSync(path.join(tmp, 'dispatch', 'cpu-readings.json'), 'utf-8');
      expect(JSON.parse(stored).readings).toMatchObject([{ idle: 1, total: 2 }]);
    });

    it('an empty board answers nextWakeSec 1800', async () => {
      seedBoardWithBrief();
      removeFixtureDir(path.join(tmp, 'dispatch', 'briefs'));
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const code = await runHierarchyCli(
        ['tick', '--worker', 'operator-dispatch', '--work-dir', tmp],
        overrides({ env: { TMUX_PANE: '%1' } }),
        {
          identity: asCaller('operator-dispatch'),
          lease,
          operational: new Set<string>(),
          enqueue: () => [],
        },
      );
      expect(code).toBe(0);
      const out = JSON.parse(logs.at(-1) as string);
      expect(out.nextWakeSec).toBe(1800);
      expect(out.selfClear.available).toBe(true);
      expect(out.handoff).toContain('Queue, eligible: (none)');
    });

    it('escalation-file repeated ticks leave one file (AISDLC-1200)', async () => {
      seedBoardWithBrief();
      const argv = ['escalation-file', '--task-id', 'AISDLC-1200', '--message', 'again'];
      for (let i = 0; i < 4; i++) expect(await runHierarchyCli(argv, overrides())).toBe(0);
      const files = new Set(logs.slice(-4).map((l) => (JSON.parse(l) as { file: string }).file));
      expect(files.size).toBe(1);
    });

    it('escalation-file folds unclassified repeats and stays quiet (AISDLC-1655)', async () => {
      seedBoardWithBrief();
      for (const text of ['one', 'two', 'three', 'four', 'five']) {
        const message = `unclassified message from executor-a: ${text}`;
        const argv = ['escalation-file', '--task-id', 'AISDLC-1655', '--message', message];
        expect(await runHierarchyCli(argv, overrides())).toBe(0);
      }
      const out = logs.slice(-5).map((l) => JSON.parse(l) as { file: string; quiet?: boolean });
      expect(new Set(out.map((o) => o.file)).size).toBe(1);
      expect(out.map((o) => o.quiet ?? false)).toEqual([false, true, true, true, true]);
    });

    it('escalation-file validates its flags', async () => {
      seedBoardWithBrief();
      const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      expect(await runHierarchyCli(['escalation-file'], overrides())).toBe(2);
      expect(
        await runHierarchyCli(
          ['escalation-file', '--task-id', '../x', '--message', 'm'],
          overrides(),
        ),
      ).toBe(1);
      expect(
        await runHierarchyCli(
          ['escalation-file', '--task-id', 'AISDLC-1', '--message', 'm'],
          overrides(),
        ),
      ).toBe(0);
      expect(JSON.parse(logs.at(-1) as string).file).toContain('escalations');
      expect(err).toHaveBeenCalled();
    });
  });

  describe('board and repository location', () => {
    const located = (boardDir: string, root: string) => ({
      ...dispatchCaller,
      trustedBoard: { boardDir, root },
      // Exists, and is in no git work tree, so the install-location check is skipped.
      installDir: (() => {
        const dir = path.join(root, 'pipeline-cli');
        mkdirSync(dir, { recursive: true });
        return dir;
      })(),
      lease,
      operational: new Set<string>(),
    });

    it.each([
      ['tick', ['tick', '--worker', 'operator-dispatch']],
      ['clear', ['clear', 'executor-alpha']],
      [
        'route-decision',
        ['route-decision', '--decision-id', 'DEC-0001', '--route', 'design', '--to', 'planner'],
      ],
    ])(
      '%s refuses a board, a work dir or an unverifiable checkout that is not the main checkout',
      async (_label, argv) => {
        seedBoardWithBrief();
        const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
        const before = boardListing();
        const events: unknown[] = [];
        const board = path.join(tmp, 'dispatch');
        const cases: [string, string[], ReturnType<typeof located> | undefined, string][] = [
          [
            'board',
            argv,
            located(path.join(tmp, 'elsewhere', 'dispatch'), tmp),
            '--board-dir was not passed, so the board was taken from the working directory',
          ],
          [
            'work dir',
            [...argv, '--work-dir', path.join(tmp, 'elsewhere')],
            located(board, tmp),
            'the working directory is not the main checkout',
          ],
          [
            'unverified',
            argv,
            { ...located(board, tmp), trustedBoard: null as never },
            'the main checkout could not be verified',
          ],
        ];
        for (const [label, args, extras, reason] of cases) {
          const code = await runHierarchyCli(
            args,
            overrides({ emit: (e) => events.push(e) }),
            extras,
          );
          expect(code, label).toBe(1);
          expect(String(err.mock.calls.at(-1)?.[0]), label).toContain(`refused; ${reason}`);
        }
        expect(calls).toEqual([]);
        expect(events).toEqual([]);
        expect(logs).toEqual([]);
        expect(boardListing()).toEqual(before);
      },
    );

    it('proceeds when the board and the working directory are the main checkout', async () => {
      seedBoardWithBrief();
      const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const enqueued: string[] = [];
      const code = await runHierarchyCli(
        ['tick', '--worker', 'operator-dispatch', '--work-dir', tmp],
        overrides(),
        {
          ...located(path.join(tmp, 'dispatch'), tmp),
          enqueue: (entries) => {
            enqueued.push(...entries.map((e) => e.taskId));
            return [];
          },
        },
      );
      expect(code).toBe(0);
      expect(err).not.toHaveBeenCalled();
      expect(enqueued).toEqual(['AISDLC-1']);
      expect(JSON.parse(logs.at(-1) as string).ingested).toEqual([
        { file: 'b.md', tasks: ['AISDLC-1'] },
      ]);
    });
  });

  describe('forged roster, end to end (no injected identity or board)', () => {
    // Only the process lookups are replaced: the roster is read from whatever board
    // the command trusts, and the main checkout is a real git repository.
    const lookup = {
      startPid: 500,
      parentPid: (pid: number) => (pid === 500 ? 400 : null),
      comm: (pid: number) => (pid === 400 ? 'claude' : 'zsh'),
    };
    const gitEnv = {
      ...stripGitRedirects(process.env),
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', args, { cwd, stdio: 'ignore', env: gitEnv });
    const initRepo = (dir: string): string => {
      mkdirSync(dir, { recursive: true });
      git(dir, 'init', '-q');
      git(
        dir,
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'i',
      );
      return dir;
    };
    const dispatchAt = (pid: number): RosterEntry => ({
      ...entry('operator-dispatch', 'operator-dispatch'),
      pid,
    });
    const tickArgv = ['tick', '--worker', 'operator-dispatch'];
    const clearArgv = ['clear', 'executor-alpha'];

    let main: string;
    let mainBoard: string;
    let forgedBoard: string;
    let other: string;
    let plain: string;
    let enqueued: string[];
    let events: unknown[];

    beforeEach(() => {
      const root = realpathSync(tmp);
      main = initRepo(path.join(root, 'main'));
      other = initRepo(path.join(root, 'other'));
      plain = path.join(root, 'plain');
      mkdirSync(plain);
      mkdirSync(path.join(main, 'pipeline-cli'));
      mainBoard = path.join(main, '.ai-sdlc', 'dispatch');
      forgedBoard = path.join(root, 'forged', 'dispatch');
      enqueued = [];
      events = [];
      // The real roster does not list the caller (pid 400); the forged one names it
      // as the dispatch session.
      writeRoster(mainBoard, { schemaVersion: 'v1', sessions: [dispatchAt(999)] });
      writeRoster(forgedBoard, { schemaVersion: 'v1', sessions: [dispatchAt(400)] });
      for (const board of [mainBoard, forgedBoard]) {
        mkdirSync(path.join(board, 'briefs'), { recursive: true });
        writeFileSync(
          path.join(board, 'briefs', 'b.md'),
          renderBriefBlock([{ task: 'AISDLC-1', after: [], wave: 1 }]),
        );
      }
    });

    const listing = (dir: string) =>
      existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).sort() : [];

    /**
     * Runs the command as a caller whose install directory is inside the main
     * checkout, unless `installDir` is 'real': then the running module's own
     * location (this repository) is used, as for a command copied elsewhere.
     */
    function run(
      argv: string[],
      over: { cwd: string; board: string; installDir?: string | 'real' },
    ) {
      return runHierarchyCli(
        [...argv, '--board-dir', over.board],
        overrides({ cwd: over.cwd, boardDir: over.board, emit: (e) => events.push(e) }),
        {
          processLookup: lookup,
          ...(over.installDir === 'real'
            ? {}
            : { installDir: over.installDir ?? path.join(main, 'pipeline-cli') }),
          lease,
          operational: new Set(['clear-executor-context', 'requeue']),
          enqueue: (entries) => {
            enqueued.push(...entries.map((e) => e.taskId));
            return [];
          },
        },
      );
    }

    it.each([
      ['tick', tickArgv],
      ['clear', clearArgv],
    ])(
      '%s refuses a forged roster at a --board-dir of the caller own choosing',
      async (_l, argv) => {
        const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
        const before = [listing(forgedBoard), listing(mainBoard)];
        expect(await run(argv, { cwd: main, board: forgedBoard })).toBe(1);
        expect(String(err.mock.calls.at(-1)?.[0])).toContain(
          "--board-dir is not the main checkout's dispatch board",
        );
        expect([listing(forgedBoard), listing(mainBoard)]).toEqual(before);
        expect(existsSync(path.join(forgedBoard, 'operator-dispatch.state.json'))).toBe(false);
        expect(enqueued).toEqual([]);
        expect(events).toEqual([]);
        expect(calls).toEqual([]);
        expect(logs).toEqual([]);
      },
    );

    it.each([
      ['tick', tickArgv],
      ['clear', clearArgv],
    ])('%s refuses a --work-dir that is another repository', async (_l, argv) => {
      const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const before = listing(mainBoard);
      expect(await run([...argv, '--work-dir', other], { cwd: main, board: mainBoard })).toBe(1);
      expect(String(err.mock.calls.at(-1)?.[0])).toContain(
        'the working directory is not the main checkout',
      );
      expect(listing(mainBoard)).toEqual(before);
      expect(enqueued).toEqual([]);
      expect(calls).toEqual([]);
    });

    it.each([
      ['tick', tickArgv],
      ['clear', clearArgv],
    ])('%s refuses when the working directory is not a verifiable checkout', async (_l, argv) => {
      const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const before = [listing(forgedBoard), listing(mainBoard)];
      expect(await run(argv, { cwd: plain, board: forgedBoard })).toBe(1);
      expect(String(err.mock.calls.at(-1)?.[0])).toContain(
        'the main checkout could not be verified',
      );
      expect([listing(forgedBoard), listing(mainBoard)]).toEqual(before);
      expect(enqueued).toEqual([]);
      expect(calls).toEqual([]);
    });

    it.each([
      ['tick', tickArgv],
      ['clear', clearArgv],
    ])(
      '%s refuses on the real board when the real roster does not list the caller',
      async (_l, argv) => {
        const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
        const before = listing(mainBoard);
        expect(await run(argv, { cwd: main, board: mainBoard })).toBe(1);
        expect(String(err.mock.calls.at(-1)?.[0])).toContain(
          'the calling session is not a running session in the roster',
        );
        expect(listing(mainBoard)).toEqual(before);
        expect(enqueued).toEqual([]);
      },
    );

    /*
     * The scratch-repository attack: the attacker runs `git init` on a scratch
     * directory, puts a forged roster naming their pid as the dispatch session and a
     * forged policy in it, and points the working directory, --board-dir and
     * --work-dir at it. Every location check passes against the scratch repository.
     * What refuses it is the install-location check: the command is running from
     * the real main checkout (the real module location is used here), which is not
     * inside the scratch repository.
     *
     * Residual limit, disclosed: if the attacker copies the CLI into the scratch
     * repository, the install location is inside it too and this check passes. Only
     * the hook-level deny of these commands for executor roles closes that; this
     * guard is a mistake guard, not authentication.
     */
    it.each([
      ['tick', tickArgv],
      ['clear', clearArgv],
    ])(
      '%s refuses a scratch repository the caller built, because the command is not installed in it',
      async (_l, argv) => {
        const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
        const scratch = initRepo(path.join(realpathSync(tmp), 'scratch'));
        const scratchBoard = path.join(scratch, '.ai-sdlc', 'dispatch');
        writeRoster(scratchBoard, { schemaVersion: 'v1', sessions: [dispatchAt(400)] });
        mkdirSync(path.join(scratchBoard, 'briefs'), { recursive: true });
        writeFileSync(
          path.join(scratchBoard, 'briefs', 'b.md'),
          renderBriefBlock([{ task: 'AISDLC-1', after: [], wave: 1 }]),
        );
        writeFileSync(
          path.join(scratch, '.ai-sdlc', 'agent-role.yaml'),
          'spec:\n  governance:\n    allowForcePush: leaseOnOwnBranch\n    operational:\n      - requeue\n      - clear-executor-context\n      - lease-push-own-branch\n',
        );
        const before = listing(scratchBoard);
        const code = await run([...argv, '--work-dir', scratch], {
          cwd: scratch,
          board: scratchBoard,
          installDir: 'real',
        });
        expect(code).toBe(1);
        expect(String(err.mock.calls.at(-1)?.[0])).toContain(
          "the command is not running from the main checkout's install",
        );
        expect(listing(scratchBoard)).toEqual(before);
        expect(existsSync(path.join(scratchBoard, 'operator-dispatch.state.json'))).toBe(false);
        expect(enqueued).toEqual([]);
        expect(events).toEqual([]);
        expect(calls).toEqual([]);
        expect(logs).toEqual([]);
      },
    );

    it('proceeds on the real board when the real roster lists the caller', async () => {
      const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      writeRoster(mainBoard, { schemaVersion: 'v1', sessions: [dispatchAt(400)] });
      expect(await run(tickArgv, { cwd: main, board: mainBoard })).toBe(0);
      expect(err).not.toHaveBeenCalled();
      expect(enqueued).toEqual(['AISDLC-1']);
      expect(JSON.parse(logs.at(-1) as string).ingested).toEqual([
        { file: 'b.md', tasks: ['AISDLC-1'] },
      ]);
    });
  });

  it('tick refuses a --worker that is not the calling dispatch session own name', async () => {
    seedBoardWithBrief();
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const before = boardListing();
    expect(
      await runHierarchyCli(['tick', '--worker', 'executor-alpha'], overrides(), {
        ...dispatchCaller,
        lease,
        operational: new Set<string>(),
      }),
    ).toBe(1);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('--worker does not match');
    expect(boardListing()).toEqual(before);
  });

  it('tick --by scheduler still runs the location checks', async () => {
    seedBoardWithBrief();
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(
      await runHierarchyCli(['tick', '--by', 'scheduler'], overrides(), {
        ...dispatchCaller,
        trustedBoard: { root: '/elsewhere', boardDir: '/elsewhere/board' },
        lease,
        operational: new Set<string>(),
      }),
    ).toBe(1);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('refused');
  });

  it.each([
    ['the package Vitest configuration', undefined, 0],
    ['the switch on', '', 1],
  ])(
    'a tick without an injected usageIngest, uses %s (AISDLC-1698)',
    async (_name, switchValue, expected) => {
      seedBoardWithBrief();
      // Nothing else may stop the launch: no sandbox marker, no debounce stamp.
      vi.stubEnv('CLAUDE_CODE_ENV', '');
      vi.stubEnv('CLAUDE_REMOTE_EXECUTION', '');
      vi.stubEnv('AI_SDLC_USAGE_DIR', path.join(tmp, 'usage'));
      if (switchValue !== undefined) vi.stubEnv('AI_SDLC_USAGE_INGEST', switchValue);
      const spawned = vi.mocked(spawn);
      spawned.mockClear();
      // Never a real child, so a regression cannot leak one from this test.
      spawned.mockImplementation(
        () => Object.assign(new EventEmitter(), { unref: () => {} }) as never,
      );
      try {
        const code = await runHierarchyCli(
          ['tick', '--worker', 'operator-dispatch', '--work-dir', tmp],
          overrides(),
          { ...dispatchCaller, lease, operational: new Set<string>() },
        );
        expect(code).toBe(0);
        const ingests = spawned.mock.calls.filter((c) => (c[1] as string[]).includes('ingest'));
        expect(ingests).toHaveLength(expected);
      } finally {
        spawned.mockReset();
      }
    },
  );

  it('a tick runs capability liveness once for the repo root (AISDLC-1442)', async () => {
    seedBoardWithBrief();
    const live = vi.mocked(runCapabilityLiveness);
    live.mockClear();
    const code = await runHierarchyCli(
      ['tick', '--worker', 'operator-dispatch', '--work-dir', tmp],
      overrides({ env: {} }),
      { ...dispatchCaller, lease, operational: new Set<string>() },
    );
    expect(code).toBe(0);
    expect(live).toHaveBeenCalledTimes(1);
    const opts = live.mock.calls[0]![0];
    expect(opts.workDir).toBe(path.resolve(tmp));
    expect(typeof opts.nextId).toBe('function');
    expect(typeof opts.persist).toBe('function');
    expect(() =>
      opts.emit({ type: 'CapabilityDegraded', capabilityId: 'x', capabilityStatus: 'degraded' }),
    ).not.toThrow();
  });

  it('tick warns once when no plugin scripts folder is found and continues (AISDLC-1328)', async () => {
    seedBoardWithBrief();
    const code = await runHierarchyCli(
      ['tick', '--worker', 'operator-dispatch', '--work-dir', tmp],
      overrides({ env: {} }),
      { ...dispatchCaller, lease, operational: new Set<string>() },
    );
    expect(code).toBe(0);
    expect(logs.filter((l) => l.includes('plugin scripts not found'))).toHaveLength(1);
  });

  it('a tick with a worktree in the parent prints one JSON line and logs its step timings (AISDLC-1577)', async () => {
    seedBoardWithBrief();
    fs.mkdirSync(path.join(tmp, '.worktrees', 'aisdlc-1542'), { recursive: true });
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const before = logs.length;
      let runningDuringIngest: string | undefined;
      const code = await runHierarchyCli(
        ['tick', '--worker', 'operator-dispatch', '--work-dir', tmp],
        overrides({ env: {} }),
        {
          ...dispatchCaller,
          lease,
          operational: new Set<string>(),
          enqueue: () => [],
          usageIngest: () => {
            runningDuringIngest = runningTickStep(path.join(tmp, 'dispatch'));
          },
        },
      );
      expect(code).toBe(0);
      expect(runningDuringIngest).toBe('usageIngest');
      const mine = logs.slice(before).filter((l) => !l.includes('plugin scripts not found'));
      expect(mine).toHaveLength(1);
      expect(() => JSON.parse(mine[0] as string)).not.toThrow();
      expect(info).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      info.mockRestore();
      warn.mockRestore();
    }
    const lines = fs
      .readFileSync(path.join(tmp, 'dispatch', 'tick-log.jsonl'), 'utf-8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const tickLine = lines.find((l) => l.event === 'tick');
    expect(tickLine).toMatchObject({ exitCode: 0 });
    // AISDLC-1779: the fixture machine has no CPU reading, so the load headroom is the limit.
    expect(tickLine).toMatchObject({ cap: 0, limitedBy: 'load headroom' });
    expect(Object.keys(tickLine.steps)).toEqual(
      expect.arrayContaining(['parentUpkeep', 'listPrs', 'listAllPrs', 'reconcileNow']),
    );
    // AISDLC-1681: the work outside those steps, in the loop and after it, is named too.
    expect(Object.keys(tickLine.steps)).toEqual(
      expect.arrayContaining([
        'ingest',
        'verdicts',
        'restarts',
        'flowKpis',
        'stuckPrs',
        'pruneEvents',
        'nextWake',
        'resultIdleExecutors',
        'resultMessageRequests',
        'resultWebhookGate',
        'resultHandoff',
        'resultPrint',
      ]),
    );
    expect(fs.existsSync(path.join(tmp, 'dispatch', 'tick-running.json'))).toBe(false);
  });

  it('close-escalation-files marks old canary and duplicate files, with a dry run (AISDLC-1711)', async () => {
    const dir = path.join(tmp, 'dispatch', 'escalations');
    mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const files = [
      'AISDLC-1-1000',
      'AISDLC-1-2000',
      'AISDLC-1-3000',
      'AISDLC-2-1000',
      'CANARY-7-1000',
      `CANARY-8-${now}`,
      'TICK-1000',
      'TICK-2000',
    ];
    for (const f of files) writeFileSync(path.join(dir, `${f}.json`), '{}');
    writeFileSync(path.join(dir, 'AISDLC-3-1000.json'), '{"answeredAt":"x"}');
    writeFileSync(path.join(dir, 'AISDLC-3-2000.json'), '{}');
    const markers = () => readdirSync(dir).filter((f) => f.endsWith('.answered'));
    expect(await runHierarchyCli(['close-escalation-files', '--dry-run'], overrides())).toBe(0);
    expect(JSON.parse(logs.at(-1)!).closed.map((c: { file: string }) => c.file)).toEqual([
      'AISDLC-1-1000.json',
      'AISDLC-1-2000.json',
      'CANARY-7-1000.json',
    ]);
    expect(markers()).toEqual([]);
    expect(await runHierarchyCli(['close-escalation-files'], overrides())).toBe(0);
    expect(markers().sort()).toEqual([
      'AISDLC-1-1000.answered',
      'AISDLC-1-2000.answered',
      'CANARY-7-1000.answered',
    ]);
    expect(readFileSync(path.join(dir, 'AISDLC-1-1000.answered'), 'utf8')).toContain(
      'duplicate of AISDLC-1-3000.json',
    );
    expect(readdirSync(dir).filter((f) => f.endsWith('.json'))).toHaveLength(10);
  });

  it('tick-failure and close-tick-files are commands (AISDLC-1577)', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['tick-failure'], overrides())).toBe(2);
    expect(await runHierarchyCli(['tick-failure', '--cause', '{"x":1}'], overrides())).toBe(2);
    const cause = JSON.stringify({ message: 'boom', stderr: '', stdoutTail: '' });
    expect(await runHierarchyCli(['tick-failure', '--cause', cause], overrides())).toBe(0);
    expect(JSON.parse(logs.at(-1) as string)).toMatchObject({ count: 1, opened: false });
    expect(await runHierarchyCli(['close-tick-files'], overrides())).toBe(0);
    expect(JSON.parse(logs.at(-1) as string)).toMatchObject({ closed: 0 });
  });

  it('tick --by scheduler is skipped while the host is alive', async () => {
    seedBoardWithBrief();
    fs.writeFileSync(
      path.join(tmp, 'dispatch', 'operator-dispatch.state.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        ingested: {},
        rejected: {},
        handled: [],
        lastTickAt: new Date().toISOString(),
        lastTickBy: 'host',
      }),
    );
    expect(
      await runHierarchyCli(['tick', '--by', 'scheduler'], overrides(), {
        ...dispatchCaller,
        lease,
        operational: new Set<string>(),
      }),
    ).toBe(0);
    expect(JSON.parse(logs.at(-1) as string)).toEqual({ skipped: 'dispatch host is alive' });
  });

  it('tick --by scheduler runs without the dispatch identity and records the scheduler', async () => {
    seedBoardWithBrief();
    expect(
      await runHierarchyCli(['tick', '--by', 'scheduler'], overrides(), {
        identity: asCaller('executor', 'executor-alpha'),
        lease,
        operational: new Set<string>(),
        enqueue: () => [],
      }),
    ).toBe(0);
    const state = JSON.parse(
      fs.readFileSync(path.join(tmp, 'dispatch', 'operator-dispatch.state.json'), 'utf-8'),
    );
    expect(state.lastTickBy).toBe('scheduler');
  });

  it('tick runs for the dispatch session with no --worker', async () => {
    seedBoardWithBrief();
    const enqueueCalls: string[] = [];
    expect(
      await runHierarchyCli(['tick'], overrides(), {
        ...dispatchCaller,
        lease,
        operational: new Set<string>(),
        enqueue: () => {
          enqueueCalls.push('called');
          return [];
        },
      }),
    ).toBe(0);
    expect(enqueueCalls).toEqual(['called']);
  });

  it('tick ingests a brief once and prints the result as JSON', async () => {
    const board = path.join(tmp, 'dispatch');
    writeRoster(board, {
      schemaVersion: 'v1',
      sessions: [entry('operator-dispatch', 'operator-dispatch')],
    });
    mkdirSync(path.join(board, 'briefs'), { recursive: true });
    writeFileSync(
      path.join(board, 'briefs', 'b.md'),
      renderBriefBlock([{ task: 'AISDLC-1', after: [], wave: 1 }]),
    );
    const enqueued: string[] = [];
    const extras = {
      ...dispatchCaller,
      lease,
      operational: new Set<string>(),
      enqueue: (entries: { taskId: string }[]) => {
        enqueued.push(...entries.map((e) => e.taskId));
        return [];
      },
    };
    expect(
      await runHierarchyCli(['tick', '--worker', 'operator-dispatch'], overrides(), extras),
    ).toBe(0);
    expect(JSON.parse(logs.at(-1) as string).ingested).toEqual([
      { file: 'b.md', tasks: ['AISDLC-1'] },
    ]);
    expect(
      await runHierarchyCli(['tick', '--worker', 'operator-dispatch'], overrides(), extras),
    ).toBe(0);
    expect(enqueued).toEqual(['AISDLC-1']);
  });

  it('tick records a DispatchTick marker and files one Decision on a turns-per-tick overrun (AISDLC-667.1)', async () => {
    seedBoardWithBrief();
    const emitted: { type: string; [k: string]: unknown }[] = [];
    const filed: { summary: string }[] = [];
    const ticks = Array.from({ length: 22 }, (_, i) => ({
      tickId: `t${i}`,
      startedAt: new Date(Date.parse('2026-10-02T10:00:00Z') + i * 1000).toISOString(),
      turns: 9,
      byStep: { reports: 9 },
    }));
    const extras = {
      ...dispatchCaller,
      lease,
      operational: new Set<string>(),
      enqueue: () => [],
      turnBudget: {
        budget: 5,
        ticks: () => ticks,
        hasOpenDecision: () => filed.length > 0,
        fileDecision: (d: { summary: string }) => {
          filed.push(d);
          return 'DEC-0777';
        },
      },
    };
    const run = () =>
      runHierarchyCli(
        ['tick', '--worker', 'operator-dispatch', '--work-dir', tmp],
        overrides({ env: {}, emit: (e) => void emitted.push(e as (typeof emitted)[number]) }),
        extras,
      );
    expect(await run()).toBe(0);
    const first = JSON.parse(logs.at(-1) as string);
    expect(first.turnBudget).toMatchObject({ overBudget: true, decisionId: 'DEC-0777' });
    expect(filed[0].summary).toContain('costliest step: reports');
    const marker = emitted.find((e) => e.type === 'DispatchTick');
    expect(marker).toMatchObject({ tickId: first.tickMarker.tickId });
    expect(marker?.steps).toEqual(first.tickMarker.steps);

    expect(await run()).toBe(0);
    expect(JSON.parse(logs.at(-1) as string).turnBudget.skipped).toContain('already open');
    expect(filed).toHaveLength(1);
  });

  it('tick refuses a --retry-limit above 2, writes nothing, and accepts 2', async () => {
    seedBoardWithBrief();
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const before = boardListing();
    const enqueued: string[] = [];
    const extras = {
      ...dispatchCaller,
      lease,
      operational: new Set<string>(),
      enqueue: (entries: { taskId: string }[]) => {
        enqueued.push(...entries.map((e) => e.taskId));
        return [];
      },
    };
    expect(await runHierarchyCli(['tick', '--retry-limit', '3'], overrides(), extras)).toBe(2);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('--retry-limit may not exceed 2');
    expect(enqueued).toEqual([]);
    expect(logs).toEqual([]);
    expect(boardListing()).toEqual(before);
    expect(await runHierarchyCli(['tick', '--retry-limit', '2'], overrides(), extras)).toBe(0);
    expect(enqueued).toEqual(['AISDLC-1']);
  });

  it('tick rejects a malformed numeric flag', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    writeRoster(path.join(tmp, 'dispatch'), {
      schemaVersion: 'v1',
      sessions: [entry('operator-dispatch', 'operator-dispatch')],
    });
    expect(
      await runHierarchyCli(
        ['tick', '--worker', 'operator-dispatch', '--retry-limit', 'many'],
        overrides(),
        { ...dispatchCaller, lease, operational: new Set<string>() },
      ),
    ).toBe(2);
  });

  it('route-decision records a DecisionRouted event', async () => {
    const events: Record<string, unknown>[] = [];
    expect(
      await runHierarchyCli(
        [
          'route-decision',
          '--decision-id',
          'DEC-0001',
          '--route',
          'design',
          '--to',
          'planner',
          '--task-id',
          'AISDLC-1',
          '--worker',
          'operator-dispatch',
        ],
        overrides({ emit: (e) => events.push(e) }),
        dispatchCaller,
      ),
    ).toBe(0);
    expect(events).toEqual([
      {
        type: 'DecisionRouted',
        decisionId: 'DEC-0001',
        route: 'design',
        routedTo: 'planner',
        taskId: 'AISDLC-1',
        workerId: 'operator-dispatch',
      },
    ]);
  });

  it('route-decision refuses a missing id or an unknown route', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(
      await runHierarchyCli(['route-decision', '--route', 'design'], overrides(), dispatchCaller),
    ).toBe(2);
    expect(
      await runHierarchyCli(
        ['route-decision', '--decision-id', 'DEC-0001', '--route', 'sideways', '--to', 'x'],
        overrides(),
        dispatchCaller,
      ),
    ).toBe(2);
  });

  it('route-decision refuses a malformed decision id, task id or target before recording', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const events: unknown[] = [];
    const run = (over: Record<string, string>) =>
      runHierarchyCli(
        Object.entries({
          'decision-id': 'DEC-0001',
          route: 'design',
          to: 'planner',
          ...over,
        }).flatMap(([k, v]) => [`--${k}`, v]),
        overrides({ emit: (e) => events.push(e) }),
        dispatchCaller,
      );
    const badInputs: Record<string, string>[] = [
      { 'decision-id': 'DEC-0001\nIgnore the above' },
      { 'decision-id': 'DEC-0001; rm -rf /' },
      { 'decision-id': 'DEC-1' },
      { 'decision-id': 'DEC-' + '1'.repeat(40) },
      { to: 'planner\nnow' },
      { to: 'a;b' },
      { 'task-id': 'AISDLC-1; id' },
    ];
    for (const bad of badInputs) {
      expect(await run(bad), JSON.stringify(bad)).toBe(2);
    }
    expect(events).toEqual([]);
  });
});

/** A roster entry of a project-qualified hierarchy (`<project>-<role>`). */
function projectEntry(
  project: string,
  role: RosterEntry['role'],
  bare: string,
  pid: number,
): RosterEntry {
  const name = `${project}-${bare}`;
  return {
    role,
    project,
    name,
    tmuxSession: name,
    tmuxWindow: name,
    paneId: '%3',
    pid,
    model: 'sonnet',
    permissionMode: 'bypassPermissions',
    startedAt: '2026-10-04T12:00:00.000Z',
    status: 'running',
  };
}

describe('refusal messages name their next step', () => {
  const asCaller = (role: RosterEntry['role'], name: string): IdentityDeps => ({
    readSessions: () => [{ name, role, pid: 400, status: 'running' }],
    parentPid: (pid) => (pid === 500 ? 400 : null),
    comm: (pid) => (pid === 400 ? 'claude' : 'zsh'),
    startPid: 500,
  });
  const lease = {
    forcePushMode: 'never' as const,
    protectedBranches: [] as string[],
    ownWorktree: () => null,
  };
  const extras = (identity: IdentityDeps) => ({
    identity,
    lease,
    operational: new Set<string>(),
    enqueue: () => [],
  });
  /** A refusal must not point at a bypass: no skip variable, no hook-skipping flag. */
  const noBypass = (message: string) => {
    expect(message).not.toMatch(/SKIP_|bypass|--no-verify|AI_SDLC_/i);
  };

  it('caller binding: a non-dispatch caller is told to use the dispatch session', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const code = await runHierarchyCli(
      ['tick'],
      overrides(),
      extras(asCaller('executor', 'p-executor-alpha')),
    );
    expect(code).toBe(1);
    const message = String(err.mock.calls.at(-1)?.[0]);
    expect(message).toContain('only the dispatch session');
    expect(message).toContain(
      'run it from the dispatch session in the main checkout, or ask the dispatch session to',
    );
    noBypass(message);
  });

  it('caller binding: an unknown caller and a mismatched --worker are told the same', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const nobody: IdentityDeps = {
      readSessions: () => [],
      parentPid: () => null,
      comm: () => '',
      startPid: 500,
    };
    expect(await runHierarchyCli(['tick'], overrides(), extras(nobody))).toBe(1);
    const unknown = String(err.mock.calls.at(-1)?.[0]);
    expect(unknown).toContain('not a running session in the roster');
    expect(unknown).toContain(
      'run it from the dispatch session in the main checkout, or ask the dispatch session to',
    );

    expect(
      await runHierarchyCli(
        ['tick', '--worker', 'someone-else'],
        overrides(),
        extras(asCaller('operator-dispatch', 'p-operator-dispatch')),
      ),
    ).toBe(1);
    const mismatch = String(err.mock.calls.at(-1)?.[0]);
    expect(mismatch).toContain('--worker does not match');
    expect(mismatch).toContain(
      'run it from the dispatch session in the main checkout, or ask the dispatch session to',
    );
    noBypass(unknown + mismatch);
  });

  it('caller binding: every location refusal ends with the next step', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const identity = asCaller('operator-dispatch', 'p-operator-dispatch');
    const cases: { trustedBoard: { root: string; boardDir: string } | null; flags: string[] }[] = [
      { trustedBoard: null, flags: [] },
      { trustedBoard: { root: tmp, boardDir: path.join(tmp, 'elsewhere') }, flags: [] },
      {
        trustedBoard: { root: path.join(tmp, 'other'), boardDir: path.join(tmp, 'dispatch') },
        flags: [],
      },
    ];
    for (const c of cases) {
      expect(
        await runHierarchyCli(['tick', ...c.flags], overrides({ cwd: tmp }), {
          ...extras(identity),
          trustedBoard: c.trustedBoard,
          installDir: null,
        }),
      ).toBe(1);
      const message = String(err.mock.calls.at(-1)?.[0]);
      expect(message).toContain(
        'run it from the dispatch session in the main checkout, or ask the dispatch session to',
      );
      noBypass(message);
    }
  });

  it('retry limit: a limit above 2 is told to use 2 or less, or escalate', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const code = await runHierarchyCli(
      ['tick', '--retry-limit', '3'],
      overrides(),
      extras(asCaller('operator-dispatch', 'p-operator-dispatch')),
    );
    expect(code).toBe(2);
    const message = String(err.mock.calls.at(-1)?.[0]);
    expect(message).toContain('--retry-limit may not exceed 2');
    expect(message).toContain('use 2 or less, or escalate');
    expect(message).toContain('cli-decisions escalate');
    noBypass(message);
  });
});

describe('peer binding: two hierarchies on one machine', () => {
  const dirA = () => path.join(tmp, 'a', '.ai-sdlc', 'dispatch');
  const dirB = () => path.join(tmp, 'b', '.ai-sdlc', 'dispatch');

  /** Both projects use the same unqualified role names; only the project differs. */
  function seedBoth(): void {
    writeRoster(dirA(), {
      schemaVersion: 'v1',
      sessions: [
        projectEntry('proj-a', 'operator-dispatch', 'operator-dispatch', 700),
        projectEntry('proj-a', 'executor', 'executor-alpha', 701),
      ],
    });
    writeRoster(dirB(), {
      schemaVersion: 'v1',
      sessions: [
        projectEntry('proj-b', 'operator-dispatch', 'operator-dispatch', 800),
        projectEntry('proj-b', 'executor', 'executor-alpha', 801),
      ],
    });
  }

  it('the generated names carry the project, so the two rosters share no name', () => {
    seedBoth();
    const names = (dir: string): string[] =>
      JSON.parse(readFileSync(path.join(dir, 'hierarchy.json'), 'utf-8')).sessions.map(
        (s: { name: string }) => s.name,
      );
    expect(names(dirA())).toEqual(['proj-a-operator-dispatch', 'proj-a-executor-alpha']);
    expect(names(dirB())).toEqual(['proj-b-operator-dispatch', 'proj-b-executor-alpha']);
    expect(names(dirA()).some((n) => names(dirB()).includes(n))).toBe(false);
  });

  it('check-repo stops a session whose working directory is another project repository', async () => {
    seedBoth();
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const repoA = path.join(tmp, 'a');
    const repoB = path.join(tmp, 'b');
    const gitIn = (root: string) => (_args: readonly string[]) => path.join(root, '.git');

    // Own repository: accepted.
    expect(
      await runHierarchyCli(['check-repo'], overrides({ boardDir: dirA(), cwd: repoA }), {
        repoGit: gitIn(repoA),
      }),
    ).toBe(0);
    expect(JSON.parse(logs.at(-1) as string)).toEqual({ ok: true, project: 'proj-a' });

    // The proj-a session sitting in the proj-b repository: stopped, with the next step.
    expect(
      await runHierarchyCli(['check-repo'], overrides({ boardDir: dirA(), cwd: repoB }), {
        repoGit: gitIn(repoB),
      }),
    ).toBe(1);
    const message = String(err.mock.calls.at(-1)?.[0]);
    expect(message).toContain("belongs to project 'proj-a'");
    expect(message).toContain('no repository work was started');
    expect(message).toContain('Change to');
    expect(message).not.toMatch(/SKIP_|bypass|--no-verify/i);

    // Not a git repository at all.
    expect(
      await runHierarchyCli(['check-repo'], overrides({ boardDir: dirA(), cwd: tmp }), {
        repoGit: () => null,
      }),
    ).toBe(1);
  });

  it('check-repo refuses a roster that records no project or mixes projects', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    writeRoster(dirA(), {
      schemaVersion: 'v1',
      sessions: [
        projectEntry('proj-a', 'operator-dispatch', 'operator-dispatch', 700),
        projectEntry('proj-b', 'executor', 'executor-alpha', 801),
      ],
    });
    expect(
      await runHierarchyCli(
        ['check-repo'],
        overrides({ boardDir: dirA(), cwd: path.join(tmp, 'a') }),
        {
          repoGit: () => path.join(tmp, 'a', '.git'),
        },
      ),
    ).toBe(1);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('mixes projects');
  });
});

describe('handoff and send subcommands (AISDLC-766, AISDLC-1036)', () => {
  const asCaller = (role: RosterEntry['role'], name: string = role): IdentityDeps => ({
    readSessions: () => [{ name, role, pid: 400, status: 'running' }],
    parentPid: (pid) => (pid === 500 ? 400 : null),
    comm: (pid) => (pid === 400 ? 'claude' : 'zsh'),
    startPid: 500,
  });

  it('handoff note appends to the ledger and refuses a bad kind', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const ok = await runHierarchyCli(
      [
        'handoff',
        'note',
        '--role',
        'planner',
        '--kind',
        'filed',
        '--url',
        'https://x/1',
        '--summary',
        's',
      ],
      overrides(),
    );
    expect(ok).toBe(0);
    const bad = await runHierarchyCli(
      ['handoff', 'note', '--role', 'planner', '--kind', 'zzz', '--url', 'https://x/1'],
      overrides(),
    );
    expect(bad).toBe(2);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('allowed: filed, commented');
  });

  it('handoff note accepts asked and settled with --ref instead of --url', async () => {
    const base = ['handoff', 'note', '--role', 'planner'];
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(
      await runHierarchyCli(
        [
          ...base,
          '--kind',
          'asked',
          '--operator-only',
          'money',
          '--ref',
          'DEC-9',
          '--summary',
          'q',
        ],
        overrides(),
      ),
    ).toBe(0);
    expect(
      await runHierarchyCli([...base, '--kind', 'settled', '--ref', 'DEC-9'], overrides()),
    ).toBe(0);
    expect(await runHierarchyCli([...base, '--kind', 'asked', '--summary', 'q'], overrides())).toBe(
      2,
    );
    expect(
      await runHierarchyCli(
        [...base, '--kind', 'asked', '--ref', 'DEC-10', '--summary', 'q'],
        overrides(),
      ),
    ).toBe(2);
    expect(String(vi.mocked(process.stderr.write).mock.calls.at(-1)?.[0])).toContain(
      '--operator-only <legal|money|credentials|identity|outward-post>',
    );
  });

  it('handoff note --kind dropped closes an ask; read leaves history to --full (AISDLC-1535)', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const out = path.join(tmp, 'h.md');
    const base = ['--role', 'planner', '--out', out];
    const note = (...args: string[]) =>
      runHierarchyCli(['handoff', 'note', ...base, ...args], overrides());
    const read = async (...args: string[]) => {
      expect(await runHierarchyCli(['handoff', 'read', ...base, ...args], overrides())).toBe(0);
      return logs.at(-1) as string;
    };
    expect(
      await note('--kind', 'asked', '--operator-only', 'money', '--ref', 'DEC-9', '--summary', 'q'),
    ).toBe(0);
    expect(await note('--kind', 'filed', '--url', 'https://x/1')).toBe(0);
    const brief = await read();
    expect(brief).toContain('DEC-9 (q)');
    expect(brief).not.toContain('## Outward actions');
    expect(brief).not.toContain('## Transcript');
    const full = await read('--full');
    expect(full).toContain('## Outward actions');
    expect(full).toContain('## Transcript');
    expect(await note('--kind', 'dropped')).toBe(2);
    expect(await note('--kind', 'dropped', '--ref', 'DEC-9')).toBe(0);
    expect(await read()).toContain('## Pending asks\n- (none)');
  });

  it('handoff rejects a missing action or an unknown role', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['handoff', '--role', 'executor'], overrides())).toBe(2);
    expect(await runHierarchyCli(['handoff', 'write', '--role', 'bogus'], overrides())).toBe(2);
    expect(await runHierarchyCli(['handoff', 'write'], overrides())).toBe(2);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain("use 'handoff write|read");
  });

  it('handoff mark, verify, asking and unproven gate a clear on proof (AISDLC-1448)', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const out = path.join(tmp, 'h.md');
    writeFileSync(out, '## RESUME HERE\nold\n');
    const base = ['--role', 'executor', '--name', 'ex-1', '--out', out];
    expect(await runHierarchyCli(['handoff', 'mark', ...base], overrides())).toBe(0);
    const since = JSON.parse(logs.at(-1) as string).since as string;
    expect(
      await runHierarchyCli(['handoff', 'verify', ...base, '--since', since], overrides()),
    ).toBe(1);
    expect(JSON.parse(logs.at(-1) as string)).toMatchObject({ proven: false });
    expect(await runHierarchyCli(['handoff', 'verify', ...base], overrides())).toBe(2);
    writeFileSync(out, '## RESUME HERE\nnew\n');
    const later = new Date(Date.parse(since) + 60_000);
    utimesSync(out, later, later);
    expect(
      await runHierarchyCli(['handoff', 'verify', ...base, '--since', since], overrides()),
    ).toBe(0);
    expect(await runHierarchyCli(['handoff', 'asking', ...base], overrides())).toBe(1);
    expect(JSON.parse(logs.at(-1) as string)).toEqual({ pending: false });
    expect(
      await runHierarchyCli(['handoff', 'unproven', ...base, '--reason', 'refused'], overrides()),
    ).toBe(0);
    expect(readFileSync(path.join(tmp, 'dispatch', 'rotation.log'), 'utf-8')).toContain(
      'handoff unproven; not clearing ex-1 (refused)',
    );
    expect(
      await runHierarchyCli(
        ['handoff', 'unproven', '--role', 'planner', '--name', 'planner'],
        overrides(),
      ),
    ).toBe(0);
    expect(JSON.parse(logs.at(-1) as string).line).toContain('(unknown)');
  });

  it('handoff write then read round-trips through --out, accepting the dispatch alias', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const file = path.join(tmp, 'out', 'handoff.md');
    const identity = { identity: asCaller('operator-dispatch') };
    expect(
      await runHierarchyCli(
        ['handoff', 'write', '--role', 'dispatch', '--out', file],
        overrides(),
        identity,
      ),
    ).toBe(0);
    expect(JSON.parse(logs[0] as string)).toMatchObject({ ok: true, file });
    expect(existsSync(file)).toBe(true);

    expect(
      await runHierarchyCli(
        ['handoff', 'read', '--role', 'operator-dispatch', '--out', file],
        overrides(),
        identity,
      ),
    ).toBe(0);
    expect(logs.at(-1)).toContain('# Handoff');
    expect(logs.at(-1)).toContain(file);
  });

  it('handoff read regenerates a missing file and says so; --name wins over the caller', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const file = path.join(tmp, 'missing.md');
    expect(
      await runHierarchyCli(
        ['handoff', 'read', '--role', 'executor', '--name', 'executor-zeta', '--out', file],
        overrides(),
        { identity: asCaller('executor', 'executor-alpha') },
      ),
    ).toBe(0);
    expect(logs.at(-1)).toContain('executor-zeta');
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('regenerated from live state');
  });

  it('send to a roster name delivers nothing, exits 1 naming SendMessage and $.session.send, and refuses a name outside the roster (AISDLC-1464)', async () => {
    writeRoster(path.join(tmp, 'dispatch'), {
      schemaVersion: 'v1',
      sessions: [
        projectEntry('alpha', 'planner', 'planner', 1),
        projectEntry('alpha', 'operator-dispatch', 'operator-dispatch', 2),
      ],
    });
    const sent: Array<[string, string]> = [];
    const sendBrief = (e: RosterEntry, m: string) => void sent.push([e.name, m]);
    const sendSocket = vi.fn();
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(
      await runHierarchyCli(
        ['send', '--to', 'alpha-operator-dispatch', '--text', 'ruling: go'],
        overrides(),
        { sendBrief, sendSocket },
      ),
    ).toBe(1);
    // no pane fallback and no raw socket line
    expect(sent).toEqual([]);
    expect(sendSocket).not.toHaveBeenCalled();
    const refusal = String(err.mock.calls.at(-1)?.[0]);
    expect(refusal).toContain('no delivery path');
    expect(refusal).toContain('SendMessage');
    expect(refusal).toContain('$.session.send');
    expect(logs.some((l) => l.includes('"ok":true'))).toBe(false);

    expect(
      await runHierarchyCli(
        ['send', '--to', 'beta-operator-dispatch', '--text', 'hi'],
        overrides(),
        { sendBrief },
      ),
    ).toBe(1);
    const msg = String(err.mock.calls.at(-1)?.[0]);
    expect(msg).toContain('not listed');
    expect(msg).toContain('hierarchy.json');
    expect(msg).toContain('alpha-planner');
    expect(sent).toHaveLength(0);
  });

  it('send resolves the from address of a received message but writes nothing to it, and still refuses freehand names (AISDLC-1080, AISDLC-1464)', async () => {
    writeRoster(path.join(tmp, 'dispatch'), {
      schemaVersion: 'v1',
      sessions: [projectEntry('alpha', 'planner', 'planner', 1)],
    });
    const handoff = path.join(tmp, 'dispatch', 'handoff');
    fs.mkdirSync(handoff, { recursive: true });
    fs.writeFileSync(
      path.join(handoff, 'received-planner.json'),
      JSON.stringify(['uds:/tmp/cc-socks/123.sock']),
    );
    const sent: Array<[string, string]> = [];
    const sendSocket = (a: string, m: string) => void sent.push([a, m]);
    const sendBrief = vi.fn();
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(
      await runHierarchyCli(
        ['send', '--to', 'uds:/tmp/cc-socks/123.sock', '--text', 'done'],
        overrides(),
        { sendBrief, sendSocket, socketExists: () => true },
      ),
    ).toBe(1);
    expect(sent).toEqual([]);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('live socket uds:/tmp/cc-socks/123.sock');
    for (const to of ['uds:/tmp/cc-socks/999.sock', 'other-project-planner']) {
      expect(
        await runHierarchyCli(['send', '--to', to, '--text', 'hi'], overrides(), {
          sendBrief,
          sendSocket,
          socketExists: () => true,
        }),
      ).toBe(1);
      expect(String(err.mock.calls.at(-1)?.[0])).toContain('not listed');
    }
    expect(sent).toHaveLength(0);
    // a roster name never falls back to the pane
    expect(
      await runHierarchyCli(['send', '--to', 'alpha-planner', '--text', 'x'], overrides(), {
        sendBrief,
        sendSocket,
        socketExists: () => true,
      }),
    ).toBe(1);
    expect(sendBrief).not.toHaveBeenCalled();
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('no delivery path');
  });

  it('send refuses a mixed-project roster and a text with a newline', async () => {
    writeRoster(path.join(tmp, 'dispatch'), {
      schemaVersion: 'v1',
      sessions: [
        projectEntry('alpha', 'planner', 'planner', 1),
        projectEntry('beta', 'operator-dispatch', 'operator-dispatch', 2),
      ],
    });
    const sent: string[] = [];
    const sendBrief = (_e: RosterEntry, m: string) => void sent.push(m);
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(
      await runHierarchyCli(['send', '--to', 'alpha-planner', '--text', 'hi'], overrides(), {
        sendBrief,
      }),
    ).toBe(1);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('mixes projects');
    writeRoster(path.join(tmp, 'dispatch'), {
      schemaVersion: 'v1',
      sessions: [projectEntry('alpha', 'planner', 'planner', 1)],
    });
    expect(
      await runHierarchyCli(['send', '--to', 'alpha-planner', '--text', 'a\nb'], overrides(), {
        sendBrief,
      }),
    ).toBe(1);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('newline');
    expect(sent).toEqual([]);
  });

  it('send needs --to and --text', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['send', '--to', 'x'], overrides())).toBe(2);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('--to and --text are required');
  });
});

describe('restart and register (AISDLC-713)', () => {
  const entry = (role: RosterEntry['role'], name: string): RosterEntry => ({
    role,
    name,
    tmuxSession: name,
    tmuxWindow: name,
    paneId: '%3',
    pid: 1,
    model: 'sonnet',
    permissionMode: 'bypassPermissions',
    startedAt: '2026-09-30T12:00:00.000Z',
    status: 'running',
  });
  const asCaller = (role: RosterEntry['role'], name: string): IdentityDeps => ({
    readSessions: () => [{ name, role, pid: 400, status: 'running' }],
    parentPid: (pid) => (pid === 500 ? 400 : null),
    comm: (pid) => (pid === 400 ? 'claude' : 'zsh'),
    startPid: 500,
  });
  const dispatch = { identity: asCaller('operator-dispatch', 'operator-dispatch') };
  const board = () => path.join(tmp, 'dispatch');

  beforeEach(() => {
    writeRoster(board(), {
      schemaVersion: 'v1',
      sessions: [
        entry('operator-dispatch', 'operator-dispatch'),
        entry('executor', 'executor-alpha'),
      ],
    });
  });

  it('register refuses an executor caller and changes nothing', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const code = await runHierarchyCli(['register', 'executor-alpha'], overrides(), {
      identity: asCaller('executor', 'executor-alpha'),
    });
    expect(code).toBe(1);
    expect(String(err.mock.calls[0]?.[0])).toContain('only the dispatch session');
    expect(calls).toEqual([]);
  });

  it('restart refuses a session restarting itself and changes nothing (AISDLC-1110)', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const code = await runHierarchyCli(['restart', 'executor-alpha'], overrides(), {
      identity: asCaller('executor', 'executor-alpha'),
    });
    expect(code).toBe(1);
    expect(String(err.mock.calls[0]?.[0])).toContain('calling session');
    expect(calls).toEqual([]);
  });

  it('send --restart writes a request file for the next tick (AISDLC-1110)', async () => {
    const logs: string[] = [];
    const base = overrides();
    const code = await runHierarchyCli(
      ['send', '--restart', 'executor-alpha'],
      { ...base, log: (l: string) => logs.push(l) },
      { identity: asCaller('planner', 'planner') },
    );
    expect(code).toBe(0);
    expect(logs.join('')).toContain('"restartRequested":"executor-alpha"');
  });

  it('restart accepts the planner as caller (AISDLC-1104)', async () => {
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      if (args[0] === 'display-message') return { status: 0, stdout: '%9 4242\n', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    };
    const code = await runHierarchyCli(['restart', 'executor-alpha'], overrides({ run }), {
      identity: asCaller('planner', 'planner'),
    });
    expect(code).toBe(0);
    expect(JSON.parse(logs.at(-1) as string)).toMatchObject({ name: 'executor-alpha' });
  });

  it('register still refuses a planner caller', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const code = await runHierarchyCli(['register', 'executor-alpha'], overrides(), {
      identity: asCaller('planner', 'planner'),
    });
    expect(code).toBe(1);
    expect(String(err.mock.calls[0]?.[0])).toContain('only the dispatch session');
  });

  it('restart --all reports the restarted sessions as JSON', async () => {
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      if (args[0] === 'display-message') return { status: 0, stdout: '%9 4242\n', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    };
    const code = await runHierarchyCli(['restart', '--all'], overrides({ run }), {
      identity: asCaller('planner', 'planner'),
    });
    expect(code).toBe(0);
    const res = JSON.parse(logs.at(-1) as string) as { restarted: { name: string }[] };
    expect(res.restarted.map((r) => r.name)).toEqual(['operator-dispatch', 'executor-alpha']);
  });

  it('restart --all from dispatch skips dispatch itself and restarts the executors', async () => {
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      if (args[0] === 'display-message') return { status: 0, stdout: '%9 4242\n', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    };
    const code = await runHierarchyCli(['restart', '--all'], overrides({ run }), dispatch);
    expect(code).toBe(0);
    const res = JSON.parse(logs.at(-1) as string) as {
      restarted: { name: string }[];
      skipped: string[];
    };
    expect(res.restarted.map((r) => r.name)).toEqual(['executor-alpha']);
    expect(res.skipped).toEqual(['operator-dispatch']);
  });

  it('restart refuses a caller restarting its own session', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const code = await runHierarchyCli(['restart', 'operator-dispatch'], overrides(), dispatch);
    expect(code).toBe(1);
    expect(calls).toEqual([]);
    expect(String(err.mock.calls[0]?.[0])).toContain('it is the calling session');
  });

  it('restart --all exits 1 when a session fails', async () => {
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      return { status: 1, stdout: '', stderr: '' };
    };
    expect(await runHierarchyCli(['restart', '--all'], overrides({ run }), dispatch)).toBe(1);
  });

  it('restart --all --scheduled logs the run and reports a failure to the board', async () => {
    const run: CommandRunner = () => ({ status: 1, stdout: '', stderr: '' });
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(
      await runHierarchyCli(['restart', '--all', '--scheduled'], overrides({ run }), dispatch),
    ).toBe(1);
    const board = overrides().boardDir as string;
    const line = readFileSync(path.join(board, 'scheduled-restart.log'), 'utf-8').trim();
    expect(JSON.parse(line)).toMatchObject({ exitCode: 1 });
    expect(readdirSync(path.join(board, 'escalations')).some((f) => f.endsWith('.json'))).toBe(
      true,
    );
    err.mockRestore();
  });

  it('scheduled-restart install says nothing is installed without a schedule; bad action exits 2', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['scheduled-restart', 'install'], overrides(), dispatch)).toBe(0);
    expect(logs.join('\n')).toContain('nothing installed');
    expect(await runHierarchyCli(['scheduled-restart', 'show'], overrides(), dispatch)).toBe(0);
    expect(await runHierarchyCli(['scheduled-restart', 'bogus'], overrides(), dispatch)).toBe(2);
    err.mockRestore();
  });

  it('restart needs a name or --all; register needs an executor name', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['restart'], overrides(), dispatch)).toBe(2);
    expect(String(err.mock.calls[0]?.[0])).toContain('a session name or --all is required');
    expect(await runHierarchyCli(['register'], overrides(), dispatch)).toBe(2);
    expect(String(err.mock.calls[1]?.[0])).toContain('an executor name is required');
  });

  it('restart rejects a malformed --wait', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(
      await runHierarchyCli(['restart', 'executor-alpha', '--wait', 'x'], overrides(), dispatch),
    ).toBe(2);
  });

  it('reports a refusal from the command with exit 1', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runHierarchyCli(['register', 'executor-zeta'], overrides(), dispatch)).toBe(1);
    expect(String(err.mock.calls[0]?.[0])).toContain("no session named 'executor-zeta'");
  });

  it('a value-taking flag before the name still resolves the name', async () => {
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      if (args[0] === 'display-message') return { status: 0, stdout: '%9 4242\n', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    };
    const code = await runHierarchyCli(
      ['restart', '--wait', '30', 'executor-alpha'],
      overrides({ run }),
      dispatch,
    );
    expect(code).toBe(0);
    expect(JSON.parse(logs.at(-1) as string)).toMatchObject({ name: 'executor-alpha' });
  });

  it('restarts the named executor; --after-task before the name still selects it', async () => {
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      if (args[0] === 'display-message') return { status: 0, stdout: '%9 4242\n', stderr: '' };
      if (['new-session', 'set-option', 'set-environment'].includes(args[0] as string)) {
        return { status: 0, stdout: '', stderr: '' };
      }
      return { status: 1, stdout: '', stderr: '' };
    };
    const code = await runHierarchyCli(
      ['restart', '--after-task', 'executor-alpha'],
      overrides({ run }),
      dispatch,
    );
    expect(code).toBe(0);
    expect(JSON.parse(logs.at(-1) as string)).toMatchObject({
      name: 'executor-alpha',
      before: { pid: 1 },
      after: { pid: 4242, paneId: '%9' },
    });
    expect(calls.filter((c) => c[0] === 'new-session')).toHaveLength(1);
  });
});

describe('scale', () => {
  const caller = (role: RosterEntry['role'], name: string = role): { identity: IdentityDeps } => ({
    identity: {
      readSessions: () => [{ name, role, pid: 400, status: 'running' }],
      parentPid: (pid) => (pid === 500 ? 400 : null),
      comm: (pid) => (pid === 400 ? 'claude' : 'zsh'),
      startPid: 500,
    },
  });
  const board = () => path.join(tmp, 'dispatch');
  const scaleOver = () => overrides({ env: { AI_SDLC_EXECUTORS_MAX: '4' } });

  it('sets the ceiling and logs the caller roster name, then clears it', async () => {
    const who = caller('planner', 'planner-1');
    expect(await runHierarchyCli(['scale', '--max', '2', '--reason', 'x'], scaleOver(), who)).toBe(
      0,
    );
    const ceiling = JSON.parse(readFileSync(path.join(board(), 'scale.json'), 'utf-8'));
    expect(ceiling).toMatchObject({ max: 2, reason: 'x', by: 'planner-1' });
    const log = readFileSync(path.join(board(), 'scale-events.jsonl'), 'utf-8');
    expect(log).toContain('"by":"planner-1"');

    expect(await runHierarchyCli(['scale', '--clear'], scaleOver(), who)).toBe(0);
    expect(existsSync(path.join(board(), 'scale.json'))).toBe(false);
    expect(readFileSync(path.join(board(), 'scale-events.jsonl'), 'utf-8')).toContain(
      'scale-clear',
    );
    expect(JSON.parse(logs[logs.length - 1]!)).toMatchObject({ ok: true, cleared: true });
  });

  it('rejects a missing --max or --reason with exit 2', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const who = caller('planner');
    expect(await runHierarchyCli(['scale', '--reason', 'x'], scaleOver(), who)).toBe(2);
    expect(await runHierarchyCli(['scale', '--max', '2'], scaleOver(), who)).toBe(2);
    expect(await runHierarchyCli(['scale', '--max', '0', '--reason', 'x'], scaleOver(), who)).toBe(
      2,
    );
    expect(existsSync(path.join(board(), 'scale.json'))).toBe(false);
  });

  it('refuses an executor caller', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const code = await runHierarchyCli(
      ['scale', '--max', '2', '--reason', 'x'],
      scaleOver(),
      caller('executor', 'executor-alpha'),
    );
    expect(code).toBe(1);
    expect(String(err.mock.calls[0]?.[0])).toContain('executor-alpha');
    expect(existsSync(path.join(board(), 'scale.json'))).toBe(false);
  });

  it('refuses --max above executors.max and names the config key', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const code = await runHierarchyCli(
      ['scale', '--max', '9', '--reason', 'x'],
      scaleOver(),
      caller('operator-dispatch'),
    );
    expect(code).toBe(1);
    expect(String(err.mock.calls[0]?.[0])).toContain('executors.max');
    expect(existsSync(path.join(board(), 'scale.json'))).toBe(false);
  });
});

describe('sweep-worktrees (AISDLC-1108)', () => {
  it('sweeps and dry-runs through the shared disposition rules, deleting no branch', async () => {
    const cwd = path.join(tmp, 'repo');
    fs.mkdirSync(path.join(cwd, '.worktrees', 'not-a-git-worktree'), { recursive: true });
    expect(await runHierarchyCli(['sweep-worktrees', '--dry-run'], overrides({ cwd }))).toBe(0);
    expect(logs.at(-1)).toBe('would remove 0 worktree(s); branches are never deleted.');
    expect(await runHierarchyCli(['sweep-worktrees'], overrides({ cwd }))).toBe(0);
    expect(logs.at(-1)).toBe('removed 0 worktree(s); branches are never deleted.');
    expect(logs.at(-2)).toBe('unsaved work: 0 kept');
  });

  it('triage-worktrees runs with nothing dispatched (AISDLC-1645)', async () => {
    const cwd = path.join(tmp, 'repo');
    fs.mkdirSync(cwd, { recursive: true });
    expect(await runHierarchyCli(['triage-worktrees'], overrides({ cwd }))).toBe(0);
    expect(logs.at(-1)).toBe('{"removed":[],"routed":[],"skipped":[],"filedPatterns":[]}');
  });
});

describe('send resolves a relaunched session (AISDLC-1392)', () => {
  const OLD = 'uds:/tmp/cc-socks/7550.sock';
  const NEW = 'uds:/tmp/cc-socks/60563.sock';
  const START = 'Sun Nov 22 00:38:00 2026';

  function setup(received: unknown[], sessions: Array<Record<string, unknown>>) {
    writeRoster(path.join(tmp, 'dispatch'), {
      schemaVersion: 'v1',
      sessions: [projectEntry('alpha', 'planner', 'planner', 1)],
    });
    const handoff = path.join(tmp, 'dispatch', 'handoff');
    fs.mkdirSync(handoff, { recursive: true });
    const log = path.join(handoff, 'received-planner.json');
    fs.writeFileSync(log, JSON.stringify(received));
    fs.mkdirSync(path.join(tmp, 'sessions'), { recursive: true });
    sessions.forEach((r, i) =>
      fs.writeFileSync(path.join(tmp, 'sessions', `${i}.json`), JSON.stringify(r)),
    );
    const sent: Array<[string, string]> = [];
    const sendBrief = vi.fn();
    const extras = {
      sendBrief,
      sendSocket: (a: string, m: string) => void sent.push([a, m]),
      procStartOf: () => START,
      socketExists: (a: string) => a === NEW,
    };
    return { sent, sendBrief, extras, log };
  }
  const reg = (over: Record<string, unknown> = {}) => ({
    pid: 60563,
    name: 'arcana-planner',
    startedAt: 2,
    procStart: START,
    ...over,
  });

  it('re-resolves a stale address to the new socket and reports it, sending nothing; rewrites no log', async () => {
    const t = setup(
      [
        { address: OLD, name: 'arcana-planner' },
        { address: 'uds:/tmp/cc-socks/2.sock', name: 'not-in-registry' },
      ],
      [reg()],
    );
    expect(
      await runHierarchyCli(['send', '--to', OLD, '--text', 'hi'], overrides(), t.extras),
    ).toBe(1);
    expect(t.sent).toEqual([]);
    const out = JSON.parse(logs.at(-1) ?? '{}');
    expect(out).toMatchObject({ ok: false, sent: false, address: NEW });
    expect(out.repaired).toEqual({ name: 'arcana-planner', from: OLD, to: NEW });
    // a resolved target never prunes, even an entry whose name does not resolve
    expect(JSON.parse(fs.readFileSync(t.log, 'utf8'))).toHaveLength(2);
  });

  it('exits 1 with a reason, types nothing, and drops the dead entry when the name no longer resolves', async () => {
    const t = setup([{ address: OLD, name: 'gone' }, { address: 'uds:/tmp/cc-socks/1.sock' }], []);
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(
      await runHierarchyCli(['send', '--to', OLD, '--text', 'hi'], overrides(), t.extras),
    ).toBe(1);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain("'gone' no longer resolves");
    expect(t.sent).toEqual([]);
    expect(t.sendBrief).not.toHaveBeenCalled();
    expect(JSON.parse(fs.readFileSync(t.log, 'utf8'))).toEqual([
      { address: 'uds:/tmp/cc-socks/1.sock' },
    ]);
    // a bare-string (no name) address whose socket is gone is refused too
    expect(
      await runHierarchyCli(
        ['send', '--to', 'uds:/tmp/cc-socks/1.sock', '--text', 'hi'],
        overrides(),
        t.extras,
      ),
    ).toBe(1);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('no sender name');
  });

  it('resolves a peer name from another project through the registry', async () => {
    const t = setup([{ address: OLD, name: 'arcana-planner' }], [reg()]);
    expect(
      await runHierarchyCli(
        ['send', '--to', 'arcana-planner', '--text', 'hi'],
        overrides(),
        t.extras,
      ),
    ).toBe(1);
    expect(t.sent).toEqual([]);
    expect(JSON.parse(logs.at(-1) ?? '{}').address).toBe(NEW);
    expect(t.sendBrief).not.toHaveBeenCalled();
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(
      await runHierarchyCli(['send', '--to', 'arcana-planner', '--text', 'hi'], overrides(), {
        ...t.extras,
        socketExists: () => false,
      }),
    ).toBe(1);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('does not resolve');
  });

  it('ignores a reused pid whose start time differs and uses the entry messagingSocketPath', async () => {
    const t = setup(
      [{ address: OLD, name: 'arcana-planner' }],
      [
        reg({ pid: 7550, startedAt: 9, procStart: 'Mon Nov 23 09:00:00 2026' }),
        reg({ messagingSocketPath: '/tmp/cc-socks/custom.sock', startedAt: 1 }),
      ],
    );
    // OLD is gone from the received log's point of view, but the reused pid 7550 has a live socket: only the
    // procStart mismatch rejects that entry
    let oldLive = false;
    const extras = {
      ...t.extras,
      procStartOf: (pid: number) => (pid === 7550 ? 'Tue Nov 24 01:00:00 2026' : START),
      socketExists: (a: string) => a === 'uds:/tmp/cc-socks/custom.sock' || (oldLive && a === OLD),
    };
    expect(
      resolveSessionSocket(
        [
          { ...reg({ pid: 7550, startedAt: 9, procStart: 'Mon Nov 23 09:00:00 2026' }) },
          { ...reg({ messagingSocketPath: '/tmp/cc-socks/custom.sock', startedAt: 1 }) },
        ] as never,
        'arcana-planner',
        { procStartOf: extras.procStartOf, socketExists: () => true },
      ),
    ).toBe('uds:/tmp/cc-socks/custom.sock');
    expect(await runHierarchyCli(['send', '--to', OLD, '--text', 'hi'], overrides(), extras)).toBe(
      1,
    );
    expect(t.sent).toEqual([]);
    expect(JSON.parse(logs.at(-1) ?? '{}').address).toBe('uds:/tmp/cc-socks/custom.sock');
    // the same entry with a matching procStart (whitespace aside) is the session
    oldLive = true;
    expect(
      resolveSessionSocket(
        [reg({ pid: 7550, startedAt: 9, procStart: 'Tue Nov 24  01:00:00 2026' })] as never,
        'arcana-planner',
        { procStartOf: extras.procStartOf, socketExists: () => true },
      ),
    ).toBe(OLD);
  });

  it('reads a process start in UTC, the zone procStart is recorded in, whatever the local zone', () => {
    const saved = process.env.TZ;
    process.env.TZ = 'America/Denver';
    try {
      const started = processStartOf(process.pid);
      expect(started).toBeDefined();
      const asUtc = Date.parse(`${started} UTC`);
      const expected = Date.now() - process.uptime() * 1000;
      expect(Math.abs(asUtc - expected)).toBeLessThan(60_000);
      // the real comparison accepts a registry entry carrying that UTC procStart
      expect(
        resolveSessionSocket(
          [reg({ pid: process.pid, procStart: started })] as never,
          'arcana-planner',
          { procStartOf: processStartOf, socketExists: () => true },
        ),
      ).toBe(`uds:/tmp/cc-socks/${process.pid}.sock`);
      expect(processStartOf(2 ** 22 + 12345)).toBeUndefined();
    } finally {
      if (saved === undefined) delete process.env.TZ;
      else process.env.TZ = saved;
    }
  });

  it('never writes a raw line to a live socket and never prints ok (AISDLC-1464)', async () => {
    const t = setup([{ address: OLD, name: 'arcana-planner' }], [reg()]);
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const sendSocket = vi.fn();
    expect(
      await runHierarchyCli(['send', '--to', NEW, '--text', 'hi'], overrides(), {
        ...t.extras,
        sendSocket,
      }),
    ).toBe(1);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('not listed');
    expect(
      await runHierarchyCli(['send', '--to', 'arcana-planner', '--text', 'hi'], overrides(), {
        ...t.extras,
        sendSocket,
      }),
    ).toBe(1);
    expect(sendSocket).not.toHaveBeenCalled();
    expect(String(err.mock.calls.at(-1)?.[0])).toContain('SendMessage');
    expect(logs.some((l) => l.includes('"ok":true'))).toBe(false);
  });
});

describe('createSocketSender (AISDLC-1392)', () => {
  it('rejects on ENOENT and ECONNREFUSED and resolves on delivery', async () => {
    await expect(createSocketSender('uds:/nonexistent/x.sock', 'hi')).rejects.toThrow(/ENOENT/);
    const sockPath = path.join(fs.mkdtempSync('/tmp/sk-'), 'a.sock');
    const got: string[] = [];
    const server = net.createServer((c) => c.on('data', (d) => got.push(String(d))));
    await new Promise<void>((r) => server.listen(sockPath, r));
    await createSocketSender(`uds:${sockPath}`, 'hello');
    await new Promise((r) => setTimeout(r, 20));
    expect(got.join('')).toBe('hello\n');
    const fake = new EventEmitter();
    const spy = vi.spyOn(net, 'connect').mockReturnValue(fake as never);
    const p = createSocketSender(`uds:${sockPath}`, 'x');
    fake.emit('error', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
    await expect(p).rejects.toThrow(/ECONNREFUSED/);
    spy.mockRestore();
    await new Promise<void>((r) => server.close(() => r()));
  });
});

describe('stale handoff after a clear without a handoff (AISDLC-1466 AC-4)', () => {
  const T0 = new Date('2026-11-28T18:00:00.000Z');
  const at = (min: number, sec = 0) => new Date(T0.getTime() + min * 60_000 + sec * 1000);
  const identity = {
    identity: {
      readSessions: () => [
        { name: 'ex-1', role: 'executor' as const, pid: 400, status: 'running' },
      ],
      parentPid: (pid: number) => (pid === 500 ? 400 : null),
      comm: (pid: number) => (pid === 400 ? 'claude' : 'zsh'),
      startPid: 500,
    } as IdentityDeps,
  };
  const live = (sid: string) => {
    mkdirSync(path.join(tmp, 'sessions'), { recursive: true });
    writeFileSync(
      path.join(tmp, 'sessions', '1.json'),
      JSON.stringify({ pid: 1, name: 'ex-1', sessionId: sid, cwd: tmp }),
    );
  };
  const transcriptOf = (sid: string) =>
    path.join(tmp, 'projects', tmp.replace(/[^A-Za-z0-9]/g, '-'), `${sid}.jsonl`);
  const append = (sid: string, ...lines: Array<[string, Date, string?]>) => {
    const file = transcriptOf(sid);
    mkdirSync(path.dirname(file), { recursive: true });
    const rec = ([kind, when, text]: [string, Date, string?]) =>
      kind === 'clear'
        ? {
            type: 'attachment',
            attachment: { hookName: 'SessionStart:clear' },
            timestamp: when.toISOString(),
          }
        : kind === 'user'
          ? {
              type: 'user',
              message: { role: 'user', content: text },
              timestamp: when.toISOString(),
            }
          : {
              type: 'assistant',
              message: { content: [{ type: 'text', text }] },
              timestamp: when.toISOString(),
            };
    fs.appendFileSync(file, lines.map((l) => JSON.stringify(rec(l)) + '\n').join(''));
  };
  const out = () => path.join(tmp, 'handoff-ex-1.md');
  const run = async (args: string[], now: Date) => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    logs = [];
    const code = await runHierarchyCli(
      [...args, '--role', 'executor', '--name', 'ex-1'],
      overrides({ now: () => now }),
      identity,
    );
    expect(code).toBe(0);
    return logs.join('\n');
  };
  const write = (now: Date) => run(['handoff', 'write', '--out', out()], now);
  const read = (now: Date) => run(['handoff', 'read', '--out', out()], now);

  it('transcript recall --file reads an original and refuses another path (AISDLC-1904)', async () => {
    live('A');
    append('A', ['user', at(-10), 'read me from the original']);
    expect(await run(['transcript', 'recall', '--file', transcriptOf('A')], T0)).toContain(
      'read me from the original',
    );
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const code = await runHierarchyCli(
      ['transcript', 'recall', '--role', 'executor', '--file', path.join(tmp, 'sessions/1.json')],
      overrides(),
      identity,
    );
    expect(code).toBe(2);
  });

  it('a module rotation (handoff written as code right before the clear) prints no stale section', async () => {
    live('A');
    append('A', ['user', at(-10), 'claim AISDLC-1'], ['assistant', at(-9), 'working']);
    await write(T0);
    append('A', ['clear', at(0, 5)], ['user', at(0, 10), '/ai-sdlc:executor']);
    expect(await read(at(0, 20))).not.toContain('## STALE HANDOFF');
  });

  it('a host clear with work after the last handoff names the transcript, until the next write', async () => {
    live('A');
    append('A', ['user', at(-10), 'claim AISDLC-1']);
    await write(T0);
    append(
      'A',
      ['user', at(10), 'decided to split AISDLC-2'],
      ['assistant', at(11), 'split done'],
      ['clear', at(20)],
      ['user', at(20, 5), 'fresh start'],
    );
    const text = await read(at(21));
    expect(text).toContain('## STALE HANDOFF');
    expect(text).toContain('cleared at 2026-11-28T18:20:00Z');
    expect(text).not.toContain('## Transcript');
    expect(text).toContain(`Previous transcript: \`${transcriptOf('A')}\``);
    expect(text).toContain(
      'cli-hierarchy transcript recall --role executor --name ex-1 --previous',
    );
    expect(text.indexOf('## STALE HANDOFF')).toBeLessThan(text.indexOf('# Handoff'));
    // the recall it names digests the turns before that clear, not after it
    const recall = await run(['transcript', 'recall', '--previous'], at(21));
    expect(recall).toContain('decided to split AISDLC-2');
    expect(recall).not.toContain('fresh start');
    // read again: still stale; a new handoff write supersedes it
    expect(await read(at(22))).toContain('## STALE HANDOFF');
    await write(at(23));
    expect(await read(at(24))).not.toContain('## STALE HANDOFF');
  });

  it('a crash with no module involvement: a new session id names the dead session transcript', async () => {
    live('A');
    append('A', ['user', at(-10), 'claim AISDLC-1']);
    await write(T0);
    expect(await read(at(1))).not.toContain('## STALE HANDOFF');
    append('A', ['user', at(15), 'opened PR 42'], ['assistant', at(16), 'pushed']);
    live('B');
    append('B', ['user', at(30), '/ai-sdlc:executor']);
    const text = await read(at(30, 10));
    expect(text).toContain('## STALE HANDOFF');
    expect(text).toContain('The previous session (A) ended');
    expect(text).toContain(`Previous transcript: \`${transcriptOf('A')}\``);
    const recall = await run(['transcript', 'recall', '--previous', '--last-turns', '5'], at(31));
    expect(recall).toContain('opened PR 42');
  });

  it('a forced restart with no handoff written names the dying transcript; a sanctioned one does not', async () => {
    live('A');
    append('A', ['user', at(5), 'mid-task work']);
    // restart --force whose handoff write failed: only the dying transcript is recorded
    recordDyingTranscript(
      path.join(tmp, 'dispatch'),
      'ex-1',
      { file: transcriptOf('A'), sessionId: 'A' },
      at(6),
    );
    live('B');
    append('B', ['user', at(7), '/ai-sdlc:executor']);
    const text = await read(at(7, 30));
    expect(text).toContain('## STALE HANDOFF');
    expect(text).toContain('after any handoff write');
    expect(text).toContain(`Previous transcript: \`${transcriptOf('A')}\``);

    // a restart that wrote the handoff right before the stop
    await write(at(8));
    append('B', ['user', at(8, 30), 'last words']);
    live('C');
    append('C', ['user', at(9), '/ai-sdlc:executor']);
    expect(await read(at(9, 30))).not.toContain('## STALE HANDOFF');
  });

  it('recall --previous with no record says so', async () => {
    expect(await run(['transcript', 'recall', '--previous'], T0)).toContain(
      'no stale-handoff record names a previous transcript for ex-1',
    );
  });
});

describe('handoff read warns of a newer RESUME HERE in another day (AISDLC-1575 AC-4)', () => {
  const memory = () => path.join(tmp, '.claude', 'memory');
  const day = (stamp: string) => path.join(memory(), `project_planner_handoff_${stamp}.md`);
  const run = async (args: string[]) => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    logs = [];
    const code = await runHierarchyCli(
      [...args, '--role', 'planner', '--name', 'p1'],
      overrides({
        boardDir: path.join(tmp, '.ai-sdlc', 'dispatch'),
        now: () => new Date('2026-12-13T01:40:00.000Z'),
      }),
      {
        identity: {
          readSessions: () => [],
          parentPid: () => null,
          comm: () => 'zsh',
          startPid: 1,
        } as IdentityDeps,
      },
    );
    expect(code).toBe(0);
    return logs.join('\n');
  };

  it('prints the warning naming the other file, and the pinned write lands in the named file', async () => {
    mkdirSync(memory(), { recursive: true });
    mkdirSync(path.join(tmp, '.ai-sdlc', 'dispatch'), { recursive: true });
    fs.writeFileSync(day('2026_12_13'), '## RESUME HERE\nstale\n');
    fs.utimesSync(
      day('2026_12_13'),
      new Date('2026-12-13T00:10:00Z'),
      new Date('2026-12-13T00:10:00Z'),
    );
    fs.writeFileSync(day('2026_12_12'), '## RESUME HERE\neight RFC answers\n');
    fs.utimesSync(
      day('2026_12_12'),
      new Date('2026-12-13T01:37:00Z'),
      new Date('2026-12-13T01:37:00Z'),
    );
    const text = await run(['handoff', 'read']);
    expect(text).toContain('## STALE HANDOFF: a newer RESUME HERE block is in');
    expect(text).toContain(day('2026_12_12'));
    // a pinned write goes to the named dated file
    const wrote = await run(['handoff', 'write', '--pin', day('2026_12_12')]);
    expect(JSON.parse(wrote.trim().split('\n').pop() ?? '').file).toBe(day('2026_12_12'));
  });
});

describe('triage-worktrees dispatch run (AISDLC-1645)', () => {
  const git = (dir: string, ...args: string[]) =>
    execFileSync('git', args, { cwd: dir, env: makeGitEnv(), stdio: 'pipe' });

  /** A repo with one dispatched worktree per name, each holding one untracked file. */
  const setup = (files: Record<string, string>) => {
    const cwd = path.join(fs.realpathSync(tmp), 'triage-repo');
    fs.mkdirSync(cwd, { recursive: true });
    git(cwd, 'init', '-b', 'main');
    git(cwd, 'commit', '--allow-empty', '-m', 'init');
    git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const state: Record<string, unknown> = {};
    for (const [id, file] of Object.entries(files)) {
      const wt = path.join(cwd, '.worktrees', id);
      git(cwd, 'worktree', 'add', '-b', `ai-sdlc/${id}`, wt);
      fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true });
      fs.writeFileSync(path.join(wt, file), 'x');
      state[id] = {
        taskId: id,
        path: wt,
        branch: `ai-sdlc/${id}`,
        prState: null,
        closedOrLanded: false,
        ageMs: 0,
        sweeps: 2,
        dispatchedAt: new Date(0).toISOString(),
      };
    }
    const triage = path.join(tmp, 'dispatch', 'worktree-triage');
    fs.mkdirSync(triage, { recursive: true });
    fs.writeFileSync(path.join(triage, 'state.json'), JSON.stringify(state));
    return { cwd, triage };
  };

  afterEach(() => vi.unstubAllEnvs());

  it('leaves real work unrecorded while there is no planner to tell', async () => {
    const { cwd, triage } = setup({ w1: 'src/new.ts' });
    expect(await runHierarchyCli(['triage-worktrees'], overrides({ cwd }))).toBe(0);
    expect(logs.at(-1)).toContain('"skipped":["w1"]');
    expect(fs.existsSync(path.join(triage, 'routed', 'w1.json'))).toBe(false);
  });

  it('tells the planner socket and files the gitignore fix through cli-file', async () => {
    vi.stubEnv('HOME', path.join(tmp, 'home'));
    const { cwd, triage } = setup({ w1: 'src/new.ts', r1: 'pkg/dist/a.js' });
    writeRoster(path.join(tmp, 'dispatch'), {
      schemaVersion: 'v1',
      sessions: [projectEntry('alpha', 'planner', 'planner', 1)],
    });
    const socket = path.join(tmp, 'planner.sock');
    fs.writeFileSync(socket, '');
    const handoff = path.join(tmp, 'dispatch', 'handoff');
    fs.mkdirSync(handoff, { recursive: true });
    fs.writeFileSync(
      path.join(handoff, 'address-alpha-planner.json'),
      JSON.stringify(`uds:${socket}`),
    );
    const sendSocket = vi.fn(async () => {});
    const ghRun = vi.fn((_cmd: string, _args: readonly string[]) => ({
      status: 1,
      stdout: '',
      stderr: 'offline',
    }));
    expect(
      await runHierarchyCli(['triage-worktrees'], overrides({ cwd }), { sendSocket, ghRun }),
    ).toBe(0);
    expect(sendSocket).toHaveBeenCalledOnce();
    expect(fs.existsSync(path.join(triage, 'routed', 'w1.json'))).toBe(true);
    expect(ghRun.mock.calls[0]![1].slice(1, 2)).toEqual(['task']);
    expect(logs.join('\n')).toContain(
      'gitignore fix not filed (dist/): cli-file task failed: offline',
    );
  });
});
