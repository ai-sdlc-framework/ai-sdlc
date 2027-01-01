/**
 * Tests for `.github/workflows/ai-sdlc-gate.yml` — AISDLC-140 sub-1.
 *
 * The gate workflow is the framework's prescriptive single-rollup PR check
 * (Pattern B from /tmp/research-prior-art.md, named-adopter list incl.
 * aiohttp, attrs, conda, setuptools, pytest, Mergify). The aggregator
 * `pr-ready` job uses `re-actors/alls-green@release/v1` to convert the
 * `needs` context into a single check named `ai-sdlc/pr-ready`.
 *
 * What we test (and why these specific things):
 *   1. Workflow STRUCTURE — triggers, job names, `needs:` wiring,
 *      `if: always()` on the aggregator. Locks in the contract that
 *      branch protection will be wired against post-cutover.
 *   2. Archetype DECISION LOGIC (AISDLC-484) — `docs_only` is computed by
 *      the `classify` step in `detect`, which shells out to
 *      `scripts/is-docs-only-changeset.mjs`. We spawn the real script and
 *      execute the step's real `run:` body in a temp git repo, so the
 *      mechanism that runs in CI is the one under test.
 *   3. AGGREGATOR SEMANTICS — given simulated `needs` contexts (all
 *      success / docs-only-skipped / one failure / one cancelled),
 *      does the alls-green decision match expectation. We mirror the
 *      action's ACTUAL Python source logic in pure JS so a regression
 *      in our `allowed-skips:` list (archetype-conditional jobs that
 *      legitimately skip) can't slip through unnoticed. Note: alls-green
 *      does NOT treat `skipped` as success by default — skipped jobs
 *      must be listed in `allowed-skips:` to pass the aggregator.
 *
 * Run with: node --test .github/workflows/__tests__/ai-sdlc-gate.test.mjs
 *
 * YAML parsing: shells out to `python3 -c "import yaml; ..."` to avoid
 * requiring `pnpm install` to have happened. The same pattern Python is
 * already used to validate this YAML (see verification command in the
 * AISDLC-140 sub-1 task description). All AI-SDLC dev environments and
 * GitHub Actions ubuntu-latest runners ship python3 + PyYAML.
 */

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  readFileSync,
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKFLOW_PATH = resolve(__dirname, '..', 'ai-sdlc-gate.yml');
const REPO_ROOT = resolve(__dirname, '..', '..', '..');

// ── YAML loader (shells out to python3 + PyYAML) ─────────────────────────
function loadYaml(path) {
  const json = execFileSync(
    'python3',
    ['-c', 'import sys, yaml, json; print(json.dumps(yaml.safe_load(open(sys.argv[1]))))', path],
    { encoding: 'utf-8' },
  );
  return JSON.parse(json);
}

// ── Aggregator decision oracle ───────────────────────────────────────────
// Mirrors `re-actors/alls-green@release/v1`'s ACTUAL behavior.
//
// IMPORTANT: alls-green does NOT treat `skipped` as success by default.
// The actual Python source logic (normalize_needed_jobs_status.py):
//
//   job_matrix_succeeded = all(
//     job['result'] == 'success'                           ← MUST be success
//     for name, job in jobs.items()
//     if name not in (allowed_failures | allowed_skips)   ← except these
//   ) and all(
//     job['result'] in {'skipped', 'success'}             ← skipped OK here
//     for name, job in jobs.items()
//     if name in allowed_skips
//   )
//
// Therefore jobs that LEGITIMATELY skip (archetype-conditional jobs) MUST
// be listed in `allowed-skips:` in the workflow, otherwise a skipped job
// causes alls-green to fail the aggregate.
//
// Archetype-conditional jobs in our workflow (must be in allowed-skips):
//   - build-test, integration: skip on docs-only PRs
//   - attestation-gate: skips on docs-only PRs (docs-only detect)
//   - dependency-review-gate: skips on non-dep PRs (detect.outputs.deps == false)
//   - dor-readiness-gate: skips on PRs that touch no backlog/tasks/*.md file (AISDLC-712.1)
//
// The incorrect comment "skipped → pass by default" was the root cause of
// the PR #794 regression (2026-05-31): adding dependency-review-gate to
// `needs` without `allowed-skips` blocked all non-dep PRs.
//
// This oracle matches the workflow's actual `allowed-skips:` list.
const ALLOWED_SKIPS = new Set([
  'build-test',
  'pipeline-cli-macos',
  'pipeline-canary',
  'desktop-app',
  'service-archive',
  'integration',
  'verdict-check',
  'dependency-review-gate',
  'dor-readiness-gate',
  'rfc-lifecycle',
]);

function allsGreenDecision(needs) {
  for (const [name, job] of Object.entries(needs)) {
    if (job.result === 'failure' || job.result === 'cancelled') {
      return { passed: false, reason: `job result=${job.result} (${name})` };
    }
    if (!ALLOWED_SKIPS.has(name) && job.result !== 'success') {
      return {
        passed: false,
        reason: `job result=${job.result} (${name}) — not in allowed-skips and not success`,
      };
    }
  }
  return { passed: true };
}

let workflow;

before(() => {
  workflow = loadYaml(WORKFLOW_PATH);
});

