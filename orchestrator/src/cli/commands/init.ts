/**
 * ai-sdlc init — initialize a project with AI-SDLC config files.
 *
 * AISDLC-78 enhancements:
 *  - Print a 3-line version block at startup so operators see CLI,
 *    orchestrator, and plugin versions in one place. Drift triggers a
 *    visible warning instead of silently shipping mismatched binaries.
 *  - Substitute `your-org` in the pipeline.yaml template using
 *    `git remote get-url origin` (ssh + https forms supported). Falls
 *    back to the placeholder only when no remote is configured.
 *  - Pin `@ai-sdlc/mcp-advisor` in generated `.mcp.json` to the
 *    orchestrator version that ran init, with an inline opt-out hint.
 *  - Skip `.cursor/mcp.json` unless Cursor is detected (project-local
 *    `.cursor/`, user-global `~/.cursor/`) or `--cursor` is passed.
 *
 * AISDLC-143 enhancements (Q4(b) of the quality-gate redesign):
 *  - Default invocation is now an interactive WIZARD (DoR / attestation /
 *    classifier / branch-protection prompts) so adopters get a guided
 *    bootstrap instead of having to read the docs to discover features.
 *  - `--yes` short-circuits all prompts to "accept defaults" (CI/scripts).
 *  - `--with-X` flags opt into individual features without prompting.
 *  - `--add <feature>` extends an already-initialized repo with a single
 *    feature, idempotently — re-running on an initialized repo is safe.
 *  - `.github/workflows/ai-sdlc-gate.yml` is scaffolded UNCONDITIONALLY
 *    so every adopter gets the `ai-sdlc/pr-ready` rollup check on day one
 *    (Q1: prescriptive default).
 *  - A "next steps" summary closes the run with operator action items
 *    conditional on which features were chosen.
 */

import { Command } from 'commander';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { detectAgentsDetailed, installMcpServer } from './mcp-setup.js';
import { detectWorkspace, generateWorkspaceYaml, type WorkspaceRepo } from './workspace-detect.js';
import { detectGitRemote, type RemoteInfo } from './git-remote.js';
import { resolveVersions, formatVersionBlock } from '../versions.js';
import { writeRuntimeGitignore } from '../../runtime-gitignore.js';
import {
  applyFeatureSelection,
  buildProductionAdapters,
  ensureClaudeMdPointer,
  renderNextSteps,
  resolveFeatureSelection,
  resolveInstallTarget,
  runComplianceStep,
  type FeatureAdapters,
  type FeatureSelection,
  type WizardFlags,
} from './init-features.js';
import {
  AGENT_ROLE_TIERS,
  AGENT_ROLE_MERGE_DEFAULTS,
  REQUIRED_CONFIG_MANIFEST,
  scaffoldConfig,
  type AgentRoleMergeSettings,
  type AgentRoleTier,
} from '@ai-sdlc/pipeline-cli/config-manifest';
import {
  agentMergeScaffoldDefaults,
  agentMergeSummaryLines,
  parseAgentMergeFlag,
  resolveAgentMergeChoice,
} from './init-agent-merge.js';
import { allowMergeFromAgentRole } from './branch-protection-shared.js';
import { parse as parseYaml } from 'yaml';
import { scaffoldVerification } from '@ai-sdlc/pipeline-cli/verification';
import { REVIEW_POLICY_INIT_LINE } from './doctor-checks.js';
import {
  CALIBRATION_YAML_STUB,
  EMBEDDING_CONFIG_YAML_STUB,
  buildSoulDsbTemplate,
} from './init-templates.js';

const QUALITY_GATE_YAML = `apiVersion: ai-sdlc.io/v1alpha1
kind: QualityGate
metadata:
  name: default-gates
spec:
  scope:
    authorTypes:
      - ai-agent
  gates:
    - name: has-description
      enforcement: hard-mandatory
      rule:
        metric: description-length
        operator: '>='
        threshold: 1
    - name: has-acceptance-criteria
      enforcement: soft-mandatory
      rule:
        metric: has-acceptance-criteria
        operator: '>='
        threshold: 1
      override:
        requiredRole: tech-lead
        requiresJustification: true
  evaluation:
    pipeline: pre-merge
    timeout: 30s
`;

