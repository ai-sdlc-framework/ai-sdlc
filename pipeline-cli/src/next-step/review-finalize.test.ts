import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fail, ok } from '../__test-helpers/fake-runner.js';
import { makeHarness, makeState, type Harness } from '../__test-helpers/next-step-fixtures.js';
import {
  aggregateRound,
  approvedWithoutReviewers,
  finalizeReview,
  MAX_REVIEWER_RERUNS,
  parseReviewReports,
  resolveAgentIdFromMarkers,
  detectReusedContexts,
  enforceReviewerCoverage,
  type ReviewerReport,
} from './review-finalize.js';
import type { NextStepState, ReviewRoundState, SpawnedReviewer } from './types.js';

let h: Harness;
let state: NextStepState;

const spawned = (
  agent: string,
  reviewer: SpawnedReviewer['reviewer'],
  harness: 'codex' | 'claude-code',
) =>
  ({
    agent,
    reviewer,
    harness,
    leafModel: `${agent}-model`,
    promptFile: `/p/${agent}.md`,
  }) satisfies SpawnedReviewer;

function review(over: Partial<ReviewRoundState> = {}): ReviewRoundState {
  return {
    round: 1,
    spawned: [
      spawned('code-reviewer-codex', 'code-reviewer', 'codex'),
      spawned('test-reviewer-codex', 'test-reviewer', 'codex'),
      spawned('security-reviewer', 'security-reviewer', 'claude-code'),
    ],
    autoApproved: [],
    headSha: 'headsha',
    nonce: 'nonce-1',
    harnessNote: '',
    classifier: { reviewers: ['testing', 'critic', 'security'], confidence: 1, fellOpen: false },
    incremental: {
      reason: 'no-marker',
      skip: false,
      deltaOnly: false,
      deltaSize: 0,
      lastReviewedSha: null,
      contentHash: 'h',
    },
    ...over,
  };
}

const approvals = (): ReviewerReport[] =>
  ['code-reviewer-codex', 'test-reviewer-codex', 'security-reviewer'].map((agent, i) => ({
    agent,
    agentId: `agent-${i}`,
    approved: true,
    findings: [],
    summary: 'fine',
  }));

/** Pretend the persist helper wrote transcript + verdict for every reviewer. */
function markPersisted(): void {
  const dir = join(state.worktreePath, '.ai-sdlc');
  for (const a of [
    'code-reviewer-codex',
    'test-reviewer-codex',
    'code-reviewer',
    'test-reviewer',
    'security-reviewer',
  ]) {
    h.present.add(join(dir, 'transcripts', 'aisdlc-900', `${a}.jsonl`));
    h.present.add(join(dir, 'verdicts', `${a}-aisdlc-900.json`));
  }
}

beforeEach(() => {
  h = makeHarness();
  state = makeState(h.root, { review: review(), iteration: 2 });
});
afterEach(() => h.cleanup());

describe('parseReviewReports', () => {
  it('accepts {reviewers:[...]}', () => {
    const r = parseReviewReports(
      JSON.stringify({
        reviewers: [
          {
            agent: 'security-reviewer',
            agentId: 'a1',
            approved: false,
            findings: [{ severity: 'major', message: 'm', file: 'f.ts', line: 3 }],
            summary: 's',
          },
        ],
      }),
    );
    expect(r).toEqual([
      {
        agent: 'security-reviewer',
        agentId: 'a1',
        approved: false,
        findings: [{ severity: 'major', message: 'm', file: 'f.ts', line: 3 }],
        summary: 's',
      },
    ]);
  });

  it('accepts a bare array, an object keyed by agent, and a nested verdict', () => {
    expect(parseReviewReports('[{"agent":"a","approved":true}]')).toHaveLength(1);
    const keyed = parseReviewReports(
      JSON.stringify({
        'code-reviewer': { agentId: 'x', verdict: { approved: true, findings: [] } },
      }),
    );
    expect(keyed).toEqual([{ agent: 'code-reviewer', agentId: 'x', approved: true, findings: [] }]);
  });

  it('coerces an unknown severity to suggestion and drops entries with no agent', () => {
    const r = parseReviewReports(
      JSON.stringify([
        { agent: 'a', approved: true, findings: [{ severity: 'weird', message: 'x' }] },
        { approved: true },
      ]),
    );
    expect(r).toHaveLength(1);
    expect(r[0].findings?.[0].severity).toBe('suggestion');
  });

  it('only a literal true approves', () => {
    expect(parseReviewReports('[{"agent":"a","approved":"true"}]')[0].approved).toBe(false);
  });

  it('keeps a harnessFailed flag, reason and retry time; a rejection has no flag (AISDLC-1333)', () => {
    const r = parseReviewReports(
      JSON.stringify([
        {
          agent: 'code-reviewer-codex',
          harnessFailed: true,
          approved: true,
          reason: 'usage limit',
          retryAfter: 'Nov 19',
        },
        { agent: 'x', harnessFailed: true },
        {
          agent: 'y',
          approved: false,
          findings: [{ severity: 'critical', message: 'bad' }],
        },
      ]),
    );
    expect(r[0]).toMatchObject({
      harnessFailed: true,
      failureReason: 'usage limit',
      retryAfter: 'Nov 19',
      approved: false,
      findings: [],
    });
    expect(r[1]).toMatchObject({ failureReason: 'no reason given', retryAfter: null });
    expect(r[2].harnessFailed).toBeUndefined();
    expect(r[2].approved).toBe(false);
  });

  it('throws on text that is not JSON', () => {
    expect(() => parseReviewReports('LGTM')).toThrow();
  });
});

