import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fail, ok } from '../__test-helpers/fake-runner.js';
import { makeHarness, makeState, type Harness } from '../__test-helpers/next-step-fixtures.js';
import { makeRecord, scriptRecord } from '../__test-helpers/verdict-record-script.js';
import type { HeadVerdictStatus } from './head-envelope.js';
import { decideResumeReview, type ResumeDecisionOpts } from './resume-decision.js';
import { prepareReview } from './review-prepare.js';

const SHA = 'a'.repeat(40);
const LAST = 'b'.repeat(40);
const BOTH = ['correctness-reviewer', 'security-reviewer'];

let h: Harness;
beforeEach(() => {
  h = makeHarness();
});
afterEach(() => h.cleanup());

const missing: HeadVerdictStatus = {
  status: 'missing',
  headSha: SHA,
  ref: `refs/ai-sdlc/verdicts/${SHA}`,
  reason: 'no record',
};

function opts(
  status: HeadVerdictStatus,
  earlier: string[] = [LAST],
  extra: Partial<ResumeDecisionOpts> = {},
): ResumeDecisionOpts {
  return {
    requireThree: false,
    pullRequest: 7,
    headVerdict: async () => status,
    headRecord: async (_c, _d, headSha) => makeRecord(headSha, BOTH),
    earlierHeads: async () => earlier,
    ...extra,
  };
}

function script(delta = 'docs/readme.md\0'): void {
  h.runner.on(/cat-file -e/, ok());
  h.runner.on(/merge-base --is-ancestor/, ok());
  h.runner.on(/rev-parse HEAD/, ok(`${SHA}\n`));
  h.runner.on(/diff --name-only/, ok(delta));
}