const AUTONOMY_POLICY_YAML = `apiVersion: ai-sdlc.io/v1alpha1
kind: AutonomyPolicy
metadata:
  name: default-autonomy
spec:
  levels:
    - level: 0
      name: Supervised
      description: All actions require human approval
      permissions:
        read: ['**']
        write: ['src/**', 'test/**', 'tests/**']
        execute: ['test-suite']
      guardrails:
        requireApproval: all
        maxLinesPerPR: 300
        blockedPaths:
          - .github/workflows/**
          - .ai-sdlc/**
      monitoring: continuous
      minimumDuration: null
    - level: 1
      name: Assisted
      description: Routine changes are autonomous, complex changes need review
      permissions:
        read: ['**']
        write: ['src/**', 'test/**', 'tests/**', 'docs/**']
        execute: ['test-suite', 'lint', 'build']
      guardrails:
        requireApproval: security-critical-only
        maxLinesPerPR: 500
      monitoring: real-time-notification
      minimumDuration: 4w
  promotionCriteria:
    '0-to-1':
      minimumTasks: 10
      conditions:
        - metric: pr-approval-rate
          operator: '>='
          threshold: 0.90
      requiredApprovals:
        - tech-lead
  demotionTriggers:
    - trigger: critical-security-incident
      action: demote-to-0
      cooldown: 4w
    - trigger: test-failure-rate-exceeds-threshold
      action: demote-one-level
      cooldown: 2w
`;

// ── RFC-0009 Phase 2.2 — Per-soul DSB scaffolding ─────────────────────

/**
 * Options for `scaffoldSoulDsbs`.
 */
export interface ScaffoldSoulDsbsOptions {
  /**
   * Name of the platform-root DesignSystemBinding resource.
   * Referenced in each per-soul DSB's `spec.extends` field.
   * Defaults to `'platform-dsb'` when not supplied.
   */
  platformDsbName?: string;
  /**
   * When true, print what would be created without writing files.
   * Mirrors the `--dry-run` semantics of `initProject()`.
   */
  dryRun?: boolean;
  /**
   * Output prefix for console lines (e.g. '  ' for indented workspace output).
   * Defaults to empty string.
   */
  prefix?: string;
}

/**
 * Scaffold per-soul DesignSystemBinding template files for a Tessellated Platform.
 *
 * Creates `.ai-sdlc/souls/<slug>/design-system-binding.yaml` for each soul slug.
 * Each file is a complete `DesignSystemBinding` resource that additively extends
 * the platform-root DSB per RFC-0009 §6 resolution rules.
 *
 * Idempotent: existing soul DSB files are skipped (not overwritten).
 *
 * @param soulSlugs - soul identifiers to scaffold (e.g. ['soul-a', 'soul-b'])
 * @param aiSdlcDir - absolute path to the `.ai-sdlc/` directory (config dir)
 * @param options - optional configuration: platformDsbName, dryRun, prefix
 *
 * @example
 * ```ts
 * scaffoldSoulDsbs(['soul-a', 'soul-b', 'soul-c'], '/project/.ai-sdlc', {
 *   platformDsbName: 'acme-platform-dsb',
 * });
 * // Created: /project/.ai-sdlc/souls/soul-a/design-system-binding.yaml
 * // Created: /project/.ai-sdlc/souls/soul-b/design-system-binding.yaml
 * // Created: /project/.ai-sdlc/souls/soul-c/design-system-binding.yaml
 * ```
 */
export function scaffoldSoulDsbs(
  soulSlugs: readonly string[],
  aiSdlcDir: string,
  options: ScaffoldSoulDsbsOptions = {},
): void {
  const { platformDsbName = 'platform-dsb', dryRun = false, prefix = '' } = options;

  if (soulSlugs.length === 0) {
    console.log(`${prefix}No soul slugs provided — skipping soul DSB scaffolding.`);
    return;
  }

  for (const slug of soulSlugs) {
    const soulDir = join(aiSdlcDir, 'souls', slug);
    const dsbPath = join(soulDir, 'design-system-binding.yaml');

    if (dryRun) {
      console.log(`${prefix}Would create ${dsbPath}`);
      continue;
    }

    if (existsSync(dsbPath)) {
      console.log(`${prefix}  skip souls/${slug}/design-system-binding.yaml (already exists)`);
      continue;
    }

    mkdirSync(soulDir, { recursive: true });
    writeFileSync(dsbPath, buildSoulDsbTemplate(slug, platformDsbName), 'utf-8');
    console.log(`${prefix}  created souls/${slug}/design-system-binding.yaml`);
  }
}

