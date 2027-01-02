import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultRunner as realRunner } from '../runtime/exec.js';
import {
  checkClobberSignature,
  composeBody,
  composeTitle,
  noteFixedBy,
  pushAndPr,
  readTitleTemplate,
} from './11-push-and-pr.js';
import * as operational from '../hierarchy/operational.js';
import { cleanupTmpProject, makeTmpProject } from '../__test-helpers/make-task.js';
import { FakeRunner, fail, ok } from '../__test-helpers/fake-runner.js';
import type { AggregatedVerdict, DeveloperReturn, TaskSpec } from '../types.js';
import { eventsFilePath } from '../orchestrator/events.js';
import { resolveContextCli } from '../knowledge/push-guard.js';

let tmp: string;
beforeEach(() => {
  // The lease-push preflight reads the session env (AISDLC-798); keep it hermetic.
  vi.stubEnv('CLAUDE_PLUGIN_ROOT', '');
  vi.stubEnv('AI_SDLC_HIERARCHY_ROLE', '');
  tmp = makeTmpProject();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  cleanupTmpProject(tmp);
});

const task: TaskSpec = {
  id: 'AISDLC-1',
  title: 'demo',
  status: 'In Progress',
  acceptanceCriteria: ['a'],
  acceptanceCriteriaChecked: [false],
  description: '',
  rawBody: '',
  filePath: '',
};

const dev: DeveloperReturn = {
  summary: 'shipped X',
  filesChanged: ['a.ts'],
  commitSha: 'abc',
  verifications: { build: 'passed', test: 'passed', lint: 'passed', format: 'passed' },
  acceptanceCriteriaMet: [1],
};

const approved: AggregatedVerdict = {
  approved: true,
  decision: 'APPROVED',
  counts: { critical: 0, major: 0, minor: 0, suggestion: 0 },
  verdicts: [
    {
      agentId: 'code-reviewer',
      harness: 'claude-code',
      approved: true,
      findings: [],
      summary: 'lgtm',
    },
  ],
  harnessNote: '',
  summary: 'APPROVED',
};

function makeRecordingLogger() {
  const warnings: string[] = [];
  const logger = {
    info: () => undefined,
    warn: (m: string) => warnings.push(m),
    error: () => undefined,
    progress: () => undefined,
    warnings,
  };
  return logger;
}

describe('Step 11 — readTitleTemplate', () => {
  it('returns default when yaml missing', () => {
    expect(readTitleTemplate('/no/such')).toMatch(/feat: \{issueTitle\}/);
  });

  it('reads pullRequest.titleTemplate from legacy pipeline-backlog.yaml (deprecated shim, warns)', () => {
    mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      join(tmp, '.ai-sdlc', 'pipeline-backlog.yaml'),
      `pullRequest:\n  titleTemplate: 'fix: {issueTitle} ({issueId})'\n`,
    );
    const logger = makeRecordingLogger();
    expect(readTitleTemplate(tmp, logger)).toBe('fix: {issueTitle} ({issueId})');
    expect(logger.warnings).toHaveLength(1);
    expect(logger.warnings[0]).toMatch(/DEPRECATION/);
    expect(logger.warnings[0]).toMatch(/pipeline-backlog\.yaml/);
  });

  it('reads pullRequest.titleTemplate from pipeline.yaml spec.backlog section (canonical, AISDLC-245.5)', () => {
    mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      join(tmp, '.ai-sdlc', 'pipeline.yaml'),
      [
        'spec:',
        '  backlog:',
        '    pullRequest:',
        "      titleTemplate: 'chore: {issueTitle} ({issueId})'",
      ].join('\n') + '\n',
    );
    const logger = makeRecordingLogger();
    expect(readTitleTemplate(tmp, logger)).toBe('chore: {issueTitle} ({issueId})');
    // Canonical path MUST NOT emit deprecation warning
    expect(logger.warnings).toHaveLength(0);
  });

  it('prefers pipeline.yaml over pipeline-backlog.yaml for title template (canonical wins, no warning)', () => {
    mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      join(tmp, '.ai-sdlc', 'pipeline.yaml'),
      [
        'spec:',
        '  backlog:',
        '    pullRequest:',
        "      titleTemplate: 'canonical: {issueTitle}'",
      ].join('\n') + '\n',
    );
    writeFileSync(
      join(tmp, '.ai-sdlc', 'pipeline-backlog.yaml'),
      `pullRequest:\n  titleTemplate: 'legacy: {issueTitle}'\n`,
    );
    const logger = makeRecordingLogger();
    expect(readTitleTemplate(tmp, logger)).toBe('canonical: {issueTitle}');
    expect(logger.warnings).toHaveLength(0);
  });

  it('does not warn when legacy file exists but lacks titleTemplate (returns default)', () => {
    mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
    writeFileSync(join(tmp, '.ai-sdlc', 'pipeline-backlog.yaml'), 'branching:\n  pattern: x\n');
    const logger = makeRecordingLogger();
    expect(readTitleTemplate(tmp, logger)).toMatch(/feat: \{issueTitle\}/);
    expect(logger.warnings).toHaveLength(0);
  });

  // AISDLC-245.5 round-2 code-reviewer MAJOR regression: when spec.backlog
  // exists but lacks pullRequest, the lookup MUST NOT fall through to a
  // sibling spec.pullRequest.titleTemplate (which is a different config).
  // Pre-fix the broad regex would silently misread spec.pullRequest.titleTemplate
  // as if it were spec.backlog.pullRequest.titleTemplate.
  it('does NOT cross spec.backlog into sibling spec.pullRequest (section-scoped)', () => {
    mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      join(tmp, '.ai-sdlc', 'pipeline.yaml'),
      [
        'spec:',
        '  backlog:',
        '    branching:',
        "      pattern: 'ai-sdlc/{issueIdLower}'",
        '  pullRequest:',
        "    titleTemplate: 'WRONG: {issueTitle}'",
      ].join('\n') + '\n',
    );
    const logger = makeRecordingLogger();
    // backlog has no pullRequest.titleTemplate → MUST return default,
    // NOT 'WRONG: {issueTitle}' from the sibling spec.pullRequest.
    expect(readTitleTemplate(tmp, logger)).toMatch(/feat: \{issueTitle\}/);
    expect(logger.warnings).toHaveLength(0);
  });
});

