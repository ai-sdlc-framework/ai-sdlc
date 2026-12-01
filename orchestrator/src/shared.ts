/**
 * Shared utilities extracted from execute.ts and fix-ci.ts.
 * Eliminates ~400 lines of duplicated logic across orchestrators.
 */

import { execFile } from 'node:child_process';
import { join } from 'node:path';
import {
  createAuditLog,
  createFileSink,
  authorize,
  checkAllFrameworks,
  createAgentMemory,
  createFileLongTermMemory,
  createFileEpisodicMemory,
  type AuditLog,
  type AgentConstraints,
  type AutonomyLevel,
  type AutonomyPolicy,
  type Permissions,
  type MetricStore,
  type AgentMemory,
  type ComplianceCoverageReport,
  type SecretStore,
  type AuthorizationHook,
  type AuthorizationContext,
  type AuthorizationResult,
} from '@ai-sdlc/reference';
import {
  DEFAULT_GITHUB_ORG,
  DEFAULT_GITHUB_REPO,
  DEFAULT_CONFIG_DIR_NAME,
  DEFAULT_REQUIRE_TESTS,
  DEFAULT_BRANCH_TEMPLATE,
  DEFAULT_BRANCH_PATTERN,
  DEFAULT_PR_TITLE_TEMPLATE,
} from './defaults.js';

export function execFileAsync(
  cmd: string,
  args: string[],
  opts?: Record<string, unknown>,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, opts ?? {}, (err, stdout, stderr) => {
      if (err) reject(err);
      else resolve({ stdout, stderr });
    });
  });
}

// ── Template interpolation ────────────────────────────────────────────

/**
 * Replace `{key}` placeholders in a string with values from `vars`.
 * Unknown keys are left as-is.
 */
export function interpolate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? `{${key}}`);
}

/**
 * Build the standard set of template vars for branch / PR / notification interpolation.
 * Provides backward-compatible {issueNumber} + {issueTitle} alongside backlog-friendly
 * {issueId}, {issueIdLower}, {slug}.
 */
export function buildIssueTemplateVars(
  issueId: string,
  issueTitle: string,
): Record<string, string> {
  return {
    issueNumber: issueId,
    issueTitle,
    issueId,
    issueIdLower: issueId.toLowerCase(),
    slug: slugify(issueTitle),
  };
}

/**
 * Convert an arbitrary string to a kebab-case slug suitable for branch names.
 * Lowercases, replaces non-alphanumerics with single dashes, trims dashes from
 * start/end, and truncates to 40 chars at a word boundary so the resulting
 * branch name stays under git's path-component limits.
 */
export function slugify(input: string, maxLen = 40): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (cleaned.length <= maxLen) return cleaned;
  // Truncate at the last dash before maxLen so we don't cut a word in half.
  const truncated = cleaned.slice(0, maxLen);
  const lastDash = truncated.lastIndexOf('-');
  return lastDash > maxLen / 2 ? truncated.slice(0, lastDash) : truncated;
}

/**
 * Interpolate a branch name pattern by replacing `{key}` placeholders.
 * Falls back to `ai-sdlc/issue-{issueNumber}` when no pattern is provided.
 *
 * **Security advisory — `{issueTitle}` is unsafe in custom branch patterns.**
 * Issue titles are user-supplied and may contain characters outside the safe
 * git ref charset `[A-Za-z0-9/_.-]` (e.g. spaces, colons, parentheses, Unicode).
 * When those characters are interpolated into a custom `branchPattern`, the
 * resulting branch name fails `validateBranchName()` and the pipeline aborts.
 * Use `{slug}` instead — it is the output of `slugify(issueTitle)` and is
 * guaranteed to consist only of lowercase alphanumerics and hyphens.
 *
 * @example
 * // SAFE:
 * 'ai-sdlc/{issueIdLower}-{slug}'   // slug is pre-sanitized
 *
 * // UNSAFE (may throw validateBranchName):
 * 'ai-sdlc/{issueIdLower}-{issueTitle}'  // issueTitle is raw user input
 */
export function interpolateBranchPattern(
  pattern: string | undefined,
  vars: Record<string, string>,
): string {
  return interpolate(pattern ?? DEFAULT_BRANCH_TEMPLATE, vars);
}

