import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readModelCalls, type ModelCallRecord } from '@ai-sdlc/reference';
import {
  defaultCodexSessionsDir,
  ingestCodexSessions,
  LIMIT_EVENTS_FILE,
  TOTAL_ONLY_QUIET_MS,
} from './codex-ingester.js';
import { selectByRepo } from './repo-id.js';
import { attributeCodexSession } from './codex-attribution.js';
import { formatCodexIngestSummary } from '../cli/usage.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let root: string;
let sessions: string;
let usage: string;

const line = (o: unknown): string => `${JSON.stringify(o)}\n`;
const meta = (id: string, cwd: string, extra: Record<string, unknown> = {}) =>
  line({
    timestamp: '2026-09-01T10:00:00.000Z',
    type: 'session_meta',
    payload: { id, cwd, model_provider: 'openai', ...extra },
  });
const tc = (ts: string, last: unknown, total: unknown, rate_limits: unknown = null) =>
  line({
    timestamp: ts,
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: { last_token_usage: last, total_token_usage: total },
      rate_limits,
    },
  });
const usageObj = (i: number, c: number, o: number, r: number, w = 0) => ({
  input_tokens: i,
  cached_input_tokens: c,
  cache_write_input_tokens: w,
  output_tokens: o,
  reasoning_output_tokens: r,
  total_tokens: i + o,
});

async function readAll(): Promise<ModelCallRecord[]> {
  const out: ModelCallRecord[] = [];
  for await (const r of readModelCalls({}, { dir: usage })) out.push(r);
  return out;
}

function opts() {
  return { sessionsDir: sessions, dir: usage };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'codex-ingest-'));
  sessions = join(root, 'sessions', '2026', '09', '01');
  usage = join(root, 'usage');
  mkdirSync(sessions, { recursive: true });
});
afterEach(() => removeFixtureDir(root));

function frameworkRepo(): string {
  const repo = join(root, 'myrepo');
  mkdirSync(join(repo, '.ai-sdlc'), { recursive: true });
  mkdirSync(join(repo, '.worktrees', 'aisdlc-650'), { recursive: true });
  return repo;
}