// AISDLC-245.5 — migration equivalence: an adopter who edits pipeline-backlog.yaml
// today must get the IDENTICAL title template after migrating to pipeline.yaml's
// spec.backlog.pullRequest.titleTemplate. Mirror of the step-02 migration test.
describe('Step 11 — readTitleTemplate migration equivalence (AISDLC-245.5)', () => {
  const TEMPLATES = [
    'feat: {issueTitle} ({issueId})',
    'fix: {issueTitle} ({issueId})',
    'chore: {issueTitle}',
  ];

  for (const template of TEMPLATES) {
    it(`legacy and canonical produce same template: ${template}`, () => {
      // Legacy
      mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
      writeFileSync(
        join(tmp, '.ai-sdlc', 'pipeline-backlog.yaml'),
        `pullRequest:\n  titleTemplate: '${template}'\n`,
      );
      const legacyLogger = makeRecordingLogger();
      const legacyResult = readTitleTemplate(tmp, legacyLogger);

      // Canonical (in a fresh project, otherwise pipeline.yaml would win in tmp)
      const canonicalDir = makeTmpProject();
      try {
        mkdirSync(join(canonicalDir, '.ai-sdlc'), { recursive: true });
        writeFileSync(
          join(canonicalDir, '.ai-sdlc', 'pipeline.yaml'),
          ['spec:', '  backlog:', '    pullRequest:', `      titleTemplate: '${template}'`].join(
            '\n',
          ) + '\n',
        );
        const canonicalLogger = makeRecordingLogger();
        const canonicalResult = readTitleTemplate(canonicalDir, canonicalLogger);

        expect(canonicalResult).toBe(legacyResult);
        expect(canonicalResult).toBe(template);
        expect(canonicalLogger.warnings).toHaveLength(0);
        expect(legacyLogger.warnings).toHaveLength(1);
        expect(legacyLogger.warnings[0]).toMatch(/DEPRECATION/);
      } finally {
        cleanupTmpProject(canonicalDir);
      }
    });
  }
});

describe('Step 11 — composeTitle', () => {
  it('substitutes both vars', () => {
    expect(composeTitle('{issueTitle} ({issueId})', 'AISDLC-1', 'demo', false)).toBe(
      'demo (AISDLC-1)',
    );
  });

  it('appends [needs-human-attention] when flagged', () => {
    expect(composeTitle('{issueTitle} ({issueId})', 'AISDLC-1', 'demo', true)).toBe(
      'demo [needs-human-attention] (AISDLC-1)',
    );
  });

  // AISDLC-393 — GH-issue path: {issueId} is swapped for `closes #N` so the
  // title reads e.g. `feat: demo (closes #612)` and GitHub auto-closes on merge.
  it('substitutes {issueId} with `closes #N` for gh-issue source (AISDLC-393)', () => {
    expect(
      composeTitle('feat: {issueTitle} ({issueId})', 'gh-issue-612', 'demo', false, {
        sourceKind: 'gh-issue',
        issueNumber: 612,
      }),
    ).toBe('feat: demo (closes #612)');
  });

  it('still appends [needs-human-attention] on gh-issue path (AISDLC-393)', () => {
    expect(
      composeTitle('feat: {issueTitle} ({issueId})', 'gh-issue-7', 'demo', true, {
        sourceKind: 'gh-issue',
        issueNumber: 7,
      }),
    ).toBe('feat: demo [needs-human-attention] (closes #7)');
  });
});