/**
 * Validate that a computed branch name is safe to pass to `git` as a
 * positional argument (defense against second-order command injection,
 * CodeQL js/second-order-command-line-injection, alert #167).
 *
 * Git ref names MUST:
 *   - Not start with `-` (would be parsed as a flag, e.g. `--upload-pack=cmd`)
 *   - Contain only safe characters: alphanumerics, `/`, `-`, `_`, `.`
 *
 * Throws `Error` when the name fails validation so the pipeline aborts
 * before any `git fetch/checkout/push` call uses the tainted value.
 */
export function validateBranchName(name: string): void {
  if (name.startsWith('-')) {
    throw new Error(
      `[security] Computed branch name starts with '-' and would be interpreted as a git flag: ${JSON.stringify(name)}`,
    );
  }
  // Allow the chars that appear in all supported branch name templates:
  // alphanumerics, forward-slash (namespace separator), hyphen, underscore, dot.
  if (!/^[A-Za-z0-9/_.-]+$/.test(name)) {
    throw new Error(
      `[security] Computed branch name contains characters outside the safe ref charset [A-Za-z0-9/_.-]: ${JSON.stringify(name)}`,
    );
  }
}

/**
 * Interpolate a PR title template by replacing `{key}` placeholders.
 * Falls back to `fix: {issueTitle} (#{issueNumber})` when no template is provided.
 */
export function interpolatePRTitle(
  template: string | undefined,
  vars: Record<string, string>,
): string {
  return interpolate(template ?? DEFAULT_PR_TITLE_TEMPLATE, vars);
}

// ── Branch pattern ───────────────────────────────────────────────────

export const BRANCH_PATTERN = DEFAULT_BRANCH_PATTERN;

/**
 * Extract the issue number from an `ai-sdlc/issue-N` branch name.
 * Returns null if the branch doesn't match the pattern.
 */
export function extractIssueNumber(branch: string): number | null {
  const match = branch.match(BRANCH_PATTERN);
  return match ? Number(match[1]) : null;
}

/**
 * Extract the issue ID from an `ai-sdlc/issue-<id>` branch name.
 * Supports both numeric ("42") and string ("AISDLC-3") IDs.
 * Returns null if the branch doesn't match.
 */
export function extractIssueId(branch: string): string | null {
  const match = branch.match(/^ai-sdlc\/issue-(.+)$/);
  return match ? match[1] : null;
}

// ── GitHub config ────────────────────────────────────────────────────

export interface GitHubEnvConfig {
  org: string;
  repo: string;
  token: string | undefined;
}

/**
 * Read GitHub org/repo/token from standard environment variables.
 * Accepts an optional SecretStore to resolve the token through the
 * adapter system instead of reading process.env directly.
 *
 * Falls back to empty strings when no env vars are set — explicit
 * configuration is required for production use.
 */
export function getGitHubConfig(secretStore?: SecretStore): GitHubEnvConfig {
  const org = process.env.GITHUB_REPOSITORY_OWNER ?? DEFAULT_GITHUB_ORG;
  const repo = process.env.GITHUB_REPOSITORY?.split('/')[1] ?? DEFAULT_GITHUB_REPO;
  const token = secretStore
    ? secretStore.get('github-token')
    : process.env.GITHUB_TOKEN || undefined;
  return { org, repo, token };
}

// ── Repo root ────────────────────────────────────────────────────────

/**
 * Resolve the repository root directory using `git rev-parse`.
 */
export async function resolveRepoRoot(): Promise<string> {
  const { stdout } = await execFileAsync('git', ['rev-parse', '--show-toplevel']);
  return stdout.trim();
}

// ── Audit log factory ────────────────────────────────────────────────

/**
 * Create the default JSONL-backed audit log for a work directory.
 */
export function createDefaultAuditLog(workDir: string): AuditLog {
  return createAuditLog(createFileSink(join(workDir, DEFAULT_CONFIG_DIR_NAME, 'audit.jsonl')));
}

// ── Autonomy helpers ─────────────────────────────────────────────────

/**
 * Find the applicable autonomy level from the policy.
 * @param maxLevel Maximum level to search for (default 1).
 */
export function resolveAutonomyLevel(policy: AutonomyPolicy, maxLevel = 1): AutonomyLevel {
  const level = policy.spec.levels.find((l) => l.level <= maxLevel);
  if (!level) {
    throw new Error(`No autonomy level 0 or ${maxLevel} found in policy`);
  }
  return level;
}

