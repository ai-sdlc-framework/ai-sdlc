/**
 * Main pipeline execution — the heart of the dogfood loop.
 *
 * Flow:
 *   load config -> fetch issue -> validate -> check autonomy ->
 *   create branch -> invoke agent -> authorize -> validate -> push -> create PR -> comment
 */

import { mintTraceId, traceIdFromEnv } from '@ai-sdlc/reference/log';
import {
  routeByComplexity,
  evaluatePromotion,
  selectModel,
  withSpan,
  getMeter,
  SPAN_NAMES,
  METRIC_NAMES,
  ATTRIBUTE_KEYS,
  type IssueTracker,
  type SourceControl,
  type AuditLog,
  type AgentMetrics,
  type MetricStore,
  type AgentMemory,
  type ExpressionEvaluator,
  type LLMEvaluator,
  type Issue,
  type SecretStore,
  type CostReceipt,
} from '@ai-sdlc/reference';
import { loadConfigAsync, type AiSdlcConfig } from './config.js';
import { validateIssue, validateIssueWithExtensions, parseComplexity } from './validate-issue.js';
import { validateAgentOutput } from './validate-agent-output.js';
import { createLogger, type Logger } from './logger.js';
import {
  RUNTIME_GITIGNORE_SENTINEL,
  hasSentinelLine,
  insertIntoSentinelBlock,
  gitCheckIgnoreArgs,
  interpretCheckIgnoreExit,
  missingRuntimeGitignorePaths,
} from './runtime-gitignore.js';
import {
  createStructuredConsoleLogger,
  createStructuredBufferLogger,
} from './structured-logger.js';
import type { AgentRunner, AgentResult } from './runners/types.js';
import { createRunnerRegistry, resolveRunner } from './runners/runner-registry.js';
import {
  execFileAsync,
  getGitHubConfig,
  resolveRepoRoot,
  createDefaultAuditLog,
  resolveAutonomyLevel,
  resolveConstraints,
  isAutonomousStrategy,
  recordMetric,
  evaluatePipelineCompliance,
  authorizeFilesChanged,
  interpolateBranchPattern,
  interpolatePRTitle,
  issueIdToNumber,
  formatIssueRef,
  buildIssueTemplateVars,
  validateBranchName,
} from './shared.js';
import { cleanGitEnv } from './runtime/git-env.js';
import {
  checkKillSwitch,
  issueAgentCredentials,
  revokeAgentCredentials,
  classifyAndSubmitApproval,
  createPipelineSecurity,
  type SecurityContext,
} from './security.js';
import {
  createPipelineOrchestration,
  executePipelineOrchestration,
  validatePipelineHandoffs,
} from './orchestration.js';
import {
  createPipelineProvenance,
  attachProvenanceToPR,
  validatePipelineProvenance,
  type ProvenanceRecord,
} from './provenance.js';
import {
  createInstrumentedEnforcement,
  createInstrumentedAutonomy,
  createInstrumentedExecutor,
} from './instrumented.js';
import {
  createPipelineDiscovery,
  resolveAgentForIssue,
  createPipelineAgentCardFetcher,
} from './discovery.js';
import {
  createPipelineExpressionEvaluator,
  createPipelineLLMEvaluator,
  createPipelineRegoEvaluator,
  createPipelineCELEvaluator,
  createPipelineABACHook,
  evaluatePipelineGate,
  scorePipelineComplexity,
  evaluatePipelineComplexityRouting,
  evaluatePipelineComplexityRoutingWithJudgment,
  parseDuration,
} from './policy-evaluators.js';
import { buildOrchestratorJudgmentContext } from './judgment-context.js';
import {
  verifyAuditIntegrity,
  createFileAuditLog,
  loadAuditEntries,
  computeAuditHash,
} from './audit-extended.js';
import { renderTemplate } from './notifications.js';
import {
  admitIssueResource,
  createPipelineAdmission,
  type AdmissionPipeline,
} from './admission.js';
import {
  createPipelineAdapterRegistry,
  createPipelineWebhookBridge,
  resolveAdapterFromGit,
  scanPipelineAdapters,
  resolveIssueTrackerFromConfig,
  resolveSourceControlFromConfig,
} from './adapters.js';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  defaultSandboxConstraints,
  DEFAULT_CONFIG_DIR_NAME,
  DEFAULT_PR_FOOTER,
  DEFAULT_LINT_COMMAND,
  DEFAULT_FORMAT_COMMAND,
  DEFAULT_COMMIT_MESSAGE_TEMPLATE,
  DEFAULT_COMMIT_CO_AUTHOR,
  NOTIFICATION_TITLES,
} from './defaults.js';
import {
  checkFrameworkCompliance,
  getControlCatalog,
  getFrameworkMappings,
  listSupportedFrameworks,
} from './compliance-extended.js';
import {
  createSilentLogger,
  withPipelineSpanSync,
  getPipelineTracer,
  validateResourceSchema,
} from './telemetry-extended.js';
import { createPipelineMemory } from './shared.js';
import { hasResourceChanged, fingerprintResource } from './reconcilers.js';
import type { CodebaseContext } from './analysis/types.js';
import type { AutonomyTracker } from './autonomy-tracker.js';
import { CostTracker } from './cost-tracker.js';
import type { StateStore } from './state/store.js';
import { enrichAgentContext } from './context-enrichment.js';
import { reportGateCheckRuns } from './check-runs.js';
import type { PriorityScore } from './priority.js';
import { WorktreePoolManager, readParallelismMode, type ParallelismMode } from './runtime/index.js';

// ── Types ────────────────────────────────────────────────────────────

/**
 * Published shape: changes are additive only (DEC-0679). Removing, renaming or
 * retyping a field is committed as a breaking change. `plugin.test.ts` pins it.
 */
export interface PipelineResult {
  prUrl: string;
  filesChanged: string[];
  promotionEligible: boolean;
}

export interface PromotionResult {
  eligible: boolean;
  fromLevel: number;
  toLevel: number;
}

export interface ExecuteOptions {
  /** Override the config directory (defaults to `.ai-sdlc`). */
  configDir?: string;
  /** Override the working directory (defaults to `process.cwd()`). */
  workDir?: string;
  /** Inject a custom runner (for testing). Wins over runnerName and registry. */
  runner?: AgentRunner;
  /**
   * Select a runner by name from the registry (maps to `--runner <name>` CLI flag).
   * Must be registered (built-in, env-discovered, or loaded via AI_SDLC_RUNNER_PLUGIN).
   * Throws when the name is unknown — no silent fallback.
   */
  runnerName?: string;
  /** Inject a custom issue tracker (for testing). */
  tracker?: IssueTracker;
  /** Inject a custom source control adapter (for testing). */
  sourceControl?: SourceControl;
  /** Inject a custom logger (for testing). */
  logger?: Logger;
  /** Inject a custom audit log (for testing). */
  auditLog?: AuditLog;
  /** In-process metric store for testable telemetry. */
  metricStore?: MetricStore;
  /** Agent memory for long-term/episodic recall. */
  memory?: AgentMemory;
  /** Optional expression evaluator for expression gate rules. */
  expressionEvaluator?: ExpressionEvaluator;
  /** Optional LLM evaluator for LLM gate rules. */
  llmEvaluator?: LLMEvaluator;
  /** Callback invoked when promotion eligibility is evaluated. */
  promotionCallback?: (result: PromotionResult) => void | Promise<void>;
  /** Judgment-layer context for the post-agent complexity factors. Built from config when omitted. */
  judgment?: import('@ai-sdlc/reference').EvaluateJudgmentContext;
  /** Security context for kill switch, JIT credentials, and approval workflow. */
  security?: SecurityContext;
  /** Use the reference structured logger instead of the plain console logger. */
  useStructuredLogger?: boolean;
  /** Include provenance metadata in PR descriptions. Defaults to true when security is provided. */
  includeProvenance?: boolean;
  /** Auto-create default expression/LLM evaluators when none are provided. */
  useDefaultEvaluators?: boolean;
  /** Path to an audit log file for integrity verification at pipeline end. */
  auditFilePath?: string;
  /** Admission pipeline for pre-execution resource validation. */
  admission?: AdmissionPipeline;
  /** Secret store adapter for resolving credentials (defaults to process.env). */
  secretStore?: SecretStore;
  /** Custom PR footer text. Defaults to AI-SDLC attribution link. */
  prFooter?: string;
  /** Codebase context from analysis for agent prompt injection. */
  codebaseContext?: CodebaseContext;
  /** AutonomyTracker for real metric-based promotion/demotion. */
  autonomyTracker?: AutonomyTracker;
  /** CostTracker for recording LLM usage costs. */
  costTracker?: CostTracker;
  /** StateStore for episodic context enrichment. */
  stateStore?: StateStore;
  /** Priority score from PPA scoring (set by watch loop or caller). */
  priorityScore?: PriorityScore;
  /**
   * Override the Pipeline resource selected for this execution. When set, takes
   * precedence over the on-disk `config.pipeline` loaded from `.ai-sdlc/`. The
   * watch loop uses this to pass the dispatcher-selected pipeline (e.g., the
   * backlog pipeline for AISDLC-* issues) instead of letting executePipeline
   * fall back to the canonical pipeline.yaml.
   */
  pipelineOverride?: import('@ai-sdlc/reference').Pipeline;
}

