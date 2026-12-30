/**
 * ai-sdlc doctor — reports the REAL state of this repo's attestation
 * governance (AISDLC-560).
 *
 * Motivation: `ai-sdlc init` can scaffold every *artifact* of review
 * attestation (`.ai-sdlc/trusted-reviewers.yaml`, `.ai-sdlc/attestations/`,
 * `.github/workflows/verify-attestation.yml`) while installing zero
 * enforcement — by deliberate design (Q3 in the AISDLC-140 redesign:
 * attestation ships audit-only; see `docs/operations/quality-gate.md` and
 * the Q-decisions note at the top of `init-templates.ts`). From inside a
 * freshly initialized repo, a populated keyring is easy to mistake for a
 * working gate: nothing in the repo state contradicts that impression
 * unless you go looking for it.
 *
 * `ai-sdlc doctor` is that "going looking" made instant. It inspects the
 * filesystem (and, best-effort, GitHub branch protection) and reports one
 * of three states:
 *
 *   - `neither`            — no attestation artifacts installed at all.
 *   - `artifacts-only`     — keyring/workflow/attestations dir present,
 *                            but nothing detected that would actually
 *                            block a merge on missing/invalid attestation.
 *   - `fully-configured`   — artifacts present AND a real enforcement
 *                            signal is detected (branch protection
 *                            requiring an approving review, wired through
 *                            `ai-sdlc init --add branch-protection`).
 *
 * `checkAttestationGovernance` is the reusable, hermetically-testable
 * core — it takes only filesystem + subprocess adapters, no CLI/global
 * state, so other consumers (e.g. the SessionStart hook wording fix
 * tracked as AISDLC-561) can import it directly instead of
 * re-implementing the same detection logic.
 */

import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { Command } from 'commander';
import { formatOutput } from '../formatters/index.js';
import {
  CLIENT_SIDE_ONLY_MESSAGE,
  PR_READY_CONTEXT,
  allowMergeFromAgentRole,
  fetchBranchProtectionStatus,
  reviewControlSatisfied,
  type AllowMerge,
} from './branch-protection-shared.js';
import { cleanGitEnv } from '../../runtime/git-env.js';
import {
  DOCTOR_CHECKS,
  buildProductionCheckAdapters,
  runDoctorChecks,
  runDoctorFixes,
  renderFullDoctorReport,
  summarizeDoctorResults,
  resolvePluginInstall,
  type DoctorCheckAdapters,
} from './doctor-checks.js';

// ── Types ──────────────────────────────────────────────────────────────

export type AttestationDoctorState = 'neither' | 'artifacts-only' | 'fully-configured';

export interface AttestationArtifacts {
  /** `.ai-sdlc/trusted-reviewers.yaml` exists. */
  trustedReviewers: boolean;
  /** `.ai-sdlc/attestations/` directory exists. */
  attestationsDir: boolean;
  /** `.github/workflows/verify-attestation.yml` exists. */
  verifyWorkflow: boolean;
}

export interface BranchProtectionCheck {
  /**
   * Whether the check actually ran (i.e. `gh` was available, on PATH,
   * authenticated, and the repo has a resolvable owner/repo). When
   * false, `requiresApprovingReview` / `requiresPrReady` are always
   * false and `error` explains why.
   */
  checked: boolean;
  /** `required_pull_request_reviews.required_approving_review_count >= 1`. */
  requiresApprovingReview: boolean;
  /** The live `required_approving_review_count` (0 when absent); set when checked. */
  approvingReviewCount?: number;
  /** `required_status_checks.contexts` includes `ai-sdlc/pr-ready`. */
  requiresPrReady: boolean;
  /**
   * `required_status_checks.contexts` includes `ai-sdlc/attestation` directly
   * — the AISDLC-388 misconfiguration doctor check #7 flags (attestation is
   * audit-only; it should feed the `ai-sdlc/pr-ready` rollup, not be
   * required on its own).
   */
  requiresAttestationDirectly?: boolean;
  /** `required_status_checks.contexts` includes `Backlog Drift` (AISDLC-582). */
  requiresBacklogDrift?: boolean;
  /** Branch whose protection was read. */
  branch?: string;
  /** Branch-protection API returned 403 (GitHub Free private repo): client-side enforcement only (AISDLC-748). */
  apiUnavailable?: boolean;
  /** Reason the check could not run, or that the API call failed. */
  error?: string;
}