describe('decideResumeReview (AISDLC-947, RFC-0061 Phase 2)', () => {
  it('a head with a verdict record skips every agent', async () => {
    script('src/a.ts\0');
    const d = await decideResumeReview(
      h.ctx,
      h.root,
      opts({ status: 'present', headSha: SHA, ref: 'r' }),
    );
    expect(d).toEqual({
      branch: 'unchanged',
      note: 'review-skipped: verdict record present',
      lastHead: SHA,
      held: makeRecord(SHA, BOTH).reviewers,
    });
  });

  it('a record short of the required set runs only the missing reviewer (AISDLC-1674)', async () => {
    script('src/a.ts\0');
    const short = makeRecord(SHA, ['correctness-reviewer']);
    const d = await decideResumeReview(
      h.ctx,
      h.root,
      opts({ status: 'present', headSha: SHA, ref: 'r' }, [], { headRecord: async () => short }),
    );
    expect(d).toEqual({
      branch: 'top-up',
      note: 'review-top-up: security-reviewer missing from the verdict record',
      lastHead: SHA,
      reviewers: ['security-reviewer'],
      held: short.reviewers,
    });
  });

  it('a short carried-forward record is topped up too (AISDLC-1674)', async () => {
    script('src/a.ts\0');
    const d = await decideResumeReview(
      h.ctx,
      h.root,
      opts({ status: 'carried', headSha: SHA, from: LAST }, [], {
        headRecord: async (_c, _d, head) => makeRecord(head, ['correctness-reviewer']),
      }),
    );
    expect(d.branch === 'top-up' && d.reviewers).toEqual(['security-reviewer']);
  });

  it('an unreadable or unapproved record never skips review (AISDLC-1674)', async () => {
    script('src/a.ts\0');
    for (const record of [
      null,
      { ...makeRecord(SHA, BOTH), verdict: 'changes_requested' as const },
    ]) {
      const d = await decideResumeReview(
        h.ctx,
        h.root,
        opts({ status: 'present', headSha: SHA, ref: 'r' }, [], {
          headRecord: async () => record,
        }),
      );
      expect(d.branch).toBe('full');
    }
  });

  it('reads the record from the remote ref when not injected (AISDLC-1674)', async () => {
    script('src/a.ts\0');
    scriptRecord(h.runner, makeRecord(SHA, BOTH));
    const o = opts({ status: 'present', headSha: SHA, ref: 'r' });
    delete o.headRecord;
    expect((await decideResumeReview(h.ctx, h.root, o)).branch).toBe('unchanged');
  });

  it('prepareReview spawns only the missing reviewer on a top-up (AISDLC-1674)', async () => {
    const r = h.runner;
    r.on(/diff --text/, ok('diff --git a/src/a.ts b/src/a.ts\n+const a = 1;\n'));
    r.on(/diff --name-only/, ok('src/a.ts\0'));
    r.on(/rev-parse HEAD/, ok(`${SHA}\n`));
    r.on(/generate-nonce/, ok('n1\n'));
    const held = makeRecord(SHA, ['correctness-reviewer']).reviewers;
    const state = makeState(h.root, {
      developer: null,
      resumeReview: {
        branch: 'top-up',
        note: 'review-top-up: security-reviewer',
        lastHead: SHA,
        reviewers: ['security-reviewer'],
        held,
      },
    });
    const res = await prepareReview(h.ctx, state, 1);
    expect(res.kind).toBe('spawn');
    if (res.kind !== 'spawn') return;
    expect(res.review.spawned.map((s) => s.agent)).toEqual(['security-reviewer']);
    expect(res.review.held).toEqual(held);
    expect(res.review.autoApproved).toEqual([]);
  });

  it('a carried-forward verdict skips every agent and names its source', async () => {
    script('src/a.ts\0');
    const d = await decideResumeReview(
      h.ctx,
      h.root,
      opts({ status: 'carried', headSha: SHA, from: LAST }),
    );
    expect(d).toEqual({
      branch: 'unchanged',
      note: `review-skipped: verdict carried forward from ${LAST}`,
      lastHead: LAST,
      held: makeRecord(LAST, BOTH).reviewers,
    });
  });

  it('developerRound bypasses the unchanged shortcut even with a record (AISDLC-1053)', async () => {
    const d = await decideResumeReview(h.ctx, h.root, {
      ...opts({ status: 'present', headSha: SHA, ref: 'r' }),
      developerRound: true,
    });
    expect(d.branch).toBe('developer-round');
  });

  it('chore-only delta gets the correctness reviewer alone', async () => {
    script('docs/readme.md\0');
    const d = await decideResumeReview(h.ctx, h.root, opts(missing));
    expect(d.branch).toBe('delta');
    if (d.branch !== 'delta') return;
    expect(d.lastHead).toBe(LAST);
    expect(d.reviewers).toEqual(['correctness-reviewer', 'security-reviewer']);
    expect(d.note).toBe('review-delta: correctness-reviewer, security-reviewer');
  });

  it('three-reviewer mode on a delta runs code, test and security', async () => {
    script('docs/readme.md\0');
    const d = await decideResumeReview(
      h.ctx,
      h.root,
      opts(missing, [LAST], { requireThree: true }),
    );
    expect(d.branch === 'delta' && d.reviewers).toEqual([
      'code-reviewer',
      'test-reviewer',
      'security-reviewer',
    ]);
  });

  it('no PR number means FULL and the lookup is never made (AISDLC-1220)', async () => {
    script();
    let called = false;
    const d = await decideResumeReview(
      h.ctx,
      h.root,
      opts(missing, [LAST], {
        pullRequest: null,
        earlierHeads: async () => {
          called = true;
          return [LAST];
        },
      }),
    );
    expect(d.branch).toBe('full');
    expect(called).toBe(false);
  });

  it('earlier heads are looked up for the PR number given', async () => {
    script();
    let seen = 0;
    await decideResumeReview(
      h.ctx,
      h.root,
      opts(missing, [LAST], {
        earlierHeads: async (_c, _d, _h, pr) => {
          seen = pr;
          return [LAST];
        },
      }),
    );
    expect(seen).toBe(7);
  });

  it('resolves the PR number from gh when not injected', async () => {
    script();
    h.runner.on(/pr view/, ok('42\n'));
    let seen = 0;
    const o = opts(missing, [LAST], {
      earlierHeads: async (_c, _d, _h, pr) => {
        seen = pr;
        return [LAST];
      },
    });
    delete o.pullRequest;
    await decideResumeReview(h.ctx, h.root, o);
    expect(seen).toBe(42);
  });

  it('a failing gh lookup is FULL', async () => {
    script();
    h.runner.on(/pr view/, fail('no pr', 1));
    const o = opts(missing);
    delete o.pullRequest;
    expect((await decideResumeReview(h.ctx, h.root, o)).branch).toBe('full');
  });

  it('trust-chain delta brings the security reviewer', async () => {
    script('.github/workflows/ci.yml\0');
    const d = await decideResumeReview(h.ctx, h.root, opts(missing));
    expect(d.branch === 'delta' && d.reviewers.includes('security-reviewer')).toBe(true);
  });

  it('reviewerSet three keeps all three on a docs delta', async () => {
    script('docs/readme.md\0');
    const d = await decideResumeReview(
      h.ctx,
      h.root,
      opts(missing, [LAST], { requireThree: true }),
    );
    expect(d.branch === 'delta' && d.reviewers.includes('security-reviewer')).toBe(true);
  });

  it('no usable earlier record runs the full pipeline (carried forward, else review)', async () => {
    script();
    expect(await decideResumeReview(h.ctx, h.root, opts(missing, []))).toEqual({
      branch: 'full',
      note: 'review-full',
    });
  });

  it('an earlier head that is not in the worktree is skipped', async () => {
    h.runner.on(/cat-file -e/, fail('missing', 128));
    script();
    expect((await decideResumeReview(h.ctx, h.root, opts(missing))).branch).toBe('full');
  });

  it('an earlier head that is not an ancestor of HEAD is never the baseline', async () => {
    h.runner.on(/merge-base --is-ancestor/, fail('not ancestor', 1));
    script();
    expect((await decideResumeReview(h.ctx, h.root, opts(missing))).branch).toBe('full');
  });

  it('an unknown head status falls through to the earlier-head delta or full', async () => {
    script();
    const d = await decideResumeReview(h.ctx, h.root, opts({ status: 'unknown', headSha: '' }));
    expect(d.branch).toBe('delta');
  });

  it('falls back to full when the delta cannot be read or is empty', async () => {
    h.runner.on(/diff --name-only/, fail('x'));
    script();
    expect((await decideResumeReview(h.ctx, h.root, opts(missing))).branch).toBe('full');
    const h2 = makeHarness();
    h2.runner.on(/cat-file -e/, ok());
    h2.runner.on(/merge-base --is-ancestor/, ok());
    h2.runner.on(/rev-parse HEAD/, ok(`${SHA}\n`));
    h2.runner.on(/diff --name-only/, ok(''));
    expect((await decideResumeReview(h2.ctx, h2.root, opts(missing))).branch).toBe('full');
    h2.cleanup();
  });

  it('never throws: a failing verdict lookup is a full review', async () => {
    const d = await decideResumeReview(h.ctx, h.root, {
      headVerdict: async () => {
        throw new Error('boom');
      },
    });
    expect(d.branch).toBe('full');
  });

  it('prepareReview spawns nothing and records the note on an unchanged resume', async () => {
    const r = h.runner;
    r.on(/diff --text/, ok('diff --git a/src/a.ts b/src/a.ts\n+const a = 1;\n'));
    r.on(/diff --name-only/, ok('src/a.ts\0'));
    r.on(/rev-parse HEAD/, ok('headsha\n'));
    const state = makeState(h.root, {
      developer: null,
      resumeReview: {
        branch: 'unchanged',
        note: 'review-skipped: unchanged',
        lastHead: LAST,
        held: makeRecord(LAST, ['correctness-reviewer']).reviewers,
      },
    });
    const res = await prepareReview(h.ctx, state, 1);
    expect(res.kind).toBe('nothing-to-spawn');
    if (res.kind !== 'nothing-to-spawn') return;
    // Only what the record holds: security-reviewer is not listed (AISDLC-1674).
    expect(res.verdicts.map((v) => v.agentId)).toEqual(['correctness-reviewer']);
    expect(res.review.harnessNote).toContain('review-skipped: unchanged');
    expect(r.calls.some((c) => c.args.join(' ').includes('cli-classify-pr'))).toBe(false);
  });
});