/**
 * Ensure .gitignore includes AI-SDLC runtime artifact entries. Runs on first init and
 * on every `init --add`, so a repository initialised by an older version gains the
 * entries added since (AISDLC-1407).
 */
export function ensureGitignore(projectDir: string, dryRun: boolean, prefix: string = ''): void {
  const missing = writeRuntimeGitignore(projectDir, { dryRun });
  if (missing.length === 0) return;
  console.log(`${prefix}  ${dryRun ? 'Would update' : 'updated'} .gitignore`);
}

const VSCODE_EXCLUDE_KEYS = ['files.watcherExclude', 'search.exclude', 'files.exclude'] as const;
const VSCODE_EXCLUDE_GLOBS = ['**/.worktrees/**', '**/node_modules/**'] as const;

/**
 * Exclude `.worktrees` and `node_modules` from the VS Code watcher, search and
 * file tree (AISDLC-1646). Adds only missing globs; a settings file that is not
 * plain JSON (comments, trailing commas) is left alone and named.
 */
export function ensureVscodeExcludes(
  projectDir: string,
  dryRun: boolean,
  prefix: string = '',
): void {
  const path = join(projectDir, '.vscode', 'settings.json');
  let settings: Record<string, unknown> = {};
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(String(readFileSync(path, 'utf-8'))) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
      settings = parsed as Record<string, unknown>;
    } catch {
      console.log(
        `${prefix}  skip .vscode/settings.json (not plain JSON): add ${VSCODE_EXCLUDE_GLOBS.join(' and ')} to ${VSCODE_EXCLUDE_KEYS.join(', ')}`,
      );
      return;
    }
  }
  let changed = false;
  for (const key of VSCODE_EXCLUDE_KEYS) {
    const current = { ...((settings[key] as Record<string, unknown> | undefined) ?? {}) };
    for (const glob of VSCODE_EXCLUDE_GLOBS) {
      // A glob the adopter set, `false` included, is theirs.
      if (glob in current) continue;
      current[glob] = true;
      changed = true;
    }
    settings[key] = current;
  }
  if (!changed) return;
  if (dryRun) {
    console.log(`${prefix}  Would update .vscode/settings.json`);
    return;
  }
  mkdirSync(join(projectDir, '.vscode'), { recursive: true });
  writeFileSync(path, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  console.log(`${prefix}  updated .vscode/settings.json`);
}

/**
 * Initialize a single project directory with AI-SDLC config files. `pipeline.yaml`
 * and `agent-role.yaml` are not written here: they come from the config manifest
 * (`scaffoldManifestEntries`), the one template source shared with `cli-init`
 * (AISDLC-1354).
 */
function initProject(
  projectDir: string,
  configDirName: string,
  dryRun: boolean,
  prefix: string = '',
): void {
  const configDir = join(projectDir, configDirName);

  const files = [
    { name: 'quality-gate.yaml', content: QUALITY_GATE_YAML },
    { name: 'autonomy-policy.yaml', content: AUTONOMY_POLICY_YAML },
    // RFC-0031 §12.6 per-org calibration config (Refit AISDLC-310):
    // confidence thresholds + rejection weights/floor for the DID revision
    // proposal mechanism. Defaults match the operator-affirmed shipped values.
    { name: 'calibration.yaml', content: CALIBRATION_YAML_STUB },
    // RFC-0019 §15.1 per-org embedding-framework defaults (AISDLC-340).
    // The file is OPTIONAL: when absent, framework defaults match these values.
    { name: 'embedding-config.yaml', content: EMBEDDING_CONFIG_YAML_STUB },
  ];

  if (dryRun) {
    console.log(`${prefix}Would create ${configDir}/`);
    console.log(`${prefix}  pipeline.yaml`);
    console.log(`${prefix}  agent-role.yaml`);
    for (const f of files) {
      console.log(`${prefix}  ${f.name}`);
    }
    ensureGitignore(projectDir, true, prefix);
    ensureVscodeExcludes(projectDir, true, prefix);
    return;
  }

  if (!existsSync(configDir)) {
    mkdirSync(configDir, { recursive: true });
  }

  for (const f of files) {
    const path = join(configDir, f.name);
    if (existsSync(path)) {
      console.log(`${prefix}  skip ${f.name} (already exists)`);
    } else {
      writeFileSync(path, f.content, 'utf-8');
      console.log(`${prefix}  created ${f.name}`);
    }
  }

  ensureGitignore(projectDir, false, prefix);
  ensureVscodeExcludes(projectDir, false, prefix);
}