/**
 * Build an actionable error message when a required resource kind is absent.
 *
 * The loader silently drops resource-shaped YAML files that fail schema
 * validation (recording them as `config.warnings`). Without this helper, the
 * caller would only see "No <Kind> resource found in .ai-sdlc/" with no pointer
 * to the real cause. This helper attaches any relevant warnings so the adopter
 * knows *which* file to fix and *why* it was dropped.
 *
 * Non-resource YAMLs (no apiVersion+kind) are silently skipped by design
 * (AISDLC-722 guard); this helper is only called when the resource is truly
 * absent — i.e. no file with the right kind and a passing schema exists.
 */
export function buildMissingResourceError(
  kind: string,
  config: AiSdlcConfig,
  configDir: string,
): string {
  const base = `No ${kind} resource found in ${configDir}`;

  // Find any warnings that mention this kind — these are resource-shaped files
  // that had `apiVersion`+`kind` but failed schema validation and were dropped.
  const relevant = (config.warnings ?? []).filter(
    (w) => w.error.includes('validation failed') || w.error.includes('unknown kind'),
  );

  if (relevant.length === 0) {
    return `${base}. Add a ${kind} YAML file to your .ai-sdlc/ directory. Run \`ai-sdlc init\` to scaffold a minimal working configuration.`;
  }

  const details = relevant.map((w) => `  - ${w.file}: ${w.error}`).join('\n');

  return (
    `${base}.\n` +
    `The following file(s) declared a resource but failed schema validation and were dropped:\n` +
    `${details}\n` +
    `Fix the validation error(s) above, or run \`ai-sdlc init\` to scaffold a minimal working configuration.`
  );
}

/**
 * Execute the full AI-SDLC pipeline for a given issue ID.
 */
export async function executePipeline(
  issueId: string,
  options: ExecuteOptions = {},
): Promise<PipelineResult> {
  const workDir = options.workDir ?? (await resolveRepoRoot());
  const configDir = options.configDir ?? `${workDir}/${DEFAULT_CONFIG_DIR_NAME}`;
  const log =
    options.logger ??
    (options.useStructuredLogger ? createStructuredConsoleLogger() : createLogger());
  const auditLog = options.auditLog ?? createDefaultAuditLog(workDir);
  const metricStore = options.metricStore;

  // RFC-0010 §6/§7 Phase 2: parallelism. Per AISDLC-116 (maintainer directive 2026-05-01),
  // AI_SDLC_PARALLELISM now defaults to 'on' — corpus-driven (no parallelism-related incidents
  // in the trailing observation window) rather than calendar-driven. Explicit
  // 'experimental' is preserved for callers pinning the pre-promotion mode; explicit
  // 'off' / 'disabled' / 'false' / '0' is the opt-out path. When the resolved mode is
  // not 'off', a WorktreePoolManager is instantiated for the worker-pool dispatcher
  // (RFC-0010 §9). The manager is constructed but not yet routed through — Phase 2
  // shipped the wire-in surface; Phase 3 wires the worker pool to consume it.
  const parallelismMode: ParallelismMode = readParallelismMode();
  let worktreePool: WorktreePoolManager | undefined;
  if (parallelismMode !== 'off') {
    worktreePool = new WorktreePoolManager(workDir);
    log.info(`[parallelism] mode=${parallelismMode}, pool root=${worktreePool.rootDir}`);
  }
  void worktreePool; // referenced by Phase 3 dispatcher; silences unused-var lint until then

  // 1. Load .ai-sdlc/ config (async: includes adapter scanning + manifest distribution)
  log.stage('load-config');
  const config: AiSdlcConfig = await loadConfigAsync(configDir);
  log.stageEnd('load-config');

  // If the caller (e.g., cli-watch's pipeline dispatcher) selected a specific
  // Pipeline resource, override the on-disk default. Without this, multi-
  // pipeline configs (RFC-0010 dual workflow: pipeline.yaml + pipeline-backlog.yaml)
  // always fall back to pipeline.yaml because loadConfig prefers it as canonical.
  if (options.pipelineOverride) {
    config.pipeline = options.pipelineOverride;
  }

  // Kill switch check (before any work)
  if (options.security) {
    await checkKillSwitch(options.security);
  }

  // Admission pipeline check (before resource validation)
  if (options.admission && config.pipeline) {
    const admissionResult = await admitIssueResource(config.pipeline, options.admission);
    if (!admissionResult.admitted) {
      throw new Error(`Pipeline admission denied: ${admissionResult.error ?? 'unknown'}`);
    }
    auditLog.record({
      actor: 'system',
      action: 'admit',
      resource: config.pipeline.metadata.name,
      decision: 'allowed',
    });
  }

  if (!config.qualityGate) {
    throw new Error(buildMissingResourceError('QualityGate', config, configDir));
  }
  if (!config.agentRole) {
    throw new Error(buildMissingResourceError('AgentRole', config, configDir));
  }
  if (!config.autonomyPolicy) {
    throw new Error(buildMissingResourceError('AutonomyPolicy', config, configDir));
  }

  // Capture narrowed types for use in closures
  const qualityGate = config.qualityGate;
  const agentRole = config.agentRole;
  const autonomyPolicy = config.autonomyPolicy;

  // Auto-create default evaluators when requested and none provided
  if (options.useDefaultEvaluators) {
    if (!options.expressionEvaluator) {
      options = { ...options, expressionEvaluator: createPipelineExpressionEvaluator() };
    }
    if (!options.llmEvaluator) {
      options = { ...options, llmEvaluator: createPipelineLLMEvaluator() };
    }
  }

  // 2. Create adapters (or use injected ones)
  const { org, repo } = getGitHubConfig(options.secretStore);
  const ghConfig = { org, repo, token: { secretRef: 'github-token' } };

  const tracker = options.tracker ?? resolveIssueTrackerFromConfig(config, ghConfig);
  // Resolve the source-control adapter from AdapterBinding config.
  // options.sourceControl injection still wins (programmatic/testing use).
  // When no SourceControl AdapterBinding is present, defaults to GitHub exactly
  // as before — no regression for existing GitHub adopters (AC #2, AISDLC-530).
  const sc = options.sourceControl ?? resolveSourceControlFromConfig(config, ghConfig);

  // 3. Fetch issue
  log.stage('validate-issue');
  const issue = await tracker.getIssue(issueId);

  // Store issue context in working memory if provided
  if (options.memory) {
    options.memory.working.set('currentIssue', {
      issueId,
      title: issue.title,
      description: issue.description,
    });
  }

  // Capture the user's current HEAD so we can restore it after the pipeline.
  // Without this, `git checkout <issue-branch>` inside the pipeline body
  // leaves the user's working tree on the issue branch even after the run
  // completes (the AISDLC-68 incident). Long-term fix is a worktree pool
  // (RFC-0010 §7); this is the pragmatic save+restore.
  const originalHead = await captureCurrentBranch(workDir);

  // Wrap pipeline body in try/catch to record failure episodes
  try {
    return await executePipelineBody(
      issueId,
      issue,
      config,
      qualityGate,
      agentRole,
      autonomyPolicy,
      tracker,
      sc,
      auditLog,
      metricStore,
      options,
      log,
      workDir,
    );
  } catch (err) {
    // Record failure episode before rethrowing
    if (options.memory) {
      options.memory.episodic.append({
        key: 'pipeline-execution',
        value: {
          issueId,
          outcome: 'failure',
          error: err instanceof Error ? err.message : String(err),
        },
        metadata: { summary: `Failed issue ${formatIssueRef(issueId)}: ${issue.title}` },
      });
      options.memory.working.clear();
    }
    throw err;
  } finally {
    await restoreOriginalBranch(workDir, originalHead, log);
  }
}

