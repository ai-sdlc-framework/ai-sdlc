import { describe, expect, it } from 'vitest';
import { FakeRunner, ok } from '../__test-helpers/fake-runner.js';
import { VERDICT_CACHE_PREFIX, VERDICT_CACHE_REFSPEC, listEarlierSubjects } from './verdict-cli.js';
import { VERDICT_REF_PREFIX } from './verdict-record.js';

const rec = (
  head: string,
  pullRequest: number,
  o: { verdict?: string; satisfied?: boolean; at?: string; base?: string } = {},
) =>
  JSON.stringify({
    schema: 'ai-sdlc/review-verdict/v1',
    subject: {
      headSha: head,
      treeSha: 'b'.repeat(40),
      baseSha: o.base ?? 'c'.repeat(40),
      repository: 'o/n',
      pullRequest,
    },
    verdict: o.verdict ?? 'approved',
    reviewers: [
      {
        name: 'correctness-reviewer',
        harness: 'claude',
        model: 'm',
        independenceTier: 'attested',
        verdict: 'approved',
      },
    ],
    coverage: { policy: 'p', required: ['correctness-reviewer'], satisfied: o.satisfied ?? true },
    evidence: { leaves: 'leaves.jsonl', digest: `sha256:${'d'.repeat(64)}` },
    issuedBy: { principal: 'pipeline-step-11', at: o.at ?? '2026-11-03T00:00:00Z' },
    carriedForwardFrom: null,
  });

const CACHE = 'refs/ai-sdlc/verdicts-cache/';

/** A fake remote: one batched fetch fills a local cache; records are read with `git show <ref>:<file>`. */
function remote(records: Record<string, string>, opts: { fetchFails?: boolean } = {}) {
  const f = new FakeRunner();
  f.on(
    (c, a) => a[0] === 'fetch',
    () => (opts.fetchFails ? { code: 1, stdout: '', stderr: 'boom' } : ok()),
  );
  f.on(
    (c, a) => a[0] === 'for-each-ref',
    () =>
      ok(
        Object.keys(records)
          .sort()
          .map((h) => `${CACHE}${h}`)
          .join('\n'),
      ),
  );
  f.on(
    (c, a) => a[0] === 'show',
    (a) => ok(records[a[1]!.slice(CACHE.length).split(':')[0]!] ?? ''),
  );
  return { f, runner: f.toRunner() };
}

const fetches = (f: FakeRunner) => f.calls.filter((c) => c.args[0] === 'fetch');

describe('listEarlierSubjects pull-request scoping (AISDLC-1220)', () => {
  const A = 'a'.repeat(40);
  const B = 'b'.repeat(40);
  const C = 'e'.repeat(40);
  const records = { [A]: rec(A, 7), [B]: rec(B, 0), [C]: rec(C, 9) };

  it('keeps same-PR records, drops other PRs and unscoped (0) records', async () => {
    const r = await listEarlierSubjects(remote(records).runner, '/x', 'f'.repeat(40), 7);
    expect(r.map((x) => x.headSha).sort()).toEqual([A]);
  });
});

describe('listEarlierSubjects one batched fetch (AISDLC-1592)', () => {
  const sha = (n: number) => n.toString(16).padStart(40, '0');

  it('issues exactly one fetch over 500+ refs and keeps the old filters and ordering', async () => {
    const records: Record<string, string> = {};
    for (let i = 1; i <= 520; i++) {
      records[sha(i)] = rec(sha(i), 99, { at: '2026-01-01T00:00:00Z' });
    }
    const ok1 = sha(1000);
    const ok2 = sha(1001);
    records[ok1] = rec(ok1, 7, { at: '2026-11-01T00:00:00Z', base: '1'.repeat(40) });
    records[ok2] = rec(ok2, 7, { at: '2026-11-02T00:00:00Z' });
    records[sha(1002)] = rec(sha(1002), 7, { verdict: 'rejected' });
    records[sha(1003)] = rec(sha(1003), 7, { satisfied: false });
    const own = sha(1004);
    records[own] = rec(own, 7);
    const { f, runner } = remote(records);
    const r = await listEarlierSubjects(runner, '/x', own, 7);
    expect(r).toEqual([
      { headSha: ok2, baseSha: 'c'.repeat(40) },
      { headSha: ok1, baseSha: '1'.repeat(40) },
    ]);
    expect(fetches(f)).toHaveLength(1);
    expect(fetches(f)[0]!.args).toEqual([
      'fetch',
      '--no-tags',
      'origin',
      `+refs/ai-sdlc/verdicts/*:${CACHE}*`,
    ]);
  });

  it('shares one fetch between two callers on the same runner', async () => {
    const A = 'a'.repeat(40);
    const { f, runner } = remote({ [A]: rec(A, 7) });
    await listEarlierSubjects(runner, '/y', 'f'.repeat(40), 7);
    await listEarlierSubjects(runner, '/y', 'e'.repeat(40), 7);
    expect(fetches(f)).toHaveLength(1);
  });

  it('a failed fetch yields no earlier subjects and never throws', async () => {
    const A = 'a'.repeat(40);
    const { runner } = remote({ [A]: rec(A, 7) }, { fetchFails: true });
    expect(await listEarlierSubjects(runner, '/z', 'f'.repeat(40), 7)).toEqual([]);
  });

  it('the cache namespace is outside the pushed verdict prefix', () => {
    expect(VERDICT_CACHE_PREFIX.startsWith(VERDICT_REF_PREFIX)).toBe(false);
    expect(VERDICT_CACHE_REFSPEC).toBe(`+${VERDICT_REF_PREFIX}*:${VERDICT_CACHE_PREFIX}*`);
  });
});
