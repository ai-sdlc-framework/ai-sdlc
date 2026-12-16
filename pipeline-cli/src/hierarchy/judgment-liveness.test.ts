import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ABSTAIN_LIVENESS, formatJudgmentLiveness, judgmentLiveness } from './judgment-liveness.js';
import { formatStatus, type StatusResult } from './status.js';

const NOW = new Date('2026-11-26T12:00:00Z');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'judgment-liveness-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const rec = (over: Record<string, unknown>) => ({
  judgmentId: 'review.routing',
  version: 1,
  provider: 'jev',
  configuredMode: 'shadow',
  effectiveMode: 'shadow',
  latencyMs: null,
  cacheHit: false,
  outcome: { kind: 'abstain', reason: 'disabled' },
  ...over,
});

const configAct = (ts: string) =>
  rec({
    ts,
    judgmentId: 'review.reviewer-set.selection',
    configuredMode: 'off',
    effectiveMode: 'off',
    // a config record never counts, even with a latency recorded
    latencyMs: 3,
    outcome: { kind: 'act', decision: { set: 'staged', decidedBy: 'config:explicit-staged' } },
  });

function writeLog(day: string, records: Record<string, unknown>[]): void {
  mkdirSync(join(dir, '_judgment'), { recursive: true });
  writeFileSync(
    join(dir, '_judgment', `log-${day}.jsonl`),
    records.map((r) => JSON.stringify(r)).join('\n') + '\n',
  );
}