describe('ingestCodexSessions repoId wiring', () => {
  const genv = {
    ...process.env,
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.invalid',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
  };
  function realRepo(path: string, commit: boolean): string {
    mkdirSync(join(path, '.ai-sdlc'), { recursive: true });
    const g = (...a: string[]) => execFileSync('git', a, { cwd: path, env: genv });
    g('init', '-q');
    if (commit) {
      writeFileSync(join(path, 'f.txt'), path);
      g('add', 'f.txt');
      g('commit', '-q', '-m', 'init');
    }
    return path;
  }

  it('stamps repoId for a checkout with commits and the unavailable marker without', async () => {
    const good = realRepo(join(root, 'a', 'proj'), true);
    const bare = realRepo(join(root, 'b', 'proj'), false);
    const one = usageObj(10, 0, 5, 0);
    writeFileSync(
      join(sessions, 'rollout-good.jsonl'),
      meta('sess-good', good) + tc('2026-09-01T10:01:00.000Z', one, one),
    );
    writeFileSync(
      join(sessions, 'rollout-bare.jsonl'),
      meta('sess-bare', bare) + tc('2026-09-01T10:01:00.000Z', one, one),
    );
    ingestCodexSessions(opts());
    const recs = await readAll();
    const g = recs.find((r) => r.sessionId === 'sess-good');
    const n = recs.find((r) => r.sessionId === 'sess-bare');
    expect(g?.repoId).toMatch(/^local#[0-9a-f]{40,64}$/);
    expect(g?.repoIdUnavailable).toBeUndefined();
    expect(n?.repoId).toBeUndefined();
    expect(n?.repoIdUnavailable).toBe(true);
    const sel = selectByRepo(recs, { repoName: 'proj', repoId: g?.repoId });
    expect(sel.records.map((r) => r.sessionId)).toEqual(['sess-good']);
    expect(sel.unavailable).toBe(1);
  });
});

describe('ingestCodexSessions', () => {
  it('writes one record per token_count event with token classes mapped', async () => {
    const repo = frameworkRepo();
    const cwd = join(repo, '.worktrees', 'aisdlc-650');
    writeFileSync(
      join(sessions, 'rollout-a.jsonl'),
      meta('sess-a', cwd, { model: 'gpt-5-codex', git: { branch: 'main' } }) +
        tc(
          '2026-09-01T10:01:00.000Z',
          usageObj(1000, 400, 50, 20, 100),
          usageObj(1000, 400, 50, 20),
        ) +
        tc('2026-09-01T10:02:00.000Z', usageObj(2000, 1000, 80, 0), usageObj(3000, 1400, 130, 20)) +
        tc('2026-09-01T10:03:00.000Z', usageObj(500, 0, 10, 5), usageObj(3500, 1400, 140, 25)),
    );
    const res = ingestCodexSessions(opts());
    expect(res).toMatchObject({ filesScanned: 1, written: 3, errors: 0 });
    const recs = await readAll();
    expect(recs).toHaveLength(3);
    const r0 = recs.find((r) => r.callId === 'codex:sess-a:0')!;
    expect(r0).toMatchObject({
      harness: 'codex',
      billingPool: 'codex-plan',
      model: 'gpt-5-codex',
      provider: 'openai',
      scope: 'framework',
      repo: 'myrepo',
      taskId: 'AISDLC-650',
      sessionId: 'sess-a',
    });
    expect(r0.tokens).toEqual({
      input: 500,
      cacheWrite5m: 100,
      cacheWrite1h: 0,
      cacheRead: 400,
      output: 50,
      reasoning: 20,
    });
    expect(r0.source?.file).toContain('rollout-a.jsonl');
    expect(recs.find((r) => r.callId === 'codex:sess-a:1')!.tokens.input).toBe(1000);
    expect(recs.find((r) => r.callId === 'codex:sess-a:2')!.tokens.output).toBe(10);
  });

  it('writes one flagged record for a session that reports only a total', async () => {
    writeFileSync(
      join(sessions, 'rollout-b.jsonl'),
      meta('sess-b', join(root, 'nowhere')) +
        tc('2026-09-01T10:01:00.000Z', undefined, { input_tokens: 100, output_tokens: 20 }) +
        tc('2026-09-01T10:02:00.000Z', undefined, {
          input_tokens: 300,
          output_tokens: 60,
          total_tokens: 360,
        }),
    );
    expect(
      ingestCodexSessions({ ...opts(), now: () => Date.now() + TOTAL_ONLY_QUIET_MS + 1000 })
        .written,
    ).toBe(1);
    const [rec] = await readAll();
    expect(rec.breakdownMissing).toBe(true);
    expect(rec.tokens).toMatchObject({ input: 360, output: 0, cacheRead: 0 });
    expect(rec.model).toBe('unknown');
    expect(rec.scope).toBe('other');
    expect(rec.repo).toBeUndefined();
    expect(rec.source).toBeUndefined();
  });

  it('is idempotent and picks up only appended events', async () => {
    const f = join(sessions, 'rollout-c.jsonl');
    writeFileSync(
      f,
      meta('sess-c', root) +
        tc('2026-09-01T10:01:00.000Z', usageObj(10, 0, 1, 0), usageObj(10, 0, 1, 0)),
    );
    expect(ingestCodexSessions(opts()).written).toBe(1);
    expect(ingestCodexSessions(opts())).toMatchObject({ written: 0, skipped: 0 });
    appendFileSync(f, tc('2026-09-01T10:02:00.000Z', usageObj(20, 0, 2, 0), usageObj(30, 0, 3, 0)));
    expect(ingestCodexSessions(opts()).written).toBe(1);
    expect(await readAll()).toHaveLength(2);
    const back = ingestCodexSessions({ ...opts(), backfill: true });
    expect(back).toMatchObject({ written: 0, skipped: 2 });
  });

  it('skips repeated identical totals and retries a truncated last line', async () => {
    const f = join(sessions, 'rollout-d.jsonl');
    const u = usageObj(10, 0, 1, 0);
    const second = tc('2026-09-01T10:02:00.000Z', usageObj(5, 0, 1, 0), usageObj(15, 0, 2, 0));
    writeFileSync(
      f,
      meta('sess-d', root) +
        tc('2026-09-01T10:01:00.000Z', u, u) +
        tc('2026-09-01T10:01:01.000Z', u, u) +
        second.slice(0, 30),
    );
    expect(ingestCodexSessions(opts()).written).toBe(1);
    writeFileSync(
      f,
      meta('sess-d', root) +
        tc('2026-09-01T10:01:00.000Z', u, u) +
        tc('2026-09-01T10:01:01.000Z', u, u) +
        second,
    );
    expect(ingestCodexSessions(opts()).written).toBe(1);
  });

  it('writes limit observations for non-empty rate_limits only', async () => {
    writeFileSync(
      join(sessions, 'rollout-e.jsonl'),
      meta('sess-e', root) +
        tc('2026-09-01T10:01:00.000Z', usageObj(10, 0, 1, 0), usageObj(10, 0, 1, 0), null) +
        tc('2026-09-01T10:02:00.000Z', usageObj(10, 0, 1, 0), usageObj(20, 0, 2, 0), {}) +
        tc('2026-09-01T10:03:00.000Z', usageObj(10, 0, 1, 0), usageObj(30, 0, 3, 0), {
          primary: { used_percent: 12.5, window_minutes: 300, resets_at: 1788300000 },
          secondary: { used_percent: 40, window_minutes: 10080, resets_at: '2026-09-07T00:00:00Z' },
          junk: 'x',
        }),
    );
    const res = ingestCodexSessions(opts());
    expect(res.limitEvents).toBe(2);
    const rows = readFileSync(join(usage, LIMIT_EVENTS_FILE), 'utf-8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      window: 'primary',
      usedPercent: 12.5,
      windowMinutes: 300,
      harness: 'codex',
    });
    expect(rows[0].resetsAt).toBe(new Date(1788300000 * 1000).toISOString());
    expect(rows[1].resetsAt).toBe('2026-09-07T00:00:00.000Z');
    ingestCodexSessions(opts());
    expect(readFileSync(join(usage, LIMIT_EVENTS_FILE), 'utf-8').trim().split('\n')).toHaveLength(
      2,
    );
  });

  it('writes no limit file when no event carries rate_limits', async () => {
    writeFileSync(
      join(sessions, 'rollout-f.jsonl'),
      meta('sess-f', root) +
        tc('2026-09-01T10:01:00.000Z', usageObj(10, 0, 1, 0), usageObj(10, 0, 1, 0), null),
    );
    ingestCodexSessions(opts());
    expect(() => readFileSync(join(usage, LIMIT_EVENTS_FILE))).toThrow();
  });

  it('honours framework-only scope and contains per-file errors', async () => {
    writeFileSync(
      join(sessions, 'rollout-g.jsonl'),
      meta('sess-g', root) +
        tc('2026-09-01T10:01:00.000Z', usageObj(10, 0, 1, 0), usageObj(10, 0, 1, 0)),
    );
    writeFileSync(join(sessions, 'garbage.jsonl'), 'not json\n[1,2]\n{"payload":3}\n');
    const res = ingestCodexSessions({ ...opts(), frameworkOnly: true });
    expect(res.written).toBe(0);
    expect(res.errors).toBe(0);
    const bad = ingestCodexSessions({
      sessionsDir: sessions,
      dir: join(root, 'usage', 'x', '\0bad'),
    });
    expect(bad.errors).toBeGreaterThan(0);
  });

  it('returns an empty result when the sessions directory is missing', async () => {
    expect(
      ingestCodexSessions({ sessionsDir: join(root, 'absent'), dir: usage }).filesScanned,
    ).toBe(0);
  });

  it('resolves the default sessions directory from CODEX_HOME', async () => {
    expect(defaultCodexSessionsDir({ CODEX_HOME: '/x/codex' })).toBe('/x/codex/sessions');
    expect(defaultCodexSessionsDir({})).toMatch(/\.codex[\\/]sessions$/);
  });

  it('never resolves a sessions directory outside CODEX_HOME when it is set', async () => {
    const home = join(root, 'codex-home');
    const dir = defaultCodexSessionsDir({ CODEX_HOME: home });
    expect(dir).toBe(join(home, 'sessions'));
    expect(dir.startsWith(home)).toBe(true);
  });

  it('formats a summary', async () => {
    expect(
      formatCodexIngestSummary({
        filesScanned: 1,
        written: 2,
        skipped: 3,
        invalid: 0,
        limitEvents: 4,
        errors: 0,
        oversized: 2,
        deferred: 1,
        timedOut: false,
      }),
    ).toContain('Calls written: 2');
  });
});