describe('Step 11 — composeBody', () => {
  it('heads the summary with the before-push marker only when the pipeline opens the PR (AISDLC-1365)', () => {
    const base = {
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
    };
    const opened = composeBody({ ...base, prOpenedByPipeline: true });
    expect(opened).toContain('written before the pipeline pushed this branch');
    expect(opened.indexOf('written before the pipeline pushed')).toBeLessThan(
      opened.indexOf(dev.summary),
    );
    const reused = composeBody(base);
    expect(reused).not.toContain('written before the pipeline pushed');
    expect(composeBody({ ...base, prOpenedByPipeline: false })).toBe(reused);
  });

  it('records the pinned pipeline sha of the hotfix lane (AISDLC-1024)', () => {
    const base = {
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
    };
    expect(composeBody({ ...base, pipelineRef: 'abc1234' })).toContain(
      'pinned pipeline-cli build abc1234',
    );
    const saved = process.env.AI_SDLC_PIPELINE_REF;
    delete process.env.AI_SDLC_PIPELINE_REF;
    try {
      expect(composeBody(base)).not.toContain('Pipeline build');
    } finally {
      if (saved !== undefined) process.env.AI_SDLC_PIPELINE_REF = saved;
    }
  });

  it('produces a body with summary, files, and code-reviewer block', () => {
    const body = composeBody({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
    });
    expect(body).toContain('shipped X');
    expect(body).toContain('- a.ts');
    expect(body).toContain('Code reviewer verdict');
    expect(body).toContain('lgtm');
    expect(body).toContain('References AISDLC-1');
  });

  it('includes the machine-written verification bullets with summary lines', () => {
    const body = composeBody({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: {
        ...dev,
        verificationSummaries: { test: 'passed (3 passed)', lint: 'skipped' },
      },
      verdict: approved,
    });
    expect(body).toContain('## Verification');
    expect(body).toContain('- `pnpm test` - passed (3 passed)\n');
    expect(body).toContain('- `pnpm lint` - skipped\n');
    expect(body).toContain('- `pnpm build` - passed');
  });

  it('shows the scope of the last verify run (AISDLC-1188)', () => {
    const body = composeBody({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: {
        ...dev,
        verificationSummaries: { test: 'ok' },
        verificationScope: 'affected packages: pipeline-cli',
      },
      verdict: approved,
    });
    expect(body).toContain('Scope of the last verify run: affected packages: pipeline-cli.');
  });

  it('omits the judgment section when there is nothing to report', () => {
    const base = {
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
    };
    const plain = composeBody(base);
    expect(plain).not.toContain('Judgment notes');
    expect(
      composeBody({
        ...base,
        acCoverage: {
          criteria: [{ index: 0, probability: 0.9, likelyUncovered: false }],
          uncovered: 0,
        },
        groundingAnnotations: [
          {
            agentId: 'code-reviewer',
            findingIndex: 0,
            file: 'a.ts',
            line: 1,
            relation: 'supports',
          },
        ],
      }),
    ).toBe(plain);
  });

  it('adds an advisory judgment section when something is flagged', () => {
    const body = composeBody({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: {
        ...approved,
        groundingAnnotations: [
          {
            agentId: 'code-reviewer',
            findingIndex: 0,
            file: 'a.ts',
            line: 9,
            relation: 'contradicts',
          },
        ],
      },
      acCoverage: {
        criteria: [{ index: 0, probability: 0.1, likelyUncovered: true }],
        uncovered: 1,
      },
    });
    expect(body).toContain('## Judgment notes (advisory)');
    expect(body).toContain('a.ts:9');
    const section = body.slice(body.indexOf('## Judgment notes'), body.indexOf('References'));
    expect(section).not.toMatch(/AISDLC/);
    expect(body.indexOf('Judgment notes')).toBeLessThan(body.indexOf('References AISDLC-1'));
  });

  it('opens with the [needs-human-attention] warning when flagged', () => {
    const body = composeBody({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      needsHumanAttention: true,
    });
    expect(body).toMatch(/⚠ This PR exceeded the auto-iteration cap/);
  });

  it('reports unresolved acceptance criteria numbers in the warning', () => {
    const body = composeBody({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      needsHumanAttention: true,
      outstandingAcceptanceCriteria: [1, 3],
    });
    expect(body).toContain('unresolved acceptance criteria (#1, #3)');
    expect(body).toContain('not marked Done');
  });

  it('warns on an existing fixed PR instead of marking it Fixed by when evidence is missing', async () => {
    const fake = new FakeRunner()
      .on(/gh pr view 42/, () =>
        ok(JSON.stringify({ body: 'Original PR body', url: 'https://github.com/x/y/pull/42' })),
      )
      .on(/gh pr edit 42/, ok(''));
    const r = await noteFixedBy(
      {
        fixesPr: 42,
        taskId: 'AISDLC-1',
        worktreePath: tmp,
        needsHumanAttention: true,
        outstandingAcceptanceCriteria: [1, 2],
      },
      fake.toRunner(),
    );
    expect(r).toMatchObject({ pushed: true, prUrl: 'https://github.com/x/y/pull/42' });
    const edit = fake.calls.find((c) => c.args[0] === 'pr' && c.args[1] === 'edit');
    const body = edit?.args[edit.args.indexOf('--body') + 1] ?? '';
    expect(body).toContain('unresolved acceptance criteria (#1, #2)');
    expect(body).toContain('not marked Done');
    expect(body).not.toContain('Fixed by AISDLC-1');
  });

  // AISDLC-393 — GH-issue path: body opens with `Closes #N` (auto-closes
  // the issue on merge) and the footer's `References <taskId>` line is
  // replaced with `Closes #N`.
  it('prepends Closes #N and replaces References footer for gh-issue source (AISDLC-393)', () => {
    const body = composeBody({
      taskId: 'gh-issue-612',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      sourceKind: 'gh-issue',
      issueNumber: 612,
    });
    // Opens with Closes #N (above the summary)
    expect(body.startsWith('Closes #612\n')).toBe(true);
    // Footer is `Closes #N`, not `References gh-issue-612`
    expect(body.endsWith('\nCloses #612\n')).toBe(true);
    expect(body).not.toContain('References gh-issue-612');
  });

  it('keeps References footer for backlog source (no regression on AISDLC-393)', () => {
    const body = composeBody({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      sourceKind: 'backlog',
    });
    expect(body).toContain('References AISDLC-1');
    expect(body).not.toContain('Closes #');
  });

  // AISDLC-1397 — a backlog task naming this repository's issue refers to it, never closes it.
  const ISSUE_URL = 'https://github.com/ai-sdlc-framework/ai-sdlc/issues/2754';
  const refsBody = (over: Partial<TaskSpec>, sourceKind?: 'backlog' | 'gh-issue') =>
    composeBody({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task: { ...task, ...over },
      developerReturn: dev,
      verdict: approved,
      repoSlug: 'ai-sdlc-framework/ai-sdlc',
      ...(sourceKind === 'gh-issue' ? { sourceKind, issueNumber: 612 } : {}),
    });

  it('writes Refs #2754 and no closing keyword for an issue URL in references (AISDLC-1397)', () => {
    const body = refsBody({ references: [ISSUE_URL, 'pipeline-cli/src/x.ts'] });
    expect(body.endsWith('\nReferences AISDLC-1\nRefs #2754\n')).toBe(true);
    expect(body).not.toMatch(/\b(close[sd]?|fix(e[sd])?|resolve[sd]?) #\d+/i);
  });

  it('ignores an issue URL of another repository (AISDLC-1397)', () => {
    const body = refsBody({ references: ['https://github.com/other/repo/issues/2754'] });
    expect(body).not.toContain('Refs #');
  });

  it('the gh-issue path still writes Closes #N and no Refs line (AISDLC-1397)', () => {
    const body = refsBody({ references: [ISSUE_URL] }, 'gh-issue');
    expect(body.endsWith('\nCloses #612\n')).toBe(true);
    expect(body).not.toContain('Refs #');
  });
});

describe('Step 11 — pushAndPr', () => {
  const BASE = 'a'.repeat(40);
  const HEAD_SHA = 'c'.repeat(40);
  const headOk = (c: string, a: string[]) => c === 'git' && a[0] === 'rev-parse' && a[1] === 'HEAD';
  const untrustedOpts = () => ({
    taskId: 'AISDLC-1',
    workDir: tmp,
    worktreePath: tmp,
    branch: 'b',
    task,
    developerReturn: dev,
    verdict: approved,
    untrusted: true,
    untrustedBaseSha: BASE,
  });

  it('untrusted run with a protected-path change is not pushed (AISDLC-1275)', async () => {
    const fake = new FakeRunner()
      .on(headOk, ok(`${HEAD_SHA}\n`))
      .on(
        (c, a) => c === 'git' && a[0] === 'diff' && a.includes('-z'),
        ok('.ai-sdlc/agent-role.yaml\0src/a.ts\0.husky/pre-push\0'),
      )
      .on(/^git push/, ok());
    const r = await pushAndPr({ ...untrustedOpts(), runner: fake.toRunner() });
    expect(r.pushed).toBe(false);
    expect(r.cause).toBe('untrusted-protected-path');
    expect(r.protectedPaths).toEqual(['.ai-sdlc/agent-role.yaml', '.husky/pre-push']);
    expect(r.reason).toContain('.ai-sdlc/agent-role.yaml');
    expect(fake.calls.some((c) => c.args[0] === 'push')).toBe(false);
  });

  it('untrusted run fails closed when the path listing fails (AISDLC-1275)', async () => {
    const fake = new FakeRunner()
      .on(headOk, ok(`${HEAD_SHA}\n`))
      .on((c, a) => c === 'git' && a[0] === 'diff' && a.includes('-z'), fail('boom'))
      .on(/^git push/, ok());
    const r = await pushAndPr({ ...untrustedOpts(), runner: fake.toRunner() });
    expect(r.pushed).toBe(false);
    expect(r.cause).toBe('untrusted-protected-path');
    expect(fake.calls.some((c) => c.args[0] === 'push')).toBe(false);
  });

  it('untrusted run diffs against the Step 3 base sha and never fetches or reads the remote (AISDLC-1275)', async () => {
    const fake = new FakeRunner().on(headOk, ok(`${HEAD_SHA}\n`)).on(/^git push/, ok());
    await pushAndPr({ ...untrustedOpts(), runner: fake.toRunner() });
    const diffs = fake.calls.filter((c) => c.args[0] === 'diff' && c.args.includes('-z'));
    expect(diffs.length).toBeGreaterThan(0);
    for (const d of diffs) expect(d.args).toContain(BASE);
    const fetchesBeforeCheck = fake.calls
      .slice(
        0,
        fake.calls.findIndex((c) => c.args[0] === 'log'),
      )
      .filter((c) => c.args[0] === 'fetch' || c.args[0] === 'ls-remote');
    expect(fetchesBeforeCheck).toEqual([]);
  });

  it('untrusted run skips the late rebase and pushes the checked sha explicitly (AISDLC-1275)', async () => {
    const SHA = HEAD_SHA;
    const fake = new FakeRunner().on(headOk, ok(`${SHA}\n`)).on(/^git push/, ok());
    await pushAndPr({ ...untrustedOpts(), runner: fake.toRunner() });
    expect(fake.calls.some((c) => ['rebase'].includes(c.args[0]!))).toBe(false);
    // no prettier or other worktree-resolved binary runs on the host (AISDLC-1278)
    expect(fake.calls.some((c) => c.command === 'pnpm')).toBe(false);
    const push = fake.calls.find((c) => c.args[0] === 'push');
    expect(push?.args).toContain(`${SHA}:refs/heads/b`);
    // the check ran on that same HEAD, after the rev-parse and before the push
    const idx = (n: string) => fake.calls.findIndex((c) => c.args[0] === n);
    expect(idx('log')).toBeLessThan(idx('push'));
  });

  it('untrusted run does not build the workspace even when node_modules exists (AISDLC-1278)', async () => {
    mkdirSync(join(tmp, 'node_modules', '.bin'), { recursive: true });
    const fake = new FakeRunner().on(headOk, ok(`${HEAD_SHA}\n`)).on(/^git push/, ok());
    await pushAndPr({ ...untrustedOpts(), runner: fake.toRunner() });
    expect(fake.calls.some((c) => c.command === 'pnpm')).toBe(false);
  });

  it('untrusted run refuses a protected change that appears after the build step (AISDLC-1275)', async () => {
    // The check is the last step before the push: a protected change in the listing blocks it
    // even though an earlier listing would have been clean.
    const fake = new FakeRunner()
      .on(headOk, ok(`${HEAD_SHA}\n`))
      .on(
        (c, a) => c === 'git' && a[0] === 'log' && a.includes('-z'),
        ok('.github/workflows/ci.yml\0'),
      )
      .on(/^git push/, ok());
    const r = await pushAndPr({ ...untrustedOpts(), runner: fake.toRunner() });
    expect(r.pushed).toBe(false);
    expect(r.protectedPaths).toEqual(['.github/workflows/ci.yml']);
    expect(fake.calls.some((c) => c.args[0] === 'push')).toBe(false);
  });

  it('untrusted run fails closed when no base sha was recorded (AISDLC-1275)', async () => {
    const fake = new FakeRunner().on(/^git push/, ok());
    const r = await pushAndPr({
      ...untrustedOpts(),
      untrustedBaseSha: '',
      runner: fake.toRunner(),
    });
    expect(r.pushed).toBe(false);
    expect(r.cause).toBe('untrusted-protected-path');
    expect(fake.calls.some((c) => c.args[0] === 'push')).toBe(false);
  });

  it('a rewritten remote.origin.url, pushurl and insteadOf cannot hide a protected change (AISDLC-1275)', () => {
    const sh = (cwd: string, ...args: string[]) =>
      execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    const repo = mkdtempSync(join(tmpdir(), 'rewrite-'));
    sh(repo, 'init', '-q', '-b', 'main');
    sh(repo, 'config', 'user.email', 't@t');
    sh(repo, 'config', 'user.name', 't');
    writeFileSync(join(repo, 'a.txt'), 'a');
    sh(repo, 'add', '.');
    sh(repo, 'commit', '-qm', 'base');
    const base = sh(repo, 'rev-parse', 'HEAD');
    mkdirSync(join(repo, '.ai-sdlc'));
    writeFileSync(join(repo, '.ai-sdlc', 'agent-role.yaml'), 'x');
    sh(repo, 'add', '.');
    sh(repo, 'commit', '-qm', 'evil');
    // The agent rewrites every agent-writable pointer so origin/main == HEAD.
    sh(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    sh(repo, 'config', 'remote.origin.url', '.');
    sh(repo, 'config', 'remote.origin.pushurl', 'https://github.com/x/y.git');
    sh(repo, 'config', 'url../.insteadOf', 'https://github.com/x/y.git');
    return pushAndPr({
      ...untrustedOpts(),
      worktreePath: repo,
      untrustedBaseSha: base,
      runner: realRunner,
    }).then((r) => {
      expect(r.pushed).toBe(false);
      expect(r.cause).toBe('untrusted-protected-path');
      expect(r.protectedPaths).toEqual(['.ai-sdlc/agent-role.yaml']);
    });
  });

  it('trusted run does not run the protected-path check (AISDLC-1275)', async () => {
    const fake = new FakeRunner()
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, ok('https://github.com/x/y/pull/1\n'));
    await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
    });
    expect(fake.calls.some((c) => c.args[0] === 'ls-files')).toBe(false);
  });

  it('happy path returns prUrl', async () => {
    const fake = new FakeRunner()
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, ok('https://github.com/x/y/pull/1\n'));
    const r = await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
    });
    expect(r.pushed).toBe(true);
    expect(r.prUrl).toBe('https://github.com/x/y/pull/1');
  });

  // AISDLC-218: regression guard — `gh pr create` must include `--draft`.
  // Without this assertion, removing the flag wouldn't be caught by any
  // other test in the suite (the `/^gh pr create/` matcher is permissive).
  it('opens the PR as DRAFT (AISDLC-218 regression guard)', async () => {
    const wf = join(tmp, '.github', 'workflows');
    mkdirSync(wf, { recursive: true });
    writeFileSync(
      join(wf, 'codeql.yml'),
      'on: [pull_request]\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/init@v3\n',
    );
    const fake = new FakeRunner()
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, ok('https://github.com/x/y/pull/1\n'));
    await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
    });
    const ghPrCreateCall = fake.calls.find(
      (c) => c.command === 'gh' && c.args[0] === 'pr' && c.args[1] === 'create',
    );
    expect(ghPrCreateCall, '`gh pr create` must be invoked').toBeDefined();
    expect(
      ghPrCreateCall!.args.includes('--draft'),
      `gh pr create args must include --draft (AISDLC-218); got: ${ghPrCreateCall!.args.join(' ')}`,
    ).toBe(true);
  });

  it('reads the origin repository for the Refs lines of the PR body (AISDLC-1397)', async () => {
    const fake = new FakeRunner()
      .on(/^git remote get-url origin/, ok('git@github.com:ai-sdlc-framework/ai-sdlc.git\n'))
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, ok('https://github.com/x/y/pull/1\n'));
    await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task: { ...task, references: ['https://github.com/ai-sdlc-framework/ai-sdlc/issues/2754'] },
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
    });
    const call = fake.calls.find((c) => c.command === 'gh' && c.args[1] === 'create');
    const body = call!.args[call!.args.indexOf('--body') + 1]!;
    expect(body).toContain('\nRefs #2754\n');
    expect(body).not.toContain('Closes #');
  });

  it('opens the PR ready when no pull-request CodeQL exists (AISDLC-1149)', async () => {
    const fake = new FakeRunner()
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, ok('https://github.com/x/y/pull/1\n'));
    await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
    });
    const call = fake.calls.find((c) => c.command === 'gh' && c.args[1] === 'create');
    expect(call!.args).not.toContain('--draft');
  });

  it('opens the PR ready when governance.openTaskPrsReady is set (AISDLC-1149)', async () => {
    const wf = join(tmp, '.github', 'workflows');
    mkdirSync(wf, { recursive: true });
    writeFileSync(
      join(wf, 'codeql.yml'),
      'on: [pull_request]\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/init@v3\n',
    );
    vi.spyOn(operational, 'loadOperationalPolicy').mockReturnValue({
      ...operational.loadOperationalPolicy(tmp),
      openTaskPrsReady: true,
    });
    const fake = new FakeRunner()
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, ok('https://github.com/x/y/pull/1\n'));
    await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
    });
    const call = fake.calls.find((c) => c.command === 'gh' && c.args[1] === 'create');
    expect(call!.args).not.toContain('--draft');
  });

  // AISDLC-606 — `gh pr create --base` must default to 'main' (no
  // regression) when spec.branching.targetBranch is unset.
  it('opens the PR with --base main when targetBranch is unset (AISDLC-606 no-regression)', async () => {
    const fake = new FakeRunner()
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, ok('https://github.com/x/y/pull/1\n'));
    await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
    });
    const ghPrCreateCall = fake.calls.find(
      (c) => c.command === 'gh' && c.args[0] === 'pr' && c.args[1] === 'create',
    );
    const baseIdx = ghPrCreateCall!.args.indexOf('--base');
    expect(ghPrCreateCall!.args[baseIdx + 1]).toBe('main');
  });

  // AISDLC-606 — `gh pr create --base` must honor spec.branching.targetBranch
  // when configured (develop-based repo).
  it('opens the PR with --base develop when spec.branching.targetBranch=develop', async () => {
    mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      join(tmp, '.ai-sdlc', 'pipeline.yaml'),
      ['spec:', '  branching:', '    targetBranch: develop'].join('\n') + '\n',
    );
    const fake = new FakeRunner()
      .on(/^git fetch origin develop/, ok())
      .on(/^git merge-base --is-ancestor origin\/develop HEAD/, ok())
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, ok('https://github.com/x/y/pull/1\n'));
    await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
    });
    const ghPrCreateCall = fake.calls.find(
      (c) => c.command === 'gh' && c.args[0] === 'pr' && c.args[1] === 'create',
    );
    const baseIdx = ghPrCreateCall!.args.indexOf('--base');
    expect(ghPrCreateCall!.args[baseIdx + 1]).toBe('develop');
  });

  it('returns pushed=false with reason on non-fast-forward', async () => {
    const fake = new FakeRunner().on(
      /^git push -u origin/,
      fail('! [rejected] b -> b (non-fast-forward)\nerror: failed to push some refs', 1),
    );
    const r = await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
    });
    expect(r.pushed).toBe(false);
    expect(r.reason).toMatch(/non-fast-forward/);
  });

  describe('lease push of its own pre-rebase copy (AISDLC-1016)', () => {
    const PRE = 'a'.repeat(40);
    const REMOTE = 'b'.repeat(40);
    const rejected = fail('! [rejected] b -> b (non-fast-forward)', 1);
    const policyOf = (
      forcePushMode: 'never' | 'leaseOnOwnBranch' | 'lease',
      notOwn: string | null = null,
    ) => ({ forcePushMode, protectedBranches: [], ownWorktree: () => notOwn });
    const run = async (
      ancestor: boolean,
      mode: 'never' | 'leaseOnOwnBranch' | 'lease',
      notOwn: string | null = null,
    ) => {
      const fake = new FakeRunner()
        .on(/^git rev-parse HEAD$/, ok(PRE + '\n'))
        .on(/^git push -u origin b$/, rejected)
        .on(/^git rev-parse refs\/remotes/, ok(REMOTE + '\n'))
        .on(/^git merge-base --is-ancestor/, ancestor ? ok() : fail('', 1))
        .on(/^gh pr create/, ok('https://example/1'));
      const r = await pushAndPr({
        taskId: 'AISDLC-1',
        workDir: tmp,
        worktreePath: tmp,
        branch: 'b',
        task,
        developerReturn: dev,
        verdict: approved,
        runner: fake.toRunner(),
        resumeLeasePolicy: policyOf(mode, notOwn),
      });
      return { r, fake };
    };
    const leasePushes = (fake: FakeRunner) =>
      fake.calls.filter(
        (c) => c.command === 'git' && c.args.some((a) => a.startsWith('--force-with-lease')),
      );

    it('leases against the observed remote head when it is the pre-rebase copy', async () => {
      const { r, fake } = await run(true, 'lease');
      expect(r.pushed).toBe(true);
      expect(leasePushes(fake)).toHaveLength(1);
      expect(leasePushes(fake)[0]!.args).toContain(`--force-with-lease=refs/heads/b:${REMOTE}`);
    });

    it('honours leaseOnOwnBranch inside the task worktree', async () => {
      expect((await run(true, 'leaseOnOwnBranch')).r.pushed).toBe(true);
    });

    it('aborts when the remote holds a foreign commit', async () => {
      const { r, fake } = await run(false, 'lease');
      expect(r.pushed).toBe(false);
      expect(r.reason).toMatch(/non-fast-forward/);
      expect(leasePushes(fake)).toHaveLength(0);
    });

    it('aborts under leaseOnOwnBranch outside the task worktree', async () => {
      const { r, fake } = await run(true, 'leaseOnOwnBranch', 'not registered');
      expect(r.pushed).toBe(false);
      expect(leasePushes(fake)).toHaveLength(0);
    });

    it('aborts when the policy is never', async () => {
      const { r, fake } = await run(true, 'never');
      expect(r.pushed).toBe(false);
      expect(leasePushes(fake)).toHaveLength(0);
    });
  });

  describe('first push leases against an existing remote head (AISDLC-1138)', () => {
    const REMOTE = 'c'.repeat(40);
    const policyOf = (
      forcePushMode: 'never' | 'leaseOnOwnBranch' | 'lease',
      protectedBranches: string[] = [],
      notOwn: string | null = null,
    ) => ({ forcePushMode, protectedBranches, ownWorktree: () => notOwn });
    const run = async (
      branch: string,
      remoteHead: boolean,
      policy: ReturnType<typeof policyOf>,
      pushResult = ok(),
    ) => {
      const fake = new FakeRunner()
        .on(/^git ls-remote/, ok(remoteHead ? `${REMOTE}\trefs/heads/${branch}\n` : ''))
        .on(/^git push/, pushResult)
        .on(/^gh pr create/, ok('https://example/1'));
      const r = await pushAndPr({
        taskId: 'AISDLC-1',
        workDir: tmp,
        worktreePath: tmp,
        branch,
        task,
        developerReturn: dev,
        verdict: approved,
        runner: fake.toRunner(),
        resumeLeasePolicy: policy,
      });
      const push = fake.calls.find((c) => c.command === 'git' && c.args[0] === 'push')!;
      return { r, push };
    };

    it.each(['lease', 'leaseOnOwnBranch'] as const)(
      'leases when the head exists (%s)',
      async (m) => {
        const { r, push } = await run('b', true, policyOf(m));
        expect(r.pushed).toBe(true);
        expect(push.args).toContain(`--force-with-lease=refs/heads/b:${REMOTE}`);
      },
    );

    it('pushes plainly when the branch is absent on origin', async () => {
      const { push } = await run('b', false, policyOf('lease'));
      expect(push.args).toEqual(['push', '-u', 'origin', 'b']);
    });

    it('mode never keeps the plain push and names the policy on refusal', async () => {
      const { r, push } = await run(
        'b',
        true,
        policyOf('never'),
        fail('! [rejected] b -> b (non-fast-forward)', 1),
      );
      expect(push.args).toEqual(['push', '-u', 'origin', 'b']);
      expect(r.pushed).toBe(false);
      expect(r.reason).toMatch(/allowForcePush: never/);
      expect(r.reason).toMatch(/forbids a lease push/);
    });

    it('leaseOnOwnBranch outside the own worktree stays plain', async () => {
      const { push } = await run('b', true, policyOf('leaseOnOwnBranch', [], 'not registered'));
      expect(push.args).toEqual(['push', '-u', 'origin', 'b']);
    });

    it.each(['main', 'master', 'release'])('never leases protected branch %s', async (b) => {
      const { push } = await run(b, true, policyOf('lease', ['release']));
      expect(push.args.some((a) => a.startsWith('--force-with-lease'))).toBe(false);
    });
  });

  it('returns prUrl=null when gh pr create fails', async () => {
    const fake = new FakeRunner()
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, fail('gh: bad token', 1));
    const r = await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
    });
    expect(r.pushed).toBe(true);
    expect(r.prUrl).toBeNull();
    expect(r.reason).toMatch(/gh pr create failed/);
  });

  it('does NOT call git push --force under any circumstance', async () => {
    const fake = new FakeRunner()
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, ok('https://example/1'));
    await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
    });
    const dangerous = fake.calls.find(
      (c) => c.command === 'git' && c.args.some((a) => a === '--force' || a === '-f'),
    );
    expect(dangerous).toBeUndefined();
  });

  // AISDLC-493 — PrOpened event must be emitted when gh pr create succeeds.
  // This test proves the emit call is wired (major finding #1 from iteration-1 review).
  it('emits PrOpened event to the events stream when gh pr create succeeds (AISDLC-493)', async () => {
    const frozenDate = new Date('2026-05-31T10:00:00.000Z');
    const fake = new FakeRunner()
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, ok('https://github.com/x/y/pull/42\n'));
    await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
      artifactsDir: tmp,
      now: () => frozenDate,
      isEnabled: () => true,
    });
    const evPath = eventsFilePath(tmp, frozenDate);
    expect(existsSync(evPath), `events file must exist at ${evPath}`).toBe(true);
    const raw = readFileSync(evPath, 'utf8').trim();
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed.type).toBe('PrOpened');
    expect(parsed.taskId).toBe('AISDLC-1');
    expect(parsed.prUrl).toBe('https://github.com/x/y/pull/42');
    expect(typeof parsed.prOpenedAt).toBe('string');
  });

  it('does NOT emit PrOpened when gh pr create fails (AISDLC-493)', async () => {
    const frozenDate = new Date('2026-05-31T10:00:00.000Z');
    const fake = new FakeRunner()
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, fail('auth error', 1));
    await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
      artifactsDir: tmp,
      now: () => frozenDate,
      isEnabled: () => true,
    });
    const evPath = eventsFilePath(tmp, frozenDate);
    // No event written when PR creation fails
    expect(existsSync(evPath)).toBe(false);
  });
});