describe('judgmentLiveness (AISDLC-1442)', () => {
  it('is DOWN with no log', () => {
    expect(judgmentLiveness(dir, NOW)).toEqual({
      state: 'down',
      since: null,
      reason: 'no judgment records',
    });
  });

  it('is DOWN when the log holds only config act records', () => {
    writeLog('2026-11-26', [configAct('2026-11-26T01:00:00Z'), configAct('2026-11-26T02:00:00Z')]);
    const j = judgmentLiveness(dir, NOW);
    expect(j).toEqual({
      state: 'down',
      since: '2026-11-26T01:00:00Z',
      reason: 'config decisions only',
    });
    expect(formatJudgmentLiveness(j, NOW.getTime())).toBe(
      'judgment: DOWN since 2026-11-26T01:00:00Z (config decisions only)',
    );
  });

  it('is live when the newest non-config record is a provider call', () => {
    writeLog('2026-11-26', [
      rec({ ts: '2026-11-26T10:00:00Z' }),
      rec({
        ts: '2026-11-26T11:00:00Z',
        latencyMs: 105,
        outcome: { kind: 'abstain', reason: 'shadow' },
      }),
      configAct('2026-11-26T11:30:00Z'),
    ]);
    const j = judgmentLiveness(dir, NOW);
    expect(j).toEqual({ state: 'live', lastCallAt: '2026-11-26T11:00:00Z' });
    expect(formatJudgmentLiveness(j, NOW.getTime())).toBe(
      'judgment: live (last provider call 1h0m ago)',
    );
  });

  it('is DOWN since the first record after the last provider call, with the newest reason', () => {
    writeLog('2026-11-21', [
      rec({ ts: '2026-11-21T20:34:26Z', latencyMs: 105, outcome: { kind: 'act', decision: {} } }),
      rec({ ts: '2026-11-21T21:00:00Z', latencyMs: 0 }),
    ]);
    writeLog('2026-11-26', [
      rec({
        ts: '2026-11-26T09:00:00Z',
        latencyMs: 40,
        outcome: { kind: 'abstain', reason: 'provider-error' },
      }),
      rec({ ts: '2026-11-26T10:00:00Z', latencyMs: 50, cacheHit: true }),
      rec({ ts: '2026-11-26T11:00:00Z' }),
    ]);
    expect(judgmentLiveness(dir, NOW)).toEqual({
      state: 'down',
      since: '2026-11-21T21:00:00Z',
      reason: 'disabled',
    });
  });

  it('names cache hits and missing reasons', () => {
    writeLog('2026-11-26', [rec({ ts: '2026-11-26T10:00:00Z', latencyMs: 9, cacheHit: true })]);
    expect(judgmentLiveness(dir, NOW)).toMatchObject({ reason: 'cache hits only' });
    writeLog('2026-11-26', [rec({ ts: '2026-11-26T10:00:00Z', outcome: { kind: 'act' } })]);
    expect(judgmentLiveness(dir, NOW)).toMatchObject({ reason: 'no provider call' });
  });

  const call = (ts: string) =>
    rec({ ts, latencyMs: 154, outcome: { kind: 'abstain', reason: 'shadow' } });
  const hit = (ts: string) => rec({ ts, cacheHit: true, latencyMs: 0 });
  const err = (ts: string) =>
    rec({
      ts,
      latencyMs: 40,
      outcome: { kind: 'abstain', reason: 'provider-error' },
      errorKind: 'network',
    });

  it('stays live for a cache hit after a provider call (AISDLC-1553)', () => {
    writeLog('2026-11-26', [
      call('2026-11-26T10:00:00Z'),
      configAct('2026-11-26T10:30:00Z'),
      hit('2026-11-26T10:31:00Z'),
    ]);
    expect(judgmentLiveness(dir, NOW)).toEqual({
      state: 'live',
      lastCallAt: '2026-11-26T10:00:00Z',
    });
  });

  it('is DOWN with the failing record as since and reason around a cache hit', () => {
    writeLog('2026-11-26', [
      call('2026-11-26T10:00:00Z'),
      hit('2026-11-26T10:10:00Z'),
      err('2026-11-26T10:20:00Z'),
      err('2026-11-26T10:21:00Z'),
      err('2026-11-26T10:22:00Z'),
    ]);
    const down = {
      state: 'down',
      since: '2026-11-26T10:20:00Z',
      reason: 'network (3 consecutive, last success 2026-11-26T10:00:00Z)',
    };
    expect(judgmentLiveness(dir, NOW)).toEqual(down);
    writeLog('2026-11-26', [
      call('2026-11-26T10:00:00Z'),
      err('2026-11-26T10:20:00Z'),
      hit('2026-11-26T10:21:00Z'),
      err('2026-11-26T10:22:00Z'),
      err('2026-11-26T10:23:00Z'),
    ]);
    expect(judgmentLiveness(dir, NOW)).toEqual(down);
  });

  it('skips a config record between the call and the failing record for since', () => {
    writeLog('2026-11-26', [
      call('2026-11-26T10:00:00Z'),
      configAct('2026-11-26T10:10:00Z'),
      err('2026-11-26T10:20:00Z'),
      err('2026-11-26T10:21:00Z'),
      err('2026-11-26T10:22:00Z'),
    ]);
    expect(judgmentLiveness(dir, NOW)).toMatchObject({ since: '2026-11-26T10:20:00Z' });
  });

  it('with no provider call, since is the first non-config record', () => {
    writeLog('2026-11-26', [
      configAct('2026-11-26T09:00:00Z'),
      hit('2026-11-26T10:00:00Z'),
      configAct('2026-11-26T11:00:00Z'),
    ]);
    expect(judgmentLiveness(dir, NOW)).toEqual({
      state: 'down',
      since: '2026-11-26T10:00:00Z',
      reason: 'cache hits only',
    });
  });

  it('formats a long age in days and an unparseable one as ?', () => {
    expect(
      formatJudgmentLiveness({ state: 'live', lastCallAt: '2026-11-21T12:00:00Z' }, NOW.getTime()),
    ).toBe('judgment: live (last provider call 5d ago)');
    expect(formatJudgmentLiveness({ state: 'live', lastCallAt: 'x' }, NOW.getTime())).toBe(
      'judgment: live (last provider call ?)',
    );
    expect(
      formatJudgmentLiveness({ state: 'live', lastCallAt: '2026-11-26T11:55:00Z' }, NOW.getTime()),
    ).toBe('judgment: live (last provider call 5m ago)');
    expect(formatJudgmentLiveness({ state: 'down', since: null, reason: 'r' }, 0)).toBe(
      'judgment: DOWN since unknown (r)',
    );
  });

  it('formatStatus prints the judgment line', () => {
    const result = {
      rows: [],
      board: { queued: 0, inflight: 0, done: 0, failed: 0 },
      webhook: { state: 'absent' },
      scheduler: { state: 'absent' },
      judgment: { state: 'down', since: null, reason: 'no judgment records' },
    } as unknown as StatusResult;
    expect(formatStatus(result, NOW.getTime())).toContain(
      'judgment: DOWN since unknown (no judgment records)',
    );
  });

  describe('provider-error kinds (AISDLC-1597)', () => {
    const fail = (ts: string, errorKind?: string) =>
      rec({
        ts,
        latencyMs: 20,
        outcome: { kind: 'abstain', reason: 'provider-error' },
        ...(errorKind ? { errorKind, errorMessage: 'x' } : {}),
      });
    const good = (ts: string) =>
      rec({ ts, latencyMs: 154, outcome: { kind: 'abstain', reason: 'shadow' } });

    it('replays 2026-12-13 18:28-18:31Z: a success between failures stays live', () => {
      writeLog('2026-12-13', [
        fail('2026-12-13T18:28:01Z', 'validation'),
        fail('2026-12-13T18:30:15.348Z', 'validation'),
        good('2026-12-13T18:30:15.526Z'),
        fail('2026-12-13T18:30:15.781Z', 'validation'),
        fail('2026-12-13T18:30:16Z', 'validation'),
        fail('2026-12-13T18:30:17Z', 'validation'),
        fail('2026-12-13T18:30:18Z'),
        rec({
          ts: '2026-12-13T18:31:00Z',
          outcome: { kind: 'abstain', reason: 'answer-mismatch' },
        }),
      ]);
      expect(judgmentLiveness(dir, new Date('2026-12-13T18:32:00Z'))).toEqual({
        state: 'live',
        lastCallAt: '2026-12-13T18:30:15.526Z',
      });
    });

    it.each(['network', 'auth'])('is DOWN on 3 consecutive %s failures', (kind) => {
      writeLog('2026-12-13', [
        good('2026-12-13T17:00:00Z'),
        fail('2026-12-13T18:00:00Z', kind),
        fail('2026-12-13T18:01:00Z', kind),
        fail('2026-12-13T18:02:00Z', kind),
      ]);
      const j = judgmentLiveness(dir, new Date('2026-12-13T18:32:00Z'));
      expect(j).toEqual({
        state: 'down',
        since: '2026-12-13T18:00:00Z',
        reason: `${kind} (3 consecutive, last success 2026-12-13T17:00:00Z)`,
      });
    });

    it('stays live below N failures or within the recent-success window', () => {
      writeLog('2026-12-13', [
        good('2026-12-13T17:00:00Z'),
        fail('2026-12-13T18:00:00Z', 'auth'),
        fail('2026-12-13T18:01:00Z', 'auth'),
      ]);
      expect(judgmentLiveness(dir, new Date('2026-12-13T18:32:00Z')).state).toBe('live');
      writeLog('2026-12-13', [
        good('2026-12-13T18:30:00Z'),
        fail('2026-12-13T18:30:10Z', 'auth'),
        fail('2026-12-13T18:30:11Z', 'auth'),
        fail('2026-12-13T18:30:12Z', 'auth'),
      ]);
      expect(judgmentLiveness(dir, new Date('2026-12-13T18:32:00Z')).state).toBe('live');
    });

    it('reads old-format provider-error lines without errorKind', () => {
      writeLog('2026-12-13', [
        good('2026-12-13T17:00:00Z'),
        fail('2026-12-13T18:00:00Z'),
        fail('2026-12-13T18:01:00Z'),
        fail('2026-12-13T18:02:00Z'),
      ]);
      expect(judgmentLiveness(dir, new Date('2026-12-13T18:32:00Z'))).toMatchObject({
        state: 'down',
      });
    });
  });
});