describe('ingestCodexSessions hardening (AISDLC-650.1)', () => {
  const rl = (pct: number) => ({ primary: { used_percent: pct, window_minutes: 300 } });

  function limitLines(): string[] {
    return readFileSync(join(usage, LIMIT_EVENTS_FILE), 'utf-8').trim().split('\n');
  }

  it('re-running an ingest writes no new records or limit events', async () => {
    writeFileSync(
      join(sessions, 'rollout-r.jsonl'),
      meta('sess-r', join(root, 'nowhere')) +
        tc('2026-09-01T10:01:00.000Z', usageObj(100, 0, 10, 0), usageObj(100, 0, 10, 0), rl(10)),
    );
    const first = ingestCodexSessions(opts());
    expect(first).toMatchObject({ written: 1, limitEvents: 1 });
    expect(ingestCodexSessions(opts())).toMatchObject({ written: 0, limitEvents: 0 });
    expect(ingestCodexSessions({ ...opts(), backfill: true })).toMatchObject({
      written: 0,
      skipped: 1,
      limitEvents: 0,
    });
    expect(limitLines()).toHaveLength(1);
  });

  it('records no duplicate limit observations across overlapping ingests and a backfill', () => {
    writeFileSync(
      join(sessions, 'rollout-c.jsonl'),
      meta('sess-c', join(root, 'nowhere')) +
        tc('2026-09-01T10:01:00.000Z', usageObj(1, 0, 1, 0), usageObj(1, 0, 1, 0), rl(10)) +
        tc('2026-09-01T10:02:00.000Z', usageObj(1, 0, 1, 0), usageObj(2, 0, 2, 0), rl(20)),
    );
    // A crash after the append but before the cursor write: the cursor stays at 0.
    ingestCodexSessions(opts());
    writeFileSync(join(usage, 'cursors.json'), '{}');
    const again = ingestCodexSessions(opts());
    const back = ingestCodexSessions({ ...opts(), backfill: true });
    expect(again.limitEvents + back.limitEvents).toBe(0);
    expect(limitLines()).toHaveLength(2);
  });

  it('defers a total-only session until it is quiet, then records the final total', async () => {
    const file = join(sessions, 'rollout-t.jsonl');
    const total = (n: number) => ({ input_tokens: n, output_tokens: 0, total_tokens: n });
    writeFileSync(
      file,
      meta('sess-t', join(root, 'nowhere')) + tc('2026-09-01T10:01:00.000Z', undefined, total(100)),
    );
    let clock = Date.now();
    const o = { ...opts(), now: () => clock };
    const mid = ingestCodexSessions(o);
    expect(mid).toMatchObject({ written: 0, deferred: 1 });
    expect(await readAll()).toHaveLength(0);

    appendFileSync(file, tc('2026-09-01T10:30:00.000Z', undefined, total(900)));
    expect(ingestCodexSessions(o).deferred).toBe(1);

    clock += TOTAL_ONLY_QUIET_MS + 1000;
    expect(ingestCodexSessions(o)).toMatchObject({ written: 1, deferred: 0 });
    const recs = await readAll();
    expect(recs).toHaveLength(1);
    expect(recs[0]!.tokens.input).toBe(900);
    expect(ingestCodexSessions(o).written).toBe(0);
  });

  it('skips an oversized session file without reading it', async () => {
    writeFileSync(
      join(sessions, 'rollout-big.jsonl'),
      meta('sess-big', join(root, 'nowhere')) +
        tc('2026-09-01T10:01:00.000Z', usageObj(1, 0, 1, 0), usageObj(1, 0, 1, 0)),
    );
    const res = ingestCodexSessions({ ...opts(), maxFileBytes: 64 });
    expect(res).toMatchObject({ oversized: 1, written: 0, errors: 0 });
    expect(await readAll()).toHaveLength(0);
  });

  it('drops an oversized line and still ingests the rest of the file', async () => {
    const huge = `${JSON.stringify({ type: 'response_item', payload: { text: 'x'.repeat(5000) } })}\n`;
    writeFileSync(
      join(sessions, 'rollout-line.jsonl'),
      meta('sess-line', join(root, 'nowhere')) +
        huge +
        tc('2026-09-01T10:01:00.000Z', usageObj(1, 0, 1, 0), usageObj(1, 0, 1, 0)),
    );
    const res = ingestCodexSessions({ ...opts(), maxLineBytes: 1024 });
    expect(res).toMatchObject({ oversized: 1, written: 1, errors: 0 });
  });
});