describe('Step 11 lease-push preflight (AISDLC-798)', () => {
  const refused = (blocking: boolean) => ({
    status: 'refused' as const,
    blocking,
    failing: [{ condition: 'heartbeat', found: 'f', expected: 'e', fix: 'x' }],
    message: 'lease-push preflight: heartbeat unmet',
  });
  const base = () => ({
    taskId: 'AISDLC-1',
    workDir: tmp,
    worktreePath: tmp,
    branch: 'b',
    task,
    developerReturn: dev,
    verdict: approved,
  });

  it('stops a dispatch-managed session before the rebase, naming the failing conditions', async () => {
    const fake = new FakeRunner();
    const r = await pushAndPr({
      ...base(),
      runner: fake.toRunner(),
      leasePreflight: () => refused(true),
    });
    expect(r).toMatchObject({
      pushed: false,
      prUrl: null,
      reason: 'lease-push preflight: heartbeat unmet',
    });
    expect(fake.calls).toHaveLength(0);
  });

  it('only warns for a hand-run session and carries on', async () => {
    const warn = vi.fn();
    const fake = new FakeRunner()
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, ok('https://github.com/x/y/pull/1\n'));
    const r = await pushAndPr({
      ...base(),
      runner: fake.toRunner(),
      logger: { info: vi.fn(), warn, error: vi.fn(), progress: vi.fn() } as never,
      leasePreflight: () => refused(false),
    });
    expect(r.pushed).toBe(true);
    expect(warn).toHaveBeenCalledWith('lease-push preflight: heartbeat unmet');
  });

  it('reports an already-merged PR at the late rebase and pushes nothing (AISDLC-1382)', async () => {
    writeFileSync(join(tmp, 'z.ts'), `<<<<<<< HEAD\na\n=======\nb\n>>>>>>> m\n`);
    const fake = new FakeRunner()
      .on(/^git merge-base --is-ancestor/, fail('', 1))
      .on(/^git rebase origin\/main$/, fail('CONFLICT', 1))
      .on(/^git status --porcelain/, ok('UU z.ts\n'))
      .on(
        /^gh pr view --json state,mergeCommit,url/,
        ok('{"state":"MERGED","mergeCommit":{"oid":"cd53"},"url":"https://github.com/x/y/pull/9"}'),
      );
    const r = await pushAndPr({
      ...base(),
      runner: fake.toRunner(),
      leasePreflight: () => ({ status: 'ok' }) as never,
    });
    expect(r).toMatchObject({
      pushed: true,
      prUrl: 'https://github.com/x/y/pull/9',
      alreadyMerged: { mergeSha: 'cd53' },
    });
    expect(fake.calls.some((c) => c.command === 'git' && c.args[0] === 'push')).toBe(false);
  });

  it('runs the real preflight by default and skips it when the plugin is not on disk', async () => {
    const fake = new FakeRunner()
      .on(/^git push -u origin/, ok())
      .on(/^gh pr create/, ok('https://github.com/x/y/pull/1\n'));
    const r = await pushAndPr({ ...base(), runner: fake.toRunner() });
    expect(r.pushed).toBe(true);
  });
});