/**
 * Merge blocked paths from agent constraints and autonomy guardrails,
 * deduplicating the result.
 */
export function mergeBlockedPaths(
  constraints: AgentConstraints,
  guardrails: { blockedPaths?: string[] },
): string[] {
  const agentBlocked = constraints.blockedPaths ?? [];
  const autonomyBlocked = guardrails.blockedPaths ?? [];
  return [...new Set([...agentBlocked, ...autonomyBlocked])];
}

/**
 * Resolve the effective agent constraints from an AgentRole and autonomy level.
 */
export function resolveConstraints(
  agentConstraints: AgentConstraints | undefined,
  autonomyLevel: AutonomyLevel,
): { maxFiles: number | undefined; requireTests: boolean; blockedPaths: string[] } {
  const constraints = agentConstraints ?? {
    requireTests: DEFAULT_REQUIRE_TESTS,
    blockedPaths: [],
  };
  // AISDLC-1478: no file-count default. An omitted maxFilesPerChange means no limit.
  return {
    maxFiles: constraints.maxFilesPerChange,
    requireTests: constraints.requireTests ?? DEFAULT_REQUIRE_TESTS,
    blockedPaths: mergeBlockedPaths(constraints, autonomyLevel.guardrails),
  };
}

// ── Routing strategy ─────────────────────────────────────────────────

/**
 * Check if a routing strategy allows fully autonomous execution.
 */
export function isAutonomousStrategy(strategy: string): boolean {
  return strategy === 'fully-autonomous' || strategy === 'ai-with-review';
}

// ── Metric store helper ──────────────────────────────────────────────

/**
 * Record a metric to an optional MetricStore (no-ops if store is undefined).
 */
export function recordMetric(store: MetricStore | undefined, metric: string, value: number): void {
  if (store) store.record({ metric, value });
}

// ── Output validation (shared block) ─────────────────────────────────

import { validateAgentOutput } from './validate-agent-output.js';
import type { Logger } from './logger.js';

export interface ValidateAndAuditParams {
  filesChanged: string[];
  workDir: string;
  constraints: { maxFilesPerChange?: number; requireTests: boolean; blockedPaths: string[] };
  guardrails: { maxLinesPerPR?: number };
  auditLog: AuditLog;
  log: Logger;
  /** Optional callback to post a comment on validation failure. */
  onViolation?: (violationList: string) => Promise<void>;
}

/**
 * Validate agent output against guardrails and record audit entries.
 * Throws on guardrail violations.
 */
export async function validateAndAuditOutput(params: ValidateAndAuditParams): Promise<void> {
  const { filesChanged, workDir, constraints, guardrails, auditLog, log, onViolation } = params;

  log.stage('validate-output');

  const validation = await validateAgentOutput({
    filesChanged,
    workDir,
    constraints,
    guardrails,
  });
  log.stageEnd('validate-output');

  if (!validation.passed) {
    auditLog.record({
      actor: 'system',
      action: 'check',
      resource: 'agent-output',
      decision: 'denied',
      details: { violations: validation.violations.map((v) => v.rule) },
    });
    const violationList = validation.violations
      .map((v) => `- **${v.rule}**: ${v.message}`)
      .join('\n');
    if (onViolation) {
      await onViolation(violationList);
    }
    throw new Error('Agent output failed guardrail validation');
  }

  // AISDLC-1478: advisory findings (the file-count guideline) are logged and kept
  // in the audit record, but do not block.
  const warnings = validation.violations.map((v) => v.rule);
  for (const v of validation.violations) log.info(`warning (${v.rule}): ${v.message}`);
  auditLog.record({
    actor: 'system',
    action: 'check',
    resource: 'agent-output',
    decision: 'allowed',
    ...(warnings.length > 0 ? { details: { warnings } } : {}),
  });
}

// ── Agent memory ─────────────────────────────────────────────────────

/**
 * Create a pipeline agent memory backed by local files.
 */
export function createPipelineMemory(workDir: string): AgentMemory {
  const base = createAgentMemory();
  const memDir = join(workDir, DEFAULT_CONFIG_DIR_NAME, 'memory');
  return {
    ...base,
    longTerm: createFileLongTermMemory(join(memDir, 'long-term.json')),
    episodic: createFileEpisodicMemory(join(memDir, 'episodes.json')),
  };
}