describe('resolveAgentIdFromMarkers', () => {
  const marker = (root: string, id: string, agentType: string): void => {
    const dir = join(root, '.ai-sdlc', 'subagent-sessions');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${id}.json`), JSON.stringify({ agentId: id, agentType }));
  };

  it('returns the single matching id, comparing on the bare role', () => {
    marker(state.worktreePath, 'abc', 'ai-sdlc:security-reviewer');
    marker(state.worktreePath, 'def', 'code-reviewer');
    expect(resolveAgentIdFromMarkers(state.worktreePath, 'security-reviewer')).toBe('abc');
  });

  it('refuses to guess when two runs of the same role exist', () => {
    marker(state.worktreePath, 'abc', 'security-reviewer');
    marker(state.worktreePath, 'def', 'security-reviewer');
    expect(resolveAgentIdFromMarkers(state.worktreePath, 'security-reviewer')).toBeNull();
  });

  it('returns null with no markers', () => {
    expect(resolveAgentIdFromMarkers(state.worktreePath, 'security-reviewer')).toBeNull();
  });
});

describe('fresh-context enforcement (AISDLC-995)', () => {
  const mk = (id: string, seq?: number): void => {
    const dir = join(state.worktreePath, '.ai-sdlc', 'subagent-sessions');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${id}.json`),
      JSON.stringify({ agentId: id, agentType: 'r', parentSessionId: 's', spawnSeq: seq }),
    );
  };

  it('refuses a duplicate agent id', () => {
    mk('a', 1);
    const r = detectReusedContexts(state.worktreePath, [
      { agent: 'x', agentId: 'a' },
      { agent: 'y', agentId: 'a' },
    ]);
    expect([...r.keys()]).toEqual(['y']);
    expect(r.get('y')).toMatch(/reused agent id/);
  });

  it('refuses a non-increasing spawn sequence', () => {
    mk('a', 5);
    mk('b', 3);
    const r = detectReusedContexts(state.worktreePath, [
      { agent: 'x', agentId: 'a' },
      { agent: 'y', agentId: 'b' },
    ]);
    expect(r.get('y')).toMatch(/not greater/);
  });

  it('accepts increasing sequences and markers without a sequence', () => {
    mk('a', 1);
    mk('b', 2);
    mk('c');
    expect(
      detectReusedContexts(state.worktreePath, [
        { agent: 'x', agentId: 'a' },
        { agent: 'y', agentId: 'b' },
        { agent: 'z', agentId: 'c' },
      ]).size,
    ).toBe(0);
  });
});