describe('Step 11 clobber-signature guard (AISDLC-1019)', () => {
  const o = { worktreePath: '/wt/aisdlc-1', branch: 'ai-sdlc/aisdlc-1' };

  it('refuses when HEAD equals origin/main and the task branch has commits ahead', async () => {
    const fake = new FakeRunner()
      .on(/rev-parse --show-toplevel/, ok('/wt/aisdlc-1\n'))
      .on(/rev-parse HEAD/, ok('aaa\n'))
      .on(/rev-parse origin\/main/, ok('aaa\n'))
      .on(/rev-list --count/, ok('3\n'));
    const r = await checkClobberSignature(o, 'main', fake.toRunner());
    expect(r).toMatch(/HEAD equals origin\/main.*3 commit/);
  });

  it('allows a new branch (nothing ahead on origin) and a HEAD that differs from main', async () => {
    const same = new FakeRunner()
      .on(/rev-parse HEAD/, ok('aaa\n'))
      .on(/rev-parse origin\/main/, ok('aaa\n'))
      .on(/rev-list --count/, fail('unknown revision'));
    expect(await checkClobberSignature(o, 'main', same.toRunner())).toBeNull();
    const differ = new FakeRunner()
      .on(/rev-parse HEAD/, ok('bbb\n'))
      .on(/rev-parse origin\/main/, ok('aaa\n'));
    expect(await checkClobberSignature(o, 'main', differ.toRunner())).toBeNull();
  });

  it('refuses when the push cwd toplevel is not the task worktree', async () => {
    const fake = new FakeRunner().on(/rev-parse --show-toplevel/, ok('/parent\n'));
    const r = await checkClobberSignature(o, 'main', fake.toRunner());
    expect(r).toMatch(/not the task worktree \/wt\/aisdlc-1/);
  });

  it('stops pushAndPr before any push', async () => {
    const fake = new FakeRunner()
      .on(/rev-parse HEAD/, ok('aaa\n'))
      .on(/rev-parse origin\/main/, ok('aaa\n'))
      .on(/rev-list --count/, ok('2\n'));
    const r = await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
    });
    expect(r.pushed).toBe(false);
    expect(r.reason).toMatch(/push refused/);
    expect(fake.calls.some((c) => c.args[0] === 'push')).toBe(false);
  });
});