// ── Compliance reporting ─────────────────────────────────────────────

/**
 * Evaluate pipeline compliance across all regulatory frameworks.
 */
export function evaluatePipelineCompliance(hasMemory: boolean): ComplianceCoverageReport[] {
  const controls = new Set([
    'quality-gates',
    'audit-logging',
    'autonomy-governance',
    'human-review',
    'metrics-collection',
    'complexity-routing',
  ]);
  if (hasMemory) controls.add('agent-memory');
  return checkAllFrameworks(controls);
}

// ── ABAC authorization ───────────────────────────────────────────────

/**
 * Authorize a list of files against ABAC permissions and agent constraints.
 * Throws on the first denied file.
 */
export function authorizeFilesChanged(
  files: string[],
  permissions: Permissions,
  constraints: AgentConstraints | undefined,
  auditLog: AuditLog,
  actor: string,
): void {
  for (const file of files) {
    const result = authorize(permissions, constraints, 'write', file);
    if (!result.allowed) {
      auditLog.record({
        actor,
        action: 'write',
        resource: file,
        decision: 'denied',
        details: { reason: result.reason, layer: result.layer },
      });
      throw new Error(`Authorization denied for ${file}: ${result.reason}`);
    }
  }
}

// ── Authorization middleware chains ──────────────────────────────────

/**
 * Create an ABAC permission-check hook wrapping the existing authorize().
 */
export function createAbacPermissionHook(
  permissions: Permissions,
  constraints: AgentConstraints | undefined,
): AuthorizationHook {
  return (ctx: AuthorizationContext): AuthorizationResult => {
    return authorize(permissions, constraints, ctx.action, ctx.target);
  };
}

/**
 * Create a blocked-paths guardrail hook.
 */
export function createBlockedPathsHook(blockedPaths: string[]): AuthorizationHook {
  return (ctx: AuthorizationContext): AuthorizationResult => {
    for (const pattern of blockedPaths) {
      const regex = new RegExp(
        '^' +
          pattern
            .replace(/[.+^${}()|[\]\\]/g, '\\$&')
            .replace(/\*\*/g, '{{GLOBSTAR}}')
            .replace(/\*/g, '[^/]*')
            .replace(/\{\{GLOBSTAR\}\}/g, '.*') +
          '$',
      );
      if (regex.test(ctx.target)) {
        return {
          allowed: false,
          reason: `Target "${ctx.target}" matches blocked path "${pattern}"`,
          layer: 'constraints',
        };
      }
    }
    return { allowed: true };
  };
}

/**
 * Create an audit logging hook that records authorization decisions.
 */
export function createAuditLoggingHook(auditLog: AuditLog): AuthorizationHook {
  return (ctx: AuthorizationContext): AuthorizationResult => {
    auditLog.record({
      actor: ctx.agent,
      action: ctx.action,
      resource: ctx.target,
      decision: 'allowed',
      details: { hook: 'audit-logging' },
    });
    return { allowed: true };
  };
}

/**
 * Compose multiple AuthorizationHook functions into a chain.
 * Hooks are executed in order; the first denial short-circuits.
 */
export function createPipelineAuthorizationChain(hooks: AuthorizationHook[]): AuthorizationHook {
  return (ctx: AuthorizationContext): AuthorizationResult => {
    for (const hook of hooks) {
      const result = hook(ctx);
      if (!result.allowed) return result;
    }
    return { allowed: true };
  };
}

export type { AuthorizationHook, AuthorizationContext, AuthorizationResult };

// ── Issue ID helpers ─────────────────────────────────────────────────

/**
 * Try to parse a numeric issue number from a string issue ID.
 * Returns `null` for non-numeric IDs like "AISDLC-3".
 */
export function issueIdToNumber(issueId: string): number | null {
  const n = Number(issueId);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Format an issue reference for PR close keywords.
 * Numeric IDs get a `#` prefix (e.g., "#42").
 * String IDs are used as-is (e.g., "AISDLC-3").
 */
export function formatIssueRef(issueId: string): string {
  const n = issueIdToNumber(issueId);
  return n !== null ? `#${n}` : issueId;
}
