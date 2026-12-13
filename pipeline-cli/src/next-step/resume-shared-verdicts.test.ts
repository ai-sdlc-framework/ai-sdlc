import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fail, ok } from '../__test-helpers/fake-runner.js';
import { makeHarness, type Harness } from '../__test-helpers/next-step-fixtures.js';
import { decideResumeReview } from './resume-decision.js';

const HEAD = 'a'.repeat(40);
const LAST = 'b'.repeat(40);
const CACHE = 'refs/ai-sdlc/verdicts-cache/';
const record = JSON.stringify({
  schema: 'ai-sdlc/review-verdict/v1',
  subject: {
    headSha: LAST,
    treeSha: 'c'.repeat(40),
    baseSha: 'd'.repeat(40),
    repository: 'o/n',
    pullRequest: 7,
  },
  verdict: 'approved',
  reviewers: [
    {
      name: 'correctness-reviewer',
      harness: 'claude',
      model: 'm',
      independenceTier: 'attested',
      verdict: 'approved',
    },
  ],
  coverage: { policy: 'p', required: ['correctness-reviewer'], satisfied: true },
  evidence: { leaves: 'leaves.jsonl', digest: `sha256:${'e'.repeat(64)}` },
  issuedBy: { principal: 'pipeline-step-11', at: '2026-11-03T00:00:00Z' },
  carriedForwardFrom: null,
});

let h: Harness;
beforeEach(() => {
  h = makeHarness();
  h.runner.on(/rev-parse HEAD/, ok(`${HEAD}\n`));
  h.runner.on(/merge-base --is-ancestor/, ok());
  h.runner.on(/merge-base/, ok(`${'d'.repeat(40)}\n`));
  h.runner.on(/ls-remote/, ok(''));
  h.runner.on(/cat-file -e/, ok());
  h.runner.on(/diff --name-only/, ok('docs/readme.md\0'));
  h.runner.on(/for-each-ref/, ok(`${CACHE}${LAST}\n`));
  h.runner.on(/^git show/, ok(record));
});
afterEach(() => h.cleanup());

const fetches = () => h.runner.calls.filter((c) => c.args[0] === 'fetch');

describe('one resume reads the verdict refs once (AISDLC-1592)', () => {
  it('shares one fetch between the carry-forward check and the delta baseline', async () => {
    h.runner.on((_c, a) => a[0] === 'fetch', ok());
    const d = await decideResumeReview(h.ctx, h.root, { requireThree: false, pullRequest: 7 });
    expect(fetches()).toHaveLength(1);
    expect(d.branch).toBe('delta');
    if (d.branch === 'delta') expect(d.lastHead).toBe(LAST);
  });

  it('a failed fetch yields no earlier subjects and the step continues to a full review', async () => {
    h.runner.on((_c, a) => a[0] === 'fetch', fail('network down'));
    const d = await decideResumeReview(h.ctx, h.root, { requireThree: false, pullRequest: 7 });
    expect(d.branch).toBe('full');
    expect(fetches()).toHaveLength(1);
  });
});