describe('finalizeReview', () => {
  const stagedRejection = {
    agentId: 'staged-synthesizer',
    harness: 'claude-code' as const,
    approved: false,
    findings: [{ severity: 'major' as const, message: 'staged false positive' }],
    summary: 'staged says no',
  };

  it('fails the round closed with a critical finding when two reviewers share an agent id (AISDLC-995)', async () => {
    markPersisted();
    const st = makeState(h.root, { review: review(), iteration: 1 });
    const reports = approvals().map((r) => ({ ...r, agentId: 'same-id' }));
    const res = await finalizeReview(h.ctx, st, reports);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.verdict.decision).not.toBe('APPROVED');
    const crit = res.verdict.verdicts
      .flatMap((v) => v.findings)
      .filter((f) => f.severity === 'critical');
    expect(crit.length).toBeGreaterThan(0);
    expect(crit[0].message).toMatch(/context is not fresh/);
  });

  it('keeps a staged CHANGES_REQUESTED advisory next to classic approvals (DEC-0149)', async () => {
    markPersisted();
    const st = makeState(h.root, {
      review: review({
        staged: { verdict: stagedRejection } as unknown as ReviewRoundState['staged'],
      }),
      iteration: 2,
    });
    const res = await finalizeReview(h.ctx, st, approvals());
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.verdict.decision).toBe('APPROVED');
    expect(res.verdict.verdicts.map((v) => v.agentId)).not.toContain('staged-synthesizer');
    expect(res.verdict.stagedAdvisory).toEqual(stagedRejection);
  });

  it('approves a resumed staged-fallback round when the required reviewers approve, with no coverage warning (AISDLC-1229)', async () => {
    markPersisted();
    const st = makeState(h.root, { review: review(), iteration: 2 });
    const res = await finalizeReview(h.ctx, st, approvals());
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.verdict.decision).toBe('APPROVED');
    expect(res.warnings.join('\n')).not.toContain('coverage short');
  });

  it('still blocks on a classic CHANGES_REQUESTED beside a staged verdict', async () => {
    markPersisted();
    const st = makeState(h.root, {
      review: review({
        staged: {
          verdict: { ...stagedRejection, approved: true, findings: [] },
        } as unknown as ReviewRoundState['staged'],
      }),
      iteration: 2,
    });
    const reports = approvals();
    reports[0] = {
      ...reports[0],
      approved: false,
      findings: [{ severity: 'major', message: 'bad' }],
    };
    const res = await finalizeReview(h.ctx, st, reports);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.verdict.decision).toBe('CHANGES_REQUESTED');
  });

  it('treats a harnessFailed reviewer as no verdict: recoverable, nothing persisted (AISDLC-1333)', async () => {
    markPersisted();
    const reports = approvals();
    reports[0] = {
      agent: 'code-reviewer-codex',
      approved: false,
      harnessFailed: true,
      failureReason: 'usage limit reached',
      retryAfter: 'Nov 19th',
    };
    const res = await finalizeReview(h.ctx, state, reports);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.recoverable).toBe(true);
    expect(res.reason).toContain('code-reviewer-codex');
    expect(res.reason).toContain('usage limit reached');
    expect(res.reason).toContain('Nov 19th');
    expect(res.reason).toContain('review did not run');
    expect(h.runner.calls).toHaveLength(0);
  });

  it('a round where every reviewer harness failed never approves (AISDLC-1333)', async () => {
    const reports: ReviewerReport[] = approvals().map((r) => ({
      agent: r.agent,
      approved: true,
      harnessFailed: true,
      failureReason: 'not signed in',
      retryAfter: null,
    }));
    const res = await finalizeReview(h.ctx, state, reports);
    expect(res.ok).toBe(false);
    expect(h.runner.calls).toHaveLength(0);
  });

  it('a real rejection with a critical finding still yields a rejected verdict (AISDLC-1333)', async () => {
    markPersisted();
    const reports = approvals();
    reports[0] = {
      ...reports[0],
      approved: false,
      findings: [{ severity: 'critical', message: 'real bug' }],
    };
    const res = await finalizeReview(h.ctx, state, reports);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.verdict.decision).toBe('CHANGES_REQUESTED');
    expect(res.verdict.verdicts[0].approved).toBe(false);
  });

  it('persists, emits one leaf per reviewer and approves', async () => {
    markPersisted();
    const res = await finalizeReview(h.ctx, state, approvals());
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.verdict.decision).toBe('APPROVED');
    expect(res.verdict.verdicts.map((v) => v.agentId)).toEqual([
      'code-reviewer-codex',
      'test-reviewer-codex',
      'security-reviewer',
    ]);

    const persist = h.runner.calls.filter((c) =>
      c.args[0]?.endsWith('persist-reviewer-artifacts.sh'),
    );
    expect(persist).toHaveLength(3);
    // AISDLC-701: persistence refuses a transcript lacking this round's nonce marker.
    expect(persist[0].args).toContain('--nonce-marker');
    expect(persist[0].args).toEqual(
      expect.arrayContaining([
        '--worktree',
        state.worktreePath,
        '--task-id',
        'AISDLC-900',
        '--reviewer',
        'code-reviewer-codex',
        '--agent-id',
        'agent-0',
      ]),
    );

    const leaves = h.runner.calls.filter((c) => c.args.includes('emit-leaf'));
    expect(leaves).toHaveLength(3);
    const codeLeaf = leaves[0].args;
    const val = (flag: string): string => codeLeaf[codeLeaf.indexOf(flag) + 1];
    expect(val('--harness')).toBe('codex');
    expect(val('--model')).toBe('code-reviewer-codex-model');
    expect(val('--nonce')).toBe('nonce-1');
    expect(val('--iteration')).toBe('2');
    expect(val('--head-sha')).toBe('headsha');
    expect(val('--task-id')).toBe('AISDLC-900');
    expect(val('--transcript-path')).toBe(
      join(
        state.worktreePath,
        '.ai-sdlc',
        'transcripts',
        'aisdlc-900',
        'code-reviewer-codex.jsonl',
      ),
    );
  });

  it('labels a Claude-native fallback report as claude-code with the planned harness (AISDLC-911)', async () => {
    const dir = join(state.worktreePath, '.ai-sdlc');
    h.present.add(join(dir, 'transcripts', 'aisdlc-900', 'code-reviewer.jsonl'));
    h.present.add(join(dir, 'verdicts', 'code-reviewer-aisdlc-900.json'));
    const reports: ReviewerReport[] = [
      { agent: 'code-reviewer', agentId: 'a0', approved: true, model: 'sonnet-x' },
    ];
    const res = await finalizeReview(h.ctx, state, reports);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const v = res.verdict.verdicts.find((x) => x.agentId === 'code-reviewer');
    expect(v).toMatchObject({ harness: 'claude-code', plannedHarness: 'codex' });
    const leaf = h.runner.calls.find((c) => c.args.includes('emit-leaf'))!.args;
    expect(leaf[leaf.indexOf('--harness') + 1]).toBe('claude-code');
    expect(leaf[leaf.indexOf('--model') + 1]).toBe('sonnet-x');
    expect(leaf[leaf.indexOf('--reviewer') + 1]).toBe('code-reviewer');
  });

  it('requests changes when a reviewer reports a critical finding', async () => {
    markPersisted();
    const reports = approvals();
    reports[2] = {
      ...reports[2],
      approved: false,
      findings: [{ severity: 'critical', message: 'sqli' }],
    };
    const res = await finalizeReview(h.ctx, state, reports);
    expect(res.ok && res.verdict.decision).toBe('CHANGES_REQUESTED');
    if (res.ok) expect(res.verdict.counts.critical).toBe(1);
  });

  it('fails the gate for a reviewer that never reported', async () => {
    markPersisted();
    const res = await finalizeReview(h.ctx, state, approvals().slice(0, 2));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.verdict.decision).toBe('CHANGES_REQUESTED');
    const missing = res.verdict.verdicts.find((v) => v.agentId === 'security-reviewer')!;
    expect(missing.approved).toBe(false);
    expect(missing.findings[0].message).toMatch(/returned no verdict/);
  });

  it('matches a report by role name as well as agent name', async () => {
    markPersisted();
    const reports = approvals().map((r) => ({ ...r, agent: r.agent.replace('-codex', '') }));
    const res = await finalizeReview(h.ctx, state, reports);
    expect(res.ok && res.verdict.decision).toBe('APPROVED');
  });

  it('refuses without a harness agent id, recoverably and before persisting anything', async () => {
    const reports = approvals().map(({ agentId: _id, ...rest }) => rest);
    const res = await finalizeReview(h.ctx, state, reports);
    expect(res).toEqual({
      ok: false,
      recoverable: true,
      reason: expect.stringContaining('no harness agent id'),
    });
    // Nothing was persisted or emitted, so a corrected report can simply be re-sent.
    expect(h.runner.calls).toHaveLength(0);
  });

  it('checks every reviewer id up front: one missing id persists nothing for the others', async () => {
    const reports = approvals();
    delete reports[2].agentId;
    const res = await finalizeReview(h.ctx, state, reports);
    expect(res.ok).toBe(false);
    expect(h.runner.calls).toHaveLength(0);
  });

  it('recovers a missing agent id from the SubagentStart marker', async () => {
    markPersisted();
    const dir = join(state.worktreePath, '.ai-sdlc', 'subagent-sessions');
    mkdirSync(dir, { recursive: true });
    for (const a of [
      'code-reviewer-codex',
      'test-reviewer-codex',
      'code-reviewer',
      'test-reviewer',
      'security-reviewer',
    ]) {
      writeFileSync(
        join(dir, `id-${a}.json`),
        JSON.stringify({ agentId: `id-${a}`, agentType: a }),
      );
    }
    const reports = approvals().map(({ agentId: _id, ...rest }) => rest);
    const res = await finalizeReview(h.ctx, state, reports);
    expect(res.ok).toBe(true);
    const persist = h.runner.calls.find((c) =>
      c.args[0]?.endsWith('persist-reviewer-artifacts.sh'),
    )!;
    expect(persist.args).toContain('id-code-reviewer-codex');
  });

  it('aborts when persistence fails (a real failure, not a skip)', async () => {
    h.runner.on(/persist-reviewer-artifacts\.sh/, fail('no transcript for agent', 1));
    const res = await finalizeReview(h.ctx, state, approvals());
    expect(res).toEqual({
      ok: false,
      reason: expect.stringContaining('persist-reviewer-artifacts failed'),
    });
  });

  describe('a transcript without the nonce marker (AISDLC-1335)', () => {
    const noMarker = (reviewer: string): void => {
      h.runner.on(
        (cmd, args) =>
          !!args[0]?.endsWith('persist-reviewer-artifacts.sh') &&
          args[args.indexOf('--reviewer') + 1] === reviewer,
        fail('does not contain the nonce marker; refusing to persist', 4),
      );
    };

    it('asks for that reviewer alone and aborts nothing (exit 4)', async () => {
      noMarker('test-reviewer-codex');
      const res = await finalizeReview(h.ctx, state, approvals());
      expect(res).toMatchObject({ ok: false, rerun: ['test-reviewer-codex'] });
      expect(state.review?.rerun).toEqual(['test-reviewer-codex']);
      expect(state.review?.heldReports?.map((r) => r.agent)).toEqual([
        'code-reviewer-codex',
        'security-reviewer',
      ]);
      // No leaf is emitted and nothing is recorded for the failing reviewer.
      expect(h.runner.calls.some((c) => c.args.includes('emit-leaf'))).toBe(false);
    });

    it('completes once the re-run reports, with the same verdict as a round with no retry', async () => {
      markPersisted();
      const baseline = await finalizeReview(h.ctx, state, approvals());
      state = makeState(h.root, { review: review(), iteration: 2 });
      h.runner.calls.length = 0;
      noMarker('test-reviewer-codex');
      const first = await finalizeReview(h.ctx, state, approvals());
      expect(first.ok).toBe(false);
      const handlers = (h.runner as unknown as { handlers: unknown[] }).handlers;
      handlers.shift();
      const rerun = approvals().filter((r) => r.agent === 'test-reviewer-codex');
      const res = await finalizeReview(h.ctx, state, rerun);
      expect(res.ok).toBe(true);
      if (!res.ok || !baseline.ok) return;
      expect(res.verdict.decision).toBe(baseline.verdict.decision);
      expect(res.verdict.verdicts.map((v) => v.agentId)).toEqual(
        baseline.verdict.verdicts.map((v) => v.agentId),
      );
      expect(state.review?.rerun).toBeUndefined();
      expect(state.review?.heldReports).toBeUndefined();
    });

    it('aborts naming the reviewer and the attempt count once the cap is reached', async () => {
      noMarker('test-reviewer-codex');
      const rerun = approvals().filter((r) => r.agent === 'test-reviewer-codex');
      const first = await finalizeReview(h.ctx, state, approvals());
      expect(first).toMatchObject({ ok: false, rerun: ['test-reviewer-codex'] });
      for (let i = 1; i < MAX_REVIEWER_RERUNS; i++) {
        expect(await finalizeReview(h.ctx, state, rerun)).toMatchObject({
          rerun: expect.any(Array),
        });
      }
      const last = await finalizeReview(h.ctx, state, rerun);
      expect(last).toEqual({
        ok: false,
        reason: expect.stringMatching(
          new RegExp(`test-reviewer-codex after ${MAX_REVIEWER_RERUNS} re-runs`),
        ),
      });
      expect(h.runner.calls.some((c) => c.args.includes('emit-leaf'))).toBe(false);
    });

    it.each([1, 2, 3])('exit %i still aborts at once with no retry', async (code) => {
      h.runner.on(/persist-reviewer-artifacts\.sh/, fail('boom', code));
      const res = await finalizeReview(h.ctx, state, approvals());
      expect(res).toEqual({
        ok: false,
        reason: expect.stringContaining('persist-reviewer-artifacts failed'),
      });
      expect(state.review?.rerun).toBeUndefined();
    });
  });

  it('fails the round when emit-leaf fails or files are missing (v6 default)', async () => {
    markPersisted();
    h.runner.on(/emit-leaf/, fail('boom', 1));
    const res = await finalizeReview(h.ctx, state, approvals());
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/emit-leaf for .* exited non-zero \(boom\)/);

    const h2 = makeHarness();
    const s2 = makeState(h2.root, { review: review() });
    const res2 = await finalizeReview(h2.ctx, s2, approvals());
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.reason).toContain('transcript or verdict missing');
    expect(h2.runner.calls.some((c) => c.args.includes('emit-leaf'))).toBe(false);
    h2.cleanup();
  });

  it('warns and continues when AI_SDLC_V5_LEGACY=1', async () => {
    vi.stubEnv('AI_SDLC_V5_LEGACY', '1');
    try {
      markPersisted();
      h.runner.on(/emit-leaf/, fail('boom', 1));
      const res = await finalizeReview(h.ctx, state, approvals());
      expect(res.ok).toBe(true);
      if (res.ok) expect(res.warnings.filter((w) => w.includes('emit-leaf'))).toHaveLength(3);

      const h2 = makeHarness();
      const s2 = makeState(h2.root, { review: review() });
      const res2 = await finalizeReview(h2.ctx, s2, approvals());
      expect(res2.ok).toBe(true);
      if (res2.ok)
        expect(
          res2.warnings.filter((w) => w.includes('transcript or verdict missing')),
        ).toHaveLength(3);
      h2.cleanup();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('errors without a review round in state', async () => {
    const res = await finalizeReview(h.ctx, { ...state, review: null }, []);
    expect(res.ok).toBe(false);
  });

  it('writes a scratch verdict file the persist helper can read', async () => {
    markPersisted();
    h.runner.on(/persist-reviewer-artifacts\.sh/, ok(''));
    await finalizeReview(h.ctx, state, approvals());
    const persist = h.runner.calls.find((c) =>
      c.args[0]?.endsWith('persist-reviewer-artifacts.sh'),
    )!;
    expect(persist.args[persist.args.indexOf('--verdict-file') + 1]).toContain(h.ctx.filesDir);
  });
});

describe('finalizeReview with approvals held by the verdict record (AISDLC-1674)', () => {
  it('merges the held reviewers with the ones that ran, and lists no one else', async () => {
    h.runner.on(/diff --name-only/, ok('src/a.ts\0'));
    state.review = review({
      spawned: [spawned('security-reviewer', 'security-reviewer', 'claude-code')],
      held: [
        {
          name: 'correctness-reviewer',
          harness: 'claude-code',
          model: '',
          independenceTier: 'attested',
          verdict: 'approved',
        },
      ],
    });
    markPersisted();
    const res = await finalizeReview(h.ctx, state, [approvals()[2]!]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const names = ['security-reviewer', 'correctness-reviewer'];
    expect(res.verdict.verdicts.map((v) => v.agentId)).toEqual(names);
    expect(res.verdict.verdictRecordDraft?.reviewers.map((r) => r.name)).toEqual(names);
    expect(res.verdict.verdictRecordDraft?.reviewers[1]?.independenceTier).toBe('attested');
  });
});

describe('aggregateRound', () => {
  it('approves an empty selection with zero findings instead of rejecting it', async () => {
    const v = await aggregateRound([], 'note');
    expect(v).toEqual(approvedWithoutReviewers('note'));
    expect(v.decision).toBe('APPROVED');
    expect(v.counts).toEqual({ critical: 0, major: 0, minor: 0, suggestion: 0 });
  });

  it('delegates to the aggregator otherwise', async () => {
    const v = await aggregateRound(
      [{ agentId: 'a', harness: 'claude-code', approved: true, findings: [] }],
      '',
    );
    expect(v.decision).toBe('APPROVED');
  });
});

describe('enforceReviewerCoverage (AISDLC-1197)', () => {
  it('turns a resumed round with only correctness-reviewer into CHANGES_REQUESTED naming security', async () => {
    h = makeHarness();
    state = makeState(h.root);
    h.runner.on(/^git -c core\.quotePath=false diff --name-only -z /, ok('src/a.ts\0'));
    const verdict = await aggregateRound(
      [{ agentId: 'correctness-reviewer', harness: 'claude-code', approved: true, findings: [] }],
      '',
    );
    expect(verdict.approved).toBe(true);
    const missing = await enforceReviewerCoverage(h.ctx, state, verdict);
    expect(missing).toEqual(['security-reviewer']);
    expect(verdict.approved).toBe(false);
    expect(verdict.decision).toBe('CHANGES_REQUESTED');
    expect(verdict.verdictRecordDraft).toBeUndefined();
    expect(JSON.stringify(verdict.verdicts)).toContain('security-reviewer');
  });

  it('reports both sets when coverage is short (AISDLC-1229)', async () => {
    h = makeHarness();
    state = makeState(h.root);
    h.runner.on(/^git -c core\.quotePath=false diff --name-only -z /, ok('src/a.ts\0'));
    const verdict = await aggregateRound(
      [{ agentId: 'correctness-reviewer', harness: 'claude-code', approved: true, findings: [] }],
      '',
    );
    const sets = { ran: [] as string[], required: [] as string[], requirement: '' };
    await enforceReviewerCoverage(h.ctx, state, verdict, sets);
    expect(sets.ran).toContain('correctness-reviewer');
    expect(sets.required).toEqual(['correctness-reviewer', 'security-reviewer']);
  });

  // AISDLC-1468 (DEC-0055): a test-only / docs-adjacent diff requires the correctness reviewer
  // alone, the same set Step 7 spawns, so the enterprise round is not marked short.
  it.each([['docs/readme.md'], ['src/a.test.ts']])(
    'approves a %s round with only correctness-reviewer (AISDLC-1468)',
    async (path) => {
      h = makeHarness();
      state = makeState(h.root);
      h.runner.on(/^git -c core\.quotePath=false diff --name-only -z /, ok(`${path}\0`));
      const verdict = await aggregateRound(
        [{ agentId: 'correctness-reviewer', harness: 'claude-code', approved: true, findings: [] }],
        '',
      );
      expect(await enforceReviewerCoverage(h.ctx, state, verdict)).toEqual([]);
      expect(verdict.approved).toBe(true);
      expect(verdict.verdictRecordDraft?.coverage).toMatchObject({
        required: ['correctness-reviewer'],
        satisfied: true,
      });
    },
  );

  it('still requires security on a docs round when the base sets securityReview: always', async () => {
    h = makeHarness();
    state = makeState(h.root);
    h.runner.on(/^git -c core\.quotePath=false diff --name-only -z /, ok('docs/readme.md\0'));
    h.runner.on(
      /^git show refs\/remotes\/origin\/.*:\.ai-sdlc\/review-config\.yaml$/,
      ok('securityReview: always\n'),
    );
    const verdict = await aggregateRound(
      [{ agentId: 'correctness-reviewer', harness: 'claude-code', approved: true, findings: [] }],
      '',
    );
    expect(await enforceReviewerCoverage(h.ctx, state, verdict)).toEqual(['security-reviewer']);
    expect(verdict.decision).toBe('CHANGES_REQUESTED');
  });

  it('leaves a fully covered round approved', async () => {
    h = makeHarness();
    state = makeState(h.root);
    h.runner.on(/^git -c core\.quotePath=false diff --name-only -z /, ok('docs/readme.md\0'));
    const verdict = await aggregateRound(
      [
        { agentId: 'correctness-reviewer', harness: 'claude-code', approved: true, findings: [] },
        { agentId: 'security-reviewer', harness: 'claude-code', approved: true, findings: [] },
      ],
      '',
    );
    expect(await enforceReviewerCoverage(h.ctx, state, verdict)).toEqual([]);
    expect(verdict.approved).toBe(true);
  });
});