/**
 * Capture the current branch name (or commit SHA in detached-HEAD state) so the
 * pipeline can restore the user's worktree after the run. Returns null on git
 * failure — callers treat null as "don't try to restore".
 *
 * @internal — exported for unit tests.
 */
export async function captureCurrentBranch(workDir: string): Promise<string | null> {
  // cleanGitEnv() strips GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE so git
  // resolves against `workDir`'s own .git rather than whatever a parent
  // process (e.g. husky pre-push hook running in another worktree) leaked
  // into the env (AISDLC-72).
  try {
    const { stdout } = await execFileAsync('git', ['symbolic-ref', '--short', 'HEAD'], {
      cwd: workDir,
      env: cleanGitEnv(),
    });
    return stdout.trim();
  } catch {
    // Detached HEAD or no git repo. Try the SHA fallback.
    try {
      const { stdout } = await execFileAsync('git', ['rev-parse', 'HEAD'], {
        cwd: workDir,
        env: cleanGitEnv(),
      });
      return stdout.trim();
    } catch {
      return null;
    }
  }
}

/**
 * Restore the user's original HEAD if the pipeline switched branches AND the
 * working tree is clean. If the working tree has uncommitted changes (from a
 * partial pipeline run), log a warning and leave HEAD where it is — better to
 * preserve the pipeline's state than to clobber whatever the user has.
 *
 * @internal — exported for unit tests.
 */
export async function restoreOriginalBranch(
  workDir: string,
  originalHead: string | null,
  log: { info: (msg: string) => void } | undefined,
): Promise<void> {
  if (!originalHead) return;
  try {
    const current = await captureCurrentBranch(workDir);
    if (current === originalHead) return;
    // Refuse to checkout if the worktree has uncommitted changes — git would
    // either block the checkout or carry the changes across, both bad.
    // cleanGitEnv() prevents leaked GIT_DIR from corrupting these calls (AISDLC-72).
    const { stdout } = await execFileAsync('git', ['status', '--porcelain'], {
      cwd: workDir,
      env: cleanGitEnv(),
    });
    if (stdout.trim().length > 0) {
      log?.info(
        `[pipeline] worktree dirty after pipeline; HEAD left at \`${current}\`. ` +
          `To restore: \`git stash && git checkout ${originalHead}\``,
      );
      return;
    }
    await execFileAsync('git', ['checkout', originalHead], {
      cwd: workDir,
      env: cleanGitEnv(),
    });
  } catch (err) {
    log?.info(
      `[pipeline] failed to restore HEAD to \`${originalHead}\`: ${(err as Error).message}`,
    );
  }
}

/**
 * Push a branch to origin, rebasing onto the remote tip if it has advanced.
 * Pre-AISDLC-68-rerun the pipeline did a plain `git push` and rejected with
 * non-fast-forward when the remote branch had drifted (e.g. a previous run's
 * commits or a manual edit). The fix: try push; on non-fast-forward, fetch +
 * rebase HEAD onto origin/<branch>, retry once. Rebase conflicts surface as
 * the original error so the operator can resolve manually.
 *
 * Local-only mode (AISDLC-530 / AISDLC-527): when there is no 'origin' remote,
 * push is skipped gracefully (returns true to signal the skip). This mirrors the
 * AISDLC-527 fetch guard at step 7 — we detect the "no such remote" pattern in
 * the push error and swallow it exactly as the fetch step does.
 *
 * @returns `true` when push was skipped (local-only repo), `false` when pushed successfully.
 * @internal — exported for unit tests.
 */
export async function pushBranchWithRebase(
  workDir: string,
  branchName: string,
  log: { info: (msg: string) => void } | undefined,
): Promise<boolean> {
  // cleanGitEnv() ensures these git calls bind to `workDir`'s own .git, not
  // a leaked GIT_DIR from a parent process (AISDLC-72).
  const env = cleanGitEnv();
  try {
    await execFileAsync('git', ['push', 'origin', branchName], { cwd: workDir, env });
    return false;
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr ?? (err as Error).message;
    // Local-only repos: no 'origin' remote configured — skip push gracefully.
    // Mirror the AISDLC-527 fetch guard pattern exactly.
    if (/no such remote|does not appear to be a git repository/i.test(stderr)) {
      log?.info(`[pipeline] git push skipped: no 'origin' remote configured (local-only repo)`);
      return true;
    }
    if (!/non-fast-forward|rejected/i.test(stderr)) {
      throw err;
    }
    log?.info(`[pipeline] push rejected (non-fast-forward); rebasing onto origin/${branchName}`);
  }

  // Fetch + rebase + retry. If the rebase fails, surface a clear error.
  try {
    await execFileAsync('git', ['fetch', '--', 'origin', branchName], { cwd: workDir, env });
    await execFileAsync('git', ['rebase', `origin/${branchName}`], { cwd: workDir, env });
  } catch (rebaseErr) {
    // Abort the partial rebase so the worktree isn't left in a half-merged state.
    try {
      await execFileAsync('git', ['rebase', '--abort'], { cwd: workDir, env });
    } catch {
      /* nothing to abort */
    }
    throw new Error(
      `Push rebase failed for branch ${branchName}: ${(rebaseErr as Error).message}. ` +
        `Resolve conflicts manually and re-run the pipeline.`,
      { cause: rebaseErr },
    );
  }

  await execFileAsync('git', ['push', 'origin', branchName], { cwd: workDir, env });
  return false;
}