describe('attributeCodexSession', () => {
  it('resolves task from branch, then sentinel, and reports other scope without cwd', async () => {
    const repo = join(root, 'r2');
    mkdirSync(join(repo, '.ai-sdlc'), { recursive: true });
    expect(attributeCodexSession(repo, 'ai-sdlc/aisdlc-12-thing')).toEqual({
      scope: 'framework',
      repo: 'r2',
      repoIdUnavailable: true,
      taskId: 'AISDLC-12',
    });
    writeFileSync(join(repo, '.active-task'), 'AISDLC-99\n');
    expect(attributeCodexSession(repo, 'main').taskId).toBe('AISDLC-99');
    expect(attributeCodexSession(undefined, undefined)).toEqual({ scope: 'other' });
    expect(attributeCodexSession(join(root, 'plain'), 'x')).toEqual({ scope: 'other' });
    const cache = new Map();
    const a = attributeCodexSession(repo, 'main', cache);
    expect(attributeCodexSession(repo, 'main', cache)).toBe(a);
  });
});

describe('ingestCodexSessions time limit', () => {
  it('stops between files and the next run continues without loss or double counting', async () => {
    const one = usageObj(10, 0, 5, 0);
    for (const id of ['a', 'b']) {
      writeFileSync(
        join(sessions, `rollout-${id}.jsonl`),
        meta(`sess-${id}`, root) + tc('2026-09-01T10:01:00.000Z', one, one),
      );
    }
    // Every clock read advances one second, so the limit passes after the first file.
    let t = 0;
    const first = ingestCodexSessions({ ...opts(), maxSeconds: 2, now: () => (t += 1000) });
    expect(first).toMatchObject({ filesScanned: 1, written: 1, errors: 0, timedOut: true });
    expect(formatCodexIngestSummary(first)).toContain('timed out');

    const next = ingestCodexSessions(opts());
    expect(next).toMatchObject({ filesScanned: 2, written: 1, skipped: 0, timedOut: false });
    expect((await readAll()).map((r) => r.sessionId).sort()).toEqual(['sess-a', 'sess-b']);
  });
});