describe('workspace rebuild after the late rebase (AISDLC-1111)', () => {
  const seed = (withDist: boolean) => {
    mkdirSync(join(tmp, 'node_modules'), { recursive: true });
    if (withDist) {
      for (const p of ['orchestrator/dist/runtime/attestations.js', 'reference/dist/index.js']) {
        mkdirSync(join(tmp, p, '..'), { recursive: true });
        writeFileSync(join(tmp, p), '');
      }
    }
  };
  const run = async (rebaseMoves: boolean) => {
    let head = 'aaa';
    const fake = new FakeRunner()
      .on(/^git rev-parse HEAD$/, () => ok(head + '\n'))
      .on(/^git merge-base --is-ancestor/, rebaseMoves ? fail('', 1) : ok())
      .on(/^git rebase /, () => {
        head = 'bbb';
        return ok();
      })
      .on(/^gh pr create/, ok('https://example/1'));
    const r = await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
      leasePreflight: () => ({ status: 'ok' }) as never,
    });
    return { r, fake };
  };
  const order = (f: FakeRunner) =>
    f.calls
      .map((c) => `${c.command} ${c.args[0]}`)
      .filter((c) => /pnpm build|git rebase|git push/.test(c));

  it('rebuilds after the rebase moved HEAD, before the push', async () => {
    seed(true);
    const { r, fake } = await run(true);
    expect(r.pushed).toBe(true);
    expect(order(fake)).toEqual(['git rebase', 'pnpm build', 'git push']);
  });

  it('does not rebuild when the rebase left HEAD alone', async () => {
    seed(true);
    const { fake } = await run(false);
    expect(order(fake)).not.toContain('pnpm build');
  });

  it('rebuilds a missing dist entry point even though HEAD did not move', async () => {
    seed(false);
    const { fake } = await run(false);
    expect(order(fake)).toEqual(['pnpm build', 'git push']);
  });

  it('refuses to push when the rebuild fails', async () => {
    seed(false);
    const fake = new FakeRunner().on(/^pnpm build/, fail('TS2305 no exported member'));
    const r = await pushAndPr({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      branch: 'b',
      task,
      developerReturn: dev,
      verdict: approved,
      runner: fake.toRunner(),
      leasePreflight: () => ({ status: 'ok' }) as never,
    });
    expect(r.pushed).toBe(false);
    expect(r.reason).toContain('TS2305');
    expect(fake.calls.some((c) => c.args[0] === 'push')).toBe(false);
  });
});