async function executePipelineBody(
  issueId: string,
  issue: Issue,
  config: AiSdlcConfig,
  qualityGate: NonNullable<AiSdlcConfig['qualityGate']>,
  agentRole: NonNullable<AiSdlcConfig['agentRole']>,
  autonomyPolicy: NonNullable<AiSdlcConfig['autonomyPolicy']>,
  tracker: IssueTracker,
  sc: SourceControl,
  auditLog: AuditLog,
  metricStore: MetricStore | undefined,
  options: ExecuteOptions,
  log: Logger,
  workDir: string,
): Promise<PipelineResult> {
  const issueNumber = issueIdToNumber(issueId);
  const meter = getMeter();

  // Slack notifications (optional — activates when SLACK_BOT_TOKEN is set)
  let slackThreadId: string | undefined;
  const slackToken = process.env.SLACK_BOT_TOKEN;
  const slackChannel = process.env.SLACK_CHANNEL;

  const notifySlack = async (message: string) => {
    if (!slackToken || !slackChannel) return;
    try {
      const body: Record<string, string> = { channel: slackChannel, text: message };
      if (slackThreadId) body.thread_ts = slackThreadId;
      const res = await fetch('https://slack.com/api/chat.postMessage', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${slackToken}`,
        },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { ok: boolean; ts?: string };
      // Capture the first message's timestamp as thread ID
      if (data.ok && !slackThreadId && data.ts) {
        slackThreadId = data.ts;
      }
    } catch {
      // Best-effort — don't fail the pipeline for Slack
    }
  };

  await notifySlack(
    `:rocket: *Pipeline started* for <https://github.com/${process.env.GITHUB_REPOSITORY ?? ''}/issues/${issueId}|#${issueId}: ${issue.title}>`,
  );

  // Discovery: register agent and resolve by issue labels
  const discovery = createPipelineDiscovery();
  discovery.register(agentRole);
  const resolvedAgent = resolveAgentForIssue(discovery, issue.labels ?? []);
  if (resolvedAgent) {
    log.info(`Discovery resolved agent: ${resolvedAgent.metadata.name}`);
  }

  // Validate handoff targets exist before orchestration
  const handoffErrors = validatePipelineHandoffs([agentRole]);
  if (handoffErrors.length > 0) {
    log.info(`Handoff validation warnings: ${handoffErrors.join('; ')}`);
  }

  // Pre-flight: agent card fetcher for A2A discovery
  const _cardFetcher = createPipelineAgentCardFetcher();

  // Instrumented enforcement (wraps enforce with metric recording)
  const instrumentedEnforce = metricStore ? createInstrumentedEnforcement(metricStore) : undefined;

  // Instrumented executor for task-level metrics
  const _instrumentedExec = metricStore ? createInstrumentedExecutor(metricStore) : undefined;

  // 4. Validate issue against quality gates
  // Compute cost metrics from CostTracker if available
  const costMetrics: Record<string, number> = {};
  if (options.costTracker && config.pipeline?.spec.costPolicy?.budget) {
    const budget = options.costTracker.getBudgetStatus(
      config.pipeline.spec.costPolicy.budget.amount,
    );
    costMetrics['budget-remaining-percent'] =
      budget.budgetUsd > 0 ? budget.remainingUsd / budget.budgetUsd : 1;
    costMetrics['total-execution-cost'] = budget.spentUsd;
  }

  await withSpan(
    SPAN_NAMES.GATE_EVALUATION,
    {
      [ATTRIBUTE_KEYS.PIPELINE]: config.pipeline?.metadata.name ?? 'dogfood',
      [ATTRIBUTE_KEYS.GATE]: qualityGate.metadata.name,
    },
    async () => {
      const enforcement =
        options.expressionEvaluator || options.llmEvaluator
          ? await validateIssueWithExtensions(issue, qualityGate, {
              expressionEvaluator: options.expressionEvaluator,
              llmEvaluator: options.llmEvaluator,
            })
          : validateIssue(issue, qualityGate, instrumentedEnforce, costMetrics);
      if (!enforcement.allowed) {
        const failures = enforcement.results
          .filter((r) => r.verdict === 'fail')
          .map((r) => `- ${r.gate}: ${r.message ?? 'failed'}`)
          .join('\n');

        auditLog.record({
          actor: 'system',
          action: 'evaluate',
          resource: `issue#${issueId}`,
          policy: qualityGate.metadata.name,
          decision: 'denied',
          details: {
            failures: enforcement.results.filter((r) => r.verdict === 'fail').map((r) => r.gate),
          },
        });

        meter.createCounter(METRIC_NAMES.GATE_FAIL_TOTAL).add(1);
        recordMetric(metricStore, METRIC_NAMES.GATE_FAIL_TOTAL, 1);

        const gateFailTpl = config.pipeline?.spec.notifications?.templates?.['gate-failure'];
        const gateFailBody = gateFailTpl
          ? renderTemplate(gateFailTpl, { details: failures }).body
          : `This issue did not pass quality gate checks:\n\n${failures}`;
        const gateFailTitle = gateFailTpl
          ? renderTemplate(gateFailTpl, { details: failures }).title
          : NOTIFICATION_TITLES.issueValidationFailed;
        await tracker.addComment(issueId, `## ${gateFailTitle}\n\n${gateFailBody}`);
        throw new Error(
          `Issue ${formatIssueRef(issueId)} failed quality gate validation:\n${failures}`,
        );
      }

      auditLog.record({
        actor: 'system',
        action: 'evaluate',
        resource: `issue#${issueId}`,
        policy: qualityGate.metadata.name,
        decision: 'allowed',
      });

      meter.createCounter(METRIC_NAMES.GATE_PASS_TOTAL).add(1);
      recordMetric(metricStore, METRIC_NAMES.GATE_PASS_TOTAL, 1);
    },
  );

  // 5. Parse complexity and route by strategy
  const complexity = parseComplexity(issue.description);
  const strategy = routeByComplexity(complexity);

  auditLog.record({
    actor: 'system',
    action: 'route',
    resource: `issue#${issueId}`,
    decision: isAutonomousStrategy(strategy) ? 'allowed' : 'denied',
    details: { score: complexity, strategy },
  });

  if (!isAutonomousStrategy(strategy)) {
    const complexityTpl = config.pipeline?.spec.notifications?.templates?.['complexity-too-high'];
    const complexityComment = complexityTpl
      ? renderTemplate(complexityTpl, { score: String(complexity), strategy })
      : {
          title: NOTIFICATION_TITLES.complexityTooHigh,
          body: `Issue complexity (${complexity}) routed as "${strategy}" — requires human involvement.`,
        };
    await tracker.addComment(issueId, `## ${complexityComment.title}\n\n${complexityComment.body}`);
    throw new Error(
      `Issue ${formatIssueRef(issueId)} complexity ${complexity} routed as "${strategy}"`,
    );
  }

  // Approval workflow check (after routing, before agent)
  if (options.security) {
    const approval = await classifyAndSubmitApproval(
      options.security,
      complexity,
      agentRole.metadata.name,
      `Execute pipeline for issue ${formatIssueRef(issueId)}`,
    );
    if (approval.status === 'pending') {
      throw new Error(
        `Issue ${formatIssueRef(issueId)} requires approval (tier: ${approval.tier}) — status is pending`,
      );
    }
  }

  // 6. Check autonomy level allows coding
  const currentLevel = resolveAutonomyLevel(autonomyPolicy);
  log.stageEnd('validate-issue');

  // 7. Create branch and checkout locally (read pattern from pipeline config)
  const branchVars = buildIssueTemplateVars(issueId, issue.title);
  const branchName = interpolateBranchPattern(config.pipeline?.spec.branching?.pattern, branchVars);
  // Defense against second-order command injection: reject branch names that
  // start with '-' (git flag injection) or contain chars outside the safe ref
  // charset. CodeQL alert #167 (js/second-order-command-line-injection).
  validateBranchName(branchName);
  // AISDLC issue #1037: fork the issue branch from spec.branching.targetBranch
  // (e.g. `develop` for gitflow repos) instead of always forking from `main`.
  // Keeps the branch creation base consistent with the PR base computed below
  // (see `targetBranch` at the createPR call site).
  const branchFrom = config.pipeline?.spec.branching?.targetBranch ?? 'main';
  await sc.createBranch({ name: branchName, from: branchFrom });
  // cleanGitEnv() prevents leaked GIT_DIR from corrupting these calls (AISDLC-72).
  // Guard: skip fetch when no 'origin' remote is configured (local-only repos).
  // The push step already degrades gracefully for local repos; fetch must too.
  //
  // AISDLC-530 review fix: track whether we are in local-only mode so the checkout
  // step can use `git checkout -b` (create) instead of `git checkout` (switch to
  // existing).  Remote paths create the branch via the SC adapter API THEN fetch it
  // locally — so the branch already exists locally after the fetch, and plain
  // `git checkout <name>` is correct.  Local-only paths never have a remote, the
  // SC adapter's createBranch is a no-op, so the branch does NOT exist yet and we
  // MUST use `-b` to create it in one step.
  let localOnlyMode = false;
  try {
    await execFileAsync('git', ['fetch', '--', 'origin', branchName], {
      cwd: workDir,
      env: cleanGitEnv(),
    });
  } catch (fetchErr) {
    const fetchMsg =
      (fetchErr as { stderr?: string; message?: string }).stderr ??
      (fetchErr as Error).message ??
      '';
    // Only swallow the "origin remote is not configured at all" shape (local-only
    // repos). Do NOT match a bare "not found" — that also matches "repository not
    // found" (origin IS configured but the URL is wrong/deleted/inaccessible), which
    // must propagate as a real config error rather than be silently skipped
    // (AISDLC-527 code-review finding).
    if (/no such remote|does not appear to be a git repository/i.test(fetchMsg)) {
      log.info(`[pipeline] git fetch skipped: no 'origin' remote configured (local-only repo)`);
      localOnlyMode = true;
    } else {
      throw fetchErr;
    }
  }
  // Local-only: branch was never pushed to a remote, so we must CREATE it with
  // `git checkout -b <name>`.  Remote paths: branch was fetched from origin, so
  // it exists locally as FETCH_HEAD / refs/remotes/origin/<name> — plain
  // `git checkout <name>` switches to the already-created tracking branch.
  if (localOnlyMode) {
    await execFileAsync('git', ['checkout', '-b', branchName], {
      cwd: workDir,
      env: cleanGitEnv(),
    });
  } else {
    await execFileAsync('git', ['checkout', branchName], { cwd: workDir, env: cleanGitEnv() });
  }

  // 8. Resolve agent constraints
  const resolved = resolveConstraints(agentRole.spec.constraints, currentLevel);

  // 8b. Model selection: choose model based on complexity and budget pressure
  let selectedModel: string | undefined;
  if (agentRole.spec.modelSelection && options.costTracker) {
    const budgetStatus = options.costTracker.getBudgetStatus(
      config.pipeline?.spec.costPolicy?.budget?.amount,
    );
    const modelResult = selectModel(agentRole.spec.modelSelection, {
      complexity: complexity / 10, // normalize 1-10 to 0-1 range
      budgetUtilization: budgetStatus.utilizationPercent / 100,
    });
    if (modelResult) {
      selectedModel = modelResult.model;
      log.info(`Model selected: ${modelResult.model} (${modelResult.reason})`);
    }
  }

  // 8b. Ensure .gitignore covers runtime artifacts so the agent doesn't
  //     re-add entries on every run.
  ensureRuntimeGitignore(workDir);

  // 9. Invoke agent (with sandbox + JIT credential lifecycle when security is provided)
  log.stage('agent');

  // Post progress comment so users can see the pipeline is working
  await tracker.addComment(
    issueId,
    `## AI-SDLC: Agent Started\n\n` +
      `The AI agent is now working on this issue on branch \`${branchName}\`.\n\n` +
      `| Detail | Value |\n|---|---|\n` +
      `| Model | ${selectedModel ?? 'default'} |\n` +
      `| Complexity | ${complexity} |\n` +
      `| Strategy | ${strategy} |\n`,
  );
  await notifySlack(
    `:hammer_and_wrench: Agent working on \`${branchName}\` (model: ${selectedModel ?? 'default'}, complexity: ${complexity})`,
  );

  // Resolve runner via registry (after discoverFromEnv):
  //   1. options.runner injection (tests / programmatic override) — wins
  //   2. options.runnerName (--runner flag) — must be registered; throws on unknown
  //   3. AI_SDLC_RUNNER_PLUGIN env — dynamically loaded plugin
  //   4. ClaudeCodeRunner built-in default
  // NOTE: env-discovered runners (openai, copilot, etc.) are registered + selectable by
  // name via --runner, but do NOT auto-win on env-var presence (AISDLC-529 code review).
  const runnerRegistry = createRunnerRegistry();
  const runner = await resolveRunner(runnerRegistry, {
    injectedRunner: options.runner,
    runnerName: options.runnerName,
  });

  // Set up progress tracking — collects streaming events for the activity log
  const progressLog: string[] = [];

  const onProgress = (event: import('./runners/types.js').AgentProgressEvent) => {
    const timestamp = new Date().toISOString().slice(11, 19);
    if (event.type === 'tool_start' && event.tool) {
      progressLog.push(`[${timestamp}] ${event.tool}${event.file ? `: ${event.file}` : ''}`);
    } else if (event.type === 'cost') {
      progressLog.push(`[${timestamp}] Cost: $${event.costUsd?.toFixed(4)}`);
    }
  };

  // Sandbox isolation around agent execution
  const codeStage = config.pipeline?.spec.stages?.find((s) => s.name === 'code');
  let sandboxId: string | undefined;
  let result;
  try {
    if (options.security) {
      const timeoutMs = codeStage?.timeout ? parseDuration(codeStage.timeout) : undefined;
      sandboxId = await options.security.sandbox.isolate(
        `issue-${issueId}`,
        defaultSandboxConstraints(workDir, timeoutMs),
      );
    }

    // Issue JIT credentials before agent execution
    const jitCred = options.security
      ? await issueAgentCredentials(options.security, agentRole.metadata.name)
      : undefined;

    try {
      // H1: Wrap agent invocation in orchestration engine
      // H3: Use discovery-resolved agent when available
      const effectiveAgent = resolvedAgent ?? agentRole;
      const plan = createPipelineOrchestration([effectiveAgent], 'sequential');

      // Enrich agent context with episodic memory
      const episodicContext = options.stateStore
        ? enrichAgentContext(options.stateStore, {
            issueNumber: issueNumber ?? undefined,
            agentName: effectiveAgent.metadata.name,
            files: result ? (result as AgentResult).filesChanged : undefined,
          })
        : undefined;

      const orchestrationResult = await executePipelineOrchestration(
        plan,
        [effectiveAgent],
        async (agent) => {
          return withSpan(
            SPAN_NAMES.AGENT_TASK,
            {
              [ATTRIBUTE_KEYS.AGENT]: agent.metadata.name,
              [ATTRIBUTE_KEYS.RESOURCE_NAME]: `issue#${issueId}`,
            },
            () =>
              runner.run({
                issueId,
                issueNumber: issueNumber ?? undefined,
                issueTitle: issue.title,
                issueBody: issue.description ?? '',
                workDir,
                branch: branchName,
                constraints: {
                  maxFilesPerChange: resolved.maxFiles,
                  requireTests: resolved.requireTests,
                  blockedPaths: resolved.blockedPaths,
                },
                model: selectedModel,
                memory: options.memory,
                codebaseContext: options.codebaseContext,
                episodicContext,
                sandboxId,
                lintCommand: DEFAULT_LINT_COMMAND,
                formatCommand: DEFAULT_FORMAT_COMMAND,
                typecheckCommand: process.env.AI_SDLC_TYPECHECK_COMMAND,
                commitMessageTemplate: DEFAULT_COMMIT_MESSAGE_TEMPLATE,
                commitCoAuthor: DEFAULT_COMMIT_CO_AUTHOR,
                onProgress,
              }),
          );
        },
      );

      // Extract the AgentResult from orchestration output
      const stepOutput = orchestrationResult.stepResults[0]?.output as AgentResult | undefined;
      if (!orchestrationResult.success || !stepOutput?.success) {
        const err =
          stepOutput?.error ??
          orchestrationResult.stepResults[0]?.error ??
          'Unknown orchestration error';
        log.stageEnd('agent');
        auditLog.record({
          actor: 'system',
          action: 'execute',
          resource: `agent/${effectiveAgent.metadata.name}`,
          decision: 'denied',
          details: { error: err },
        });
        meter.createCounter(METRIC_NAMES.TASK_FAILURE_TOTAL).add(1);
        recordMetric(metricStore, METRIC_NAMES.TASK_FAILURE_TOTAL, 1);
        const agentFailTpl = config.pipeline?.spec.notifications?.templates?.['agent-failure'];
        const errorDetail = typeof err === 'string' ? err : 'Unknown error';
        const agentFailComment = agentFailTpl
          ? renderTemplate(agentFailTpl, { stageName: 'code', details: errorDetail })
          : { title: NOTIFICATION_TITLES.agentFailed, body: errorDetail };
        await tracker.addComment(
          issueId,
          `## ${agentFailComment.title}\n\n${agentFailComment.body}`,
        );
        throw new Error(`Agent failed on issue ${formatIssueRef(issueId)}: ${err}`);
      }
      // Guard: ensure filesChanged is always an array even when a runner returns
      // a partial AgentResult. Downstream consumers (.length, .map, etc.) crash
      // on undefined — defaulting here keeps all reads safe (AISDLC-527).
      result = {
        ...stepOutput,
        filesChanged: stepOutput.filesChanged ?? [],
      };
      log.stageEnd('agent');

      auditLog.record({
        actor: 'system',
        action: 'execute',
        resource: `agent/${effectiveAgent.metadata.name}`,
        decision: 'allowed',
        details: { filesChanged: result.filesChanged.length },
      });
      meter.createCounter(METRIC_NAMES.TASK_SUCCESS_TOTAL).add(1);
      recordMetric(metricStore, METRIC_NAMES.TASK_SUCCESS_TOTAL, 1);
    } finally {
      // Revoke JIT credentials after agent execution (success or failure)
      if (jitCred && options.security) {
        await revokeAgentCredentials(options.security, jitCred.id);
      }
    }
  } finally {
    // Destroy sandbox after agent execution
    if (sandboxId && options.security) {
      await options.security.sandbox.destroy(sandboxId);
    }
  }

  // 10. ABAC authorization check (if write permissions are defined)
  // Guard: default to [] when permissions.write is undefined (minimal/default autonomy configs
  // may omit the write list, causing .length to throw on undefined — AISDLC-527).
  //
  // NOTE on the empty/undefined case (AISDLC-527 security-review finding): per the
  // framework's existing autonomy-policy semantics, an empty write allowlist means
  // "no per-file write restriction at this level" (the default autonomy level ships
  // `write: []`), so this block intentionally SKIPS per-file authorization when the
  // list is empty. The `?? []` makes a *missing* list behave the same as an explicit
  // empty one rather than crashing. Because skipping authorization is a permissive
  // (fail-open) path, we log it so it is auditable rather than silent. Tightening the
  // empty-allowlist semantics to fail-closed is a framework-wide policy change (it would
  // change the meaning of the default `write: []` level) and is tracked separately, NOT
  // resolved in this crash-guard task. Downstream `validateAgentOutput` blocked-paths +
  // branch protection + human merge remain as defense-in-depth.
  const writePermissions = currentLevel.permissions.write ?? [];
  if (writePermissions.length > 0) {
    authorizeFilesChanged(
      result.filesChanged,
      currentLevel.permissions,
      agentRole.spec.constraints,
      auditLog,
      agentRole.metadata.name,
    );
  } else {
    log.info(
      `[pipeline] ABAC per-file write authorization skipped: autonomy level '${currentLevel.name ?? 'unknown'}' ` +
        `has an empty/undefined permissions.write allowlist (framework default semantics). ` +
        `Downstream blocked-paths validation + branch protection still apply.`,
    );
  }

  // 11. Post activity log so users can see what the agent did
  const activitySection =
    progressLog.length > 0
      ? `### Activity Log\n\n\`\`\`\n${progressLog.slice(-40).join('\n')}\n\`\`\``
      : '';
  await tracker.addComment(
    issueId,
    `## AI-SDLC: Agent Complete\n\n` +
      `**${result.filesChanged.length} files changed.** Pushing branch...\n\n` +
      activitySection,
  );
  await notifySlack(
    `:white_check_mark: Agent complete — ${result.filesChanged.length} files changed. Pushing...`,
  );

  // 12. Push branch (before validation to preserve work even if validation fails).
  // Fetch first + rebase if the remote has diverged so push fast-forwards
  // cleanly. Without this, re-runs against an existing remote branch (e.g. when
  // the issue branch was updated by another pipeline run or by a hand-edit)
  // reject with non-fast-forward and the agent's work is stranded locally.
  //
  // Local-only mode (AISDLC-530): when there's no 'origin' remote, the push
  // is skipped just like the fetch step at step 7. We detect this by attempting
  // the push and checking for the "no such remote" pattern — same approach
  // AISDLC-527 uses for the fetch guard above (build on, not duplicate).
  log.stage('push');
  const pushSkipped = await pushBranchWithRebase(workDir, branchName, log);
  log.stageEnd('push');

  auditLog.record({
    actor: 'system',
    action: 'push',
    resource: `branch/${branchName}`,
    decision: 'allowed',
    details: { filesChanged: result.filesChanged.length, issueId, localOnly: pushSkipped },
  });

  // 13. Validate agent output against guardrails (after push)
  const validation = await withSpan(
    SPAN_NAMES.PIPELINE_STAGE,
    {
      [ATTRIBUTE_KEYS.STAGE]: 'validate-output',
    },
    async () => {
      log.stage('validate-output');
      const validationResult = await validateAgentOutput({
        filesChanged: result.filesChanged,
        workDir,
        constraints: {
          maxFilesPerChange: resolved.maxFiles,
          requireTests: resolved.requireTests,
          blockedPaths: resolved.blockedPaths,
        },
        guardrails: { maxLinesPerPR: currentLevel.guardrails.maxLinesPerPR },
      });
      log.stageEnd('validate-output');
      return validationResult;
    },
  );

  if (!validation.passed) {
    // One-line summary suitable for log lines + thrown error message.
    const violationSummary = validation.violations.map((v) => `${v.rule}: ${v.message}`).join('; ');

    // Record validation failure in audit log with full violation detail (rule
    // + message), not just the rule names — the rule name alone doesn't tell
    // the operator what to fix.
    auditLog.record({
      actor: 'system',
      action: 'check',
      resource: 'agent-output',
      decision: 'denied',
      details: {
        violations: validation.violations.map((v) => ({ rule: v.rule, message: v.message })),
      },
    });

    // Surface the rejection detail to the structured log so the operator sees
    // it in stderr immediately. Without this the only signal was the
    // (detail-free) thrown error message.
    log.error(`[validate-output] rejected: ${violationSummary}`);

    // Post comment explaining the violations
    const violationList = validation.violations
      .map((v) => `- **${v.rule}**: ${v.message}`)
      .join('\n');
    await tracker.addComment(
      issueId,
      `## ${NOTIFICATION_TITLES.guardrailViolations}\n\n${violationList}\n\n` +
        `The branch \`${branchName}\` has been pushed with your changes. You can review the work, ` +
        `cherry-pick valid changes, or adjust the guardrails as needed.`,
    );

    // Exit without creating PR. Include the violation summary in the error
    // message so cli-watch and downstream loggers see the actual rejection.
    throw new Error(
      `Agent output failed guardrail validation: ${violationSummary}. ` +
        `Branch ${branchName} preserved for review.`,
    );
  }

  // Validation passed — record success
  auditLog.record({
    actor: 'system',
    action: 'check',
    resource: 'agent-output',
    decision: 'allowed',
  });

  // 13b. Evaluate quality gates and report as GitHub Check Runs
  if (qualityGate.spec.gates.length > 0) {
    try {
      const { stdout: headSha } = await execFileAsync('git', ['rev-parse', 'HEAD'], {
        cwd: workDir,
        env: cleanGitEnv(),
      });
      const gateResults = qualityGate.spec.gates.map((gate) => {
        const evalResult = evaluatePipelineGate(gate, {
          authorType: 'ai-agent',
          repository: '',
          metrics: costMetrics,
        });
        return {
          gate: evalResult.gate,
          verdict: evalResult.verdict === 'override' ? ('pass' as const) : evalResult.verdict,
          message: evalResult.message,
        };
      });

      // Report to GitHub Check Runs (best-effort, non-blocking)
      await reportGateCheckRuns(headSha.trim(), gateResults).catch(() => {
        log.info('Failed to report gate check runs to GitHub (non-blocking)');
      });

      auditLog.record({
        actor: 'system',
        action: 'evaluate',
        resource: `issue#${issueId}`,
        policy: 'post-agent-gates',
        decision: gateResults.every((g) => g.verdict === 'pass') ? 'allowed' : 'denied',
        details: {
          gates: gateResults.map((g) => ({ gate: g.gate, verdict: g.verdict })),
        },
      });
    } catch {
      log.info('Post-agent gate evaluation skipped');
    }
  }

  // 13c. Post-agent complexity evaluation (non-blocking)
  try {
    const { stdout: diffStat } = await execFileAsync('git', ['diff', '--stat', 'HEAD~1'], {
      cwd: workDir,
      env: cleanGitEnv(),
    });
    const insertMatch = diffStat.match(/(\d+) insertions?\(\+\)/);
    const deleteMatch = diffStat.match(/(\d+) deletions?\(-\)/);
    const linesOfChange =
      (insertMatch ? Number(insertMatch[1]) : 0) + (deleteMatch ? Number(deleteMatch[1]) : 0);
    // Tighten-only factor judgment; an absent/disabled/abstaining context returns the
    // same result as the plain evaluation.
    const postAgentComplexity = await evaluatePipelineComplexityRoutingWithJudgment(
      {
        filesAffected: result.filesChanged.length,
        linesOfChange,
      },
      `${issue.title}\n\n${issue.description ?? ''}`,
      options.judgment ??
        buildOrchestratorJudgmentContext({
          workDir,
          sourceKind: 'execute',
          taskId: String(issueId),
          ...(options.costTracker ? { costTracker: options.costTracker } : {}),
        }),
    );
    auditLog.record({
      actor: 'system',
      action: 'evaluate',
      resource: `issue#${issueId}`,
      policy: 'post-agent-complexity',
      decision: 'allowed',
      details: {
        score: postAgentComplexity.score,
        strategy: postAgentComplexity.strategy,
        linesOfChange,
      },
    });
    log.info(
      `Post-agent complexity: ${postAgentComplexity.score} (${postAgentComplexity.strategy})`,
    );
  } catch {
    log.info('Post-agent complexity evaluation skipped');
  }

  // 14. Compute cost receipt for provenance (before PR creation)
  let costReceipt: CostReceipt | undefined;
  if (result.tokenUsage) {
    const tu = result.tokenUsage;
    const priced = CostTracker.computeCostDetailed(
      tu.inputTokens,
      tu.outputTokens,
      tu.model,
      tu.cacheReadTokens,
    );
    const totalCostUsd = priced.costUsd;
    if (priced.unpriced) {
      log.info(`No price known for model "${tu.model}"; cost receipt is recorded as unpriced (0).`);
    }
    costReceipt = {
      totalCost: totalCostUsd,
      currency: 'USD',
      breakdown: {
        tokenCost: totalCostUsd,
      },
      execution: {
        inputTokens: tu.inputTokens,
        outputTokens: tu.outputTokens,
        cacheReadTokens: tu.cacheReadTokens,
      },
    };
  }

  // 15. Create PR (with optional provenance, reading config from pipeline)
  const prConfig = config.pipeline?.spec.pullRequest;
  const shouldIncludeProvenance =
    options.includeProvenance ?? prConfig?.includeProvenance ?? options.security !== undefined;

  let provenanceBlock = '';
  if (shouldIncludeProvenance) {
    const provenance = createPipelineProvenance({
      promptText: issue.description,
      cost: costReceipt,
    });
    let provenanceText = attachProvenanceToPR(provenance);
    // Include priority score in provenance section when available
    if (options.priorityScore) {
      provenanceText += `\n- **Priority Score**: ${options.priorityScore.composite.toFixed(4)} (confidence: ${options.priorityScore.confidence.toFixed(2)})`;
    }
    provenanceBlock = '\n\n' + provenanceText;
  }

  const prVars = buildIssueTemplateVars(issueId, issue.title);
  const prTitle = interpolatePRTitle(prConfig?.titleTemplate, prVars);
  const closeKeyword = prConfig?.closeKeyword ?? 'Closes';
  const targetBranch = config.pipeline?.spec.branching?.targetBranch ?? 'main';

  log.stage('create-pr');
  const pr = await withSpan(
    SPAN_NAMES.PIPELINE_STAGE,
    {
      [ATTRIBUTE_KEYS.STAGE]: 'create-pr',
    },
    async () => {
      const sections = prConfig?.descriptionSections ?? ['summary', 'changes', 'closes'];
      const parts: string[] = [];
      for (const section of sections) {
        if (section === 'summary') parts.push('## Summary', '', result.summary);
        if (section === 'changes')
          parts.push('## Changes', '', result.filesChanged.map((f) => `- \`${f}\``).join('\n'));
        if (section === 'closes') parts.push('', `${closeKeyword} ${formatIssueRef(issueId)}`);
      }
      const footer = options.prFooter ?? DEFAULT_PR_FOOTER;
      parts.push('', '---', footer);
      if (provenanceBlock) parts.push(provenanceBlock);

      const prResult = await sc.createPR({
        title: prTitle,
        description: parts.join('\n'),
        sourceBranch: branchName,
        targetBranch,
      });

      log.stageEnd('create-pr');

      // Local-only mode (AISDLC-530): when the source-control adapter is local,
      // createPR returns a sentinel pr.url === 'local' — record as skipped.
      const isLocalPr = prResult.url === 'local';
      if (isLocalPr) {
        log.info(
          `[pipeline] create-pr skipped: local-only mode (no remote). ` +
            `Branch '${branchName}' is available locally.`,
        );
      }

      auditLog.record({
        actor: 'system',
        action: 'create',
        resource: 'pull-request',
        decision: 'allowed',
        details: { prUrl: prResult.url, issueId, localOnly: isLocalPr },
      });

      return prResult;
    },
  );

  // 14. Comment on issue with success (use notification template when available).
  // Local-only mode (AISDLC-530): skip tracker comment + Slack notification when
  // there is no remote PR URL — posting "PR created: local" to the tracker would
  // be misleading and is not actionable.
  const isLocalOnlyPr = pr.url === 'local';
  if (!isLocalOnlyPr) {
    const notifTemplates = config.pipeline?.spec.notifications?.templates;
    const prCreatedTemplate = notifTemplates?.['pr-created'];
    const prCreatedComment = prCreatedTemplate
      ? renderTemplate(prCreatedTemplate, {
          prUrl: pr.url,
          issueNumber: issueId,
        })
      : { title: NOTIFICATION_TITLES.prCreated, body: `Pull request created: ${pr.url}` };
    await tracker.addComment(issueId, `## ${prCreatedComment.title}\n\n${prCreatedComment.body}`);
    await notifySlack(`:pull_request: PR created: ${pr.url}`);
  }

  // 14b. Record cost from agent result
  if (options.costTracker && result.tokenUsage) {
    const tu = result.tokenUsage;
    options.costTracker.recordCost({
      runId: traceIdFromEnv() ?? mintTraceId(),
      agentName: agentRole.metadata.name,
      pipelineType: 'execute',
      model: tu.model,
      inputTokens: tu.inputTokens,
      outputTokens: tu.outputTokens,
      cacheReadTokens: tu.cacheReadTokens,
      stageName: 'code',
      issueNumber: issueNumber ?? undefined,
    });
  }

  // 14c. Record task outcome in autonomy tracker
  if (options.autonomyTracker) {
    options.autonomyTracker.recordTaskOutcome(agentRole.metadata.name, result.success);
  }

  // 15. Evaluate promotion eligibility (with optional instrumented autonomy)
  const instrumentedAutonomy = metricStore ? createInstrumentedAutonomy(metricStore) : undefined;

  // Use real metrics from AutonomyTracker when available
  let promotion;
  if (options.autonomyTracker) {
    promotion = options.autonomyTracker.evaluateAndPersistPromotion(agentRole.metadata.name);
  } else {
    // Fallback to reference evaluatePromotion for backwards compatibility
    const agentMetrics: AgentMetrics = {
      name: agentRole.metadata.name,
      currentLevel: currentLevel.level,
      totalTasksCompleted: 1,
      metrics: {},
      approvals: [],
    };
    const refPromotion = evaluatePromotion(autonomyPolicy, agentMetrics);
    promotion = {
      eligible: refPromotion.eligible,
      fromLevel: refPromotion.fromLevel,
      toLevel: refPromotion.toLevel,
      unmetConditions: refPromotion.unmetConditions,
    };
  }

  if (instrumentedAutonomy && promotion.eligible) {
    instrumentedAutonomy.onPromotion(
      agentRole.metadata.name,
      promotion.fromLevel,
      promotion.toLevel,
    );
  }
  log.info(
    `Promotion eligibility: ${promotion.eligible ? 'eligible' : 'not eligible'} (${promotion.unmetConditions.join(', ') || 'all conditions met'})`,
  );
  auditLog.record({
    actor: 'system',
    action: 'evaluate',
    resource: `agent/${agentRole.metadata.name}`,
    policy: 'promotion',
    decision: promotion.eligible ? 'allowed' : 'denied',
    details: {
      fromLevel: promotion.fromLevel,
      toLevel: promotion.toLevel,
      unmetConditions: promotion.unmetConditions,
    },
  });

  if (options.promotionCallback) {
    await options.promotionCallback({
      eligible: promotion.eligible,
      fromLevel: promotion.fromLevel,
      toLevel: promotion.toLevel,
    });
  }

  // 16. Compliance reporting
  const complianceReports = evaluatePipelineCompliance(!!options.memory);
  const avgCoverage =
    complianceReports.reduce((s, r) => s + r.coveragePercent, 0) / complianceReports.length;
  log.info(`Compliance coverage: ${avgCoverage.toFixed(1)}%`);
  auditLog.record({
    actor: 'system',
    action: 'evaluate',
    resource: 'compliance',
    decision: 'allowed',
    details: { averageCoverage: avgCoverage, frameworks: complianceReports.length },
  });

  // 16b. Extended diagnostics (non-blocking)
  // Awaited so that every async operation started inside the diagnostics pass
  // completes before executePipeline returns. Without the await, fire-and-forget
  // promises (resolveAdapterFromGit, scanPipelineAdapters, loadAuditEntries) stay
  // pending past the function boundary and can fire into a closed vitest worker
  // MessagePort, producing ERR_IPC_CHANNEL_CLOSED (AISDLC-542).
  try {
    await runPipelineDiagnostics({
      config,
      qualityGate,
      agentRole,
      autonomyPolicy,
      metricStore,
      provenance: shouldIncludeProvenance
        ? createPipelineProvenance({ promptText: issue.description })
        : undefined,
      workDir,
      complexity,
      filesChanged: result.filesChanged,
      log,
    });
  } catch {
    /* diagnostics are best-effort */
  }

  // 17. Record episodic memory (success)
  if (options.memory) {
    const episodicValue: Record<string, unknown> = {
      issueId,
      prUrl: pr.url,
      filesChanged: result.filesChanged.length,
      outcome: 'success',
    };
    if (options.priorityScore) {
      episodicValue.priorityComposite = options.priorityScore.composite;
      episodicValue.priorityConfidence = options.priorityScore.confidence;
    }
    options.memory.episodic.append({
      key: 'pipeline-execution',
      value: episodicValue,
      metadata: { summary: `Completed issue ${formatIssueRef(issueId)}: ${issue.title}` },
    });
    options.memory.working.clear();
  }

  // 17b. Record priority calibration sample for feedback loop
  if (options.stateStore && options.priorityScore) {
    options.stateStore.savePrioritySample({
      issueId,
      priorityComposite: options.priorityScore.composite,
      priorityConfidence: options.priorityScore.confidence,
      priorityDimensions: JSON.stringify(options.priorityScore.dimensions),
      actualComplexity: complexity,
      filesChanged: result.filesChanged.length,
      outcome: 'success',
    });
  }

  // 18. Audit integrity verification (non-blocking)
  if (options.auditFilePath) {
    try {
      const integrity = await verifyAuditIntegrity(options.auditFilePath);
      log.info(`Audit integrity: ${integrity.valid ? 'valid' : 'INVALID'}`);
    } catch (err) {
      log.info(
        `Audit integrity check skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  log.summary();

  return {
    prUrl: pr.url,
    filesChanged: result.filesChanged,
    promotionEligible: promotion.eligible,
  };
}

// ── Extended diagnostics ──────────────────────────────────────────────

interface DiagnosticsInput {
  config: AiSdlcConfig;
  qualityGate: NonNullable<AiSdlcConfig['qualityGate']>;
  agentRole: NonNullable<AiSdlcConfig['agentRole']>;
  autonomyPolicy: NonNullable<AiSdlcConfig['autonomyPolicy']>;
  metricStore: MetricStore | undefined;
  provenance: ProvenanceRecord | undefined;
  workDir: string;
  complexity: number;
  filesChanged: string[];
  log: Logger;
}

/**
 * Non-blocking diagnostics pass that exercises all previously unwired modules.
 * Runs after the main pipeline succeeds — failures are silently ignored.
 *
 * Returns a Promise so the caller can await all async work, preventing dangling
 * promises from outliving the pipeline call and firing into a closed vitest
 * worker MessagePort (AISDLC-542: ERR_IPC_CHANNEL_CLOSED teardown race).
 */
async function runPipelineDiagnostics(input: DiagnosticsInput): Promise<void> {
  const { config, qualityGate, agentRole, autonomyPolicy, log } = input;

  // Collect async operations; await all at the end so no promise escapes the function.
  const asyncOps: Promise<unknown>[] = [];

  // Policy evaluators: Rego, CEL, ABAC, gate evaluation, complexity scoring
  const _rego = createPipelineRegoEvaluator();
  const _cel = createPipelineCELEvaluator();
  const _abac = createPipelineABACHook([]);
  const firstGate = qualityGate.spec.gates[0];
  if (firstGate) {
    evaluatePipelineGate(firstGate, {
      authorType: 'ai-agent',
      repository: '',
      metrics: {},
    });
  }
  scorePipelineComplexity({
    filesAffected: input.filesChanged.length,
    linesOfChange: 0,
  });
  evaluatePipelineComplexityRouting({
    filesAffected: input.filesChanged.length,
    linesOfChange: 0,
  });

  // Adapter ecosystem: registry, webhook bridge, git resolver, scanner
  const adapterRegistry = createPipelineAdapterRegistry();
  log.info(`Adapter registry: ${adapterRegistry.list().length} adapters registered`);
  const _bridge = createPipelineWebhookBridge();
  // Collect async ops instead of fire-and-forget — awaited below via Promise.allSettled
  // so no pending promise outlives this function (AISDLC-542).
  asyncOps.push(resolveAdapterFromGit('github:ai-sdlc-framework/ai-sdlc').catch(() => {}));
  asyncOps.push(
    scanPipelineAdapters({ basePath: `${input.workDir}/.ai-sdlc/adapters` }).catch(() => {}),
  );

  // Extended compliance: per-framework checks, control catalog, mappings
  const controlIds = getControlCatalog();
  const frameworks = listSupportedFrameworks();
  for (const framework of frameworks) {
    checkFrameworkCompliance(framework, controlIds);
    getFrameworkMappings(framework);
  }

  // Telemetry: silent logger, sync spans, tracer, schema validation
  const _silent = createSilentLogger();
  withPipelineSpanSync('diagnostics', { phase: 'post-pipeline' }, () => {});
  const _tracer = getPipelineTracer();
  if (config.pipeline) {
    validateResourceSchema(config.pipeline.kind, config.pipeline);
  }

  // Structured buffer logger (test-oriented but exercises the wrapper)
  const _bufLogger = createStructuredBufferLogger();

  // Provenance validation
  if (input.provenance) {
    validatePipelineProvenance(input.provenance);
  }

  // Security factory (exercises createPipelineSecurity)
  const _defaultSecurity = createPipelineSecurity();

  // Admission factory (exercises createPipelineAdmission)
  const _defaultAdmission = createPipelineAdmission({
    qualityGate,
    evaluationContext: { authorType: 'ai-agent', repository: '', metrics: {} },
  });

  // Memory factory (exercises createPipelineMemory)
  const _mem = createPipelineMemory(input.workDir);

  // Reconciler utilities: fingerprint + change detection
  const fp = fingerprintResource(agentRole);
  hasResourceChanged(agentRole, agentRole); // same resource = no change
  fingerprintResource(autonomyPolicy); // exercise with autonomy resource
  log.info(`Agent fingerprint: ${fp.slice(0, 8)}`);

  // Audit extended: hash computation (file ops skipped — non-blocking)
  computeAuditHash({
    id: 'diag',
    timestamp: new Date().toISOString(),
    actor: 'system',
    action: 'diagnostics',
    resource: 'pipeline',
    decision: 'allowed',
  });

  // Audit file operations (best-effort)
  // Use /tmp to avoid writing to .ai-sdlc/ which is a blocked path for agents
  if (input.metricStore) {
    const auditPath = `/tmp/ai-sdlc-diagnostics-audit.jsonl`;
    const fileLog = createFileAuditLog(auditPath);
    fileLog.record({
      actor: 'diagnostics',
      action: 'verify',
      resource: 'pipeline',
      decision: 'allowed',
    });
    // Collected into asyncOps — awaited below so the promise doesn't escape (AISDLC-542).
    asyncOps.push(loadAuditEntries(auditPath).catch(() => {}));
    // Note: rotateAuditLog intentionally omitted — it truncates the file,
    // which would empty it before artifact upload can capture the contents.
  }

  // Await all async diagnostic operations so no promise outlives this function.
  // allSettled keeps the best-effort semantic: individual failures are silently swallowed,
  // but the caller can await the diagnostics without unhandled rejections leaking.
  await Promise.allSettled(asyncOps);
}

// ── Gitignore helper ─────────────────────────────────────────────────

/**
 * Asks git whether `entry` is already ignored in `workDir` (a broader line such as
 * `artifacts/` counts), so `ensureRuntimeGitignore` does not append a redundant block.
 * Null when git cannot answer (not installed, not a repository, no such directory); the
 * caller then reads the .gitignore text instead.
 */
function askGitIfIgnored(workDir: string, entry: string): boolean | null {
  try {
    execFileSync('git', gitCheckIgnoreArgs(workDir, entry), {
      stdio: 'ignore',
      env: cleanGitEnv(),
    });
    return interpretCheckIgnoreExit(0);
  } catch (err) {
    const status = (err as { status?: unknown }).status;
    return typeof status === 'number' ? interpretCheckIgnoreExit(status) : null;
  }
}

/**
 * Ensure .gitignore in the working directory covers AI-SDLC runtime artifacts.
 * Without this the agent sees untracked runtime files and appends duplicate
 * gitignore entries on every run.
 *
 * Only checks path entries (not the comment header) to avoid false mismatches.
 * Adds any missing paths: under the existing sentinel block when an earlier run
 * wrote one (so repositories initialised before an entry existed gain it once,
 * with no second block), otherwise as a new block.
 */
export function ensureRuntimeGitignore(workDir: string): void {
  try {
    const gitignorePath = join(workDir, '.gitignore');
    const existing = existsSync(gitignorePath) ? readFileSync(gitignorePath, 'utf-8') : '';

    const missing = missingRuntimeGitignorePaths(existing, (entry) =>
      askGitIfIgnored(workDir, entry),
    );
    if (missing.length === 0) return;

    // Write atomically (writeFileSync, not appendFileSync) to avoid race conditions
    // when parallel test processes both read before either writes.
    if (hasSentinelLine(existing)) {
      writeFileSync(gitignorePath, insertIntoSentinelBlock(existing, missing), 'utf-8');
      return;
    }
    const block = `${RUNTIME_GITIGNORE_SENTINEL}\n` + missing.join('\n') + '\n';
    const newContent = existing.length > 0 ? existing.trimEnd() + '\n' + block : block;
    writeFileSync(gitignorePath, newContent, 'utf-8');
  } catch {
    // Best-effort — workDir may not exist yet in tests or dry-run scenarios
  }
}