export interface AttestationDoctorResult {
  state: AttestationDoctorState;
  artifacts: AttestationArtifacts;
  artifactsPresent: boolean;
  branchProtection: BranchProtectionCheck;
  enforcementConfigured: boolean;
  /** Resolved `allowMerge` from `.ai-sdlc/agent-role.yaml` (AISDLC-1384). */
  allowMerge: AllowMerge;
  /**
   * The live review count is not an acceptable review control: 0 approving reviews
   * without the `allowMerge: onGreenClean` + `ai-sdlc/pr-ready` pairing (DEC-0425).
   * Present only when branch protection was read.
   */
  reviewPairingError?: string;
  /** Present whenever state !== 'fully-configured'; names the gap explicitly. */
  gap?: string;
  /** The command that closes the gap, when one exists. */
  closingCommand?: string;
}

/**
 * Adapter bag so `checkAttestationGovernance` is hermetically testable
 * with `mkdtemp` fixtures and a stubbed `runCommand` — no real `gh`
 * process, no network, no shared /tmp state. Mirrors the `FeatureAdapters`
 * pattern in `init-features.ts`.
 */
export interface DoctorAdapters {
  /** Test for path existence. Production = `node:fs.existsSync`. */
  exists: (path: string) => boolean;
  /**
   * Run a shell command and capture stdout/exitCode (and stderr, when the
   * caller needs to classify the failure — e.g. npm E404 vs. an offline
   * registry). Production shells out via `execFileSync`; tests inject a stub.
   * `stderr` is optional so existing stubs that return only
   * `{ stdout, exitCode }` keep compiling.
   */
  runCommand: (
    cmd: string,
    args: string[],
  ) => {
    stdout: string;
    exitCode: number;
    stderr?: string;
  };
  /** Read a file, null when absent. Production = `readFileSync`; optional for older stubs. */
  readFile?: (path: string) => string | null;
}

/** Exit code reported when a command could not be run at all (see `runCommand`). */
export const SPAWN_FAILED_EXIT_CODE = 127;

export function buildProductionDoctorAdapters(): DoctorAdapters {
  return {
    exists: existsSync,
    readFile: (path) => {
      try {
        return readFileSync(path, 'utf-8');
      } catch {
        return null;
      }
    },
    runCommand: (cmd, args) => {
      // `execFileSync` (no shell): args pass through as a true argv
      // array, never word-split or shell-interpreted. Mirrors the
      // `runCommand` adapter in `init-features.ts`'s
      // `buildProductionAdapters()`.
      try {
        const stdout = execFileSync(cmd, args, {
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'pipe'],
          // git answers about the directory it is given, not the repository a
          // surrounding hook exported through GIT_DIR / GIT_WORK_TREE.
          ...(cmd === 'git' ? { env: cleanGitEnv() } : {}),
        });
        return { stdout, exitCode: 0, stderr: '' };
      } catch (err) {
        const e = err as { stdout?: Buffer | string; stderr?: Buffer | string; status?: number };
        return {
          stdout: typeof e.stdout === 'string' ? e.stdout : (e.stdout?.toString() ?? ''),
          stderr: typeof e.stderr === 'string' ? e.stderr : (e.stderr?.toString() ?? ''),
          // No numeric status means the process never ran to an exit (git missing,
          // killed by a signal). 127 is the shell's "command not found", so a caller
          // can tell it from a command that ran and exited 1.
          exitCode: e.status ?? SPAWN_FAILED_EXIT_CODE,
        };
      }
    },
  };
}

// ── Detection ─────────────────────────────────────────────────────────

/** Detect which attestation artifacts are present on disk. */
export function detectAttestationArtifacts(
  projectDir: string,
  adapters: Pick<DoctorAdapters, 'exists'>,
): AttestationArtifacts {
  return {
    trustedReviewers: adapters.exists(join(projectDir, '.ai-sdlc', 'trusted-reviewers.yaml')),
    attestationsDir: adapters.exists(join(projectDir, '.ai-sdlc', 'attestations')),
    verifyWorkflow: adapters.exists(
      join(projectDir, '.github', 'workflows', 'verify-attestation.yml'),
    ),
  };
}

/**
 * Best-effort branch-protection lookup via `gh api`. Never throws —
 * absence of `gh`, missing auth, or an unresolvable remote all collapse
 * to `checked: false` with an explanatory `error` rather than crashing
 * `ai-sdlc doctor`.
 */
export function checkBranchProtection(
  // `gh` resolves the repo from cwd; projectDir is read for
  // `spec.branching.targetBranch` in `.ai-sdlc/pipeline.yaml`.
  projectDir: string,
  adapters: Pick<DoctorAdapters, 'runCommand'>,
): BranchProtectionCheck {
  // Delegates to the shared helper (AISDLC-578) so this and
  // `init-features.ts`'s `applyBranchProtection` can't independently drift.
  // The error wording differs slightly from the pre-578 inline
  // implementation (now sourced from `resolveOwnerRepoSlug`'s shared
  // message) — existing tests assert on substrings, not exact text.
  return fetchBranchProtectionStatus(adapters, projectDir);
}