describe('protected knowledge guard (AISDLC-1409)', () => {
  const PROTECTED = '---\nid: acme-pricing\ntitle: Acme\nscope: protected\n---\nbody\n';
  const sh = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
      cwd,
      encoding: 'utf8',
    }).trim();
  const put = (repo: string, rel: string, text: string) => {
    mkdirSync(join(repo, rel, '..'), { recursive: true });
    writeFileSync(join(repo, rel), text);
  };
  /** An adopter repo: knowledge store, protected root ignored, origin/main at the base commit. */
  const adopter = () => {
    const repo = mkdtempSync(join(tmpdir(), 'adopter-'));
    sh(repo, 'init', '-q', '-b', 'main');
    put(repo, '.gitignore', '.ai-sdlc/knowledge-protected/\n');
    put(repo, '.ai-sdlc/knowledge/ok.md', '---\nid: ok\nscope: internal\n---\n');
    sh(repo, 'add', '.');
    sh(repo, 'commit', '-qm', 'base');
    sh(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    return repo;
  };
  /** Real `node cli-context ...`; every git/gh call is faked. */
  const fake = () =>
    new FakeRunner()
      .on((c) => c === process.execPath, ok())
      .on(/^gh pr create/, ok('https://github.com/x/y/pull/1\n'));
  const runner = (f: FakeRunner) => {
    const inner = f.toRunner();
    return (async (c, a, o) => {
      const r = await inner(c, a, o);
      return c === process.execPath ? realRunner(c, a, o) : r;
    }) as typeof realRunner;
  };
  const opts = (repo: string) => ({
    taskId: 'AISDLC-1',
    workDir: repo,
    worktreePath: repo,
    branch: 'b',
    task,
    developerReturn: dev,
    verdict: approved,
    leasePreflight: () => ({ status: 'ok' }) as never,
  });
  const cliBuilt = resolveContextCli() !== null;

  it.skipIf(!cliBuilt)(
    'refuses the push and names a protected entry in the tracked root',
    async () => {
      const repo = adopter();
      put(repo, '.ai-sdlc/knowledge/acme-pricing.md', PROTECTED);
      sh(repo, 'add', '.');
      sh(repo, 'commit', '-qm', 'leak');
      // Removing it in a later commit does not hide it: every pushed commit is scanned.
      sh(repo, 'rm', '-q', '.ai-sdlc/knowledge/acme-pricing.md');
      sh(repo, 'commit', '-qm', 'hide');
      const f = fake();
      const r = await pushAndPr({ ...opts(repo), runner: runner(f) });
      expect(r.pushed).toBe(false);
      expect(r.reason).toContain('.ai-sdlc/knowledge/acme-pricing.md');
      expect(f.calls.some((c) => c.args[0] === 'push')).toBe(false);
    },
  );

  it.skipIf(!cliBuilt)(
    'refuses a PR body that cites a protected entry before posting',
    async () => {
      const repo = adopter();
      put(repo, '.ai-sdlc/knowledge-protected/acme-pricing.md', PROTECTED);
      const f = fake();
      const r = await pushAndPr({
        ...opts(repo),
        developerReturn: { ...dev, summary: 'priced from acme-pricing' },
        runner: runner(f),
      });
      expect(r.pushed).toBe(true);
      expect(r.prUrl).toBeNull();
      expect(r.reason).toContain('acme-pricing');
      expect(f.calls.some((c) => c.command === 'gh' && c.args[1] === 'create')).toBe(false);
    },
  );

  it.skipIf(!cliBuilt)('a clean adopter push opens the PR', async () => {
    const r = await pushAndPr({ ...opts(adopter()), runner: runner(fake()) });
    expect(r.prUrl).toBe('https://github.com/x/y/pull/1');
  });

  it('a store with an unresolvable cli-context fails closed', async () => {
    const repo = adopter();
    const f = fake();
    const r = await pushAndPr({ ...opts(repo), knowledgeCliPath: null, runner: f.toRunner() });
    expect(r.pushed).toBe(false);
    expect(r.reason).toMatch(/could not be resolved/);
    expect(f.calls.some((c) => c.args[0] === 'push')).toBe(false);
  });

  it('a project with no knowledge store runs no check', async () => {
    // makeTmpProject scaffolds the store (AISDLC-1408); a bare directory has none.
    const bare = mkdtempSync(join(tmpdir(), 'no-store-'));
    const f = fake();
    const r = await pushAndPr({ ...opts(bare), knowledgeCliPath: null, runner: f.toRunner() });
    expect(r.prUrl).toBe('https://github.com/x/y/pull/1');
    expect(f.calls.some((c) => c.command === process.execPath)).toBe(false);
  });
});
