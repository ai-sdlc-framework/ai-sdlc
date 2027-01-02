/** `--source-kind fork` (AISDLC-1758). Hermetic: every GitHub read is a fake. */

import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { finalizeVerdictRecord } from '../attestation/verdict-record.js';
import { buildMergeIfEligibleCli } from '../cli/merge-if-eligible.js';
import type { ExecResult, Runner } from '../runtime/exec.js';
import { createForkLander } from '../hierarchy/land-forks.js';
import { evaluateApproval, runForkMerge, type PrReview } from './fork-merge.js';
import { runMergeIfEligible, type SourceKind } from './merge-if-eligible.js';

const HEAD = 'a'.repeat(40);
const HEAD_2 = 'b'.repeat(40);
const MAIN = 'c'.repeat(40);
const VERDICT_COMMIT = 'd'.repeat(40);
const POLICY =
  'spec:\n  governance:\n    allowMerge: onGreenClean\n    mergeAuthors: [maintainer, second]\n';
const GATE = 'protectedPaths:\n  - ".github/**"\n  - "**/package.json"\n';

interface World {
  view: Record<string, unknown>;
  /** The view GitHub serves from the second read on (a push in between). */
  laterView?: Record<string, unknown>;
  reviews: Array<Record<string, unknown>>;
  laterReviews?: Array<Record<string, unknown>>;
  files: string[];
  renamedFrom?: string;
  prReady: string;
  principal: 'ci-clean-room' | 'pipeline-step-11';
  verdict: 'approved' | 'changes_requested';
  recordPr: number;
  recordRepo: string;
  noRef?: boolean;
  /** Base copy of any changed RFC file. */
  rfc?: string;
  gate: string | null;
  tier?: 'none' | 'isolated';
  /** The independence policy on main; absent reads as a 404. */
  independencePolicy?: string;
  fail?: string;
  mergeCode: number;
}

const review = (login: string, state: string, commit = HEAD, at = 1) => ({
  login,
  state,
  commit_id: commit,
  submitted_at: `2026-12-25T00:00:0${at}Z`,
  id: at,
});

function world(over: Partial<World> = {}): World {
  return {
    view: {
      headRefOid: HEAD,
      headRefName: 'fix-typo',
      baseRefName: 'main',
      isCrossRepository: true,
      author: { login: 'contributor' },
      title: 'fix: typo',
      mergeStateStatus: 'CLEAN',
      files: [],
      state: 'OPEN',
      isDraft: false,
    },
    reviews: [review('maintainer', 'APPROVED')],
    files: ['docs/a.md'],
    prReady: 'success',
    principal: 'ci-clean-room',
    verdict: 'approved',
    recordPr: 7,
    recordRepo: 'o/r',
    gate: GATE,
    mergeCode: 0,
    ...over,
  };
}

