/** AISDLC-1933: the verdict check enforces `.ai-sdlc/independence-policy.yaml` at the base ref. */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeGitEnv } from '../__test-helpers/git-env.js';
import { runLandPrep } from '../cli/pr.js';
import { checkHeadVerdict } from '../next-step/head-envelope.js';
import { decideResumeReview } from '../next-step/resume-decision.js';
import type { Runner } from '../runtime/exec.js';
import { landPrep } from '../steps/land-prep.js';
import { judgeVerdictRecord } from './verdict-check.js';
import { listEarlierSubjects, runVerdictCheck } from './verdict-cli.js';
import {
  finalizeVerdictRecord,
  verdictRefName,
  writeVerdictCommit,
  type IndependenceTier,
} from './verdict-record.js';

vi.mock('../steps/land-prep.js', () => ({ landPrep: vi.fn(), flipReady: vi.fn() }));

const POLICY = '.ai-sdlc/independence-policy.yaml';
const REVIEWERS = ['code-reviewer', 'test-reviewer', 'security-reviewer'];

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const runner: Runner = async (cmd, args, opts) => {
  // Carry-forward declines on git < 2.40. The case below (same tree, same base) never reaches
  // `merge-tree`, so report a supported version whatever the host has.
  if (args[0] === '--version') return { stdout: 'git version 2.40.0', stderr: '', code: 0 };
  const r = spawnSync(cmd, args, {
    cwd: opts?.cwd,
    env: { ...makeGitEnv(), ...opts?.env },
    encoding: 'utf-8',
  });
  return { stdout: r.stdout ?? '', stderr: r.stderr ?? '', code: r.status ?? 1 };
};

/**
 * A repo that is its own `origin`. `base` is the policy on main; `head` the policy on the PR
 * head (`null` removes the file, `undefined` leaves it alone).
 */
function fixture(base: string | null, head?: string | null) {
  const cwd = mkdtempSync(join(tmpdir(), 'verdict-policy-'));
  dirs.push(cwd);
  const git = (...a: string[]) =>
    execFileSync('git', a, { cwd, encoding: 'utf-8', env: makeGitEnv() }).trim();
  const commit = (files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) writeFileSync(join(cwd, name), content);
    git('add', '-A');
    git('commit', '-qm', 'c', '--allow-empty');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', cwd);
  mkdirSync(join(cwd, '.ai-sdlc'));
  const baseSha = commit({ 'a.ts': '1', ...(base === null ? {} : { [POLICY]: base }) });
  git('checkout', '-qb', 'feat');
  if (head === null) rmSync(join(cwd, POLICY));
  const headSha = commit({ 'b.ts': '2', ...(typeof head === 'string' ? { [POLICY]: head } : {}) });

  const record = async (tiers: IndependenceTier[], forHead = headSha) => {
    const { record: rec, leavesJsonl } = finalizeVerdictRecord(
      {
        verdict: 'approved',
        reviewers: REVIEWERS.map((name, i) => ({
          name,
          harness: 'h',
          model: 'm',
          independenceTier: tiers[i] ?? tiers[0]!,
          verdict: 'approved' as const,
        })),
        coverage: { policy: 'p', required: REVIEWERS, satisfied: true },
        leaves: [{ reviewer: 'code-reviewer' }],
      },
      {
        subject: {
          headSha: forHead,
          treeSha: git('rev-parse', `${forHead}^{tree}`),
          baseSha,
          repository: 'o/r',
          pullRequest: 1,
        },
      },
    );
    const sha = await writeVerdictCommit(runner, cwd, rec, leavesJsonl);
    git('update-ref', verdictRefName(forHead), sha!);
  };

  const check = (requiredTier?: IndependenceTier, at = headSha) =>
    runVerdictCheck({
      runner,
      cwd,
      repository: 'o/r',
      headSha: at,
      baseSha,
      pullRequest: 1,
      requiredTier,
      postStatus: false,
    });

  return { cwd, git, headSha, record, check, commit };
}

const ATTESTED = 'requiredTier: attested\n';

describe('verdict check independence policy (AISDLC-1933)', () => {
  it('fails tier-short when one reviewer is below the policy, and passes when all meet it', async () => {
    const f = fixture(ATTESTED);
    await f.record(['attested', 'none', 'attested']);
    const short = await f.check();
    expect(short).toMatchObject({ code: 'tier-short', ok: false });
    expect(short.detail).toContain('set by .ai-sdlc/independence-policy.yaml');
    await f.record(['attested']);
    expect(await f.check()).toMatchObject({ code: 'ok', ok: true });
  });

  it.each([
    ['changed', 'requiredTier: none\n'],
    ['deleted', null],
  ])('ignores a policy %s only on the head ref', async (_label, head) => {
    const f = fixture(ATTESTED, head);
    await f.record(['none']);
    expect((await f.check()).code).toBe('tier-short');
  });

  it('ignores a policy added only on the head ref', async () => {
    const f = fixture(null, ATTESTED);
    await f.record(['none']);
    expect((await f.check()).code).toBe('ok');
  });

  it('applies the stricter of policy and flag, whichever it is', async () => {
    const policyStricter = fixture(ATTESTED);
    await policyStricter.record(['none']);
    expect((await policyStricter.check('none')).code).toBe('tier-short');

    const flagStricter = fixture('requiredTier: none\n');
    await flagStricter.record(['none']);
    const short = await flagStricter.check('attested');
    expect(short.code).toBe('tier-short');
    expect(short.detail).not.toContain('set by');
  });

  it('is unchanged with no policy file', async () => {
    const f = fixture(null);
    await f.record(['none']);
    expect((await f.check()).code).toBe('ok');
    expect((await f.check('attested')).code).toBe('tier-short');
  });

  it('fails on a malformed policy file', async () => {
    const f = fixture('requiredTier: atested\n');
    await f.record(['isolated']);
    const res = await f.check();
    expect(res).toMatchObject({ code: 'policy-invalid', ok: false });
    expect(res.detail).toContain('invalid requiredTier');
  });

  it.each([
    ['none', 'tier-short'],
    ['attested', 'ok-carried'],
  ] as const)('holds a carried-forward %s record to the policy', async (tier, code) => {
    const f = fixture(ATTESTED);
    await f.record([tier]);
    // Same tree, same base: the new head is a clean replay with no record of its own.
    const next = f.commit({});
    const res = await f.check(undefined, next);
    expect(res.code.split(':')[0]).toBe(code);
  });
});

