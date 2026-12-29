/**
 * Tests for `.github/workflows/untrusted-pr-gate.yml` — RFC-0043 Phase 5 (AISDLC-501).
 *
 * Verifies the UCVG workflow structure, AISDLC-381 fork-PR safety compliance,
 * 4-stage orchestration wiring, feature-flag behavior, deployment mode switching,
 * and degradation path.
 *
 * ## Test coverage
 *   AC#1 — workflow triggers on pull_request_target (AISDLC-381 fork-PR hardening)
 *   AC#1 — AISDLC-381 5-point safety guard documented inline
 *   AC#2 — 4-stage orchestration: classify-and-gate → sandbox-and-review → clean-room-sign
 *   AC#3 — composes with ai-sdlc/pr-ready rollup (does NOT replace existing checks)
 *   AC#4 — deployment: local|ci config respected
 *   AC#5 — CI deployment mode: reviewers run inside CI-side OpenShell sandbox
 *   AC#6 — local opt-in mode: workflow detects deployment: local, hands off
 *   AC#7 — AI_SDLC_UNTRUSTED_PR_GATE feature flag (off / on behavior)
 *   AC#8 — degradation path: missing OpenShell → Stage 0/1 still run; operator message
 *   AC#9 — Decision: untrusted-pr-gate-degraded-mode emitted via RFC-0035 G0
 *   AC#11 — Stage 1 blocks protected-path mutations (zero LLM, zero sandbox spend)
 *
 * ## Hermetic test invariant (fork-PR safety guard #3)
 *   This test file MUST NOT execute anything from `pr-content/` or import fork code.
 *   All assertions are structural (YAML parse + raw text scan).
 *
 * Run with: node --test .github/workflows/__tests__/untrusted-pr-gate.test.mjs
 */

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  chmodSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKFLOWS_DIR = resolve(__dirname, '..');
const WORKFLOW_NAME = 'untrusted-pr-gate.yml';
const WORKFLOW_PATH = resolve(WORKFLOWS_DIR, WORKFLOW_NAME);

// Load YAML via python3 (matches the pattern used in fork-pr-safety.test.mjs,
// ai-sdlc-gate.test.mjs etc. — avoids requiring pnpm install to have run first).
function loadYaml(path) {
  const json = execFileSync(
    'python3',
    ['-c', 'import sys, yaml, json; print(json.dumps(yaml.safe_load(open(sys.argv[1]))))', path],
    { encoding: 'utf-8' },
  );
  return JSON.parse(json);
}

// Resolve the `on:` triggers under either key (PyYAML's `on` quirk).
function getTriggers(wf) {
  return wf.on ?? wf[true] ?? wf['on'] ?? {};
}

// Flatten every `steps:` block of every job in a workflow into a flat array.
function allSteps(wf) {
  const out = [];
  for (const [jobId, job] of Object.entries(wf.jobs ?? {})) {
    for (const step of job.steps ?? []) {
      out.push({ jobId, step });
    }
  }
  return out;
}

// Extract every checkout step.
function checkoutSteps(wf) {
  return allSteps(wf)
    .filter(
      ({ step }) => typeof step.uses === 'string' && step.uses.startsWith('actions/checkout@'),
    )
    .map(({ jobId, step }) => ({
      jobId,
      ref: step.with?.ref,
      path: step.with?.path,
      persistCredentials: step.with?.['persist-credentials'],
      stepName: step.name,
    }));
}

// Raw text of the workflow file (for comment-based assertions).
const raw = readFileSync(WORKFLOW_PATH, 'utf-8');

let wf;
before(() => {
  wf = loadYaml(WORKFLOW_PATH);
});

// ── AC#1: Trigger + AISDLC-381 fork-PR hardening ─────────────────────────────

describe('AC#1 — trigger on pull_request_target (AISDLC-381 fork-PR hardening)', () => {
  it('workflow triggers on pull_request_target', () => {
    const triggers = getTriggers(wf);
    assert.ok(
      'pull_request_target' in triggers,
      `${WORKFLOW_NAME} must declare a 'pull_request_target' trigger for fork-PR support (AISDLC-381)`,
    );
  });

  it('pull_request_target includes opened, synchronize, reopened, ready_for_review', () => {
    const triggers = getTriggers(wf);
    const prtTypes = triggers.pull_request_target?.types ?? [];
    for (const type of ['opened', 'synchronize', 'reopened', 'ready_for_review']) {
      assert.ok(prtTypes.includes(type), `pull_request_target must include type '${type}'`);
    }
  });

  it('workflow mentions AISDLC-381 in inline comments', () => {
    assert.match(
      raw,
      /AISDLC-381/,
      `${WORKFLOW_NAME} must reference AISDLC-381 in inline comments`,
    );
  });

  it('workflow documents the 5-point safety guard', () => {
    assert.match(
      raw,
      /5-point safety guard/i,
      `${WORKFLOW_NAME} must reference the 5-point safety guard (AISDLC-381)`,
    );
  });

  it('workflow references cli-hierarchy.md', () => {
    assert.match(
      raw,
      /cli-hierarchy\.md/,
      `${WORKFLOW_NAME} must point readers to docs/operations/cli-hierarchy.md`,
    );
  });
});

// ── AISDLC-381 fork-PR safety guards ─────────────────────────────────────────

describe('AISDLC-381 fork-PR safety: guard #1 — workflow logic uses target main checkout', () => {
  it('every job that has checkouts: first checkout has no ref (defaults to target main)', () => {
    const checkouts = checkoutSteps(wf);
    const byJob = new Map();
    for (const c of checkouts) {
      if (!byJob.has(c.jobId)) byJob.set(c.jobId, []);
      byJob.get(c.jobId).push(c);
    }
    for (const [jobId, list] of byJob) {
      assert.equal(
        list[0].ref,
        undefined,
        `job '${jobId}' first checkout MUST NOT pin ref: — pull_request_target defaults to target main (fork-PR safety guard #1)`,
      );
    }
  });
});

// AISDLC-704.6: the fork head is never checked out. `pr-content/` is a
// job-created git directory that receives base + head git OBJECTS via fetch.
const FETCH_STEP_RE = /Fetch fork PR git objects into data-only pr-content/;
function fetchSteps() {
  return allSteps(wf).filter(({ step }) => FETCH_STEP_RE.test(String(step.name ?? '')));
}