describe('ai-sdlc-gate.yml — workflow structure (AC #1, #4)', () => {
  it('exists and parses as valid YAML', () => {
    assert.ok(workflow, 'workflow must parse');
    assert.equal(workflow.name, 'AI-SDLC PR Ready Gate');
  });

  it('AC #1: triggers on pull_request (opened/synchronize/reopened/ready_for_review post-AISDLC-218 revision); merge_group removed per AISDLC-400', () => {
    // YAML's `on:` shorthand can come back as a dict OR as the literal
    // string "on" depending on parser quirks (`on: true` collision with
    // YAML 1.1 boolean coercion). PyYAML 6+ preserves it as the string
    // key "on" — assert defensively.
    const triggers = workflow.on ?? workflow[true] ?? workflow['on'];
    assert.ok(triggers, `expected triggers under "on:"; got keys: ${Object.keys(workflow)}`);

    // AISDLC-218 (revised): `opened` was originally dropped under the
    // assumption that ALL PRs would be opened as draft per the new flow,
    // but PRs opened directly as ready (e.g. sync chore PRs via
    // `gh pr create` with no `--draft`) get NO event handling without
    // `opened`. Workaround: keep `opened` in types AND rely on the
    // job-level `if: !draft` guards to skip draft opens. `ready_for_review`
    // is also kept so the canonical draft-flip flow fires once.
    assert.deepEqual(
      triggers.pull_request?.types?.sort(),
      ['opened', 'ready_for_review', 'reopened', 'synchronize'],
      'pull_request must include opened (for direct-ready PRs) + ready_for_review (for draft flips); draft opens are skipped at job level via if: !draft',
    );
    // AISDLC-400 (2026-05-23): merge_group trigger removed. The GitHub merge
    // queue was dropped; PRs merge directly via auto-merge (squash). There
    // are no longer queue probe SHAs to gate against. Rollback: restore
    // merge_group here and re-enable the queue in Settings → Branches → main.
    assert.equal(
      triggers.merge_group,
      undefined,
      'merge_group trigger must be absent (AISDLC-400: no merge queue)',
    );
  });

  it('declares all required jobs by canonical names (AC #3)', () => {
    // AISDLC-388: attestation-gate added — re-introduces machine enforcement
    // of ai-sdlc/attestation for code PRs (skipped on docs-only) via the
    // rollup layer, after AISDLC-388 removed it from branch protection.
    const expectedJobs = [
      'detect',
      'lint',
      // AISDLC-631.5: workspace `tsc --noEmit`.
      'typecheck',
      'build-test',
      // AISDLC-1021: macOS run of the pipeline-cli suite on pipeline-cli/** changes.
      'pipeline-cli-macos',
      // AISDLC-1747: pipeline canary, release PR only (DEC-0655).
      'pipeline-canary',
      // AISDLC-1562: unsigned Tauri build, release PR only (DEC-0518).
      'desktop-app',
      // AISDLC-1961: the four service archives, release PR only (DEC-0655).
      'service-archive',
      'integration',
      // AISDLC-727: jobs moved from ci.yml so the gate is the only PR workflow.
      'backlog-drift',
      'first-run-smoke',
      // AISDLC-1060: Claude plugin validator on ai-sdlc-plugin/** changes.
      'plugin-validate',
      'test-python',
      'test-go',
      // AISDLC-1172: RFC-0061 verdict check replaces the v6 attestation-gate.
      'verdict-check',
      // AISDLC-717: release content allowlist re-run on the release-please branch.
      'release-content',
      'dependency-review-gate',
      'dor-readiness-gate',
      // AISDLC-764: changelog, scope-creep, OQ-marker and reviewer-set checks.
      'governance-gate',
      // AISDLC-934: folded in from require-issue-link.yml and rfc-lifecycle-check.yml.
      'issue-link',
      'rfc-lifecycle',
      'pr-ready',
    ];
    assert.deepEqual(Object.keys(workflow.jobs).sort(), expectedJobs.sort());
  });

  it('first_run filter lists only the adopter surface (AISDLC-835)', () => {
    const filters = workflow.jobs.detect.steps.find((x) => x.id === 'sdk-filter').with.filters;
    const block = filters.slice(filters.indexOf('first_run:'));
    for (const glob of [
      "'ai-sdlc-plugin/**'",
      "'orchestrator/src/cli/commands/init*'",
      "'orchestrator/src/cli/commands/doctor*'",
      "'orchestrator/src/cli/commands/init-templates.ts'",
      "'scripts/first-run-smoke*'",
    ]) {
      assert.ok(block.includes(glob), `missing ${glob}`);
    }
    for (const dropped of [
      "'pipeline-cli/**'",
      "'reference/**'",
      "'orchestrator/**'",
      "'README.md'",
    ]) {
      assert.ok(!block.includes(dropped), `${dropped} must be dropped`);
    }
  });

  it('AC #4: pr-ready aggregator uses re-actors/alls-green with if: always() and inspects needs context', () => {
    const agg = workflow.jobs['pr-ready'];
    assert.equal(agg.name, 'ai-sdlc/pr-ready', 'check name must be exactly ai-sdlc/pr-ready');
    // AISDLC-218: `if:` extended with a draft guard — `re-actors/alls-green`
    // treats all-skipped as failure, so on draft PRs (where every upstream
    // job is skipped by its own draft guard) the rollup posted FAILURE on
    // every sync. Skipping the rollup on draft means no required check
    // posts on draft (which is fine — drafts can't merge); on ready_for_review
    // the workflow fires fresh and pr-ready posts SUCCESS correctly.
    // The rollup must STILL run on push/merge_group + non-draft PRs.
    assert.match(
      agg.if,
      /always\(\)/,
      'aggregator must include always() so it runs even when upstream jobs fail',
    );
    assert.match(
      agg.if,
      /needs\.detect\.outputs\.draft\s*!=\s*'true'/,
      'aggregator must skip on draft PRs by the live state (AISDLC-218 / AISDLC-1301)',
    );
    // `needs` may be parsed as an array of strings.
    const needs = Array.isArray(agg.needs) ? agg.needs : [agg.needs];
    // AISDLC-388: attestation-gate added to needs to re-introduce machine
    // enforcement of code-PR attestation via the rollup.
    for (const required of [
      'detect',
      'lint',
      'typecheck',
      'build-test',
      'integration',
      'backlog-drift',
      'first-run-smoke',
      'test-python',
      'test-go',
      'verdict-check',
      'dependency-review-gate',
      'dor-readiness-gate',
    ]) {
      assert.ok(needs.includes(required), `pr-ready needs: ${required}`);
    }

    // Find the alls-green step.
    const allsGreenStep = agg.steps.find(
      (s) => typeof s.uses === 'string' && s.uses.startsWith('re-actors/alls-green'),
    );
    assert.ok(allsGreenStep, 'aggregator must use re-actors/alls-green action');
    assert.match(
      allsGreenStep.uses,
      /^re-actors\/alls-green@release\/v1$/,
      'must pin to release/v1 (industry-standard tag used by aiohttp, attrs, conda, ...)',
    );
    // Action must receive `jobs: ${{ toJSON(needs) }}` so it can introspect.
    assert.match(
      String(allsGreenStep.with?.jobs ?? ''),
      /toJSON\(needs\)/,
      'alls-green must receive needs context via toJSON(needs)',
    );
    // `allowed-skips` must list all archetype-conditional jobs that legitimately
    // skip (alls-green treats skipped as FAILURE for jobs not in this list).
    // Root cause of PR #794 regression: dependency-review-gate was added to
    // `needs` without being added to `allowed-skips`, blocking all non-dep PRs.
    const allowedSkips = String(allsGreenStep.with?.['allowed-skips'] ?? '');
    for (const job of [
      'build-test',
      'integration',
      'verdict-check',
      'dependency-review-gate',
      'dor-readiness-gate',
    ]) {
      assert.ok(
        allowedSkips.includes(job),
        `alls-green allowed-skips must include "${job}" — jobs not listed here cause alls-green to fail when the job is skipped`,
      );
    }
  });

  it('verdict-check is skipped for docs-only AND dependabot[bot] PRs (issue #791)', () => {
    // Dependabot can't run the local reviewer+sign flow, so its dependency-bump
    // PRs are exempt from the attestation requirement (gated by build/test +
    // human review instead). The gate skips → and because attestation-gate is
    // listed in allowed-skips, alls-green treats skipped as success → pr-ready
    // passes. If this exemption is removed, every Dependabot PR is permanently
    // blocked on a missing envelope.
    const gate = workflow.jobs['verdict-check'];
    assert.ok(gate?.if, 'verdict-check must have an if: gating expression');
    assert.match(
      gate.if,
      /needs\.detect\.outputs\.docs_only\s*!=\s*'true'/,
      'verdict-check must still skip docs-only PRs',
    );
    assert.match(
      gate.if,
      /github\.event\.pull_request\.user\.login\s*!=\s*'dependabot\[bot\]'/,
      'verdict-check must skip dependabot[bot] PRs (issue #791)',
    );
  });

  it('AISDLC-712.1: dor-readiness-gate runs only for task-file PRs and evaluates once', () => {
    const job = workflow.jobs['dor-readiness-gate'];
    assert.ok(job, 'dor-readiness-gate job must exist');
    // Conditional wiring: no task file changed → job skipped (no new run, no wait).
    assert.match(
      job.if,
      /needs\.detect\.outputs\.tasks\s*==\s*'true'/,
      'must only run when the PR changes a backlog task file',
    );
    assert.match(
      job.if,
      /outputs\.draft\s*!=\s*'true'/,
      'must skip draft PRs like every other gate job',
    );
    const needs = Array.isArray(job.needs) ? job.needs : [job.needs];
    assert.ok(needs.includes('detect'), 'must declare needs: [detect]');
    assert.equal(job.permissions?.['pull-requests'], 'write', 'posts the violations comment');

    // detect exposes the output with the task-file filter.
    const detect = workflow.jobs['detect'];
    assert.match(String(detect.outputs?.tasks ?? ''), /tasks-filter\.outputs\.tasks/);
    const filterStep = detect.steps.find((s) => s.id === 'tasks-filter');
    assert.ok(filterStep, 'detect must have a tasks-filter step');
    assert.ok(String(filterStep.with.filters).includes(`'backlog/tasks/*.md'`));

    // The job evaluates once itself (AISDLC-834); it no longer polls a check run.
    const evalSteps = job.steps.filter((s) => /dor-evaluate/.test(s.run ?? ''));
    assert.equal(evalSteps.length, 1, 'exactly one dor-evaluate step');
    const evalStep = evalSteps[0];
    // Untrusted event data must not be interpolated into the script body.
    assert.ok(
      !/\$\{\{/.test(evalStep.run),
      'eval script must read expressions through env, not interpolate them',
    );
  });

  it('AISDLC-712.1: task-file PR needs the DoR check; no-task PR and docs-only filing PR pass', () => {
    const base = {
      detect: { result: 'success' },
      lint: { result: 'success' },
      'build-test': { result: 'skipped' },
      integration: { result: 'skipped' },
      'verdict-check': { result: 'skipped' },
      'dependency-review-gate': { result: 'skipped' },
    };
    // docs-only filing PR, DoR check passed → passes.
    assert.equal(
      allsGreenDecision({ ...base, 'dor-readiness-gate': { result: 'success' } }).passed,
      true,
    );
    // PR with no task file: gate skipped → unaffected.
    assert.equal(
      allsGreenDecision({ ...base, 'dor-readiness-gate': { result: 'skipped' } }).passed,
      true,
    );
    // DoR check failed → rollup fails.
    assert.equal(
      allsGreenDecision({ ...base, 'dor-readiness-gate': { result: 'failure' } }).passed,
      false,
    );
  });

  it('dependency-review-gate blocks high+ CVEs, covers npm + github-actions, skips non-dep PRs (issue #791)', () => {
    // Folded into pr-ready so it is a REAL blocking gate (makes Dependabot
    // auto-merge safe: a vulnerable bump fails this → pr-ready fails → no
    // auto-merge; a clean bump auto-merges). Skips for non-dep PRs (gated
    // on detect.outputs.deps). Because dependency-review-gate is listed in
    // allowed-skips, alls-green allows the skip → pr-ready passes.
    const job = workflow.jobs['dependency-review-gate'];
    assert.ok(job, 'dependency-review-gate job must exist');
    assert.match(
      job.if,
      /needs\.detect\.outputs\.deps\s*==\s*'true'/,
      'must only run when the PR touches deps/actions (skip otherwise, alls-green allows via allowed-skips)',
    );
    const reviewStep = job.steps.find(
      (s) => typeof s.uses === 'string' && s.uses.startsWith('actions/dependency-review-action@'),
    );
    assert.ok(reviewStep, 'must run actions/dependency-review-action');
    assert.equal(reviewStep.with?.['fail-on-severity'], 'high', 'must block on high+ severity');

    // detect must expose the `deps` output the gate keys off, and the deps
    // filter must cover BOTH npm manifests AND github-actions workflows
    // (the gap PR #792 security review flagged: action SHA bumps were unscanned).
    const detect = workflow.jobs['detect'];
    assert.match(
      String(detect.outputs?.deps ?? ''),
      /deps-filter\.outputs\.deps/,
      'detect must expose a `deps` output from the deps-filter step',
    );
    const depsFilter = detect.steps.find((s) => s.id === 'deps-filter');
    assert.ok(depsFilter, 'detect must have a deps-filter step');
    const filterText = String(depsFilter.with?.filters ?? '');
    assert.match(filterText, /package\.json/, 'deps filter must cover npm manifests');
    assert.match(
      filterText,
      /\.github\/workflows/,
      'deps filter must cover github-actions workflows (action bumps)',
    );
  });

  it('AISDLC-844: no coverage job; build-test runs coverage once, then the 90 percent patch gate', () => {
    assert.equal(workflow.jobs.coverage, undefined);
    const steps = workflow.jobs['build-test'].steps;
    const runs = steps.map((s) => String(s.run ?? ''));
    assert.equal(runs.filter((r) => r.trim() === 'pnpm test').length, 0);
    const cov = runs.findIndex((r) => r.trim() === 'pnpm test:coverage');
    assert.ok(cov >= 0, 'build-test must run pnpm test:coverage');
    const gate = runs.findIndex((r) => r.includes('check-pr-patch-coverage.mjs'));
    assert.ok(gate > cov, 'patch gate must run after coverage');
    assert.doesNotMatch(runs[gate], /--threshold/);
    assert.ok(workflow.jobs['pr-ready'].needs.includes('build-test'));
  });

  it('AISDLC-1562: the desktop app builds on the release PR only; the design detector runs in lint', () => {
    const job = workflow.jobs['desktop-app'];
    assert.equal(job['runs-on'], 'macos-latest');
    // AISDLC-1680 / DEC-0518: the whole condition, so no path filter or extra arm slips in.
    assert.equal(
      job.if,
      "needs.detect.outputs.draft != 'true' && github.event_name == 'pull_request' && " +
        "github.event.pull_request.head.ref == 'release-please--branches--main' && " +
        'github.event.pull_request.head.repo.full_name == github.repository',
    );

    const lint = workflow.jobs.lint;
    assert.equal(lint['runs-on'], 'ubuntu-latest');
    assert.equal(
      lint.if,
      "needs.detect.outputs.draft != 'true' && needs.detect.outputs.docs_only != 'true'",
    );
    assert.equal(lint['continue-on-error'], undefined);
    const detectSteps = lint.steps.filter((s) => /design:detect/.test(s.run ?? ''));
    assert.equal(detectSteps.length, 1);
    assert.equal(detectSteps[0].run, 'pnpm --filter @ai-sdlc/desktop-app design:detect');
    assert.equal(detectSteps[0].if, "needs.detect.outputs.desktop_app == 'true'");
    assert.equal(detectSteps[0]['continue-on-error'], undefined);
    // No desktop-app/ path, markdown included, may classify as docs-only and so skip `lint`.
    const cls = execFileSync(
      'node',
      [join(REPO_ROOT, 'scripts', 'is-docs-only-changeset.mjs'), '--class'],
      { input: 'desktop-app/README.md\n', encoding: 'utf-8' },
    );
    assert.equal(cls.trim(), 'code');

    const filter = workflow.jobs.detect.steps.find((s) => s.id === 'desktop-app-filter');
    assert.match(filter.with.filters, /desktop-app\/\*\*/);
    assert.match(filter.with.filters, /control-contract\/\*\*/);
    const skips = workflow.jobs['pr-ready'].steps
      .map((s) => String(s.with?.['allowed-skips'] ?? ''))
      .join(',');
    assert.match(skips, /desktop-app/);
    assert.ok(workflow.jobs['pr-ready'].needs.includes('desktop-app'));
    assert.ok(workflow.jobs['pr-ready'].needs.includes('lint'));
    // The Rust toolchain is installed by this job alone.
    const rustJobs = Object.entries(workflow.jobs).filter(([, j]) =>
      JSON.stringify(j.steps ?? []).includes('rustup'),
    );
    assert.deepEqual(
      rustJobs.map(([n]) => n),
      ['desktop-app'],
    );
  });

  it('AISDLC-1021: pipeline-cli tests run on macos-latest only on the release-please PR (DEC-0472), feeding pr-ready', () => {
    const job = workflow.jobs['pipeline-cli-macos'];
    assert.equal(job['runs-on'], 'macos-latest');
    assert.ok(job.needs === 'detect' || [].concat(job.needs).includes('detect'));
    assert.match(job.if, /head\.ref == 'release-please--branches--main'/);
    assert.match(job.if, /head\.repo\.full_name == github\.repository/);
    assert.doesNotMatch(job.if, /pipeline_cli|docs_only|records_only/);
    assert.equal(typeof job['timeout-minutes'], 'number');
    assert.ok(job['timeout-minutes'] > 0 && job['timeout-minutes'] <= 60);
    const filter = workflow.jobs.detect.steps.find((s) => s.id === 'pipeline-cli-filter');
    assert.match(filter.with.filters, /pipeline-cli\/\*\*/);
    assert.ok(workflow.jobs.detect.outputs.pipeline_cli);
    assert.ok(workflow.jobs['pr-ready'].needs.includes('pipeline-cli-macos'));
    const skips = workflow.jobs['pr-ready'].steps
      .map((s) => String(s.with?.['allowed-skips'] ?? ''))
      .join(',');
    assert.match(skips, /pipeline-cli-macos/);
    const runs = job.steps.map((s) => String(s.run ?? ''));
    assert.ok(runs.some((r) => r.includes('@ai-sdlc/pipeline-cli') && r.includes('test')));
  });

  it('AISDLC-1747: the pipeline canary runs on the release-please PR only (DEC-0655), feeding pr-ready', () => {
    const job = workflow.jobs['pipeline-canary'];
    assert.equal(job['runs-on'], 'macos-latest');
    assert.equal(job.needs, 'detect');
    assert.equal(
      job.if,
      "needs.detect.outputs.draft != 'true' && github.event_name == 'pull_request' && " +
        "github.event.pull_request.head.ref == 'release-please--branches--main' && " +
        'github.event.pull_request.head.repo.full_name == github.repository',
    );
    assert.ok(job['timeout-minutes'] > 0 && job['timeout-minutes'] <= 60);
    assert.equal(job['continue-on-error'], undefined);
    assert.ok(workflow.jobs['pr-ready'].needs.includes('pipeline-canary'));
    const skips = String(workflow.jobs['pr-ready'].steps[0].with['allowed-skips']).split(/[,\s]+/);
    assert.ok(skips.includes('pipeline-canary'));

    const canary = job.steps.find((s) => s.id === 'canary');
    assert.match(canary.run, /node scripts\/pipeline-canary\.mjs/);
    const fail = job.steps.find((s) => s.name === 'Fail on canary failure');
    assert.equal(fail.if, "steps.canary.outcome != 'success'");
    assert.match(fail.run, /exit 1/);

    const notify = job.steps.find((s) => s.name === 'Notify dispatch webhook');
    assert.equal(notify.env.HEAD_SHA, '${{ github.event.pull_request.head.sha }}');
    assert.match(notify.run, /--arg sha "\$HEAD_SHA"/);
    assert.doesNotMatch(notify.run, /GITHUB_SHA/);
    assert.match(notify.run, /pipeline-canary-green/);
    assert.match(notify.run, /pipeline-canary-red/);
    assert.match(notify.run, /x-hub-signature-256/);
    // Without the secrets the step is a no-op that exits 0.
    const out = execFileSync('bash', ['-e', '-c', notify.run], {
      env: { PATH: process.env.PATH, WEBHOOK_URL: '', WEBHOOK_SECRET: '' },
      encoding: 'utf-8',
    });
    assert.match(out, /no webhook configured; skipping notify/);
  });

  it('AISDLC-1747: a skipped canary passes the rollup, a failed one fails it', () => {
    assert.equal(allsGreenDecision({ 'pipeline-canary': { result: 'skipped' } }).passed, true);
    assert.equal(allsGreenDecision({ 'pipeline-canary': { result: 'failure' } }).passed, false);
  });

  it('AC #3 (docs-only): only Detect Changes + Lint & Format are required when docs_only=true', () => {
    // The build-test, integration jobs must each carry an
    // `if:` that short-circuits when detect.outputs.docs_only == 'true'.
    // Skipped jobs are treated as "passed" by alls-green (per the
    // load-bearing detail in /tmp/research-prior-art.md), so docs-only
    // PRs naturally pass the aggregator.
    for (const jobId of ['build-test', 'integration']) {
      const job = workflow.jobs[jobId];
      assert.ok(job.if, `${jobId} must have an if: gating expression`);
      assert.match(
        job.if,
        /needs\.detect\.outputs\.docs_only\s*!=\s*'true'/,
        `${jobId} must skip when docs_only=true`,
      );
      // Must depend on detect for the output to be readable.
      const needs = Array.isArray(job.needs) ? job.needs : [job.needs];
      assert.ok(needs.includes('detect'), `${jobId} must declare needs: [detect, ...]`);
    }
  });

  it('AISDLC-1760: the sandbox self-test runs one package per integration matrix entry', () => {
    const job = workflow.jobs.integration;
    assert.deepEqual(job.strategy.matrix.package, ['orchestrator', 'pipeline-cli']);
    const gate = loadYaml(resolve(dirname(WORKFLOW_PATH), '../../.ai-sdlc/untrusted-pr-gate.yaml'));
    const limit = gate.differentialTest.resourceLimits.wallClockSeconds;
    assert.ok(job['timeout-minutes'] * 60 > limit, 'job timeout must be above wallClockSeconds');
    const selfTest = job.steps.find((x) => x.name === 'Sandbox self-test (this repository)');
    assert.equal(selfTest.env.AI_SDLC_SANDBOX_SELF_PACKAGE, '${{ matrix.package }}');
    assert.doesNotMatch(selfTest.if, /matrix\./);
  });

  it('AISDLC-1988: the detect step starts the self-test per package through the script', () => {
    const step = workflow.jobs.integration.steps.find((x) => x.id === 'sandbox_changes');
    assert.equal(step.env.PACKAGE, '${{ matrix.package }}');
    const dir = mkdtempSync(join(tmpdir(), 'sandbox-trigger-'));
    const detect = (changed, pkg) => {
      const output = join(dir, 'output');
      writeFileSync(output, '');
      // `gh` is a shell function, so nothing in the temp directory is executed.
      execFileSync('bash', ['-e', '-c', `gh() { printf '%s\\n' "$CHANGED"; }\n${step.run}`], {
        cwd: REPO_ROOT,
        env: { PATH: process.env.PATH, CHANGED: changed, PACKAGE: pkg, GITHUB_OUTPUT: output },
      });
      return readFileSync(output, 'utf-8').trim();
    };
    try {
      // This file starts processes but is outside both packages.
      assert.equal(
        detect('.github/workflows/__tests__/ai-sdlc-gate.test.mjs', 'pipeline-cli'),
        'run=false',
      );
      const spawning = 'pipeline-cli/src/pipeline/sandbox-self-integration.test.ts';
      assert.equal(detect(spawning, 'orchestrator'), 'run=true');
      assert.equal(detect('package.json', 'orchestrator'), 'run=true');
      assert.equal(detect('package.json', 'pipeline-cli'), 'run=true');
      assert.equal(detect('README.md', 'pipeline-cli'), 'run=false');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('AC #3 (code/mixed): build-test runs on Node 22 (Node 20 dropped — EOL + deps require >=22.12)', () => {
    const bt = workflow.jobs['build-test'];
    assert.deepEqual(
      bt.strategy?.matrix?.['node-version']?.sort(),
      [22],
      'build-test matrix must be [22] — Node 20 dropped (EOL; commander 15 / @commitlint/cli 21 require >=22.12); matches ci.yml',
    );
    assert.equal(
      bt.strategy.matrix['node-version'].length,
      1,
      'matrix is a single supported LTS line (22); widening adds compute without protection',
    );
  });

  it('detect job classifies docs_only via scripts/is-docs-only-changeset.mjs (AISDLC-484)', () => {
    const detect = workflow.jobs.detect;
    const classify = detect.steps.find((s) => s.id === 'classify');
    assert.ok(classify, 'detect must have a step with id classify');
    assert.match(classify.run, /scripts\/is-docs-only-changeset\.mjs/);
    assert.ok(
      !detect.steps.some((s) => s.id === 'filter'),
      'the dead dorny docs_only filter step must be gone',
    );
    const raw = readFileSync(WORKFLOW_PATH, 'utf-8');
    assert.ok(!raw.includes('predicate-quantifier'), 'predicate-quantifier must not be used');
    assert.equal(detect.outputs.docs_only, '${{ steps.classify.outputs.docs_only }}');
  });

  it('classify step: full-depth checkout, SHAs via env (not interpolated), fail-safe shell', () => {
    const detect = workflow.jobs.detect;
    const checkout = detect.steps.find(
      (s) => typeof s.uses === 'string' && s.uses.startsWith('actions/checkout@'),
    );
    assert.match(checkout.uses, /^actions\/checkout@[0-9a-f]{40}/);
    assert.equal(checkout.with?.['fetch-depth'], 0);
    const classify = detect.steps.find((s) => s.id === 'classify');
    assert.equal(classify.env.BASE_SHA, '${{ github.event.pull_request.base.sha }}');
    assert.equal(classify.env.HEAD_SHA, '${{ github.event.pull_request.head.sha }}');
    assert.ok(!classify.run.includes('${{'), 'no expression interpolation inside the script');
    assert.match(classify.run, /set -euo pipefail/);
    assert.match(
      classify.run,
      /diff --name-only "\$BASE_SHA\.\.\.\$HEAD_SHA"/,
      'three-dot diff from the fork point',
    );
    assert.doesNotMatch(classify.run, /diff --name-only "\$BASE_SHA" "\$HEAD_SHA"/);
  });

  it('deps and tasks dorny filters are still present and wired to outputs', () => {
    const detect = workflow.jobs.detect;
    for (const id of ['deps-filter', 'tasks-filter']) {
      const step = detect.steps.find((s) => s.id === id);
      assert.ok(step, `${id} must remain`);
      assert.match(step.uses, /^dorny\/paths-filter@[0-9a-f]{40}$/);
    }
    assert.equal(detect.outputs.deps, '${{ steps.deps-filter.outputs.deps }}');
    assert.equal(detect.outputs.tasks, '${{ steps.tasks-filter.outputs.tasks }}');
  });

  it('AC #1 also: workflow file is valid YAML when validated by python3 + PyYAML', () => {
    // Smoke-test the verification command from the task description.
    const output = execFileSync(
      'python3',
      ['-c', 'import yaml, sys; yaml.safe_load(open(sys.argv[1])); print("ok")', WORKFLOW_PATH],
      { encoding: 'utf-8' },
    );
    assert.equal(output.trim(), 'ok');
  });
});

describe('ai-sdlc-gate.yml — aggregator decision logic (AC #4, #5)', () => {
  // These tests exercise the alls-green oracle directly with simulated
  // `needs` contexts. They lock in the SEMANTIC contract that
  // /tmp/research-prior-art.md flags as load-bearing: skipped MUST count
  // as pass, otherwise archetype-conditional gates deadlock.

  it('AC #5: docs-only PR (build-test/integration skipped) → pr-ready PASSES', () => {
    // The docs-only archetype: detect ran (success), lint ran (success),
    // the three code-gated jobs were skipped because `if:` evaluated
    // false. These jobs are in ALLOWED_SKIPS so alls-green allows skip.
    const needs = {
      detect: { result: 'success' },
      lint: { result: 'success' },
      'build-test': { result: 'skipped' },
      integration: { result: 'skipped' },
      'verdict-check': { result: 'skipped' },
      'dependency-review-gate': { result: 'skipped' },
    };
    const decision = allsGreenDecision(needs);
    assert.equal(
      decision.passed,
      true,
      `expected pass on all-green-docs-only; got: ${decision.reason}`,
    );
  });

  it('non-dep code PR (dependency-review-gate skipped) → pr-ready PASSES', () => {
    // Regression test for the PR #794 bug: adding dependency-review-gate to
    // pr-ready needs WITHOUT adding it to allowed-skips caused all non-dep
    // PRs to fail. With allowed-skips: dependency-review-gate, a skip is OK.
    const needs = {
      detect: { result: 'success' },
      lint: { result: 'success' },
      'build-test': { result: 'success' },
      integration: { result: 'success' },
      'verdict-check': { result: 'success' },
      'dependency-review-gate': { result: 'skipped' },
    };
    const decision = allsGreenDecision(needs);
    assert.equal(
      decision.passed,
      true,
      `expected pass when dependency-review-gate skips (non-dep PR); got: ${decision.reason}`,
    );
  });

  it('code PR with all jobs green → pr-ready PASSES', () => {
    const needs = {
      detect: { result: 'success' },
      lint: { result: 'success' },
      'build-test': { result: 'success' },
      integration: { result: 'success' },
    };
    assert.equal(allsGreenDecision(needs).passed, true);
  });

  it('AC #4: any single failure → pr-ready FAILS', () => {
    const needs = {
      detect: { result: 'success' },
      lint: { result: 'success' },
      'build-test': { result: 'failure' },
      integration: { result: 'success' },
    };
    const decision = allsGreenDecision(needs);
    assert.equal(decision.passed, false);
    assert.match(decision.reason, /failure/);
  });

  it('cancelled job → pr-ready FAILS (cancellations are not allowed-skips)', () => {
    // A cancellation usually means concurrency cancelled the run or a
    // human stopped it. alls-green correctly treats this as failure
    // rather than letting the aggregator pass silently.
    const needs = {
      detect: { result: 'success' },
      lint: { result: 'cancelled' },
      'build-test': { result: 'success' },
      integration: { result: 'success' },
    };
    const decision = allsGreenDecision(needs);
    assert.equal(decision.passed, false);
    assert.match(decision.reason, /cancelled/);
  });

  it('mixed-archetype PR (some skipped, some success) → pr-ready PASSES', () => {
    // E.g. fork PR where integration was skipped due to no secrets,
    // plus everything else green. Should still pass.
    const needs = {
      detect: { result: 'success' },
      lint: { result: 'success' },
      'build-test': { result: 'success' },
      integration: { result: 'skipped' }, // fork PR
    };
    assert.equal(allsGreenDecision(needs).passed, true);
  });

  it('detect/lint skipped → pr-ready FAILS (these jobs are not in allowed-skips)', () => {
    // detect and lint always run (no archetype-conditional if: guards that
    // would cause them to skip on normal PRs). If they were skipped, it
    // would indicate a workflow misconfiguration, not a valid archetype.
    // Since they're not in allowed-skips, alls-green correctly fails.
    const needs = {
      detect: { result: 'skipped' },
      lint: { result: 'skipped' },
      'build-test': { result: 'skipped' },
      integration: { result: 'skipped' },
    };
    const decision = allsGreenDecision(needs);
    assert.equal(
      decision.passed,
      false,
      'detect and lint skipping should fail since they are not in allowed-skips',
    );
  });
});

describe('ai-sdlc-gate.yml — archetype detection (AC #2, AISDLC-484)', () => {
  const SCRIPT = join(REPO_ROOT, 'scripts', 'is-docs-only-changeset.mjs');

  function classifyList(files) {
    return execFileSync('node', [SCRIPT], { encoding: 'utf-8', input: files.join('\n') }).trim();
  }

  it('spec/rfcs only -> true', () => {
    assert.equal(classifyList(['spec/rfcs/RFC-0042-foo.md']), 'true');
  });
  it('docs and backlog -> true; root *.md -> false (AISDLC-971)', () => {
    assert.equal(classifyList(['docs/operations/quality-gate.md', 'backlog/tasks/x.md']), 'true');
    assert.equal(classifyList(['README.md', 'CHANGELOG.md']), 'false');
    assert.equal(classifyList(['CLAUDE.md']), 'false');
  });
  it('mixed docs + source -> false', () => {
    assert.equal(classifyList(['docs/a.md', 'pipeline-cli/src/exec.ts']), 'false');
  });
  it('source only -> false', () => {
    assert.equal(classifyList(['pipeline-cli/src/exec.ts']), 'false');
  });
  it('empty -> false', () => {
    assert.equal(classifyList([]), 'false');
  });
  it('nested md outside docs paths -> false', () => {
    assert.equal(classifyList(['ai-sdlc-plugin/foo.md']), 'false');
  });

  describe('classify step run: script executed in a temp git repo', () => {
    let runScript;
    let repo;
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf-8' }).trim();
    before(() => {
      const wf = loadYaml(WORKFLOW_PATH);
      runScript = wf.jobs.detect.steps.find((s) => s.id === 'classify').run;
    });

    function setup() {
      repo = mkdtempSync(join(tmpdir(), 'gate-classify-'));
      mkdirSync(join(repo, 'scripts'));
      writeFileSync(join(repo, 'scripts', 'is-docs-only-changeset.mjs'), readFileSync(SCRIPT));
      // The script imports the single docs-only path definition (AISDLC-878).
      mkdirSync(join(repo, 'pipeline-cli', 'attestation-core'), { recursive: true });
      writeFileSync(
        join(repo, 'pipeline-cli', 'attestation-core', 'docs-only-paths.mjs'),
        readFileSync(join(REPO_ROOT, 'pipeline-cli', 'attestation-core', 'docs-only-paths.mjs')),
      );
      // AISDLC-867: the script also imports the trust-chain list.
      writeFileSync(
        join(repo, 'pipeline-cli', 'attestation-core', 'review-scope-core.mjs'),
        readFileSync(join(REPO_ROOT, 'pipeline-cli', 'attestation-core', 'review-scope-core.mjs')),
      );
      git('init', '-q');
      git('config', 'user.email', 't@example.com');
      git('config', 'user.name', 't');
      git('config', 'commit.gpgsign', 'false');
      writeFileSync(join(repo, 'README.md'), 'base\n');
      git('add', '-A');
      git('commit', '-q', '-m', 'base');
      return git('rev-parse', 'HEAD');
    }

    function commit(files) {
      for (const [f, c] of Object.entries(files)) {
        mkdirSync(dirname(join(repo, f)), { recursive: true });
        writeFileSync(join(repo, f), c);
      }
      git('add', '-A');
      git('commit', '-q', '-m', 'change');
      return git('rev-parse', 'HEAD');
    }

    function run(base, head) {
      const out = join(repo, '..', `gh-out-${Date.now()}-${Math.random()}`);
      writeFileSync(out, '');
      execFileSync('bash', ['-c', runScript], {
        cwd: repo,
        env: {
          ...process.env,
          BASE_SHA: base,
          HEAD_SHA: head,
          GITHUB_OUTPUT: out,
          RUNNER_TEMP: realpathSync(tmpdir()),
        },
        encoding: 'utf-8',
      });
      const text = readFileSync(out, 'utf-8');
      rmSync(out, { force: true });
      return text.trim();
    }

    function runRecords(base, head) {
      return run(base, head)
        .split('\n')
        .find((l) => l.startsWith('records_only='));
    }

    it('records-only commit -> docs_only=false, records_only=true (AISDLC-867)', () => {
      try {
        const base = setup();
        const head = commit({ 'backlog/config.yml': 'x', 'spec/notes/a.json': '{}' });
        assert.equal(run(base, head).split('\n')[0], 'docs_only=false');
        assert.equal(runRecords(base, head), 'records_only=true');
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    });

    it('records plus workflow file -> records_only=false (AISDLC-867)', () => {
      try {
        const base = setup();
        const head = commit({ 'backlog/config.yml': 'x', '.github/workflows/a.yml': 'x' });
        assert.equal(runRecords(base, head), 'records_only=false');
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    });

    it('unavailable base -> records_only=false (AISDLC-867)', () => {
      try {
        setup();
        const head = commit({ 'backlog/config.yml': 'x' });
        assert.equal(runRecords('0'.repeat(40), head), 'records_only=false');
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    });

    it('docs-only commit -> docs_only=true', () => {
      try {
        const base = setup();
        const head = commit({ 'docs/a.md': 'x' });
        assert.equal(run(base, head).split('\n')[0], 'docs_only=true');
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    });

    it('mixed commit -> docs_only=false', () => {
      try {
        const base = setup();
        const head = commit({ 'docs/a.md': 'x', 'src/a.ts': 'x' });
        assert.equal(run(base, head).split('\n')[0], 'docs_only=false');
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    });

    it('unavailable base on a PR -> docs_only=false (never true)', () => {
      try {
        setup();
        const head = commit({ 'docs/a.md': 'x' });
        assert.equal(run('0'.repeat(40), head).split('\n')[0], 'docs_only=false');
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    });

    it('no base sha (non-PR) falls back to ls-files', () => {
      try {
        setup();
        const head = commit({ 'src/a.ts': 'x' });
        assert.equal(run('', head).split('\n')[0], 'docs_only=false');
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    });
  });
});

describe('ai-sdlc-gate.yml — coexistence with legacy workflows (AISDLC-140 sub-1 vs sub-3)', () => {
  it('runs ADDITIVELY — does not modify or remove legacy workflows', () => {
    // Sub-1 ships only the new aggregator. The cutover (sub-3) is an
    // operator action: change branch protection to require ai-sdlc/pr-ready
    // and remove the legacy required checks. This test asserts the
    // legacy workflows are still present so a regression that quietly
    // deletes them as part of sub-1 fails fast.
    for (const legacy of ['ci.yml', 'ai-sdlc-review.yml']) {
      const path = join(REPO_ROOT, '.github', 'workflows', legacy);
      const contents = readFileSync(path, 'utf-8');
      assert.ok(contents.length > 0, `${legacy} must still exist (cutover is sub-3, not sub-1)`);
    }
  });
});

describe('rfc:check runs check-rfc-docs in the gate (AISDLC-856)', () => {
  it('runs pnpm rfc:check, which invokes check-rfc-docs.mjs', () => {
    const wf = loadYaml(WORKFLOW_PATH);
    const runs = Object.values(wf.jobs).flatMap((j) => (j.steps ?? []).map((x) => x.run ?? ''));
    assert.ok(runs.some((r) => /pnpm rfc:check/.test(r)));
    const pkg = JSON.parse(
      readFileSync(new URL('../../../package.json', import.meta.url), 'utf-8'),
    );
    assert.match(pkg.scripts['rfc:check'], /node scripts\/check-rfc-docs\.mjs/);
  });
});

describe('governance-gate (AISDLC-764)', () => {
  const wf = loadYaml(WORKFLOW_PATH);
  const job = wf.jobs['governance-gate'];
  const steps = JSON.stringify(job.steps);

  it('is a required input of the pr-ready rollup and is not an allowed skip', () => {
    assert.ok(wf.jobs['pr-ready'].needs.includes('governance-gate'));
    const allowed = wf.jobs['pr-ready'].steps[0].with['allowed-skips'];
    assert.ok(!/governance-gate/.test(allowed));
  });
  it('checks out full history and runs the PR checks and the OQ scan', () => {
    assert.equal(job.steps[0].with['fetch-depth'], 0);
    assert.match(steps, /scripts\/check-pr-governance\.mjs\\" all/);
    assert.match(steps, /scripts\/check-rfc-docs\.mjs\\" --oq-scan/);
    assert.match(steps, /--docs-only/);
  });
  it('runs the checkers from the base commit, degrading to head copies with a warning', () => {
    const select = job.steps.find((x) => /trusted checker scripts/i.test(x.name ?? ''));
    assert.ok(select, 'a trusted-script selection step exists');
    assert.match(select.run, /git archive "\$BASE_SHA" scripts pipeline-cli\/attestation-core/);
    assert.match(select.run, /::warning::base commit lacks the governance checkers/);
    assert.ok(!/node scripts\/check-(pr-governance|rfc-docs)/.test(steps));
  });
  it('passes repo identity so the release-please exemption is not branch-name only', () => {
    assert.match(steps, /--head-repo/);
    assert.match(steps, /--base-repo/);
    assert.match(steps, /github\.event\.pull_request\.head\.repo\.full_name/);
  });
  it('fetches approving reviews itself and never trusts PR body text for OQ approval', () => {
    const oq = job.steps.find((x) => /Open Questions/.test(x.name ?? ''));
    assert.match(oq.run, /gh api --paginate "repos\/\$REPO\/pulls\/\$PR_NUMBER\/reviews"/);
    assert.match(oq.run, /--approving-logins-file/);
    assert.match(oq.run, /--pr-author/);
    assert.ok(!/pr-body|PR_BODY/.test(JSON.stringify(oq)));
    assert.equal(job.permissions['pull-requests'], 'read');
  });
  it('passes untrusted PR text through env, never inline in the script', () => {
    const run = job.steps.map((s) => s.run ?? '').join('\n');
    assert.ok(!/\$\{\{\s*github\.event\.pull_request\.(title|body)/.test(run));
  });
});

// ── RFC-0061 Phase 2 (AISDLC-1172): the verdict-check job replaces the v6 attestation gate ──
describe('AISDLC-1195: verdict-check skips only the exact release-please branch', () => {
  const raw = readFileSync(new URL('../ai-sdlc-gate.yml', import.meta.url), 'utf8');
  it('matches the exact branch, never a release-please-- prefix', () => {
    assert.ok(!/startsWith\([^)]*release-please--/.test(raw));
    assert.match(raw, /head\.ref != 'release-please--branches--main'/);
  });
});

describe('AISDLC-1172: verdict-check job feeds pr-ready and posts ai-sdlc/attestation', () => {
  let wf;
  let raw;
  before(() => {
    wf = loadYaml(WORKFLOW_PATH);
    raw = readFileSync(WORKFLOW_PATH, 'utf-8');
  });

  it('the v6 attestation-gate and the shadow job are gone, with attestation-post.yml', () => {
    assert.equal(wf.jobs['attestation-gate'], undefined);
    assert.equal(wf.jobs['review-verdict-shadow'], undefined);
    assert.equal(existsSync(resolve(dirname(WORKFLOW_PATH), 'attestation-post.yml')), false);
    assert.doesNotMatch(raw, /verify-attestation\.mjs/);
    assert.doesNotMatch(raw, /ai-sdlc\/review-verdict/);
  });

  it('is in the pr-ready needs list and allowed-skips (AC-1)', () => {
    assert.ok(wf.jobs['pr-ready'].needs.includes('verdict-check'));
    const allowed = String(
      wf.jobs['pr-ready'].steps.find((st) => /alls-green/.test(String(st.uses ?? ''))).with[
        'allowed-skips'
      ],
    );
    assert.match(allowed, /verdict-check/);
  });

  it('runs the verdict-check CLI, which fails the job when there is no valid record', () => {
    const run = wf.jobs['verdict-check'].steps.map((st) => String(st.run ?? '')).join('\n');
    assert.match(run, /cli-attestation\.mjs verdict-check/);
    assert.match(run, /--post-status/);
    // AISDLC-1194: carry-forward filters by PR; the base-checkout comment must stay.
    assert.match(run, /--pull-request "\$PR_NUMBER"/);
    assert.match(raw, /BASE tree's CLI \(trusted code, checked out from base\.sha\)/);
    assert.doesNotMatch(wf.jobs['verdict-check'].continue_on_error ?? '', /true/);
    assert.equal(wf.jobs['verdict-check'].permissions.statuses, 'write');
  });

  it('skips docs-only, records-only, draft and dependabot PRs at job level', () => {
    const cond = String(wf.jobs['verdict-check'].if);
    assert.match(cond, /docs_only\s*!=\s*'true'/);
    assert.match(cond, /records_only\s*!=\s*'true'/);
    assert.match(cond, /dependabot\[bot\]/);
    assert.match(cond, /outputs\.draft\s*!=\s*'true'/);
  });

  it('checks out the BASE sha and fetches the head as data only, validating sha and repo first', () => {
    const job = wf.jobs['verdict-check'];
    const checkout = job.steps.find((st) => /actions\/checkout/.test(String(st.uses ?? '')));
    assert.equal(checkout.with.ref, '${{ github.event.pull_request.base.sha }}');
    const step = job.steps.find((st) => /head as DATA/.test(String(st.name ?? '')));
    assert.ok(step);
    const run = String(step.run);
    assert.doesNotMatch(run, /\$\{\{/);
    const shaCheck = run.indexOf('unexpected head sha');
    const repoCheck = run.indexOf('unexpected head repository name');
    assert.ok(shaCheck > -1 && repoCheck > shaCheck && run.indexOf('git fetch') > repoCheck);
  });

  it('gate workflow keeps a single pull_request trigger', () => {
    const on = wf.on ?? wf[true];
    assert.deepEqual(Object.keys(on), ['pull_request']);
  });
});

describe('ai-sdlc-gate.yml — typecheck job (AISDLC-631.5)', () => {
  it('runs pnpm typecheck, skips on docs-only/records-only, and is in the rollup', () => {
    const job = workflow.jobs.typecheck;
    assert.ok(job, 'typecheck job exists');
    assert.ok(job.steps.some((s) => s.run === 'node scripts/typecheck-workspace.mjs'));
    assert.match(String(job.if), /docs_only/);
    assert.match(String(job.if), /records_only/);
    const rollup = workflow.jobs['pr-ready'];
    assert.ok(rollup.needs.includes('typecheck'));
    const allowed = rollup.steps.find((s) => s.uses?.startsWith('re-actors/alls-green'));
    assert.match(String(allowed.with['allowed-skips']), /typecheck/);
  });
});

describe('ai-sdlc-gate.yml — records-only fast lane (AISDLC-867)', () => {
  const SKIPPED = ['build-test', 'integration', 'verdict-check'];
  const RUNS = ['backlog-drift', 'dor-readiness-gate', 'governance-gate', 'lint'];

  it('detect exports records_only', () => {
    assert.equal(
      workflow.jobs.detect.outputs.records_only,
      '${{ steps.classify.outputs.records_only }}',
    );
  });

  it('build, integration, attestation and independence skip when records_only', () => {
    for (const id of SKIPPED) {
      assert.match(
        String(workflow.jobs[id].if),
        /needs\.detect\.outputs\.records_only\s*!=\s*'true'/,
        `${id} must skip on the records-only lane`,
      );
    }
  });

  it('format and drift, DoR and governance checks do not skip on records_only', () => {
    for (const id of RUNS) {
      assert.doesNotMatch(String(workflow.jobs[id].if ?? ''), /records_only/, `${id} must run`);
    }
    assert.match(String(workflow.jobs.lint.if), /docs_only/);
  });

  it('ai-sdlc/pr-ready still posts: always() and every skipped job is allowed', () => {
    const rollup = workflow.jobs['pr-ready'];
    assert.equal(rollup.name, 'ai-sdlc/pr-ready');
    assert.match(String(rollup.if), /always\(\)/);
    for (const id of SKIPPED) assert.ok(ALLOWED_SKIPS.has(id), `${id} must be an allowed skip`);
    const needs = Object.fromEntries(
      rollup.needs.map((n) => [n, { result: SKIPPED.includes(n) ? 'skipped' : 'success' }]),
    );
    assert.equal(allsGreenDecision(needs).passed, true);
  });
});

describe('AISDLC-1301: draft decision comes from the live state', () => {
  const wf = loadYaml(WORKFLOW_PATH);

  it('no job or step condition reads the event payload draft flag', () => {
    for (const [id, job] of Object.entries(wf.jobs)) {
      assert.doesNotMatch(String(job.if ?? ''), /pull_request\.draft/, `${id} job if`);
      for (const st of job.steps ?? []) {
        assert.doesNotMatch(String(st.if ?? ''), /pull_request\.draft/, `${id} step if`);
      }
    }
  });

  it('detect reads the API in one step first and a failed read fails the job', () => {
    const first = wf.jobs.detect.steps[0];
    assert.equal(first.id, 'live');
    assert.equal(first.if, undefined);
    assert.match(first.run, /gh api "repos\/\$REPO\/pulls\/\$PR_NUMBER" --jq '\.draft'/);
    assert.match(first.run, /set -euo pipefail/);
    assert.match(first.run, /exit 1/);
    assert.equal(wf.jobs.detect.if, undefined, 'detect must always run');
    assert.equal(wf.jobs.detect.outputs.draft, '${{ steps.live.outputs.draft }}');
    for (const st of wf.jobs.detect.steps.slice(1)) {
      assert.match(String(st.if), /steps\.live\.outputs\.draft != 'true'/);
    }
  });

  it('a draft starts no job and the pr-ready rollup runs whenever the live state is ready', () => {
    for (const [id, job] of Object.entries(wf.jobs)) {
      if (id === 'detect') continue;
      assert.ok([].concat(job.needs).includes('detect'), `${id} must need detect`);
      assert.match(String(job.if), /needs\.detect\.outputs\.draft != 'true'/, `${id} if`);
    }
    const agg = wf.jobs['pr-ready'];
    assert.match(String(agg.if), /always\(\)/);
    assert.ok(agg.needs.includes('detect'), 'a failed read must fail the rollup');
    assert.ok(
      !/allowed-skips[\s\S]*\bdetect\b/.test(JSON.stringify(agg.steps[0].with['allowed-skips'])),
    );
  });
});

// AISDLC-1540: Dependabot Go bumps must not need a human `go mod tidy` of sdk-go/operator.
describe('test-go operator module (AISDLC-1540)', () => {
  const wf = () => loadYaml(WORKFLOW_PATH);
  const steps = () => wf().jobs['test-go'].steps;

  it('tests the operator with -mod=mod so a stale indirect requirement does not fail', () => {
    const step = steps().find((s) => s.name === 'Test sdk-go/operator');
    assert.ok(step);
    assert.match(step.run, /go test -mod=mod /);
  });

  it('keeps a tidy check for non-Dependabot PRs that names the fix', () => {
    const step = steps().find((s) => /go\.mod is tidy/.test(s.name ?? ''));
    assert.ok(step);
    assert.match(step.if, /github\.actor != 'dependabot\[bot\]'/);
    assert.match(step.run, /go mod tidy -diff/);
    assert.match(step.run, /cd sdk-go\/operator && go mod tidy/);
  });

  it('never uses pull_request_target nor pushes from the Go job', () => {
    const text = readFileSync(WORKFLOW_PATH, 'utf-8');
    assert.ok(!/^\s*pull_request_target:/m.test(text));
    assert.ok(!/git push/.test(JSON.stringify(steps())));
  });
});

describe('AISDLC-1844: a finished pull request is tested once', () => {
  let wf;
  before(() => {
    wf = loadYaml(WORKFLOW_PATH);
  });

  /**
   * GitHub's concurrency rule for runs of one group, in creation order: with
   * `cancel-in-progress` true a new run cancels the unfinished older one. A run
   * reads the live draft state at its start and does the full work unless draft.
   */
  function fullRuns(runs) {
    assert.equal(wf.concurrency['cancel-in-progress'], true);
    assert.doesNotMatch(wf.concurrency.group, /event\.action|head\.sha|run_id/);
    const done = [];
    let active;
    for (const run of runs) {
      assert.ok((wf.on ?? wf[true]).pull_request.types.includes(run.action), run.action);
      if (active) done.push({ ...active, cancelled: active.endsAt > run.createdAt });
      active = { ...run, endsAt: run.createdAt + (run.liveDraft ? 1 : 13) };
    }
    done.push({ ...active, cancelled: false });
    return done.filter((r) => !r.cancelled && !r.liveDraft).map((r) => r.action);
  }

  for (const order of [
    ['synchronize', 'ready_for_review'],
    ['ready_for_review', 'synchronize'],
  ]) {
    it(`push then ready, runs created ${order.join(' then ')}: one full run`, () => {
      const runs = order.map((action, i) => ({ action, createdAt: i * 0.1 }));
      assert.deepEqual(fullRuns(runs), [order[1]]);
    });
  }

  it('a draft that stays a while and is then marked ready still gets a full run', () => {
    const runs = [
      { action: 'synchronize', createdAt: 0, liveDraft: true },
      { action: 'ready_for_review', createdAt: 60 },
    ];
    assert.deepEqual(fullRuns(runs), ['ready_for_review']);
    assert.match(wf.jobs['build-test'].if, /needs\.detect\.outputs\.draft != 'true'/);
  });

  it('a cancelled run fails the rollup even when the aggregator passed', () => {
    const rollup = wf.jobs['pr-ready'];
    const guard = rollup.steps.find((step) => step.if === 'cancelled()');
    assert.match(rollup.if, /always\(\)/);
    assert.match(guard.run, /exit 1/);
    assert.equal(guard['continue-on-error'], undefined);
  });
});