describe('local readers apply the base policy tier (AISDLC-1933.1)', () => {
  type Fixture = ReturnType<typeof fixture>;
  const onOrigin = (f: Fixture) => f.git('fetch', '-q', 'origin');
  const headVerdict = (f: Fixture) =>
    checkHeadVerdict({ workDir: f.cwd, runner }, f.cwd, { pullRequest: 1 });

  /** The carry-forward `cli-pr land-prep` hands to the rebase of a task PR. */
  async function landPrepCarry(f: Fixture, headSha: string) {
    f.git('checkout', '-qb', 'ai-sdlc/aisdlc-9-x');
    vi.mocked(landPrep).mockClear();
    vi.mocked(landPrep).mockResolvedValue({
      ok: true,
      pushed: true,
      rebased: false,
      conflictingFiles: [],
      resolvedFiles: [],
    });
    await runLandPrep({
      pr: 1,
      flip: false,
      worktree: f.cwd,
      out: () => {},
      runner: async (cmd, args, opts) =>
        cmd === 'gh'
          ? { stdout: 'ai-sdlc/aisdlc-9-x\n', stderr: '', code: 0 }
          : runner(cmd, args, opts),
    });
    return vi.mocked(landPrep).mock.calls[0]![0].carryForward!(headSha);
  }

  it.each([
    ['none', 'tier-short'],
    ['attested', 'present'],
  ] as const)('reads a %s record on the head as %s', async (tier, status) => {
    const f = fixture(ATTESTED);
    await f.record([tier]);
    onOrigin(f);
    expect((await headVerdict(f)).status).toBe(status);
    if (status === 'tier-short') {
      const resume = await decideResumeReview({ workDir: f.cwd, runner }, f.cwd, {
        pullRequest: 1,
      });
      expect(resume.branch).toBe('full');
    }
  });

  it('carries no short record forward, on resume or in land-prep', async () => {
    const f = fixture(ATTESTED);
    await f.record(['none']);
    const next = f.commit({});
    onOrigin(f);
    expect(await headVerdict(f)).toMatchObject({ status: 'missing', requiredTier: 'attested' });
    expect(await listEarlierSubjects(runner, f.cwd, next, 1, 'attested')).toEqual([]);
    expect(await landPrepCarry(f, next)).toBeNull();
  });

  it('counts nothing when the base policy is malformed', async () => {
    const f = fixture('requiredTier: atested\n');
    await f.record(['isolated']);
    onOrigin(f);
    expect((await headVerdict(f)).status).toBe('tier-short');
    const next = f.commit({});
    expect(await headVerdict(f)).toMatchObject({ status: 'missing', requiredTier: null });
    expect(await landPrepCarry(f, next)).toBeNull();
  });

  it('carries from the older attested record past a newer short one', async () => {
    const f = fixture(ATTESTED);
    await f.record(['attested']);
    const newer = f.commit({});
    await new Promise((resolve) => setTimeout(resolve, 5));
    await f.record(['none'], newer);
    const head = f.commit({});
    onOrigin(f);
    expect((await f.check(undefined, head)).code).toBe(`ok-carried:${f.headSha}`);
    expect(await headVerdict(f)).toMatchObject({ status: 'carried', from: f.headSha });
    expect(await landPrepCarry(f, head)).toEqual(expect.objectContaining({ from: f.headSha }));
  });

  it('refuses a record with an unknown reviewer tier', () => {
    const { record, leavesJsonl } = finalizeVerdictRecord(
      {
        verdict: 'approved',
        reviewers: REVIEWERS.map((name) => ({
          name,
          harness: 'h',
          model: 'm',
          independenceTier: 'isolated' as const,
          verdict: 'approved' as const,
        })),
        coverage: { policy: 'p', required: REVIEWERS, satisfied: true },
        leaves: [{ reviewer: 'code-reviewer' }],
      },
      {
        subject: {
          headSha: 'a'.repeat(40),
          treeSha: 'b'.repeat(40),
          baseSha: 'c'.repeat(40),
          repository: 'o/r',
          pullRequest: 1,
        },
      },
    );
    record.reviewers[1]!.independenceTier = 'bogus' as IndependenceTier;
    const judged = judgeVerdictRecord(record, leavesJsonl, {
      headSha: 'a'.repeat(40),
      pullRequest: 1,
      changedPaths: null,
      requiredTier: 'attested',
    });
    expect(judged).toMatchObject({ code: 'tier-short', ok: false });
  });
});