describe('AISDLC-704.6 fork-PR safety: guard #2 — fork head is never checked out', () => {
  it('no actions/checkout pins the PR head, targets a fork repo, or writes pr-content/', () => {
    for (const { jobId, step } of allSteps(wf)) {
      if (typeof step.uses === 'string' && step.uses.startsWith('actions/checkout@')) {
        const w = step.with ?? {};
        assert.equal(w.ref, undefined, `job '${jobId}': checkout must not pin a ref`);
        assert.equal(w.repository, undefined, `job '${jobId}': checkout must not target a fork`);
        assert.equal(w.path, undefined, `job '${jobId}': no sandbox-path checkout`);
        assert.equal(w['allow-unsafe-pr-checkout'], undefined, `job '${jobId}'`);
      }
    }
  });

  it('both the gate job and the sandbox job fetch fork objects into pr-content/', () => {
    const jobs = fetchSteps().map(({ jobId }) => jobId);
    assert.deepEqual(jobs.sort(), ['classify-and-gate', 'sandbox-and-review']);
  });

  it('fetch steps bind repos/shas through env and validate them (no inline expressions)', () => {
    for (const { jobId, step } of fetchSteps()) {
      const run = String(step.run);
      assert.equal(step.env.HEAD_SHA, '${{ github.event.pull_request.head.sha }}');
      assert.equal(step.env.BASE_SHA, '${{ github.event.pull_request.base.sha }}');
      assert.equal(step.env.HEAD_REPO_FULL, '${{ github.event.pull_request.head.repo.full_name }}');
      assert.equal(step.env.BASE_REPO_FULL, '${{ github.repository }}');
      assert.ok(!/\$\{\{/.test(run), `job '${jobId}': run: must not interpolate expressions`);
      assert.ok(run.includes('=~ ^[0-9a-f]{40}$'), `job '${jobId}': shas must be hex-validated`);
      assert.ok(
        run.includes('"$HEAD_REPO_FULL" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$'),
        `job '${jobId}': head repo name must be pattern-validated`,
      );
      assert.ok(
        run.indexOf('unexpected sha') < run.indexOf('git init'),
        `job '${jobId}': validation must precede any fetch`,
      );
    }
  });

  it('fetches objects only: git init + fetch, never a working-tree checkout or clone', () => {
    for (const { jobId, step } of fetchSteps()) {
      const run = String(step.run);
      assert.match(run, /git init --quiet pr-content/, `job '${jobId}'`);
      assert.match(run, /git -C pr-content fetch --no-tags/, `job '${jobId}'`);
      assert.doesNotMatch(run, /\bgit\s+(-C\s+\S+\s+)?(checkout|clone|switch|pull|merge)\b/);
    }
  });
});

describe('AISDLC-381 fork-PR safety: guard #3 — no execution against pr-content/', () => {
  const FORBIDDEN_RUN_PATTERNS = [
    { re: /\bcd\s+pr-content/, desc: 'cd into pr-content/ (execution context switch)' },
    { re: /pnpm\s+install[^\n]*pr-content/, desc: 'pnpm install against pr-content/' },
    { re: /pnpm\s+build[^\n]*pr-content/, desc: 'pnpm build against pr-content/' },
    { re: /\bnode\s+pr-content\//, desc: 'node invocation against pr-content/' },
    { re: /\brun:\s*\.\/pr-content\//, desc: 'run: ./pr-content/<script>' },
  ];

  it('no `run:` script executes fork content from pr-content/', () => {
    const steps = allSteps(wf);
    for (const { jobId, step } of steps) {
      const run = String(step.run ?? '');
      if (!run) continue;
      for (const { re, desc } of FORBIDDEN_RUN_PATTERNS) {
        assert.doesNotMatch(
          run,
          re,
          `${WORKFLOW_NAME} job '${jobId}' step '${step.name ?? '<unnamed>'}' must NOT: ${desc}`,
        );
      }
    }
  });

  it('no `uses:` reference points into pr-content/ (no fork-provided actions)', () => {
    const steps = allSteps(wf);
    for (const { jobId, step } of steps) {
      const uses = String(step.uses ?? '');
      if (!uses) continue;
      assert.doesNotMatch(
        uses,
        /^\.\/pr-content\//,
        `${WORKFLOW_NAME} job '${jobId}' step '${step.name ?? '<unnamed>'}' must NOT use: ./pr-content/<action>`,
      );
    }
  });

  it('no step sets working-directory into pr-content/', () => {
    const steps = allSteps(wf);
    for (const { jobId, step } of steps) {
      const wd = step['working-directory'];
      if (wd !== undefined) {
        assert.doesNotMatch(
          String(wd),
          /^pr-content/,
          `${WORKFLOW_NAME} job '${jobId}' step '${step.name ?? '<unnamed>'}' must NOT set working-directory into pr-content/`,
        );
      }
    }
  });
});

describe('AISDLC-381 fork-PR safety: guard #5 — no signing keys in fork-PR workflow', () => {
  const FORBIDDEN_SECRETS = [
    /AI_SDLC_ATTESTATION_PRIVATE_KEY/i,
    /\bNPM_TOKEN\b/i,
    /\bAWS_/i,
    /\bGCP_/i,
  ];

  it('workflow does NOT reference signing keys / publish tokens in non-comment lines', () => {
    // Only check non-comment lines (signing keys in YAML comments are OK —
    // they document what is NOT present).
    const lines = raw.split('\n');
    for (const line of lines) {
      const trimmed = line.replace(/^\s+/, '');
      if (trimmed.startsWith('#') || trimmed.startsWith('//')) continue;
      for (const re of FORBIDDEN_SECRETS) {
        assert.doesNotMatch(
          line,
          re,
          `${WORKFLOW_NAME} must NOT reference signing keys / publish tokens in non-comment lines (fork-PR safety guard #5)`,
        );
      }
    }
  });
});

// ── AC#2: 4-stage orchestration ───────────────────────────────────────────────

describe('AC#2 — 4-stage orchestration job structure', () => {
  it('workflow has classify-and-gate job (Stage 0+1)', () => {
    assert.ok(
      'classify-and-gate' in (wf.jobs ?? {}),
      `${WORKFLOW_NAME} must have a 'classify-and-gate' job for Stage 0+1`,
    );
  });

  it('workflow has sandbox-and-review job (Stage 2/3)', () => {
    assert.ok(
      'sandbox-and-review' in (wf.jobs ?? {}),
      `${WORKFLOW_NAME} must have a 'sandbox-and-review' job for Stage 2/3`,
    );
  });

  it('workflow has clean-room-sign job (Stage 4)', () => {
    assert.ok(
      'clean-room-sign' in (wf.jobs ?? {}),
      `${WORKFLOW_NAME} must have a 'clean-room-sign' job for Stage 4`,
    );
  });

  it('sandbox-and-review needs classify-and-gate (pipeline halt at first abort)', () => {
    const sandboxJob = wf.jobs?.['sandbox-and-review'];
    const needs = Array.isArray(sandboxJob?.needs) ? sandboxJob.needs : [sandboxJob?.needs];
    assert.ok(
      needs.includes('classify-and-gate'),
      `sandbox-and-review must need classify-and-gate so it only runs after Stage 0+1 passes`,
    );
  });

  it('clean-room-sign needs sandbox-and-review (Stage 4 after Stage 2/3)', () => {
    const signJob = wf.jobs?.['clean-room-sign'];
    const needs = Array.isArray(signJob?.needs) ? signJob.needs : [signJob?.needs];
    assert.ok(
      needs.includes('sandbox-and-review'),
      `clean-room-sign must need sandbox-and-review so Stage 4 only runs after Stage 2/3 succeeds`,
    );
  });

  it('clean-room-sign has an if: gate_outcome == pass condition', () => {
    const signJob = wf.jobs?.['clean-room-sign'];
    const cond = String(signJob?.if ?? '');
    assert.match(
      cond,
      /gate_outcome.*pass|pass.*gate_outcome/,
      `clean-room-sign must guard on gate_outcome == 'pass' so it does not run after a Stage 1 abort`,
    );
  });
});

// ── AC#3: Composes with ai-sdlc/pr-ready ──────────────────────────────────────

describe('AC#3 — composes with ai-sdlc/pr-ready rollup (does NOT replace)', () => {
  it('workflow posts ai-sdlc/untrusted-pr-gate status (does not overwrite ai-sdlc/pr-ready)', () => {
    assert.match(
      raw,
      /ai-sdlc\/untrusted-pr-gate/,
      `${WORKFLOW_NAME} must post 'ai-sdlc/untrusted-pr-gate' status context (not ai-sdlc/pr-ready)`,
    );
    // Must NOT claim to post or set the ai-sdlc/pr-ready context.
    // (We don't assert absence of the string in comments — only that the workflow
    //  doesn't SET a status context named ai-sdlc/pr-ready.)
    const nonCommentLines = raw
      .split('\n')
      .filter((l) => !/^\s*#/.test(l))
      .join('\n');
    assert.doesNotMatch(
      nonCommentLines,
      /context:.*ai-sdlc\/pr-ready/,
      `${WORKFLOW_NAME} must NOT post ai-sdlc/pr-ready status — it should only post ai-sdlc/untrusted-pr-gate`,
    );
  });
});

// ── AC#4: deployment: local|ci ────────────────────────────────────────────────

describe('AC#4 — deployment: local|ci config respected; default ci (OQ-2 resolution)', () => {
  it('classify-and-gate reads deployment mode from .ai-sdlc/untrusted-pr-gate.yaml', () => {
    assert.match(
      raw,
      /untrusted-pr-gate\.yaml/,
      `${WORKFLOW_NAME} must read .ai-sdlc/untrusted-pr-gate.yaml for deployment mode`,
    );
  });

  it('deployment mode defaults to ci when config is absent', () => {
    // Verify the workflow has a default fallback to 'ci'.
    assert.match(
      raw,
      /deployment.*ci|ci.*deployment/,
      `${WORKFLOW_NAME} must default deployment mode to 'ci' (OQ-2 resolution)`,
    );
  });

  it('workflow detects deployment: local and hands off', () => {
    assert.match(
      raw,
      /deployment.*local|local.*deployment/,
      `${WORKFLOW_NAME} must detect deployment: local mode (AC#6)`,
    );
  });
});

// ── AC#5: CI deployment mode ──────────────────────────────────────────────────

describe('AC#5 — CI deployment mode: reviewers in CI-side Docker sandbox (DockerSandboxDriver)', () => {
  it('sandbox-and-review job uses sandbox-run CLI', () => {
    assert.match(
      raw,
      /sandbox-run/,
      `${WORKFLOW_NAME} must invoke sandbox-run subcommand for CI deployment mode`,
    );
  });

  it('signing key is explicitly absent from sandbox-and-review job (credential withholding)', () => {
    // The comment "SIGNING KEY IS INTENTIONALLY ABSENT" or equivalent must appear.
    assert.match(
      raw,
      /SIGNING KEY.*ABSENT|signing.*key.*absent|INTENTIONALLY ABSENT/i,
      `${WORKFLOW_NAME} must document that the signing key is withheld from the sandbox job`,
    );
  });
});

// ── AC#6: local opt-in mode ───────────────────────────────────────────────────

describe('AC#6 — local opt-in: workflow detects deployment: local and hands off', () => {
  it('local-review subcommand is referenced in the workflow', () => {
    assert.match(
      raw,
      /local-review/,
      `${WORKFLOW_NAME} must reference the local-review subcommand for deployment: local mode`,
    );
  });
});

// ── AC#7: Feature flag ────────────────────────────────────────────────────────

describe('AC#7 — AI_SDLC_UNTRUSTED_PR_GATE feature flag (default off)', () => {
  it('workflow reads AI_SDLC_UNTRUSTED_PR_GATE or GATE_FLAG env var', () => {
    assert.match(
      raw,
      /AI_SDLC_UNTRUSTED_PR_GATE|GATE_FLAG/,
      `${WORKFLOW_NAME} must read the AI_SDLC_UNTRUSTED_PR_GATE feature flag`,
    );
  });

  it('flag-off path produces a status (flag-off-status job or equivalent)', () => {
    const jobs = Object.keys(wf.jobs ?? {});
    const hasOffJob =
      jobs.includes('flag-off-status') ||
      raw.includes('flag-off') ||
      raw.includes('flag off') ||
      raw.includes("flag_on != 'true'") ||
      raw.includes('enabled != true');
    assert.ok(
      hasOffJob,
      `${WORKFLOW_NAME} must have a job/path for when the flag is OFF that posts a status`,
    );
  });

  it('flag-on path engages UCVG for untrusted PRs (flag_on check)', () => {
    assert.match(
      raw,
      /flag_on|flag.*on|enabled.*true/i,
      `${WORKFLOW_NAME} must guard UCVG jobs on the flag being on`,
    );
  });

  it('truthy values recognized: 1, true, yes, on (case-insensitive)', () => {
    // The check-flag step must handle these values.
    const flagCheckStep = allSteps(wf).find(
      ({ step }) =>
        typeof step.run === 'string' &&
        (step.run.includes('true') || step.run.includes('yes') || step.run.includes('on')),
    );
    assert.ok(
      flagCheckStep ||
        raw.includes('FLAG_LOWER == "1"') ||
        raw.includes("FLAG_LOWER == '1'") ||
        (raw.includes('true') && raw.includes('yes') && raw.includes('on')),
      `${WORKFLOW_NAME} must recognize truthy values 1, true, yes, on for the feature flag`,
    );
  });
});

// ── AC#8: Degradation path ────────────────────────────────────────────────────

describe('AC#8 — degradation path: missing sandbox runtime → Stage 0/1 still run', () => {
  it('workflow checks Docker or OpenShell availability for the sandbox runtime', () => {
    // The shipped CI runtime is Docker (DockerSandboxDriver, RFC-0043 Phase 7).
    // OpenShell was the original planned runtime. The test accepts either reference
    // so this assertion remains valid across runtime transitions.
    assert.ok(
      /docker|Docker/.test(raw) || /openshell|OpenShell/.test(raw),
      `${WORKFLOW_NAME} must check Docker or OpenShell availability for the degradation path`,
    );
  });

  it('degradation operator message present: "Stage 2 unavailable; falling back..."', () => {
    assert.match(
      raw,
      /Stage 2 unavailable.*falling back|falling back.*static-review-only/i,
      `${WORKFLOW_NAME} must emit the degradation message per AC#8`,
    );
  });

  it('sandbox-and-review has a degraded-mode path for static review', () => {
    assert.match(
      raw,
      /review-degraded|degraded/,
      `${WORKFLOW_NAME} must have a degraded-mode path that runs static-diff review`,
    );
  });
});

// ── AC#9: Decision: untrusted-pr-gate-degraded-mode ──────────────────────────

describe('AC#9 — Decision: untrusted-pr-gate-degraded-mode emitted via RFC-0035 G0', () => {
  it('workflow emits Decision via cli-decisions when degraded', () => {
    assert.match(
      raw,
      /cli-decisions.*add|decisions.*add/,
      `${WORKFLOW_NAME} must emit a Decision via cli-decisions when degradation is engaged (AC#9)`,
    );
  });

  it('Decision summary is untrusted-pr-gate-degraded-mode', () => {
    assert.match(
      raw,
      /untrusted-pr-gate-degraded-mode/,
      `${WORKFLOW_NAME} must use 'untrusted-pr-gate-degraded-mode' as the Decision summary`,
    );
  });
});

// ── AC#11: Stage 1 blocks protected-path mutations ───────────────────────────

describe('AC#11 — Stage 1 blocks protected-path mutations (zero LLM, zero sandbox spend)', () => {
  it('classify-and-gate job runs ast-gate CLI', () => {
    assert.match(
      raw,
      /ast-gate/,
      `${WORKFLOW_NAME} must invoke the ast-gate subcommand for Stage 1`,
    );
  });

  it('AST gate abort posts comment and label (needs-maintainer-review)', () => {
    assert.match(
      raw,
      /needs-maintainer-review/,
      `${WORKFLOW_NAME} must apply the needs-maintainer-review label when Stage 1 aborts`,
    );
  });

  it('Stage 1 abort posts a block comment naming the offending paths', () => {
    // The Post block comment step uses actions/github-script@v7.
    const scriptSteps = allSteps(wf).filter(
      ({ step }) => typeof step.uses === 'string' && step.uses.startsWith('actions/github-script@'),
    );
    assert.ok(
      scriptSteps.length > 0,
      `${WORKFLOW_NAME} must have at least one actions/github-script step for posting comments/labels`,
    );
  });

  it('the protected-path comment comes from cli-ucvg, with no copy of its sentences', () => {
    const step = allSteps(wf).find(({ step }) => step.name === 'Status comment — protected path');
    assert.ok(step, 'protected-path comment step must exist');
    assert.match(String(step.step.run), /status-comment[\s\S]*--state protected-path --gate-file/);
    const gateStep = allSteps(wf).find(({ step }) => step.id === 'ast-gate');
    assert.match(String(gateStep.step.run), /ast-gate\.json/);
  });

  it('AISDLC-1759: no script writes a second comment; cli-ucvg is the only writer', () => {
    for (const { step } of allSteps(wf)) {
      assert.doesNotMatch(String(step.with?.script ?? ''), /createComment|updateComment/);
    }
  });

  it('AISDLC-1759: a failing status comment job never fails the run', () => {
    assert.equal(wf.jobs['status-comment']['continue-on-error'], true);
  });

  it('AISDLC-1759: the gate is pending while the PR waits for the review', () => {
    const step = allSteps(wf).find(
      ({ step }) => step.name === 'Gate status — waiting for the review',
    );
    assert.match(String(step.step.with.script), /state: 'pending'/);
    assert.match(step.step.if, /gate_outcome|ast-gate\.outputs\.outcome == 'pass'/);
  });

  it('Stage 1 guard condition prevents sandbox-and-review from running on abort', () => {
    const sandboxJob = wf.jobs?.['sandbox-and-review'];
    const cond = String(sandboxJob?.if ?? '');
    // Must check gate_outcome == 'pass' (only proceed if Stage 1 passed).
    assert.match(
      cond,
      /gate_outcome.*pass|pass.*gate_outcome/,
      `sandbox-and-review must gate on gate_outcome == 'pass' (Stage 1 must have passed)`,
    );
  });

  it('Stage 1 block path does NOT invoke LLM or sandbox CLI (zero LLM, zero sandbox spend)', () => {
    // The block comment step (Post block comment + label) must not invoke
    // sandbox-run or any ANTHROPIC_API_KEY-consuming step.
    const blockSteps = allSteps(wf).filter(
      ({ step }) => typeof step.name === 'string' && /block/i.test(step.name),
    );
    for (const { step } of blockSteps) {
      const run = String(step.run ?? '');
      assert.doesNotMatch(
        run,
        /sandbox-run|ANTHROPIC_API_KEY/,
        `Stage 1 block step '${step.name}' must NOT invoke sandbox-run or use ANTHROPIC_API_KEY (zero LLM spend)`,
      );
    }
  });
});

// ── CRITICAL fix #1: Stage 1 stdin wiring (not process-substitution) ──────────

describe('CRITICAL fix #1 — Stage 1 ast-gate fed via stdin pipe (not process substitution)', () => {
  it('Stage 1 step does NOT use <() process substitution for --changed-files', () => {
    // Process substitution <(echo "$DIFF") passes a /dev/fd/<N> path which the CLI
    // ignores (the CLI reads from stdin, not --changed-files). The fix pipes the
    // changed-file list via printf '%s\n' "$CHANGED_FILES" | node cli-ucvg.mjs ast-gate
    const stage1Steps = allSteps(wf).filter(
      ({ step }) =>
        typeof step.name === 'string' && /stage.?1.*ast.gate|ast.gate.*stage.?1/i.test(step.name),
    );
    assert.ok(stage1Steps.length > 0, `${WORKFLOW_NAME} must have a Stage 1 ast-gate step`);
    for (const { step } of stage1Steps) {
      const run = String(step.run ?? '');
      assert.doesNotMatch(
        run,
        /--changed-files\s+<\(/,
        `Stage 1 ast-gate step MUST NOT pass --changed-files <(echo "...") — ` +
          `use printf | node cli-ucvg.mjs ast-gate (stdin pipe) instead`,
      );
    }
  });

  it('Stage 1 step uses printf or similar to pipe changed files to stdin', () => {
    const stage1Steps = allSteps(wf).filter(
      ({ step }) =>
        typeof step.name === 'string' && /stage.?1.*ast.gate|ast.gate.*stage.?1/i.test(step.name),
    );
    const allStepsRaw = stage1Steps.map(({ step }) => String(step.run ?? '')).join('\n');
    const hasStdinPipe =
      /printf.*\|\s*node.*ast-gate/.test(allStepsRaw) ||
      /CHANGED_FILES.*\|\s*node.*ast-gate/.test(allStepsRaw) ||
      /\|\s*node pipeline-cli\/bin\/cli-ucvg\.mjs\s+ast-gate/.test(allStepsRaw);
    assert.ok(
      hasStdinPipe,
      `Stage 1 must pipe changed file list to stdin of cli-ucvg.mjs ast-gate ` +
        `(printf '%s\n' "$CHANGED_FILES" | node ... ast-gate)`,
    );
  });
});

// ── AISDLC-1489: Stage 1 diffs against the merge base ─────────────────────────

describe('AISDLC-1489 — Stage 1 diff uses the merge base (three-dot), not the moving base tip', () => {
  function stage1Run() {
    const stage1Steps = allSteps(wf).filter(
      ({ step }) =>
        typeof step.name === 'string' && /stage.?1.*ast.gate|ast.gate.*stage.?1/i.test(step.name),
    );
    assert.ok(stage1Steps.length > 0, `${WORKFLOW_NAME} must have a Stage 1 ast-gate step`);
    return stage1Steps.map(({ step }) => String(step.run ?? '')).join('\n');
  }

  it('Stage 1 computes changed files with a three-dot range between base and head', () => {
    const run = stage1Run();
    assert.match(
      run,
      /git -C pr-content diff "\$PR_BASE_SHA"\.\.\."\$PR_HEAD_SHA" --name-only/,
      'Stage 1 must diff "$PR_BASE_SHA"..."$PR_HEAD_SHA" (merge-base set the merge applies)',
    );
  });

  it('Stage 1 never uses a two-dot range between base and head', () => {
    const run = stage1Run();
    // A two-dot range: exactly two dots between the base and head SHA references.
    assert.doesNotMatch(
      run,
      /PR_BASE_SHA[}"']*(?<!\.)\.\.(?!\.)[{"']*\$\{?PR_HEAD_SHA/,
      'Stage 1 MUST NOT diff base..head: base.sha is the moving tip of main, so a ' +
        'two-dot diff lists files only main changed as contributor changes',
    );
  });

  it('Stage 1 still fails closed when the diff (merge base) cannot be computed', () => {
    const run = stage1Run();
    assert.match(
      run,
      /if ! CHANGED_FILES=\$\(git -C pr-content diff [^\n]*\); then\s*\n\s*echo "::error::could not compute the PR diff from fetched git objects"\s*\n\s*exit 1/,
      'Stage 1 must exit 1 with the existing error when the diff fails',
    );
  });

  it('the obsolete "only valid diff is base..head" comment is gone', () => {
    assert.doesNotMatch(raw, /only valid diff is\s*#?\s*base\.\.head/);
  });
});

// ── CRITICAL fix #2: Report artifact cross-runner transfer ────────────────────

describe('CRITICAL fix #2 — Report artifact upload/download for cross-runner transfer', () => {
  it('sandbox-and-review job has an upload-artifact step', () => {
    const sandboxJob = wf.jobs?.['sandbox-and-review'];
    const steps = sandboxJob?.steps ?? [];
    const hasUpload = steps.some(
      (s) => typeof s.uses === 'string' && s.uses.includes('upload-artifact'),
    );
    assert.ok(
      hasUpload,
      `sandbox-and-review must have an actions/upload-artifact step to transfer the ` +
        `unsigned report to the clean-room-sign runner (CRITICAL fix #2)`,
    );
  });

  it('clean-room-sign job has a download-artifact step', () => {
    const signJob = wf.jobs?.['clean-room-sign'];
    const steps = signJob?.steps ?? [];
    const hasDownload = steps.some(
      (s) => typeof s.uses === 'string' && s.uses.includes('download-artifact'),
    );
    assert.ok(
      hasDownload,
      `clean-room-sign must have an actions/download-artifact step to receive the ` +
        `unsigned report from the sandbox-and-review runner (CRITICAL fix #2)`,
    );
  });

  it('upload-artifact step is pinned by SHA (not floating tag)', () => {
    const allJobSteps = allSteps(wf);
    const uploadSteps = allJobSteps.filter(
      ({ step }) => typeof step.uses === 'string' && step.uses.includes('upload-artifact@'),
    );
    for (const { step } of uploadSteps) {
      assert.match(
        String(step.uses),
        /upload-artifact@[0-9a-f]{40}/,
        `upload-artifact must be pinned by full commit SHA (not v4 floating tag) — ` +
          `found: ${step.uses}`,
      );
    }
  });

  it('download-artifact step is pinned by SHA (not floating tag)', () => {
    const allJobSteps = allSteps(wf);
    const downloadSteps = allJobSteps.filter(
      ({ step }) => typeof step.uses === 'string' && step.uses.includes('download-artifact@'),
    );
    for (const { step } of downloadSteps) {
      assert.match(
        String(step.uses),
        /download-artifact@[0-9a-f]{40}/,
        `download-artifact must be pinned by full commit SHA (not v4 floating tag) — ` +
          `found: ${step.uses}`,
      );
    }
  });
});

// ── CRITICAL fix #3: Degradation BLOCKS (fail-closed) ────────────────────────

describe('CRITICAL fix #3 — Degradation path blocks (fail-closed, never green)', () => {
  it('sandbox-and-review has a degradation-block step (fail-closed guard)', () => {
    const sandboxJob = wf.jobs?.['sandbox-and-review'];
    const steps = sandboxJob?.steps ?? [];
    const hasBlockStep = steps.some(
      (s) =>
        (typeof s.name === 'string' && /block|fail.closed|BLOCK/i.test(s.name)) ||
        (typeof s.run === 'string' && /fail.closed|FAIL.CLOSED/i.test(s.run)) ||
        (typeof s.with?.script === 'string' && /throw.*Error|FAIL.CLOSED/i.test(s.with.script)),
    );
    assert.ok(
      hasBlockStep,
      `sandbox-and-review must have a fail-closed step that blocks when OpenShell is unavailable ` +
        `(CRITICAL fix #3: degradation must never produce a green status)`,
    );
  });

  it('degradation block step throws / exits non-zero so job fails', () => {
    // Verify the block step uses throw new Error or exit 1 (not just echo)
    const sandboxJob = wf.jobs?.['sandbox-and-review'];
    const steps = sandboxJob?.steps ?? [];
    const blockStep = steps.find(
      (s) => typeof s.name === 'string' && /block|fail.closed/i.test(s.name),
    );
    if (!blockStep) {
      // Check the workflow raw text for the throw/exit pattern
      assert.match(
        raw,
        /throw new Error|exit 1/,
        `degradation block step must throw new Error or exit 1 so the job fails and ` +
          `clean-room-sign (needs: sandbox-and-review result == success) cannot run`,
      );
      return;
    }
    const script = String(blockStep.with?.script ?? blockStep.run ?? '');
    const hasFailSignal =
      /throw new Error/.test(script) || /\bexit 1\b/.test(script) || /throw new Error/.test(raw);
    assert.ok(
      hasFailSignal,
      `degradation block step must throw new Error so the job fails ` +
        `(CRITICAL fix #3: clean-room-sign must not run after degradation)`,
    );
  });

  it('degradation block posts failure status (not success)', () => {
    // The shipped CI runtime is Docker; description may reference Docker or OpenShell
    // depending on which runtime the deployment targets.
    assert.ok(
      /Blocked.*Docker|Docker.*unavailable|Blocked.*OpenShell|OpenShell.*unavailable/i.test(raw),
      `degradation block step must post a failure status describing the sandbox unavailability`,
    );
  });
});

// ── MAJOR fix #5: Always-post-failure watchdog job ────────────────────────────

describe('MAJOR fix #5 — gate-failure-watchdog job (always posts failure on pipeline error)', () => {
  it('workflow has a gate-failure-watchdog job', () => {
    assert.ok(
      'gate-failure-watchdog' in (wf.jobs ?? {}),
      `${WORKFLOW_NAME} must have a 'gate-failure-watchdog' job (MAJOR fix #5) ` +
        `to post failure status when any pipeline job fails`,
    );
  });

  it('gate-failure-watchdog uses if: always()', () => {
    const watchdogJob = wf.jobs?.['gate-failure-watchdog'];
    const cond = String(watchdogJob?.if ?? '');
    assert.match(
      cond,
      /always\(\)/,
      `gate-failure-watchdog must use 'if: always()' so it runs even when upstream jobs fail`,
    );
  });

  it('gate-failure-watchdog depends on classify-and-gate', () => {
    const watchdogJob = wf.jobs?.['gate-failure-watchdog'];
    const needs = Array.isArray(watchdogJob?.needs) ? watchdogJob.needs : [watchdogJob?.needs];
    assert.ok(
      needs.includes('classify-and-gate'),
      `gate-failure-watchdog must need classify-and-gate to catch Stage 0/1 failures`,
    );
  });

  it('gate-failure-watchdog depends on sandbox-and-review', () => {
    const watchdogJob = wf.jobs?.['gate-failure-watchdog'];
    const needs = Array.isArray(watchdogJob?.needs) ? watchdogJob.needs : [watchdogJob?.needs];
    assert.ok(
      needs.includes('sandbox-and-review'),
      `gate-failure-watchdog must need sandbox-and-review to catch Stage 2/3 failures`,
    );
  });

  it('gate-failure-watchdog posts ai-sdlc/untrusted-pr-gate: failure', () => {
    const watchdogJob = wf.jobs?.['gate-failure-watchdog'];
    const steps = watchdogJob?.steps ?? [];
    const scriptText = steps.map((s) => String(s.with?.script ?? s.run ?? '')).join('\n');
    assert.match(
      scriptText,
      /state.*failure|failure.*state/,
      `gate-failure-watchdog must post a 'failure' commit status`,
    );
  });

  it('gate-failure-watchdog applies needs-maintainer-review label', () => {
    const watchdogJob = wf.jobs?.['gate-failure-watchdog'];
    const steps = watchdogJob?.steps ?? [];
    const scriptText = steps.map((s) => String(s.with?.script ?? s.run ?? '')).join('\n');
    assert.match(
      scriptText,
      /needs-maintainer-review/,
      `gate-failure-watchdog must apply the needs-maintainer-review label on pipeline failure`,
    );
  });
});

// ── MAJOR fix #6: classify stdout-only for GITHUB_OUTPUT ─────────────────────

describe('MAJOR fix #6 — classify captures ONLY stdout for trust= output', () => {
  it('Stage 0 classify step routes stderr to log file (not to var with 2>&1)', () => {
    const classifySteps = allSteps(wf).filter(
      ({ step }) =>
        typeof step.name === 'string' && /stage.?0.*classif|classif.*stage.?0/i.test(step.name),
    );
    for (const { step } of classifySteps) {
      const run = String(step.run ?? '');
      if (!run.includes('cli-ucvg')) continue;
      // Must NOT use 2>&1 when capturing the TRUST variable
      assert.doesNotMatch(
        run,
        /TRUST=\$\(.*2>&1\)/s,
        `Stage 0 classify step MUST NOT use 2>&1 when capturing TRUST — ` +
          `stderr JSON pollutes GITHUB_OUTPUT (MAJOR fix #6)`,
      );
      // Must redirect stderr separately (2>/dev/null or 2>/tmp/*)
      assert.match(
        run,
        /2>\/dev\/null|2>\/tmp\//,
        `Stage 0 classify step must route stderr separately (2>/dev/null or 2>/tmp/<file>) ` +
          `so only stdout reaches the TRUST variable (MAJOR fix #6)`,
      );
    }
  });
});

// ── MINOR fix #8: success status asserts consensus.approved ──────────────────

describe('MINOR fix #8 — post-success step asserts consensus.approved===true', () => {
  it('clean-room-sign success step reads report and checks consensus.approved', () => {
    const signJob = wf.jobs?.['clean-room-sign'];
    const steps = signJob?.steps ?? [];
    const successSteps = steps.filter((s) => typeof s.name === 'string' && /success/i.test(s.name));
    const allScripts = successSteps.map((s) => String(s.with?.script ?? '')).join('\n');
    assert.match(
      allScripts,
      /consensus.*approved|approved.*consensus/,
      `clean-room-sign success step must verify consensus.approved === true ` +
        `before posting success (MINOR fix #8 — belt-and-suspenders)`,
    );
  });
});

// ── Adopter-facing string hygiene ─────────────────────────────────────────────

describe('Adopter-facing string hygiene — no AISDLC-NNN in non-comment lines', () => {
  // Per AISDLC-394: strings posted to GitHub PRs must not contain internal tracker IDs.
  // Comments (lines starting with #) are exempt.

  const TRACKER_RE = /AISDLC-\d+/;

  function isMaintainerComment(line) {
    const trimmed = line.replace(/^\s+/, '');
    if (trimmed.startsWith('#')) return true;
    if (trimmed.startsWith('//')) return true;
    const trailingYaml = line.indexOf(' #');
    const trackerIdx = line.search(TRACKER_RE);
    if (trailingYaml !== -1 && trackerIdx > trailingYaml) return true;
    const trailingJs = line.indexOf(' //');
    if (trailingJs !== -1 && trackerIdx > trailingJs) return true;
    return false;
  }

  it('no AISDLC-NNN token appears in non-comment lines', () => {
    const lines = raw.split('\n');
    const leaks = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!TRACKER_RE.test(line)) continue;
      if (isMaintainerComment(line)) continue;
      leaks.push(`line ${i + 1}: ${line.trimEnd()}`);
    }
    assert.deepEqual(
      leaks,
      [],
      `${WORKFLOW_NAME} has AISDLC-NNN tokens in non-comment lines (adopter-facing string leak):\n${leaks.join('\n')}`,
    );
  });
});

// ── Permissions ───────────────────────────────────────────────────────────────

describe('Permissions — minimum needed; no contents:write (fork-PR safety guard #5)', () => {
  it('workflow-level permissions do NOT include contents: write', () => {
    const perms = wf.permissions ?? {};
    assert.notEqual(
      perms.contents,
      'write',
      `${WORKFLOW_NAME} must NOT have workflow-level contents: write (fork-PR safety guard #5)`,
    );
  });

  it('clean-room-sign job does NOT have contents: write', () => {
    const signJob = wf.jobs?.['clean-room-sign'];
    const perms = signJob?.permissions ?? {};
    assert.notEqual(
      perms.contents,
      'write',
      `clean-room-sign must NOT have contents: write (signing only needs statuses: write)`,
    );
  });
});

describe('AISDLC-1292 — label/comment calls require pull-requests: write', () => {
  it('every job calling issues.addLabels / issues.createComment holds pull-requests: write', () => {
    let checked = 0;
    for (const [jobId, job] of Object.entries(wf.jobs ?? {})) {
      const uses = (job.steps ?? []).some((s) =>
        /github\.rest\.issues\.(addLabels|createComment)/.test(s.with?.script ?? ''),
      );
      if (!uses) continue;
      checked++;
      assert.equal(
        job.permissions?.['pull-requests'],
        'write',
        `${jobId} calls issues.addLabels/createComment on a PR and needs pull-requests: write`,
      );
    }
    assert.ok(checked >= 2, 'expected classify-and-gate and gate-failure-watchdog to be checked');
  });

  it('gate-failure-watchdog permissions are exactly pull-requests, issues, statuses (write)', () => {
    assert.deepEqual(wf.jobs['gate-failure-watchdog'].permissions, {
      statuses: 'write',
      'pull-requests': 'write',
      issues: 'write',
    });
  });
});

// ── Bug A fix: full history in pr-content (AISDLC-704.6: via fetch, not checkout) ──

describe('Bug A fix — pr-content has base + head history without a checkout', () => {
  it('no --depth / --shallow limits on the fetches (base SHA + merge-base must resolve)', () => {
    const steps = fetchSteps();
    assert.equal(steps.length, 2);
    for (const { jobId, step } of steps) {
      const run = String(step.run);
      assert.doesNotMatch(run, /--depth|--shallow/, `job '${jobId}' must fetch full history`);
      assert.match(run, /refs\/remotes\/base\/tip/, `job '${jobId}' must fetch the base SHA`);
      assert.match(run, /refs\/remotes\/head\/tip/, `job '${jobId}' must fetch the head SHA`);
    }
  });
});

// ── Bug B fix: ast-gate JSON parsed from full stdout (not tail -n1) ───────────

describe('Bug B fix — Stage 1 AST gate JSON parsed from full stdout', () => {
  it('Stage 1 step does NOT use tail -n1 to extract JSON', () => {
    // tail -n1 grabs only "}" from pretty-printed JSON (JSON.stringify(null, 2))
    // → parse always fails → fallback abort on every untrusted PR.
    // Fix: pipe the full AST_OUTPUT blob to python3 (remove "tail -n1 |").
    const stage1Steps = allSteps(wf).filter(
      ({ step }) =>
        typeof step.name === 'string' && /stage.?1.*ast.gate|ast.gate.*stage.?1/i.test(step.name),
    );
    for (const { step } of stage1Steps) {
      const run = String(step.run ?? '');
      assert.doesNotMatch(
        run,
        /tail\s+-n1\s+\|\s*python3/,
        `Stage 1 ast-gate step MUST NOT use 'tail -n1 | python3' to parse JSON — ` +
          `the ast-gate CLI emits pretty-printed multi-line JSON so tail -n1 grabs only '}' (Bug B fix)`,
      );
    }
  });

  it('Stage 1 parses AST_OUTPUT directly into python3 (full blob)', () => {
    const stage1Steps = allSteps(wf).filter(
      ({ step }) =>
        typeof step.name === 'string' && /stage.?1.*ast.gate|ast.gate.*stage.?1/i.test(step.name),
    );
    const allRuns = stage1Steps.map(({ step }) => String(step.run ?? '')).join('\n');
    // Must pipe AST_OUTPUT directly to python3 without the tail -n1 intermediate
    assert.match(
      allRuns,
      /AST_OUTPUT.*python3|python3.*AST_OUTPUT/s,
      `Stage 1 must parse AST_OUTPUT via python3 json.load without a tail -n1 intermediate (Bug B fix)`,
    );
  });
});

// ── Bug C fix: download-artifact pinned to a real SHA ────────────────────────

describe('Bug C fix — download-artifact pinned to a real (non-fabricated) SHA', () => {
  it('download-artifact is NOT pinned to the fabricated SHA 95815c38cf2ff2164869cbab79da8cef8384b0fb', () => {
    // 95815c38cf2ff2164869cbab79da8cef8384b0fb is not a real GitHub commit; GitHub
    // returns 422 on checkout, so Stage 4 always fails with "Artifact not found".
    assert.doesNotMatch(
      raw,
      /download-artifact@95815c38cf2ff2164869cbab79da8cef8384b0fb/,
      `${WORKFLOW_NAME} must NOT use the fabricated download-artifact SHA ` +
        `95815c38cf2ff2164869cbab79da8cef8384b0fb (Bug C fix)`,
    );
  });

  it('download-artifact is pinned to a real 40-char SHA', () => {
    const downloadSteps = allSteps(wf).filter(
      ({ step }) => typeof step.uses === 'string' && step.uses.includes('download-artifact@'),
    );
    assert.ok(downloadSteps.length > 0, `${WORKFLOW_NAME} must have a download-artifact step`);
    for (const { step } of downloadSteps) {
      assert.match(
        String(step.uses),
        /download-artifact@[0-9a-f]{40}/i,
        `download-artifact must be pinned by a real 40-char commit SHA (Bug C fix) — found: ${step.uses}`,
      );
    }
  });
});

// ── Bug E fix: pipefail on Stage 2 sandbox run ───────────────────────────────

describe('Bug E fix — Stage 2 sandbox-run step propagates real exit code (pipefail)', () => {
  it('Stage 2 sandbox-run step includes set -o pipefail', () => {
    // Without pipefail, `node ... | tee` returns tee's exit (0) even when
    // node fails — masking a real sandbox failure as step success.
    const sandboxJob = wf.jobs?.['sandbox-and-review'];
    // Find the step by id 'sandbox' — the most reliable selector
    const sandboxStep = sandboxJob?.steps?.find((s) => s.id === 'sandbox');
    const run = String(sandboxStep?.run ?? '');
    assert.match(
      run,
      /set -o pipefail|pipefail/,
      `Stage 2 sandbox step (id: sandbox) MUST include 'set -o pipefail' so a sandbox-run failure ` +
        `propagates through the tee pipe (Bug E fix — prevents dangerous false-green)`,
    );
  });

  it('Stage 2 sandbox-run exits non-zero when no report artifact is produced', () => {
    // The step (id: sandbox) must fail (exit 1) when the report file is absent,
    // so clean-room-sign (needs: sandbox-and-review result == success) cannot run
    // without a valid report.
    const sandboxJob = wf.jobs?.['sandbox-and-review'];
    // Find the step by id 'sandbox' — the most reliable selector
    const sandboxStep = sandboxJob?.steps?.find((s) => s.id === 'sandbox');
    const run = String(sandboxStep?.run ?? '');
    assert.match(
      run,
      /exit 1/,
      `Stage 2 sandbox step (id: sandbox) MUST exit 1 when no report artifact is produced (Bug E fix)`,
    );
  });
});

// ── AQ2 (AISDLC-520): AI_SDLC_SANDBOX_INTEGRATION_TESTS gated on credential ───

describe('AQ2 — AI_SDLC_SANDBOX_INTEGRATION_TESTS gated on the ANTHROPIC_API_KEY credential', () => {
  it('Stage 2 sandbox step sets AI_SDLC_SANDBOX_INTEGRATION_TESTS only when a credential is configured', () => {
    // AISDLC-520 re-enables real in-sandbox reviewers. When ANTHROPIC_API_KEY is set,
    // sandbox-run starts the InferenceProxy + populates the proxy env, so integration
    // mode is safe (no hard-error — proxy vars present; and the proxy-start catch falls
    // back to FakeModelClient if start fails). When no credential is configured the flag
    // is empty, so resolveModelClient() takes the fail-closed FakeModelClient path.
    // The value MUST therefore be GATED on the credential — not hardcoded '1' and not
    // absent. (Supersedes the AISDLC-519 Bug-D stopgap that removed the flag entirely.)
    const sandboxJob = wf.jobs?.['sandbox-and-review'];
    const sandboxStep = sandboxJob?.steps?.find(
      (s) => typeof s.id === 'string' && s.id === 'sandbox',
    );
    const env = sandboxStep?.env ?? {};
    assert.ok(
      'AI_SDLC_SANDBOX_INTEGRATION_TESTS' in env,
      `Stage 2 sandbox step MUST set AI_SDLC_SANDBOX_INTEGRATION_TESTS (credential-gated) ` +
        `to enable real in-sandbox reviewers (AISDLC-520 AQ2)`,
    );
    assert.match(
      String(env['AI_SDLC_SANDBOX_INTEGRATION_TESTS']),
      /ANTHROPIC_API_KEY/,
      `AI_SDLC_SANDBOX_INTEGRATION_TESTS must be gated on secrets.ANTHROPIC_API_KEY — ` +
        `set only when a credential is configured (else empty → fail-closed FakeModelClient)`,
    );
  });
});

// ── Artifact name contract (upload name == download name) ─────────────────────

describe('Artifact handoff contract — upload name matches download name', () => {
  it('upload and download artifact names use the same ucvg-unsigned-report-<pr> template', () => {
    // The upload and download artifact names must match exactly for the cross-runner
    // transfer to succeed. A name mismatch causes "Artifact not found" in Stage 4.
    const ARTIFACT_NAME_PATTERN = /ucvg-unsigned-report-\$\{\{/;

    const sandboxJob = wf.jobs?.['sandbox-and-review'];
    const uploadStep = sandboxJob?.steps?.find(
      (s) => typeof s.uses === 'string' && s.uses.includes('upload-artifact'),
    );
    const uploadName = String(uploadStep?.with?.name ?? '');
    assert.match(
      uploadName,
      ARTIFACT_NAME_PATTERN,
      `upload-artifact name must use 'ucvg-unsigned-report-\${{ ... }}' template to match download`,
    );

    const signJob = wf.jobs?.['clean-room-sign'];
    const downloadStep = signJob?.steps?.find(
      (s) => typeof s.uses === 'string' && s.uses.includes('download-artifact'),
    );
    const downloadName = String(downloadStep?.with?.name ?? '');
    assert.match(
      downloadName,
      ARTIFACT_NAME_PATTERN,
      `download-artifact name must use 'ucvg-unsigned-report-\${{ ... }}' template to match upload`,
    );

    // Strip the GitHub expression parts to compare the static prefix
    const uploadStatic = uploadName.split('${{')[0];
    const downloadStatic = downloadName.split('${{')[0];
    assert.equal(
      uploadStatic,
      downloadStatic,
      `upload and download artifact name prefixes must match exactly (handoff contract): ` +
        `upload='${uploadStatic}' download='${downloadStatic}'`,
    );
  });
});

// ── AISDLC-592: actions/checkout v7 fork-PR checkout regression fix ─────────

describe('AISDLC-592 / AISDLC-704.6 — no fork-head checkout, so no allow-unsafe-pr-checkout opt-in', () => {
  it('allow-unsafe-pr-checkout is not used anywhere in the workflow', () => {
    assert.doesNotMatch(raw.replace(/^\s*#.*$/gm, ''), /allow-unsafe-pr-checkout/);
  });
});

describe('AISDLC-592 — gate-failure-watchdog distinguishes infra crash from gate rejection', () => {
  it('watchdog script branches on classify-and-gate result to compute isInfraCrash', () => {
    const watchdogJob = wf.jobs?.['gate-failure-watchdog'];
    const steps = watchdogJob?.steps ?? [];
    const scriptText = steps.map((s) => String(s.with?.script ?? s.run ?? '')).join('\n');
    assert.match(
      scriptText,
      /isInfraCrash/,
      `gate-failure-watchdog must compute an infra-crash vs gate-rejection distinction ` +
        `(AISDLC-592) so external contributors are not told their PR failed a security ` +
        `gate when CI broke`,
    );
  });

  it('watchdog posts a different description for infra crash vs stage-incomplete', () => {
    const watchdogJob = wf.jobs?.['gate-failure-watchdog'];
    const steps = watchdogJob?.steps ?? [];
    const scriptText = steps.map((s) => String(s.with?.script ?? s.run ?? '')).join('\n');
    assert.match(
      scriptText,
      /infrastructure error \(not a gate rejection\)/,
      `gate-failure-watchdog must post an explicit "infrastructure error, not a gate ` +
        `rejection" description on classify-and-gate crash (AISDLC-592)`,
    );
  });
});

// ── AISDLC-845: per-PR concurrency + head-moved race guard is not a failure ──

describe('AISDLC-845 — concurrency group cancels a superseded run', () => {
  it('has a per-PR concurrency group with cancel-in-progress: true', () => {
    assert.match(String(wf.concurrency?.group ?? ''), /github\.event\.pull_request\.number/);
    assert.equal(wf.concurrency?.['cancel-in-progress'], true);
  });
});

describe('AISDLC-845 — head-moved race guard exits 0 and posts no failure status', () => {
  const job = () => wf.jobs['governance-boundary'];
  const listStep = () => job().steps.find((s) => s.id === 'list');

  it('the moved-head branch exits 0 and flags stale instead of failing', () => {
    const run = String(listStep().run);
    const branch = run.slice(run.indexOf('if [ "$LIVE_HEAD"'), run.indexOf('echo "stale=false"'));
    assert.match(branch, /stale=true/);
    assert.match(branch, /exit 0/);
    assert.doesNotMatch(branch, /exit 1|::error::/);
  });

  it('enforce and status-publish steps are skipped when stale', () => {
    const enforce = job().steps.find((s) => s.id === 'enforce');
    const publish = job().steps.find((s) => /Publish unique commit-status/.test(s.name));
    assert.match(String(enforce.if), /steps\.list\.outputs\.stale != 'true'/);
    assert.match(String(publish.if), /steps\.list\.outputs\.stale != 'true'/);
  });

  it('a genuine violation on the current head still publishes failure', () => {
    const publish = job().steps.find((s) => /Publish unique commit-status/.test(s.name));
    assert.match(String(publish.if), /always\(\)/);
    assert.match(String(publish.run), /STATE=failure/);
    assert.match(String(publish.run), /OUTCOME" = "success"/);
  });
});

// ── AISDLC-1171: RFC-0061 OQ-7 verdict record artifact + trusted writer ──────

describe('AISDLC-1171 — clean-room verdict artifact and trusted writer', () => {
  const writerPath = resolve(WORKFLOWS_DIR, 'verdict-writer.yml');
  const writerText = readFileSync(writerPath, 'utf-8');

  it('clean-room-sign uploads the verdict record artifact and gains no new permission', () => {
    const job = wf.jobs['clean-room-sign'];
    assert.deepEqual(job.permissions, { statuses: 'write' });
    const steps = job.steps.map((s) => `${s.run ?? ''} ${s.uses ?? ''} ${s.with?.name ?? ''}`);
    assert.ok(steps.some((s) => s.includes('cli-ucvg.mjs emit-verdict')));
    assert.ok(steps.some((s) => s.includes('ucvg-verdict-record')));
  });

  it('the writer is a workflow_run workflow on the UCVG gate', () => {
    const w = loadYaml(writerPath);
    assert.deepEqual(getTriggers(w).workflow_run.workflows, [wf.name]);
  });

  it('only the writer job holds contents: write, and no job in the UCVG gate does', () => {
    const w = loadYaml(writerPath);
    assert.equal(w.jobs.write.permissions.contents, 'write');
    for (const job of Object.values(wf.jobs)) {
      assert.notEqual(job.permissions?.contents, 'write');
    }
  });

  it('AC-3: the writer never checks out a PR ref', () => {
    const w = loadYaml(writerPath);
    const checkouts = allSteps(w).filter(({ step }) => step.uses?.startsWith('actions/checkout@'));
    assert.ok(checkouts.length >= 1);
    for (const { step } of checkouts) {
      assert.equal(step.with.ref, '${{ github.event.repository.default_branch }}');
    }
    assert.doesNotMatch(writerText, /head_sha\s*}}\s*\n\s*(?:fetch-depth|persist)/);
    assert.doesNotMatch(writerText, /ref:\s*\$\{\{\s*github\.event\.(?:pull_request|workflow_run)/);
    assert.doesNotMatch(writerText, /refs\/pull\//);
  });

  it('resolves the PR head from the API, not the event sha, and scopes the token', () => {
    const w = loadYaml(writerPath);
    const steps = allSteps(w).map(({ step }) => step);
    const checkout = steps.find((st) => st.uses?.startsWith('actions/checkout@'));
    assert.equal(checkout.with['persist-credentials'], false);
    assert.doesNotMatch(writerText, /RUN_HEAD_SHA/);
    assert.match(writerText, /repos\/\$\{REPO\}\/pulls/);
    assert.match(writerText, /--ignore-scripts/);
    const withToken = steps.filter((st) => st.env && 'GH_TOKEN' in st.env);
    assert.equal(withToken.length, 1);
    assert.match(String(withToken[0].run), /verdict-write/);
  });
});

describe('AISDLC-515.1 — effective driver availability refusal uses the degraded path', () => {
  it('check-sandbox loads the sandbox config and degrades when it is refused', () => {
    const wf = loadYaml(WORKFLOW_PATH);
    const step = wf.jobs['sandbox-and-review'].steps.find((s) => s.id === 'check-sandbox');
    assert.ok(step, 'check-sandbox step exists');
    assert.match(step.run, /loadSandboxConfig/);
    assert.match(step.run, /DRIVER_REFUSED/);
    assert.match(step.run, /"\$DRIVER_REFUSED" == "false"/);
    assert.match(step.run, /degraded=true/);
  });

  it('the degraded block step is wired to the check-sandbox output', () => {
    const wf = loadYaml(WORKFLOW_PATH);
    const steps = wf.jobs['sandbox-and-review'].steps;
    const block = steps.find((s) => /BLOCK/.test(s.name ?? ''));
    assert.equal(block.if, "steps.check-sandbox.outputs.degraded == 'true'");
  });
});

describe('AISDLC-1268 — no success on the gate context without a review', () => {
  it('flag-off-status and trusted-author-status never post success on ai-sdlc/untrusted-pr-gate', () => {
    for (const id of ['flag-off-status', 'trusted-author-status']) {
      const script = JSON.stringify(wf.jobs[id].steps.map((s) => s.with?.script ?? ''));
      assert.match(script, /createCommitStatus/);
      assert.doesNotMatch(script, /context: 'ai-sdlc\/untrusted-pr-gate'/, id);
      assert.match(script, /ai-sdlc\/untrusted-pr-gate-skipped/, id);
      assert.match(script, /No review ran/, id);
    }
  });
});

describe('AISDLC-1268 — verdict-writer holds contents:write only after an artifact check', () => {
  const vw = () => loadYaml(resolve(dirname(WORKFLOW_PATH), 'verdict-writer.yml'));
  it('only the write job has contents: write, and it needs the artifact check', () => {
    const w = vw();
    assert.equal(w.jobs['check-artifact'].permissions.contents, undefined);
    assert.notEqual(w.permissions.contents, 'write');
    assert.equal(w.jobs.write.permissions.contents, 'write');
    assert.equal(w.jobs.write.needs, 'check-artifact');
    assert.match(w.jobs.write.if, /has_artifact == 'true'/);
  });
  it('concurrency is keyed on the run id', () => {
    const w = vw();
    assert.match(w.concurrency.group, /workflow_run\.id/);
    assert.doesNotMatch(w.concurrency.group, /head_branch/);
  });
});

// ── AISDLC-1266: spend controls ──────────────────────────────────────────────

describe('AISDLC-1266 — no model spend without a maintainer action', () => {
  it('pull_request_target types do not include edited', () => {
    const types = getTriggers(wf).pull_request_target?.types ?? [];
    assert.ok(!types.includes('edited'), 'edited must not trigger the gate');
  });

  it('sandbox-and-review declares environment ucvg-review and no other job in any workflow does', () => {
    assert.equal(wf.jobs['sandbox-and-review'].environment, 'ucvg-review');
    for (const file of readdirSync(WORKFLOWS_DIR).filter((f) => f.endsWith('.yml'))) {
      const doc = loadYaml(resolve(WORKFLOWS_DIR, file));
      for (const [jobId, job] of Object.entries(doc.jobs ?? {})) {
        const env = typeof job.environment === 'string' ? job.environment : job.environment?.name;
        if (env === 'ucvg-review') {
          assert.equal(`${file}:${jobId}`, `${WORKFLOW_NAME}:sandbox-and-review`);
        }
      }
    }
  });

  it('classify-and-gate declares no environment', () => {
    assert.equal(wf.jobs['classify-and-gate'].environment, undefined);
  });

  it('every job sets timeout-minutes', () => {
    for (const [jobId, job] of Object.entries(wf.jobs)) {
      assert.equal(typeof job['timeout-minutes'], 'number', `${jobId} needs timeout-minutes`);
    }
  });
});

// ── AISDLC-1486: compare API error is named as an infrastructure error ───────

describe('AISDLC-1486 — governance-boundary names an API error as infrastructure', () => {
  const publishRun = () =>
    String(
      wf.jobs['governance-boundary'].steps.find((s) => /Publish unique commit-status/.test(s.name))
        .run,
    );

  // Runs the publish step's shell with a fake `gh` that records its arguments.
  function runPublish(env) {
    const dir = mkdtempSync(join(tmpdir(), 'gov-boundary-'));
    try {
      const log = join(dir, 'gh.log');
      const gh = join(dir, 'gh');
      writeFileSync(gh, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${log}"\n`);
      chmodSync(gh, 0o755);
      execFileSync('bash', ['-c', publishRun()], {
        env: { PATH: `${dir}:${process.env.PATH}`, REPO: 'o/r', HEAD_SHA: 'abc', ...env },
      });
      return readFileSync(log, 'utf8');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('the publish step reads the list step outcome', () => {
    const step = wf.jobs['governance-boundary'].steps.find((s) =>
      /Publish unique commit-status/.test(s.name),
    );
    assert.equal(step.env.LIST_OUTCOME, '${{ steps.list.outcome }}');
  });

  it('a failed compare call posts failure with an infrastructure-error description', () => {
    const args = runPublish({ LIST_OUTCOME: 'failure', OUTCOME: 'skipped' });
    assert.match(args, /state=failure/);
    assert.match(args, /description=.*infrastructure error, not a fork governance change/);
    assert.doesNotMatch(args, /a fork changes governance config/);
    const desc = args.split('\n').find((l) => l.startsWith('description='));
    assert.ok(desc.length - 'description='.length <= 140, 'GitHub caps descriptions at 140');
  });

  it('a real violation still posts the fork-change description', () => {
    const args = runPublish({ LIST_OUTCOME: 'success', OUTCOME: 'failure' });
    assert.match(args, /state=failure/);
    assert.match(args, /a fork changes governance config or workflows/);
  });

  it('a clean run posts success', () => {
    const args = runPublish({ LIST_OUTCOME: 'success', OUTCOME: 'success' });
    assert.match(args, /state=success/);
    assert.match(args, /Governance boundary: ok/);
  });
});

// ── AISDLC-1486: the adopt path does not loosen the untrusted-contributor gate ──

describe('AISDLC-1486 — untrusted-pr-gate path lists are pinned', () => {
  const cfg = loadYaml(resolve(__dirname, '..', '..', '..', '.ai-sdlc', 'untrusted-pr-gate.yaml'));

  it('allowedMutationGlobs is unchanged', () => {
    assert.deepEqual(cfg.allowedMutationGlobs, [
      '**/*.ts',
      '**/*.tsx',
      '**/*.js',
      '**/*.jsx',
      '**/*.md',
      'sdk-python/**/*.py',
      'sdk-go/**/*.go',
    ]);
  });

  it('protectedPaths is unchanged', () => {
    assert.deepEqual(cfg.protectedPaths, [
      '.github/**',
      '**/.github/**',
      '**/package.json',
      '**/pnpm-lock.yaml',
      '**/package-lock.json',
      '**/yarn.lock',
      '.ai-sdlc/**',
      'ai-sdlc-plugin/agents/**',
      '**/*.github/workflows/**',
    ]);
  });
});

describe('AISDLC-1760 — the sandbox job outlives the sandbox time limit', () => {
  it('sandbox-and-review times out at least 10 minutes above wallClockSeconds', () => {
    const config = loadYaml(resolve(WORKFLOWS_DIR, '../../.ai-sdlc/untrusted-pr-gate.yaml'));
    const seconds = config.differentialTest.resourceLimits.wallClockSeconds;
    const minutes = loadYaml(WORKFLOW_PATH).jobs['sandbox-and-review']['timeout-minutes'];
    assert.ok(seconds > 0 && seconds <= 1800, `wallClockSeconds is ${seconds}`);
    assert.ok(minutes * 60 >= seconds + 600, `${minutes} min is too short for ${seconds} s`);
  });

  it('both failure statuses carry the sandbox stop reason', () => {
    const jobs = loadYaml(WORKFLOW_PATH).jobs;
    const script = (job, name) => jobs[job].steps.find((s) => s.name?.startsWith(name)).with.script;
    assert.match(script('clean-room-sign', 'Post gate failure status'), /sandboxStop\?\.message/);
    assert.equal(
      jobs['clean-room-sign'].outputs.sandbox_stop,
      '${{ steps.failure-status.outputs.sandbox_stop }}',
    );
    assert.match(
      script('gate-failure-watchdog', 'Post failure status'),
      /process\.env\.SANDBOX_STOP/,
    );
  });

  it('the status comment job reads the report that carries the sandbox stop reason', () => {
    const run = loadYaml(WORKFLOW_PATH).jobs['status-comment'].steps.find(
      (s) => s.name === 'Write the status comment',
    ).run;
    assert.match(run, /status-comment[\s\S]*--from-run --report-path "ucvg-report\//);
  });
});

// ── AISDLC-1929: the compliance posture can make the gate mandatory ──────────

describe('AISDLC-1929 — posture-mandated gate runs for a fork PR with the variable off', () => {
  const step = () => wf.jobs['classify-and-gate'].steps.find((s) => s.id === 'flag-check');

  // Run the step's script with a stub `node` that records its argv and answers
  // as `cli-ucvg gate-enabled` would for a mandatory posture.
  function runFlagCheck(stubBody) {
    const dir = mkdtempSync(join(tmpdir(), 'flag-check-'));
    try {
      const output = join(dir, 'output');
      writeFileSync(
        join(dir, 'node'),
        `#!/bin/sh\necho "$@ flag=$AI_SDLC_UNTRUSTED_PR_GATE" > "${dir}/argv"\n${stubBody}\n`,
        { mode: 0o755 },
      );
      const res = spawnSync('bash', ['-e', '-c', step().run], {
        encoding: 'utf8',
        env: {
          PATH: `${dir}:${process.env.PATH}`,
          GITHUB_OUTPUT: output,
          AI_SDLC_UNTRUSTED_PR_GATE: 'off',
        },
      });
      const read = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
      return { status: res.status, output: read(output), argv: read(join(dir, 'argv')) };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('the flag-check step asks cli-ucvg, which reads the base checkout', () => {
    assert.equal(step().env.AI_SDLC_UNTRUSTED_PR_GATE, '${{ env.GATE_FLAG }}');
    const res = runFlagCheck('echo true');
    assert.equal(res.status, 0);
    assert.match(res.argv, /cli-ucvg\.mjs gate-enabled --work-dir \. flag=off/);
    assert.match(res.output, /^enabled=true$/m);
  });

  it('a failing decision (invalid posture) fails the step', () => {
    const res = runFlagCheck('exit 1');
    assert.notEqual(res.status, 0);
    assert.doesNotMatch(res.output, /enabled=/);
  });

  it('the gate job runs for any fork PR and every stage keys on the decision', () => {
    assert.equal(
      wf.jobs['classify-and-gate'].if,
      'github.event.pull_request.head.repo.full_name != github.repository',
    );
    assert.equal(
      wf.jobs['classify-and-gate'].outputs.flag_on,
      '${{ steps.flag-check.outputs.enabled }}',
    );
    for (const id of ['sandbox-and-review', 'clean-room-sign']) {
      assert.match(String(wf.jobs[id].if), /flag_on == 'true'/);
      assert.doesNotMatch(String(wf.jobs[id].if), /vars\./);
    }
  });
});