/**
 * Scaffold the config manifest entries (pipeline.yaml, agent-role.yaml,
 * review-policy.md, workflow.yaml, ...) from the one template source shared with
 * `cli-init` (AISDLC-1354), with the detected org/repo and the chosen tier.
 * Existing files are never overwritten. Under a custom `--dir` only the two
 * files init has always written are scaffolded, into that directory.
 */
export async function scaffoldManifestEntries(
  projectDir: string,
  configDirName: string,
  dryRun: boolean,
  remote: RemoteInfo,
  tier: AgentRoleTier,
  prefix: string = '',
  merge: AgentRoleMergeSettings = AGENT_ROLE_MERGE_DEFAULTS,
): Promise<void> {
  if (dryRun) return;
  reportMergeBlock(projectDir, configDirName, merge, prefix);
  const custom = configDirName !== '.ai-sdlc';
  const manifest = custom
    ? REQUIRED_CONFIG_MANIFEST.filter((e) => e.id === 'agent-role' || e.id === 'pipeline').map(
        (e) => ({ ...e, path: e.path.replace(/^\.ai-sdlc\//, `${configDirName}/`) }),
      )
    : REQUIRED_CONFIG_MANIFEST;
  const result = await scaffoldConfig({
    projectDir,
    manifest,
    defaults: { org: remote.org, repo: remote.repo, tier, ...agentMergeScaffoldDefaults(merge) },
    skipVersionStamp: custom,
  });
  for (const path of result.created) console.log(`${prefix}  created ${path}`);
  for (const f of result.failed) console.error(`${prefix}  failed ${f.path}: ${f.reason}`);
  if (result.failed.length > 0) process.exitCode = 1;
  if (custom) return;
  const verification = scaffoldVerification(projectDir);
  if (verification) console.log(`${prefix}  created ${verification}`);
}

/**
 * Print the merge setting and review count this run leaves in agent-role.yaml
 * (AISDLC-1384). An existing file is never rewritten: its current values are printed.
 */
function reportMergeBlock(
  projectDir: string,
  configDirName: string,
  merge: AgentRoleMergeSettings,
  prefix: string,
): void {
  const path = join(projectDir, configDirName, 'agent-role.yaml');
  let allowMerge = merge.allowMerge;
  let authors: readonly string[] = merge.mergeAuthors;
  if (existsSync(path)) {
    const text = readFileSync(path, 'utf-8');
    allowMerge = allowMergeFromAgentRole(text);
    authors = existingMergeAuthors(text);
    console.log(`${prefix}  agent-role.yaml exists; its merge settings are left unchanged:`);
  }
  for (const line of agentMergeSummaryLines(allowMerge, authors)) {
    console.log(`${prefix}  ${line}`);
  }
}

function existingMergeAuthors(text: string): string[] {
  try {
    const doc = parseYaml(text) as { spec?: { governance?: { mergeAuthors?: unknown } } } | null;
    const a = doc?.spec?.governance?.mergeAuthors;
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Initialize the workspace root with workspace.yaml. */
function initWorkspaceRoot(
  workspacePath: string,
  repos: WorkspaceRepo[],
  configDirName: string,
  dryRun: boolean,
): void {
  const configDir = join(workspacePath, configDirName);
  const workspaceFile = join(configDir, 'workspace.yaml');
  const workspaceName = basename(workspacePath);
  const yaml = generateWorkspaceYaml(workspaceName, repos);

  if (dryRun) {
    console.log(`Would create ${configDir}/`);
    console.log(`  workspace.yaml`);
    return;
  }

  if (!existsSync(configDir)) {
    mkdirSync(configDir, { recursive: true });
  }

  if (existsSync(workspaceFile)) {
    console.log(`  skip workspace.yaml (already exists)`);
  } else {
    writeFileSync(workspaceFile, yaml, 'utf-8');
    console.log(`  created workspace.yaml`);
  }
}

/**
 * Build the WizardFlags struct from Commander's parsed options. Pulled
 * out into a function so tests can drive the wizard pipeline directly
 * without going through Commander's stateful option store.
 */
export function buildWizardFlags(opts: Record<string, unknown>): WizardFlags {
  const addRaw = typeof opts.add === 'string' ? opts.add : undefined;
  let add: WizardFlags['add'];
  if (
    addRaw === 'dor' ||
    addRaw === 'attestation' ||
    addRaw === 'classifier' ||
    addRaw === 'branch-protection' ||
    addRaw === 'workflows' ||
    addRaw === 'signal-ingestion'
  ) {
    add = addRaw;
  }
  return {
    yes: !!opts.yes,
    withDor: !!opts.withDor,
    withAttestation: !!opts.withAttestation,
    withClassifier: !!opts.withClassifier,
    withBranchProtection: !!opts.withBranchProtection,
    noBranchProtection: opts.branchProtection === false,
    withWorkflows: !!opts.withWorkflows,
    withSignalIngestion: !!opts.withSignalIngestion,
    add,
    dryRun: !!opts.dryRun,
    workspace: typeof opts.workspace === 'string' ? opts.workspace : undefined,
    force: !!opts.force,
    agentMerge: opts.agentMerge === 'yes' || opts.agentMerge === 'no' ? opts.agentMerge : undefined,
  };
}

/** Validate a `--add` arg and return either the normalized value or null+error. */
function validateAddArg(
  addRaw: unknown,
): { ok: true; value?: WizardFlags['add'] | 'souls' } | { ok: false; error: string } {
  if (addRaw === undefined || addRaw === null || addRaw === false) return { ok: true };
  if (typeof addRaw !== 'string') return { ok: false, error: `--add must be a string` };
  const allowed = [
    'dor',
    'attestation',
    'classifier',
    'branch-protection',
    'workflows',
    'signal-ingestion',
    'souls',
  ];
  if (!allowed.includes(addRaw)) {
    return {
      ok: false,
      error: `--add: unknown feature '${addRaw}'. Expected one of: ${allowed.join(', ')}.`,
    };
  }
  // 'souls' is handled separately in the action; cast the rest to WizardFlags['add']
  return { ok: true, value: addRaw as WizardFlags['add'] | 'souls' };
}

export const initCommand = new Command('init')
  .description('Initialize AI-SDLC configuration in the current project')
  .option('--dry-run', 'Show what would be created without writing files')
  .option('--skip-mcp', 'Skip MCP server auto-configuration')
  .option('--cursor', 'Force-install Cursor MCP config even if Cursor is not detected')
  .option('-d, --dir <path>', 'Config directory name', '.ai-sdlc')
  .option(
    '--role <tier>',
    `Agent-role tool tier: ${AGENT_ROLE_TIERS.join(' | ')} (default: coding)`,
    'coding',
  )
  // ── AISDLC-143 wizard flags ─────────────────────────────────────────
  .option('-y, --yes', 'Accept all defaults (non-interactive; CI/scripts)')
  .option(
    '--agent-merge <answer>',
    'Let agents merge pull requests that pass every gate: yes | no (default: no). Yes writes allowMerge: onGreenClean with your gh login and requires 0 approving reviews; no writes never and requires 1',
  )
  .option('--with-dor', 'Scaffold Definition-of-Ready gate config + workflow')
  .option('--with-attestation', 'Scaffold attestation infrastructure (audit-only)')
  .option('--with-classifier', 'Scaffold review classifier config stub')
  .option(
    '--with-branch-protection',
    'Apply recommended branch-protection rule to main (requires gh)',
  )
  .option(
    '--no-branch-protection',
    'Skip the branch-protection API call and the init-time client-side fallback notice (cli-merge-if-eligible and the hook still apply)',
  )
  // ── AISDLC-261 workflow scaffold flags ──────────────────────────────
  .option(
    '--with-workflows',
    'Scaffold GitHub Actions workflow bundle (gate, review, attestation, auto-merge)',
  )
  .option(
    '--force',
    'Overwrite existing workflow files (use with --with-workflows or --add workflows)',
  )
  // ── AISDLC-348 RFC-0030 signal-ingestion scaffold flag ──────────────
  .option(
    '--with-signal-ingestion',
    'Scaffold RFC-0030 signal-ingestion config (default OFF; opt in via AI_SDLC_SIGNAL_INGESTION soak)',
  )
  .option(
    '--add <feature>',
    'Extend an already-initialized repo with a single feature: dor | attestation | classifier | branch-protection | workflows | signal-ingestion | souls',
  )
  // ── RFC-0009 Phase 2.2 — per-soul DSB scaffolding ──────────────────
  .option(
    '--souls <slugs>',
    'Comma-separated soul slugs for --add souls (e.g. --souls soul-a,soul-b,soul-c)',
  )
  .option(
    '--platform-dsb <name>',
    'Platform-root DSB name for --add souls extends reference (default: platform-dsb)',
    'platform-dsb',
  )
  .option(
    '--workspace <name>',
    'Opt into a per-workspace install at packages/<name>/.ai-sdlc/ instead of the git-root default',
  )
  .action(async (opts) => {
    const configDirName = opts.dir ?? '.ai-sdlc';
    const dryRun = !!opts.dryRun;

    // ── AISDLC-262: resolve install target via git rev-parse --show-toplevel ─
    // Default: install at the git root. If the root already has .ai-sdlc/,
    // refuse with a clear message unless --workspace <name> is passed.
    // Printed on the first output line so adopters can sanity-check the
    // resolved target before any files are written (AC #4).
    const targetResult = resolveInstallTarget({
      cwd: process.cwd(),
      workspace: typeof opts.workspace === 'string' ? opts.workspace : undefined,
      configDirName,
      // --add is the extension path: the root's .ai-sdlc/ already exists by
      // design, so the "already installed" nesting check must be suppressed.
      skipExistingCheck: !!opts.add,
    });

    if (targetResult.error) {
      console.error(`Error: ${targetResult.error}`);
      process.exitCode = 1;
      return;
    }

    const projectDir = targetResult.installDir;
    if (targetResult.resolved) {
      console.log(`Resolved install target: ${projectDir}`);
      console.log('');
    }
    const tierInput = (opts.role ?? 'coding') as string;
    if (!AGENT_ROLE_TIERS.includes(tierInput as AgentRoleTier)) {
      console.error(
        `Error: invalid --role value '${tierInput}'. Expected one of: ${AGENT_ROLE_TIERS.join(', ')}.`,
      );
      process.exitCode = 1;
      return;
    }
    const tier = tierInput as AgentRoleTier;
    const cursorOptIn = !!opts.cursor;

    // ── Validate --add early so we error before doing any work. ────────
    const addCheck = validateAddArg(opts.add);
    if (!addCheck.ok) {
      console.error(`Error: ${addCheck.error}`);
      process.exitCode = 1;
      return;
    }
    const agentMergeCheck = parseAgentMergeFlag(opts.agentMerge);
    if (!agentMergeCheck.ok) {
      console.error(`Error: ${agentMergeCheck.error}`);
      process.exitCode = 1;
      return;
    }
    const flags = buildWizardFlags(opts);

    // ── --add souls path (RFC-0009 Phase 2.2) ─────────────────────────
    // Scaffold per-soul DSB templates for a Tessellated Platform.
    // Usage: ai-sdlc init --add souls --souls soul-a,soul-b,soul-c
    if (addCheck.value === 'souls') {
      const soulsRaw = typeof opts.souls === 'string' ? opts.souls : '';
      const platformDsbName =
        typeof opts.platformDsb === 'string' ? opts.platformDsb : 'platform-dsb';
      const soulSlugs = soulsRaw
        .split(',')
        .map((slug: string) => slug.trim())
        .filter((slug: string) => slug.length > 0);

      if (soulSlugs.length === 0) {
        console.error(
          'Error: --add souls requires --souls <slug1,slug2,...> with at least one soul slug.',
        );
        process.exitCode = 1;
        return;
      }

      // Validate soul slugs (must match ^[a-z0-9-]+$ per RFC-0009 §5.2 soulId pattern)
      const invalidSlugs = soulSlugs.filter((slug: string) => !/^[a-z0-9-]+$/.test(slug));
      if (invalidSlugs.length > 0) {
        console.error(
          `Error: invalid soul slug(s): ${invalidSlugs.join(', ')}. Slugs must match ^[a-z0-9-]+$.`,
        );
        process.exitCode = 1;
        return;
      }

      const aiSdlcDir = join(projectDir, configDirName);
      console.log(`Scaffolding per-soul DSB templates in ${aiSdlcDir}/souls/:`);
      console.log('');
      scaffoldSoulDsbs(soulSlugs, aiSdlcDir, {
        platformDsbName,
        dryRun,
        prefix: '  ',
      });
      console.log('');
      console.log(`Done. Edit each .ai-sdlc/souls/<slug>/design-system-binding.yaml to`);
      console.log(`configure soul-specific design system bindings.`);
      return;
    }

    // ── --add path: extend an already-initialized repo ────────────────
    // AC #7: skip the "always-scaffold-baseline" path entirely; the
    // wizard dispatcher's `--add` branch knows to write only the chosen
    // feature's templates (no pipeline.yaml, no MCP setup, no workspace
    // detection). This is the safe re-run path on a repo that already
    // ran `ai-sdlc init` once.
    if (flags.add) {
      const adapters: FeatureAdapters = buildProductionAdapters();
      const selection: FeatureSelection = await resolveFeatureSelection(flags, adapters);
      console.log(`Extending AI-SDLC config with --add ${flags.add}:`);
      console.log('');
      ensureGitignore(projectDir, dryRun);
      ensureVscodeExcludes(projectDir, dryRun);
      const result = await applyFeatureSelection(projectDir, selection, flags, adapters);
      renderNextSteps(selection, result, adapters, projectDir);
      // Reviewer feedback (round 2, suggestion #5): when the operator
      // explicitly requested branch-protection via a non-interactive flag
      // (--add branch-protection here; --yes / --with-branch-protection
      // in runWizardStage) and the apply failed (gh missing, not
      // authenticated, etc.), surface a non-zero exit so CI scripts can
      // detect failure instead of seeing the silent log line.
      if (
        flags.add === 'branch-protection' &&
        result.branchProtection &&
        !result.branchProtection.applied &&
        result.branchProtection.error
      ) {
        process.exitCode = 1;
      }
      return;
    }

    // ── version provenance (AC #1) ────────────────────────────────────
    const versions = resolveVersions({ workDir: projectDir });
    console.log(formatVersionBlock(versions));
    console.log('');

    // ── pipeline.yaml org/repo substitution (AC #2) ───────────────────
    const remote = detectGitRemote({ cwd: projectDir });
    if (remote.detected) {
      console.log(`Detected git remote: ${remote.org}/${remote.repo}`);
    } else {
      console.log(
        `No git origin remote detected — pipeline.yaml will use the 'your-org' placeholder.`,
      );
    }
    console.log('');

    // ── Agent merging (AISDLC-1384, DEC-0424) ─────────────────────────
    const mergeChoice = resolveAgentMergeChoice(agentMergeCheck.value, buildProductionAdapters());
    console.log(mergeChoice.reason);
    console.log('');

    // Detect workspace (multi-repo parent directory)
    const workspace = detectWorkspace(projectDir);

    if (workspace.isWorkspace) {
      console.log(`Workspace detected with ${workspace.repos.length} repositories:`);
      for (const repo of workspace.repos) {
        console.log(`  ${repo.name} (${repo.path})`);
      }
      console.log('');

      // Initialize workspace root with workspace.yaml
      initWorkspaceRoot(projectDir, workspace.repos, configDirName, dryRun);

      // Cascade into each child repo
      for (const repo of workspace.repos) {
        console.log(`\n${repo.name}/`);
        // Per-repo remote detection so each child gets its own org/repo.
        const childRemote = detectGitRemote({ cwd: repo.absPath });
        if (childRemote.detected) {
          console.log(`  detected remote: ${childRemote.org}/${childRemote.repo}`);
        }
        initProject(repo.absPath, configDirName, dryRun, '  ');
        await scaffoldManifestEntries(
          repo.absPath,
          configDirName,
          dryRun,
          childRemote,
          tier,
          '  ',
          mergeChoice.merge,
        );
      }

      // MCP setup at workspace root (serves all repos)
      if (!opts.skipMcp) {
        const { detected, skipped } = detectAgentsDetailed(projectDir, {
          isWorkspace: true,
          pinVersion: versions.orchestrator,
          cursorOptIn,
        });

        console.log(`\nMCP server setup (workspace root):`);
        console.log(`  detected ${detected.map((a) => a.name).join(', ') || '(none)'}`);
        for (const sk of skipped) {
          console.log(`  skip ${sk.name} — ${sk.reason}`);
        }

        for (const agent of detected) {
          const status = installMcpServer(projectDir, agent, dryRun);
          const pad = status === 'merged' ? ' ' : '';
          console.log(`  ${status}${pad} ${agent.configPath} (${agent.name})`);
        }
      }

      console.log(`\nAI-SDLC workspace initialized in ${projectDir}/`);

      // ── AISDLC-143 wizard (workspace root) ────────────────────────
      // The wizard runs ONCE at the workspace root: the baseline gate
      // workflow + per-feature workflows live at `<workspace-root>/.github/`,
      // not in each child repo. Children share the same CI from the
      // root since GHA workflows always live at the repo root anyway.
      await runWizardStage(projectDir, flags);

      console.log(`Run 'ai-sdlc health' to verify your configuration.`);
      console.log(REVIEW_POLICY_INIT_LINE);
    } else {
      // Single-repo mode (original behavior)
      initProject(projectDir, configDirName, dryRun, '');
      await scaffoldManifestEntries(
        projectDir,
        configDirName,
        dryRun,
        remote,
        tier,
        '',
        mergeChoice.merge,
      );

      if (!opts.skipMcp) {
        const { detected, skipped } = detectAgentsDetailed(projectDir, {
          pinVersion: versions.orchestrator,
          cursorOptIn,
        });

        console.log(`\nMCP server setup:`);
        console.log(`  detected ${detected.map((a) => a.name).join(', ') || '(none)'}`);
        for (const sk of skipped) {
          console.log(`  skip ${sk.name} — ${sk.reason}`);
        }

        for (const agent of detected) {
          const status = installMcpServer(projectDir, agent, dryRun);
          const pad = status === 'merged' ? ' ' : '';
          console.log(`  ${status}${pad} ${agent.configPath} (${agent.name})`);
        }
      }

      console.log(`\nAI-SDLC config initialized in ${join(projectDir, configDirName)}/`);

      // ── AISDLC-143 wizard (single-repo) ──────────────────────────
      await runWizardStage(projectDir, flags);

      console.log(`Run 'ai-sdlc health' to verify your configuration.`);
      console.log(REVIEW_POLICY_INIT_LINE);
    }
  });

/**
 * Run the AISDLC-143 wizard stage: prompt the user (or short-circuit on
 * --yes / --with-X), apply the chosen feature templates, append the
 * CLAUDE.md pointer, and render the "next steps" summary.
 *
 * Pulled out of the inline action body so both the single-repo and
 * workspace-root branches share the same wiring. Adapters are built
 * once here (production = real disk writes; tests inject stubs by
 * calling `applyFeatureSelection`/`renderNextSteps` directly).
 */
async function runWizardStage(projectDir: string, flags: WizardFlags): Promise<void> {
  const adapters: FeatureAdapters = buildProductionAdapters();
  console.log('');
  console.log('━━━ Compliance posture ━━━');
  console.log('');
  // RFC-0022 §7 / AISDLC-324: compliance step runs BEFORE gate-config feature prompts
  await runComplianceStep(projectDir, flags, adapters);

  console.log('');
  console.log('━━━ Feature wizard ━━━');
  console.log('');
  const selection: FeatureSelection = await resolveFeatureSelection(flags, adapters);
  console.log('');
  console.log('Scaffolding selected features:');
  const result = await applyFeatureSelection(projectDir, selection, flags, adapters);
  ensureClaudeMdPointer(projectDir, adapters, flags.dryRun);
  renderNextSteps(selection, result, adapters, projectDir);

  // Reviewer feedback (round 2, suggestion #5): when branch-protection
  // was non-interactively requested (--with-branch-protection or --yes,
  // both used by CI scripts) and the apply failed (gh missing, not
  // authenticated, etc.), surface a non-zero exit so CI can detect
  // failure instead of seeing the silent log line. Interactive prompt
  // answers don't trip this — the human already saw the error and can
  // re-run `ai-sdlc init --add branch-protection` themselves.
  const branchProtectionRequestedNonInteractively = flags.yes || flags.withBranchProtection;
  if (
    branchProtectionRequestedNonInteractively &&
    result.branchProtection &&
    !result.branchProtection.applied &&
    result.branchProtection.error
  ) {
    process.exitCode = 1;
  }
}