/**
 * The reusable core: inspect `projectDir` and classify this repo's
 * attestation governance into one of three states. Pure given its
 * adapters — no console output, no process.exit.
 */
export function checkAttestationGovernance(
  projectDir: string,
  adapters: DoctorAdapters,
): AttestationDoctorResult {
  const artifacts = detectAttestationArtifacts(projectDir, adapters);
  const artifactsPresent =
    artifacts.trustedReviewers || artifacts.attestationsDir || artifacts.verifyWorkflow;

  const branchProtection = checkBranchProtection(projectDir, adapters);
  const roleText = adapters.readFile
    ? adapters.readFile(join(projectDir, '.ai-sdlc', 'agent-role.yaml'))
    : null;
  const allowMerge = allowMergeFromAgentRole(roleText);
  const count =
    branchProtection.approvingReviewCount ?? (branchProtection.requiresApprovingReview ? 1 : 0);
  const reviewOk = reviewControlSatisfied(count, allowMerge, branchProtection.requiresPrReady);
  const enforcementConfigured =
    branchProtection.checked && reviewOk && branchProtection.requiresPrReady;

  let state: AttestationDoctorState;
  if (!artifactsPresent) {
    state = 'neither';
  } else if (enforcementConfigured) {
    state = 'fully-configured';
  } else {
    state = 'artifacts-only';
  }

  const result: AttestationDoctorResult = {
    state,
    artifacts,
    artifactsPresent,
    branchProtection,
    enforcementConfigured,
    allowMerge,
  };
  if (branchProtection.checked && !reviewOk) {
    result.reviewPairingError =
      `branch protection requires 0 approving reviews but allowMerge is ${allowMerge}` +
      (allowMerge === 'onGreenClean' ? ` and ${PR_READY_CONTEXT} is not required` : '') +
      `: 0 reviews is the review control only with allowMerge: onGreenClean and ${PR_READY_CONTEXT} required (DEC-0425)`;
  }

  if (state === 'neither') {
    result.gap =
      'No attestation infrastructure installed — no keyring, no attestations dir, no verify-attestation.yml.';
    result.closingCommand = 'ai-sdlc init --add attestation';
  } else if (state === 'artifacts-only') {
    result.gap =
      'Attestation artifacts present (keyring and/or verify-attestation.yml and/or attestations dir), ' +
      'but no enforcement configured. By design (AISDLC-140 Q3) verify-attestation.yml is AUDIT-ONLY — it ' +
      'never fails the build. Nothing currently blocks a merge on missing or invalid review attestation.' +
      (branchProtection.error ? ` (branch-protection check: ${branchProtection.error})` : '');
    result.closingCommand = 'ai-sdlc init --add branch-protection';
  }

  return result;
}

// ── Rendering ─────────────────────────────────────────────────────────

/** Render a human-readable report. Used by the table formatter + tests. */
export function renderDoctorReport(result: AttestationDoctorResult): string[] {
  const lines: string[] = [];
  lines.push('AI-SDLC Doctor — Attestation Governance');
  lines.push('─'.repeat(50));

  const stateLabel: Record<AttestationDoctorState, string> = {
    neither: 'NEITHER — no attestation artifacts installed',
    'artifacts-only': 'ARTIFACTS-ONLY — installed, not enforced',
    'fully-configured': 'FULLY CONFIGURED — artifacts + enforcement',
  };
  lines.push(`State: ${stateLabel[result.state]}`);
  lines.push('');

  lines.push('Artifacts:');
  lines.push(
    `  trusted-reviewers.yaml:      ${result.artifacts.trustedReviewers ? 'present' : 'absent'}`,
  );
  lines.push(
    `  .ai-sdlc/attestations/:      ${result.artifacts.attestationsDir ? 'present' : 'absent'}`,
  );
  lines.push(
    `  verify-attestation.yml:      ${result.artifacts.verifyWorkflow ? 'present' : 'absent'}`,
  );
  lines.push('');

  lines.push('Enforcement:');
  const bpBranch = result.branchProtection.branch ?? 'main';
  if (result.branchProtection.checked) {
    lines.push(
      `  branch protection (${bpBranch}):    requires approving review = ${result.branchProtection.requiresApprovingReview}, requires ai-sdlc/pr-ready = ${result.branchProtection.requiresPrReady}, allowMerge = ${result.allowMerge}`,
    );
    if (result.reviewPairingError) lines.push(`  ERROR ${result.reviewPairingError}`);
  } else if (result.branchProtection.apiUnavailable) {
    lines.push(`  branch protection (${bpBranch}):    unavailable (HTTP 403)`);
    lines.push(`  ERROR ${CLIENT_SIDE_ONLY_MESSAGE}`);
  } else {
    lines.push(
      `  branch protection (${bpBranch}):    unknown (${result.branchProtection.error ?? 'not checked'})`,
    );
  }
  lines.push(`  enforcement configured:      ${result.enforcementConfigured}`);
  lines.push('');

  if (result.gap) {
    lines.push('Gap:');
    lines.push(`  ${result.gap}`);
    lines.push('');
  }
  if (result.closingCommand) {
    lines.push(`Close it with: ${result.closingCommand}`);
    lines.push('');
  }

  if (result.state === 'fully-configured') {
    lines.push('Note: attestation itself remains an audit trail, not an independently-verified');
    lines.push('signal — "enforcement" here means branch protection requires a human approving');
    lines.push("review before merge, per the framework's audit-at-source design.");
  }

  return lines;
}