describe('designed abstains are not an outage (AISDLC-1605)', () => {
  const call = rec({
    ts: '2026-11-26T08:00:00Z',
    latencyMs: 100,
    outcome: { kind: 'abstain', reason: 'shadow' },
  });
  const abstains = (reason: string, n = 5) =>
    Array.from({ length: n }, (_, i) =>
      rec({ ts: `2026-11-26T09:0${i}:00Z`, outcome: { kind: 'abstain', reason } }),
    );

  /** Every string a catalog `precheck` can return, read from the catalog sources. */
  const precheckReasons = (): string[] => {
    const catalog = new URL('../../../reference/src/judgment/catalog/', import.meta.url);
    const reasons: string[] = [];
    for (const file of readdirSync(fileURLToPath(catalog))) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
      const src = readFileSync(fileURLToPath(new URL(file, catalog)), 'utf8');
      for (const [, body] of src.matchAll(/^ {2}precheck\(.*\{\n([\s\S]*?)^ {2}\},/gm)) {
        for (const [, value] of body!.matchAll(/\breturn\s+([^;]+);/g)) {
          if (value === 'undefined') continue;
          // A computed reason cannot be enumerated here: keep precheck returns literal.
          expect(value, file).toMatch(/^'[^']+'$/);
          reasons.push(value!.slice(1, -1));
        }
      }
    }
    return reasons;
  };

  it.each([
    'definition-circuit-open',
    'state-too-large',
    'excluded:class-c',
    'excluded:rfc-open-question',
  ])('stays live after a call followed by 5x %s', (reason) => {
    writeLog('2026-11-26', [call, ...abstains(reason)]);
    expect(judgmentLiveness(dir, NOW)).toEqual({
      state: 'live',
      lastCallAt: '2026-11-26T08:00:00Z',
    });
  });

  it('reports idle, not down, for only excluded records (AISDLC-1634)', () => {
    writeLog('2026-11-26', [
      ...abstains('excluded:rfc-open-question', 1),
      rec({ ts: '2026-11-26T09:30:00Z', outcome: { kind: 'abstain', reason: 'excluded:class-c' } }),
    ]);
    expect(judgmentLiveness(dir, NOW)).toEqual({
      state: 'idle',
      since: '2026-11-26T09:00:00Z',
      reason: 'excluded:class-c',
    });
  });

  it('still reports down when disabled follows an exclusion (AISDLC-1634)', () => {
    writeLog('2026-11-26', [
      call,
      ...abstains('excluded:class-c', 1),
      rec({ ts: '2026-11-26T10:00:00Z' }),
    ]);
    expect(judgmentLiveness(dir, NOW)).toEqual({
      state: 'down',
      since: '2026-11-26T10:00:00Z',
      reason: 'disabled',
    });
  });

  it('never classifies a catalog precheck reason as failing (AISDLC-1634)', () => {
    const reasons = precheckReasons();
    expect(reasons).toContain('excluded:class-c');
    for (const reason of reasons) {
      writeLog('2026-11-26', [call, ...abstains(reason, 1)]);
      expect(judgmentLiveness(dir, NOW).state, reason).toBe('live');
      writeLog('2026-11-26', abstains(reason, 1));
      expect(judgmentLiveness(dir, NOW).state, reason).toBe('idle');
    }
  });

  it('reports idle, not down, for only circuit-open records', () => {
    writeLog('2026-11-26', abstains('definition-circuit-open'));
    const j = judgmentLiveness(dir, NOW);
    expect(j).toEqual({
      state: 'idle',
      since: '2026-11-26T09:00:00Z',
      reason: 'definition-circuit-open',
    });
    expect(formatJudgmentLiveness(j, NOW.getTime())).toContain('idle since');
  });

  it('still reports down when a non-designed abstain follows a call', () => {
    writeLog('2026-11-26', [call, ...abstains('definition-error', 1)]);
    expect(judgmentLiveness(dir, NOW).state).toBe('down');
  });

  it('classifies every abstain reason the reference runtime emits', () => {
    const src = readFileSync(
      fileURLToPath(new URL('../../../reference/src/judgment/evaluate.ts', import.meta.url)),
      'utf8',
    );
    const reasons = new Set([...src.matchAll(/abstain\('([a-z-]+)'\)/g)].map((m) => m[1]!));
    expect(reasons.size).toBeGreaterThan(3);
    for (const r of reasons) expect(Object.keys(ABSTAIN_LIVENESS), r).toContain(r);
  });
});
