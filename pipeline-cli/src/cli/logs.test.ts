/**
 * `cli-logs` and the timeline reader (AISDLC-1695): one ordered timeline per selector, filtered,
 * scoped to the current project, tolerant of damaged files, read-only and redacted.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { gitEnv, repoIdFor } from '@ai-sdlc/reference/log';

import { healthLines, formatOrientation, type OrientInput } from '../hierarchy/orient.js';
import { readFailedVerdict, type WatchdogContext } from '../hierarchy/handoff-readers.js';
import { installCommandLog } from '../telemetry/command-log.js';
import { desktopLogDir, parseDesktopLog } from '../telemetry/desktop-log.js';
import { failedTaskErrors, lastErrors, QUOTE_CHARS } from '../telemetry/task-errors.js';
import { installCommandSpan, sanitizeSpan } from '../telemetry/timings.js';
import { parseArgs, parseSince, runLogs, USAGE } from './logs.js';

const NOW = new Date('2026-12-23T12:00:00.000Z');
const TRACE = 'a'.repeat(31) + '1';
const OTHER_TRACE = 'b'.repeat(31) + '2';
const TASK = 'AISDLC-7';
const TOKEN = 'ghp_abcdefghij1234567890abcdefghij';
const at = (hhmm: string): string => `2026-12-23T${hhmm}:00.000Z`;

let tmp: string;
let root: string;
let board: string;
let env: Record<string, string>;
let project: string;

const jsonl = (file: string, rows: unknown[], tail = ''): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join('') + tail);
};

const logRow = (ts: string, level: string, msg: string, extra: object = {}): object => ({
  v: 1,
  ts,
  level,
  component: 'pipeline-cli',
  msg,
  taskId: TASK,
  traceId: TRACE,
  project,
  pid: 1,
  attrs: {},
  ...extra,
});

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'cli-logs-'));
  root = path.join(tmp, 'repo');
  board = path.join(root, '.ai-sdlc', 'dispatch');
  mkdirSync(path.join(root, 'backlog'), { recursive: true });
  const git = (...args: string[]): void => {
    execFileSync('git', ['-C', root, ...args], { stdio: 'ignore', env: gitEnv(process.env) });
  };
  git('init', '-q');
  git(
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@example.invalid',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'x',
  );
  project = repoIdFor(root)!;
  env = {
    AI_SDLC_LOG_DIR: path.join(tmp, 'logs'),
    AI_SDLC_TIMINGS_FILE: path.join(tmp, 'timings.jsonl'),
    AI_SDLC_DESKTOP_LOG_DIR: path.join(tmp, 'desktop'),
    HOME: tmp,
  };

  jsonl(
    path.join(env.AI_SDLC_LOG_DIR!, 'pipeline-cli-2026-12-23.jsonl'),
    [
      logRow(at('10:00'), 'info', 'command finished', { attrs: { name: 'cli-a', exitCode: 0 } }),
      logRow(at('10:30'), 'error', `boom token=${TOKEN}`, {
        err: { name: 'Error', message: `bad ${TOKEN}`, stack: '' },
      }),
      logRow(at('10:40'), 'info', 'elsewhere', { project: `example.invalid/x#${'c'.repeat(40)}` }),
      logRow(at('10:41'), 'info', 'nameless', { project: undefined }),
    ],
    'not json\n{"v":1,"ts":"2026-12-2',
  );
  jsonl(env.AI_SDLC_TIMINGS_FILE!, [
    {
      v: 1,
      kind: 'gate',
      name: 'typecheck',
      startedAt: at('09:00'),
      durationMs: 5,
      exitCode: 1,
      pid: 1,
      taskId: TASK,
      project,
    },
  ]);
  jsonl(path.join(root, 'artifacts', '_orchestrator', 'events-2026-12-23.jsonl'), [
    { ts: at('10:10'), type: 'WorkerFailed', taskId: TASK, reason: 'no verdict' },
    { ts: at('10:11'), type: 'WorkerStuck', taskId: 'AISDLC-8', traceId: OTHER_TRACE },
  ]);
  jsonl(path.join(board, 'board-events.jsonl'), [
    { event: 'unland', taskId: TASK, reason: 'false landing', at: at('10:20') },
    { event: 'tick-stalled', pid: 4, ageSec: 900, traceId: TRACE, at: at('10:21') },
  ]);
  jsonl(path.join(board, 'tick-log.jsonl'), [
    { event: 'tick', startedAt: at('10:05'), durationMs: 10, exitCode: 0 },
    { event: 'aborted', startedAt: at('10:06'), exitCode: 1, failedStep: 'listPrs' },
  ]);
  jsonl(path.join(board, 'gh-calls.jsonl'), [
    {
      at: at('10:15'),
      session: 's',
      argv: ['api', '-H', `Authorization: ${TOKEN}`, TOKEN],
      exit: 1,
      error: 'HTTP 404',
      traceId: TRACE,
    },
    { at: at('10:16'), session: 's', argv: ['pr', 'list'], exit: 0 },
    { at: at('10:17'), session: 's', argv: ['pr', 'view'], exit: 1, rateLimited: true },
  ]);
  mkdirSync(env.AI_SDLC_DESKTOP_LOG_DIR!, { recursive: true });
  writeFileSync(
    path.join(env.AI_SDLC_DESKTOP_LOG_DIR!, 'desktop.log'),
    `[2026-12-23 9:00:00.123456 +00:00:00][error][desktop-web] failed ${TOKEN}\n    at stack\n` +
      `[broken\n[2026-12-23 11:00:00.000001 +00:00:00][info][desktop-rust] up\n[2026-12-23 11:0`,
  );
});

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function run(...argv: string[]): { code: number; out: string[]; err: string[]; text: string } {
  const out: string[] = [];
  const err: string[] = [];
  const code = runLogs(argv, {
    cwd: root,
    env,
    now: () => NOW,
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { code, out, err, text: out.join('\n') };
}

const records = (out: string[]): Array<{ ts: string; source: string; msg: string }> =>
  (JSON.parse(out[0]!) as { records: Array<{ ts: string; source: string; msg: string }> }).records;

const snapshot = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => !f.startsWith(path.join('repo', '.git')))
    .sort()
    .map((f) => {
      const s = statSync(path.join(dir, f));
      return `${f} ${s.isFile() ? readFileSync(path.join(dir, f), 'utf8') : ''}`;
    });

describe('cli-logs timelines', () => {
  it('merges every source of a task by time, naming each source', () => {
    const r = run('--task', TASK.toLowerCase());
    expect(r.code).toBe(0);
    const lines = r.out.filter((l) => !l.startsWith('#'));
    expect(lines.map((l) => l.split(/\s+/)[2])).toEqual([
      'timings',
      'log/pipeline-cli',
      'events',
      'gh-calls',
      'board-events',
      'board-events',
      'log/pipeline-cli',
    ]);
    expect(lines.map((l) => l.slice(0, 24))).toEqual([...lines].map((l) => l.slice(0, 24)).sort());
    expect(r.text).not.toContain('elsewhere');
    expect(r.text).toContain('# 1 record(s) left out because they name no project');
    expect(r.text).toContain('2 source(s) with no file (log/orchestrator, log/control-service)');
    expect(r.text).toContain('1 malformed line(s), 1 half-written last line(s)');
  });

  it('gives one timeline for a trace and for each component', () => {
    const trace = records(run('--trace', TRACE, '--json').out);
    expect(trace.map((t) => t.source)).toEqual([
      'log/pipeline-cli',
      'gh-calls',
      'board-events',
      'log/pipeline-cli',
    ]);
    const sources = (component: string): string[] => [
      ...new Set(records(run('--component', component, '--json').out).map((t) => t.source)),
    ];
    expect(sources('hierarchy').sort()).toEqual(['board-events', 'gh-calls', 'tick-log']);
    expect(sources('orchestrator')).toEqual(['events']);
    expect(sources('pipeline-cli')).toEqual(['timings', 'log/pipeline-cli']);
    expect(sources('control-service')).toEqual([]);
  });

  it('applies --since, --level and --json to each selector', () => {
    for (const selector of [
      ['--task', TASK],
      ['--trace', TRACE],
      ['--component', 'hierarchy'],
    ]) {
      const got = records(run(...selector, '--since', '105m', '--level=error', '--json').out);
      expect(got.length).toBeGreaterThan(0);
      for (const g of got) {
        expect(g).toMatchObject({ level: 'error' });
        expect(g.ts >= at('10:15')).toBe(true);
      }
    }
    expect(
      run('--task', TASK, '--since', at('10:30')).out.filter((l) => l[0] !== '#'),
    ).toHaveLength(1);
  });

  it('shows other projects only when all projects are asked for', () => {
    const all = run('--task', TASK, '--all-projects');
    expect(all.text).toContain('[example.invalid/x]');
    expect(all.text).toContain('nameless');
    expect(all.text).toContain('# 0 record(s) left out');
  });

  it('counts missing files and still exits 0', () => {
    const out: string[] = [];
    const code = runLogs(['--task', TASK], {
      cwd: tmp,
      env: {
        AI_SDLC_LOG_DIR: 'off',
        AI_SDLC_TIMINGS_FILE: 'off',
        HOME: tmp,
      },
      out: (l) => out.push(l),
    });
    expect(code).toBe(0);
    expect(out.join('\n')).toContain('8 source(s) with no file');
    expect(out.join('\n')).toContain('no repository identity');
  });

  it('prints desktop lines for a desktop component and says they carry no id', () => {
    const r = run('--component', 'desktop');
    expect(r.text).toContain('desktop/web failed [redacted]');
    expect(r.text).toContain('desktop/rust up');
    expect(r.text).toContain('desktop log lines carry no task or trace id');
    expect(r.text).toContain('1 malformed line(s), 1 half-written last line(s)');
    expect(run('--component', 'desktop-web').text).not.toContain('desktop/rust');
    const none: string[] = [];
    runLogs(['--component', 'desktop'], {
      cwd: root,
      env: { AI_SDLC_DESKTOP_LOG_DIR: path.join(tmp, 'absent') },
      out: (l) => none.push(l),
    });
    expect(none.join('\n')).toContain('1 source(s) with no file (desktop)');
  });

  it('writes nothing and prints no token-shaped value', () => {
    const before = snapshot(tmp);
    const printed = [
      run('--task', TASK).text,
      run('--task', TASK, '--json').text,
      run('--component', 'desktop', '--json').text,
      run('--component', 'hierarchy').text,
    ].join('\n');
    expect(printed).toContain('[redacted]');
    expect(printed).not.toContain('ghp_');
    expect(snapshot(tmp)).toEqual(before);
  });

  it('records neither a timing span nor a log record for itself', () => {
    const events: string[] = [];
    const proc = {
      on: (e: string) => events.push(e),
      listenerCount: () => 0,
      exit: () => undefined,
    };
    const argv = ['node', '/x/pipeline-cli/bin/cli-logs.mjs'];
    installCommandSpan(proc, { argv });
    installCommandLog(proc, { argv });
    expect(events).toEqual([]);
  });

  it('keeps the project of a span only when it has the identity shape', () => {
    const span = { kind: 'gate', name: 'x', startedAt: 0 };
    expect(sanitizeSpan({ ...span, project })?.project).toBe(project);
    expect(sanitizeSpan({ ...span, project: TOKEN })?.project).toBeUndefined();
  });
});

describe('cli-logs arguments', () => {
  it.each([
    [[], 'exactly one'],
    [['--task', 'A-1', '--trace', TRACE], 'exactly one'],
    [['--task'], 'needs a value'],
    [['--component', 'nope'], 'unknown component'],
    [['--task', 'A-1', '--since', 'soon'], '--since takes'],
    [['--task', 'A-1', '--level', 'loud'], 'unknown level'],
    [['--wat'], 'unknown argument'],
  ])('refuses %j', (argv, message) => {
    expect(parseArgs(argv, NOW)).toContain(message);
    const r = run(...argv);
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toContain(message);
  });

  it('prints its usage and reads durations', () => {
    expect(run('--help').out).toEqual([USAGE]);
    expect(parseSince('2h', NOW)).toBe(NOW.getTime() - 7_200_000);
    expect(parseArgs(['--task=A-1', '--board-dir', 'b'], NOW)).toMatchObject({ boardDir: 'b' });
  });
});

describe('desktop log reader', () => {
  it('names the platform folder', () => {
    const e = { HOME: '/h' };
    expect(desktopLogDir(e, 'darwin')).toBe('/h/Library/Logs/dev.ai-sdlc.desktop');
    expect(desktopLogDir(e, 'linux')).toBe('/h/.local/share/dev.ai-sdlc.desktop/logs');
    expect(desktopLogDir(e, 'win32')).toBe(
      path.join('/h', 'AppData', 'Local', 'dev.ai-sdlc.desktop', 'logs'),
    );
  });

  it('counts a line that belongs to no record', () => {
    expect(
      parseDesktopLog(['stray', '', '[2026-12-23 1:02:03 +00:00][trace][desktop-web] x']),
    ).toEqual({
      records: [
        {
          ts: '2026-12-23T01:02:03.000Z',
          level: 'debug',
          component: 'desktop-web',
          msg: 'x',
        },
      ],
      malformed: 1,
    });
  });
});

describe('quoted errors of a failed task', () => {
  const failedDir = (): string => path.join(board, 'failed');

  beforeAll(() => {
    mkdirSync(failedDir(), { recursive: true });
    const verdict = path.join(failedDir(), `${TASK}.verdict.json`);
    writeFileSync(
      verdict,
      JSON.stringify({ taskId: TASK, cause: 'crash', completedAt: at('11:00') }),
    );
    writeFileSync(path.join(failedDir(), `${TASK}.manifest.json`), '{}');
    utimesSync(verdict, NOW, NOW);
  });

  const options = (): { boardDir: string; repoRoot: string; env: Record<string, string> } => ({
    boardDir: board,
    repoRoot: root,
    env,
  });

  it('takes errors first, cuts each line and redacts', () => {
    const [line] = lastErrors([TASK], {
      ...options(),
      failedSinceMs: NOW.getTime(),
      count: 1,
    }).get(TASK)!;
    expect(line).toContain('log/pipeline-cli boom');
    expect(line!.length).toBeLessThanOrEqual(QUOTE_CHARS);
    expect(line).not.toContain('ghp_');
    expect(lastErrors([], { ...options(), failedSinceMs: 0 }).size).toBe(0);
    expect(lastErrors(['AISDLC-999'], { ...options(), failedSinceMs: NOW.getTime() }).size).toBe(0);
  });

  it('adds the last error to the watchdog item', () => {
    const [item] = readFailedVerdict({
      boardDir: board,
      repoRoot: root,
      now: NOW,
      env,
    } as unknown as WatchdogContext);
    expect(item!.detail).toMatch(/^requeueable \(crash\); last error: .*boom/);
  });

  it('shows failed tasks in the planner orientation within its budget', () => {
    const failures = failedTaskErrors(options());
    expect(failures).toEqual([{ taskId: TASK, lines: expect.any(Array) }]);
    expect(failedTaskErrors({ ...options(), boardDir: path.join(tmp, 'none') })).toEqual([]);
    const input = {
      status: { rows: [], board: {}, scheduler: { state: 'on' }, webhook: { state: 'up' } },
      prs: [],
      decisions: [],
      digestLine: null,
      briefs: [],
      failures,
    } as unknown as OrientInput;
    expect(healthLines(input.status)).toEqual([]);
    expect(formatOrientation(input).join('\n')).toContain(`failed: ${TASK}`);
    const cut = formatOrientation(input, 400).join('\n');
    expect(cut.length).toBeLessThanOrEqual(400);
  });
});