// ── Command ───────────────────────────────────────────────────────────

/**
 * Builds the `doctor` Command. Runs the full check REGISTRY
 * (`doctor-checks.ts`, AISDLC-578) — the single attestation-governance
 * check shipped in AISDLC-560 is now one of several checks in that
 * registry, reused verbatim via `checkAttestationGovernance`.
 *
 * `buildAdapters` defaults to the real filesystem/`gh`/npm adapters;
 * tests inject a stub factory so every check's outcome (and therefore the
 * exit-code contract) is deterministic without shelling out to real
 * subprocesses.
 *
 * Exit code contract: non-zero when any check is `fail` severity; `warn`
 * severity alone exits 0 unless `--strict` is passed (promotes warn to a
 * blocking exit).
 */
export function createDoctorCommand(
  buildAdapters: () => DoctorCheckAdapters = buildProductionCheckAdapters,
): Command {
  return new Command('doctor')
    .description(
      "Audit this project's ai-sdlc configuration health: plugin/pin versions, manifest agreement, attestation governance, and more",
    )
    .option(
      '--only <id>',
      'run only the check with this id (e.g. attestation-governance); used by the SessionStart hook (AISDLC-561)',
    )
    .option('--task <id>', 'task id for task-scoped checks (lease-push-preflight, AISDLC-798)')
    .option(
      '--codex-denied-call',
      'also make one harmless Codex call that the guards must deny; it uses your Codex plan',
      false,
    )
    .option('--fix', 'apply the safe/mechanical auto-fixes, then re-report', false)
    .option(
      '--strict',
      'exit non-zero on warn severity too (default: only fail exits non-zero)',
      false,
    )
    .action(
      async (
        opts: {
          fix?: boolean;
          strict?: boolean;
          only?: string;
          task?: string;
          codexDeniedCall?: boolean;
        },
        cmd,
      ) => {
        const globalOpts = cmd.parent?.opts() ?? {};
        const format = globalOpts.format ?? 'table';
        const projectDir = process.cwd();

        const adapters = buildAdapters();
        const ctx = {
          projectDir,
          adapters,
          ...(opts.task ? { taskId: opts.task } : {}),
          ...(opts.codexDeniedCall ? { codexDeniedCall: true } : {}),
        };

        if (opts.fix) {
          const fixes = runDoctorFixes(ctx);
          for (const fix of fixes) {
            console.log(`[fix] ${fix.id}: ${fix.applied ? 'applied' : 'skipped'} — ${fix.detail}`);
          }
        }

        const selected = opts.only
          ? DOCTOR_CHECKS.filter((c) => c.id === opts.only)
          : DOCTOR_CHECKS;
        if (opts.only && selected.length === 0) {
          console.error(`Unknown doctor check id: ${opts.only}`);
          process.exitCode = 2;
          return;
        }
        const results = runDoctorChecks(ctx, selected);
        const summary = summarizeDoctorResults(results);
        const install = resolvePluginInstall(ctx);

        if (format === 'json') {
          console.log(
            formatOutput('json', {
              install,
              results,
              summary,
            } as unknown as Record<string, unknown>),
          );
        } else if (format === 'minimal') {
          console.log(
            formatOutput('minimal', {
              type: 'doctor',
              summary,
            } as unknown as Record<string, unknown>),
          );
        } else {
          for (const line of renderFullDoctorReport(results, install)) {
            console.log(line);
          }
        }

        const shouldFail = summary.fail > 0 || (opts.strict && summary.warn > 0);
        if (shouldFail) {
          process.exitCode = 1;
        }
      },
    );
}

export const doctorCommand = createDoctorCommand();