function fake(w: World) {
  const calls: string[][] = [];
  const names = ['code-reviewer', 'test-reviewer', 'security-reviewer'];
  const { record, leavesJsonl } = finalizeVerdictRecord(
    {
      verdict: w.verdict,
      reviewers: names.map((name) => ({
        name,
        harness: 'ucvg-sandbox',
        model: '',
        independenceTier: w.tier ?? ('isolated' as const),
        verdict: 'approved' as const,
      })),
      coverage: { policy: 'p', required: names, satisfied: true },
      leaves: [{ reviewer: 'code-reviewer' }],
    },
    {
      subject: {
        headSha: HEAD,
        treeSha: 'e'.repeat(40),
        baseSha: MAIN,
        repository: w.recordRepo,
        pullRequest: w.recordPr,
      },
      principal: w.principal,
    },
  );
  let views = 0;
  let reviewReads = 0;
  const lines = (xs: unknown[]) => xs.map((x) => JSON.stringify(x)).join('\n');
  const answer = (args: string[]): string | ExecResult => {
    const key = args.join(' ');
    if (w.fail && key.includes(w.fail)) return { stdout: '', stderr: 'boom', code: 1 };
    if (key.startsWith('repo view')) return 'o/r\n';
    if (w.rfc && key.includes('contents/spec/rfcs/')) return w.rfc;
    if (key.includes('git/ref/heads/main')) return JSON.stringify({ type: 'commit', sha: MAIN });
    if (key.includes('contents/.ai-sdlc/agent-role.yaml')) return POLICY;
    if (w.independencePolicy && key.includes('contents/.ai-sdlc/independence-policy.yaml')) {
      return w.independencePolicy;
    }
    if (key.includes('contents/.ai-sdlc/untrusted-pr-gate.yaml')) {
      return w.gate ?? { stdout: '', stderr: '404', code: 1 };
    }
    if (key.includes('git/ref/ai-sdlc/verdicts/')) {
      return w.noRef ? { stdout: '', stderr: '404', code: 1 } : `${VERDICT_COMMIT}\n`;
    }
    if (key.includes('contents/record.json')) return JSON.stringify(record);
    if (key.includes('contents/leaves.jsonl')) return leavesJsonl;
    if (key.startsWith('pr view')) {
      return JSON.stringify(views++ > 0 && w.laterView ? w.laterView : w.view);
    }
    if (key.includes('/pulls/7/reviews')) {
      return lines(reviewReads++ > 0 && w.laterReviews ? w.laterReviews : w.reviews);
    }
    if (key.includes('/compare/')) {
      return lines(
        w.files.map((filename) => ({
          filename,
          status: w.renamedFrom ? 'renamed' : 'modified',
          previous_filename: w.renamedFrom,
        })),
      );
    }
    if (key.startsWith('pr checks')) return '[]';
    if (key.includes('/check-runs')) {
      return lines([{ name: 'ai-sdlc/pr-ready', status: 'completed', conclusion: w.prReady }]);
    }
    if (key.includes('/status?')) return '';
    if (key.startsWith('pr merge')) return { stdout: '', stderr: 'no', code: w.mergeCode };
    if (key.includes('.ai-sdlc') || key.includes('contents/')) {
      return { stdout: '', stderr: '404', code: 1 };
    }
    throw new Error(`unexpected call: ${key}`);
  };
  const runner: Runner = async (_command, args) => {
    calls.push(args);
    const a = answer(args);
    return typeof a === 'string' ? { stdout: a, stderr: '', code: 0 } : a;
  };
  return { runner, calls, merges: () => calls.filter((c) => c[0] === 'pr' && c[1] === 'merge') };
}

const run = (w: World, extra: { mode?: 'merge' | 'arm'; dryRun?: boolean } = {}) => {
  const f = fake(w);
  return runForkMerge({ prNumber: 7, repoSlug: 'o/r', runner: f.runner, ...extra }).then((r) => ({
    r,
    ...f,
  }));
};

