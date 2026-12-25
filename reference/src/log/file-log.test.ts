import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createFileLog,
  logLevel,
  pruneLogs,
  redactText,
  resolveLogDir,
  sanitizeAttrs,
  sanitizeError,
  type LogRecord,
} from './index.js';

let tmp: string;
let dir: string;
beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'file-log-')));
  dir = join(tmp, 'logs');
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));

const NOW = new Date('2026-12-20T18:00:00.000Z');
const FILE = 'orchestrator-2026-12-20.jsonl';

const log = (
  env: NodeJS.ProcessEnv = {},
  opts: Parameters<typeof createFileLog>[1] = {},
): ReturnType<typeof createFileLog> =>
  createFileLog('orchestrator', {
    env: { AI_SDLC_LOG_DIR: dir, ...env },
    projectRoot: null,
    now: () => NOW,
    ...opts,
  });

const records = (name = FILE): LogRecord[] =>
  readFileSync(join(dir, name), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as LogRecord);

describe('createFileLog', () => {
  it('writes one record in the RFC-0071 shape to the daily file', () => {
    log({
      AI_SDLC_TRACE_ID: '4bf92f3577b34da6a3ce929d0e0e4736',
      AI_SDLC_ACTIVE_TASK_ID: 'AISDLC-1651',
      AI_SDLC_HIERARCHY_SESSION: 'ai-sdlc-executor-aisdlc-1651',
    }).info('session attached', { attrs: { count: 2 } });
    expect(records()).toEqual([
      {
        v: 1,
        ts: NOW.toISOString(),
        level: 'info',
        component: 'orchestrator',
        msg: 'session attached',
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        taskId: 'AISDLC-1651',
        session: 'ai-sdlc-executor-aisdlc-1651',
        pid: process.pid,
        attrs: { count: 2 },
      },
    ]);
  });

  it('gives the same project from a worktree and from the main checkout', () => {
    const main = join(tmp, 'main');
    const tree = join(tmp, 'tree');
    const git = (cwd: string, ...args: string[]): void => {
      execFileSync('git', ['-C', cwd, ...args], {
        stdio: 'ignore',
        env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
      });
    };
    execFileSync('git', ['init', '-q', main], { stdio: 'ignore' });
    git(
      main,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.invalid',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'one',
    );
    git(main, 'worktree', 'add', '-q', tree);
    log({}, { projectRoot: main }).info('a');
    log({}, { projectRoot: tree }).info('b');
    log().info('c', { projectRoot: tree });
    log({}, { projectRoot: tmp }).info('no repository');
    const [a, b, c, none] = records();
    expect(a!.project).toMatch(/^local#[0-9a-f]{40,}$/);
    expect(b!.project).toBe(a!.project);
    expect(c!.project).toBe(a!.project);
    expect(none).not.toHaveProperty('project');
  });

  it('writes no secret, token or prompt text', () => {
    const token = `ghp_${'a1B2c3D4'.repeat(5)}`;
    const err = new Error(`push failed for ${token}\nPROMPT: you are a developer agent`);
    log().error(`authorization: Bearer ${token}\nPROMPT: you are a developer agent`, {
      attrs: { token, prompt: 'you are a developer agent', call: token, stage: 'push' },
      err,
    });
    const text = readFileSync(join(dir, FILE), 'utf8');
    expect(text).not.toContain(token);
    expect(text).not.toContain('a1B2c3D4');
    expect(text).not.toContain('developer agent');
    expect(records()[0]!.attrs).toEqual({ stage: 'push' });
    expect(records()[0]!.err!.stack).toContain('at ');
  });

  it('follows AI_SDLC_LOG_LEVEL, info by default', () => {
    const quiet = log();
    quiet.debug('hidden');
    quiet.info('shown');
    const loud = log({ AI_SDLC_LOG_LEVEL: 'DEBUG' });
    loud.debug('also shown');
    log({ AI_SDLC_LOG_LEVEL: 'error' }).warn('hidden too');
    expect(records().map((r) => r.msg)).toEqual(['shown', 'also shown']);
    expect(logLevel({ AI_SDLC_LOG_LEVEL: 'constructor' })).toBe('info');
  });

  it('stops at the file limit and records that once, across writers', () => {
    const limits = { maxFileBytes: 600 };
    const first = log({}, { limits });
    const second = log({}, { limits });
    for (let i = 0; i < 10; i++) {
      first.info('x'.repeat(20));
      second.info('y'.repeat(20));
    }
    const all = records();
    expect(all.filter((r) => r.msg.startsWith('log file reached'))).toHaveLength(1);
    expect(all[all.length - 1]!.level).toBe('warn');
    expect(all.length).toBeLessThan(6);
  });

  it('never throws when the write fails, and writes nothing when off', () => {
    writeFileSync(dir, 'a file where the folder should be');
    expect(() => log().error('lost', { err: 'boom' })).not.toThrow();
    expect(process.exitCode).toBeUndefined();
    rmSync(dir);
    log({ AI_SDLC_LOG_DIR: 'off' }).info('nothing');
    expect(existsSync(dir)).toBe(false);
  });

  it('prunes old files on the first write', () => {
    log().info('make the folder');
    writeFileSync(join(dir, 'pipeline-cli-2026-12-01.jsonl'), 'old\n');
    log().info('again');
    expect(readdirSync(dir)).toEqual([FILE]);
  });
});

describe('pruneLogs', () => {
  const put = (name: string, bytes: number, mtime = NOW): void => {
    writeFileSync(join(dir, name), 'x'.repeat(bytes));
    utimesSync(join(dir, name), mtime, mtime);
  };
  beforeEach(() => log().info('make the folder'));

  it('deletes files older than 14 days and leaves other files', () => {
    put('orchestrator-2026-12-05.jsonl', 1);
    put('orchestrator-2026-12-05.jsonl.full', 0);
    put('orchestrator-2026-12-06.jsonl', 1);
    put('notes.txt', 1);
    pruneLogs(dir, NOW);
    expect(readdirSync(dir).sort()).toEqual(
      ['notes.txt', 'orchestrator-2026-12-06.jsonl', FILE].sort(),
    );
  });

  it('deletes the oldest files while the folder is over its size limit', () => {
    rmSync(join(dir, FILE));
    put('pipeline-cli-2026-12-18.jsonl', 100);
    put('control-service-2026-12-19.jsonl', 100, new Date('2026-12-19T01:00:00Z'));
    put('orchestrator-2026-12-19.jsonl', 100, new Date('2026-12-19T02:00:00Z'));
    pruneLogs(dir, NOW, { maxAgeDays: 14, maxDirBytes: 150, maxFileBytes: 1000 });
    expect(readdirSync(dir)).toEqual(['orchestrator-2026-12-19.jsonl']);
  });
});

describe('helpers', () => {
  it('resolves the folder', () => {
    expect(resolveLogDir({}, '/h')).toBe(join('/h', '.ai-sdlc', 'logs'));
    expect(resolveLogDir({ AI_SDLC_LOG_DIR: 'off' })).toBeNull();
  });

  it('redacts credential shapes and keeps plain text', () => {
    expect(redactText('GET https://user:pw@host/x')).toBe('GET https://[redacted]@host/x');
    expect(redactText('API_KEY=abc123 done')).toBe('API_KEY=[redacted] done');
    expect(redactText('stage:end:load-config')).toBe('stage:end:load-config');
    expect(redactText(undefined)).toBe('');
  });

  it('keeps only allowlisted attributes', () => {
    expect(
      sanitizeAttrs({ ok: 1, durationMs: 5, code: 'x y', stages: { load: 3, bad: 'no' } }),
    ).toEqual({ durationMs: 5, code: 'x y', stages: { load: 3 } });
    expect(sanitizeAttrs()).toEqual({});
    const sample = {
      host: { load: [1.5, Number.NaN], on: true, gone: undefined },
      name: 'a --b=c',
      'bad key': 1,
      deep: [[[[[[1]]]]]],
    };
    expect(sanitizeAttrs({ sample })).toEqual({
      sample: {
        host: { load: [1.5, null], on: true },
        name: '[redacted]',
        deep: [[[[[null]]]]],
      },
    });
    expect(sanitizeError('plain')).toMatchObject({ name: 'Error', message: 'plain' });
  });
});