describe('runForkMerge', () => {
  it('squashes an approved green fork PR, pinned to the approved head', async () => {
    const { r, merges } = await run(world());
    expect(r.eligibility.reason).toContain('green');
    expect(r.merged).toBe(true);
    // Squash by GitHub keeps the PR author as the commit author; nothing overrides it.
    expect(merges()).toEqual([
      ['pr', 'merge', '7', '--squash', '--match-head-commit', HEAD, '--repo', 'o/r'],
    ]);
  });

  it.each<[string, Partial<World>, string]>([
    [
      'a record below the policy tier on main',
      { independencePolicy: 'requiredTier: attested\n', tier: 'none' },
      'tier-short',
    ],
    ['a malformed policy', { independencePolicy: 'requiredTier: atested\n' }, 'could not read'],
    ['an unreadable policy', { fail: 'independence-policy.yaml' }, 'could not read'],
  ])('refuses %s', async (_label, over, reason) => {
    const { r, merges } = await run(world(over));
    expect(r.eligibility.eligible).toBe(false);
    expect(r.eligibility.reason).toContain(reason);
    expect(merges()).toEqual([]);
  });

  it('refuses --arm and a dry run never merges', async () => {
    const armed = await run(world(), { mode: 'arm' });
    expect(armed.r.eligibility.reason).toContain('never armed');
    expect(armed.calls).toEqual([]);
    const dry = await run(world(), { dryRun: true });
    expect(dry.r.eligibility.eligible).toBe(true);
    expect(dry.merges()).toEqual([]);
  });

  const view = (o: Record<string, unknown>) => ({ ...world().view, ...o });
  it.each<[string, Partial<World>, string]>([
    ['no approval', { reviews: [] }, 'no approval'],
    ['older head', { reviews: [review('maintainer', 'APPROVED', HEAD_2)] }, 'older head'],
    ['unlisted approver', { reviews: [review('stranger', 'APPROVED')] }, 'not on the'],
    ['self approval', { reviews: [review('contributor', 'APPROVED')] }, 'their own PR'],
    [
      'later changes request',
      {
        reviews: [review('maintainer', 'APPROVED'), review('second', 'CHANGES_REQUESTED', HEAD, 2)],
      },
      'asks for changes',
    ],
    ['dismissal', { reviews: [review('maintainer', 'DISMISSED')] }, 'dismissed'],
    ['no verdict ref', { noRef: true }, 'no clean-room verdict'],
    ['not clean room', { principal: 'pipeline-step-11' }, 'not-clean-room'],
    ['verdict asks for changes', { verdict: 'changes_requested' }, 'coverage-short'],
    ['verdict of another PR', { recordPr: 8 }, 'pr-mismatch'],
    ['verdict of another repo', { recordRepo: 'x/y' }, 'for repository'],
    ['unreadable record', { fail: 'contents/record.json' }, 'could not be read'],
    ['protected path', { files: ['docs/a.md', 'pkg/package.json'] }, 'protected path'],
    [
      'file renamed out of a protected path',
      { files: ['docs/a.md'], renamedFrom: '.github/workflows/ci.yml' },
      'protected path',
    ],
    [
      'RFC with review authorities',
      {
        files: ['spec/rfcs/RFC-0001-x.md'],
        rfc: '---\nreviewAuthorities:\n  - role: security\n---\n',
      },
      'declares review authorities',
    ],
    ['unreadable gate config', { gate: null }, "gate's protectedPaths"],
    ['pr-ready red', { prReady: 'failure' }, 'ai-sdlc/pr-ready=FAILURE'],
    ['unreadable PR', { fail: 'pr view' }, 'could not read the PR'],
    ['unreadable reviews', { fail: '/reviews' }, 'could not read the PR reviews'],
    ['unreadable main', { fail: 'git/ref/heads/main' }, 'from main on GitHub'],
    ['unreadable file list', { fail: '/compare/' }, 'could not list every file'],
    ['no changed files', { files: [] }, 'nothing to merge'],
    ['unreadable checks', { fail: '/check-runs' }, 'fetch itself failed'],
    ['GitHub refuses', { mergeCode: 1 }, 'refused by GitHub'],
    ['same-repo PR', { view: view({ isCrossRepository: false }) }, 'not from a fork'],
    ['closed PR', { view: view({ state: 'CLOSED' }) }, 'not open'],
    ['draft', { view: view({ isDraft: true }) }, 'draft'],
    ['other base', { view: view({ baseRefName: 'dev' }) }, 'base branch'],
    ['held', { view: view({ labels: [{ name: 'ai-sdlc/hold' }] }) }, 'held'],
    ['behind', { view: view({ mergeStateStatus: 'BEHIND' }) }, 'BEHIND'],
  ])('refuses: %s', async (_name, over, reason) => {
    const { r, merges } = await run(world(over));
    expect(r.merged).toBe(false);
    expect(r.eligibility.eligible).toBe(false);
    expect(r.eligibility.reason).toContain(reason);
    expect(merges().length).toBe(reason === 'refused by GitHub' ? 1 : 0);
  });

  it.each<[string, Array<Record<string, unknown>>, true | undefined]>([
    ['no approval', [], true],
    ['an older head', [review('maintainer', 'APPROVED', HEAD_2)], true],
    ['an unlisted approver', [review('stranger', 'APPROVED')], true],
    ['a self approval', [review('contributor', 'APPROVED')], true],
    ['a changes request', [review('maintainer', 'CHANGES_REQUESTED')], undefined],
    ['a dismissal', [review('maintainer', 'DISMISSED')], undefined],
  ])('says whether %s waits for approval', async (_name, reviews, awaiting) => {
    const { r } = await run(world({ reviews }));
    expect(r.awaitingApproval).toBe(awaiting);
  });

  it('the production lander passes on that a fork PR waits for approval', async () => {
    const f = fake(world({ reviews: [] }));
    const r = await createForkLander({ repoRoot: '/x', runner: f.runner })(7);
    expect(r).toMatchObject({ merged: false, awaitingApproval: true });
  });

  it('the production lander audits a governance-sensitive merge', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'fork-audit-'));
    vi.stubEnv('ARTIFACTS_DIR', dir);
    try {
      const f = fake(world({ files: ['ai-sdlc-plugin/hooks/x.js'] }));
      const r = await createForkLander({ repoRoot: '/x', runner: f.runner })(7);
      expect(r.merged).toBe(true);
      const governance = path.join(dir, '_governance');
      const log = readdirSync(governance)
        .map((n) => readFileSync(path.join(governance, n), 'utf-8'))
        .join('');
      expect(log).toContain('"event":"governance-path-merge"');
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each<[string, Partial<World>, string]>([
    ['a push', { laterView: view({ headRefOid: HEAD_2 }) }, 'older head'],
    ['a changes request', { laterReviews: [review('maintainer', 'CHANGES_REQUESTED')] }, 'changes'],
    ['a state change', { laterView: view({ mergeStateStatus: 'BLOCKED' }) }, 'BLOCKED'],
  ])('cannot merge after %s following the evaluation', async (_name, over, reason) => {
    const { r, merges } = await run(world(over));
    expect(r.merged).toBe(false);
    expect(r.eligibility.reason).toContain(reason);
    expect(merges()).toEqual([]);
  });

  it('refuses a head that moved even when the new head is approved', async () => {
    const { r, merges } = await run(
      world({
        laterView: view({ headRefOid: HEAD_2 }),
        laterReviews: [review('maintainer', 'APPROVED', HEAD_2)],
      }),
    );
    expect(r.eligibility.reason).toContain('head moved');
    expect(merges()).toEqual([]);
  });

  it('honours allowMerge: never and an empty allow-list', async () => {
    for (const [yaml, reason] of [
      ['spec:\n  governance:\n    allowMerge: never\n', 'allowMerge is never'],
      ['spec:\n  governance:\n    allowMerge: onGreenClean\n', 'no spec.governance.mergeAuthors'],
    ]) {
      const f = fake(world());
      const r = await runForkMerge({
        prNumber: 7,
        repoSlug: 'o/r',
        runner: f.runner,
        policyYaml: yaml,
      });
      expect(r.eligibility.reason).toContain(reason);
      expect(f.merges()).toEqual([]);
    }
  });

  it('audits governance-sensitive paths that are not protected', async () => {
    const records: unknown[] = [];
    const f = fake(world({ files: ['ai-sdlc-plugin/hooks/x.js'] }));
    const r = await runForkMerge({
      prNumber: 7,
      repoSlug: 'o/r',
      runner: f.runner,
      auditWriter: (x) => records.push(x),
    });
    expect(r.governanceSensitivePaths).toEqual(['ai-sdlc-plugin/hooks/x.js']);
    expect(records).toHaveLength(1);
  });

  it('every other source kind still refuses a fork PR', async () => {
    const kinds: SourceKind[] = [
      'backlog',
      'gh-issue',
      'release',
      'decisions-sync',
      'docs',
      'deps',
      'envelope',
      'fork',
    ];
    for (const sourceKind of kinds) {
      const f = fake(world());
      const r = await runMergeIfEligible({
        prNumber: 7,
        sourceKind,
        repoSlug: 'o/r',
        repoRoot: '/x',
        runner: f.runner,
        taskPrefix: 'AISDLC',
      });
      expect(r.eligibility.eligible, sourceKind).toBe(false);
      expect(f.merges(), sourceKind).toEqual([]);
    }
  });

  it('is reachable through the CLI', async () => {
    const f = fake(world());
    const written: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: unknown) => {
      written.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      await buildMergeIfEligibleCli({
        runner: f.runner,
        trustedRootOverride: { root: '/x', policyYaml: POLICY },
      }).parseAsync(['7', '--source-kind', 'fork']);
    } finally {
      process.stdout.write = original;
    }
    expect(written.join('')).toContain('PR #7 | MERGED');
  });
});

describe('evaluateApproval', () => {
  const judge = (reviews: PrReview[]) =>
    evaluateApproval({ reviews, headSha: HEAD, author: 'c', mergeAuthors: ['M', 'N'] });
  const r = (login: string, state: string, id: number, commitId = HEAD): PrReview => ({
    login,
    state,
    commitId,
    submittedAt: `2026-12-25T00:00:0${id}Z`,
    id,
  });

  it('takes the latest decisive review of each account', () => {
    expect(
      judge([r('m', 'CHANGES_REQUESTED', 1), r('m', 'APPROVED', 2), r('m', 'COMMENTED', 3)]),
    ).toEqual({ refusal: null, awaiting: false });
  });

  it('refuses a later dismissal by another listed account', () => {
    expect(judge([r('m', 'APPROVED', 1), r('n', 'DISMISSED', 2, HEAD_2)]).refusal).toContain(
      'dismissed',
    );
    expect(judge([r('n', 'DISMISSED', 1, HEAD_2), r('m', 'APPROVED', 2)]).refusal).toBeNull();
  });
});
