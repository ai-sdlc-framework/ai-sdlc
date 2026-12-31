/**
 * `cli-usage replay-corpus build` and `cli-usage replay` (RFC-0050 B4).
 *
 * Every collaborator is injectable so tests never touch the home directory,
 * the network, a real model or the caller's repository.
 *
 * @module usage/replay-commands
 */

import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { readModelCalls, readPriceHistory, type ModelCallRecord } from '@ai-sdlc/reference';
import type { Argv } from 'yargs';
import { loadAllReviewLedgers } from '../attestation/reviews-ledger.js';
import { ShellClaudePSpawner, type ProcessSpawner } from '../runtime/shell-claude-p-spawner.js';
import type { Runner } from '../runtime/exec.js';
import { resolveArtifactsDir } from '../routing/artifacts-dir.js';
import { repoNameFor } from './attribution.js';
import {
  buildCorpus,
  mergeCorpus,
  readCorpus,
  renderCorpusSummary,
  writeCorpus,
  writeJsonAtomic,
  REPLAY_ROLES,
} from './replay-corpus.js';
import {
  cleanupActiveWorktreesSync,
  createGit,
  isSafeRef,
  sweepStaleReplayHolders,
  type Git,
} from './replay-git.js';
import {
  checkSandboxSupport,
  killTrackedChildren,
  readClaudeHelp,
  SANDBOX_ARGS,
  SANDBOX_PERMISSION_MODE,
  trackedSpawner,
} from './replay-sandbox.js';
import { estimateUnitsPerReview, renderDryRun } from './replay-report.js';
import {
  isOffPeakNow,
  nextOffPeakStart,
  parseOffPeakWindow,
  type OffPeakWindow,
} from './replay-schedule.js';
import {
  isValidModel,
  isValidRole,
  renderReplayResults,
  REPLAY_CLIS,
  reviewerTypeFor,
  type ReplayCli,
  interleaveByLabel,
  runReplay,
  type SpawnerFactory,
} from './replay-run.js';
import { CodexExecSpawner, prepareCodexReviewer, type CodexReviewer } from './replay-codex.js';
import { REPLAY_SETS, renderSetResults, setReplayItems, toSetResults } from './replay-set.js';
import { deriveUnitWeights } from './units.js';
import { loadUsageConfig } from './usage-config.js';
import type { UsageIo, UsageViewDeps } from './commands.js';

/**
 * On SIGINT or SIGTERM: abort the run, kill every tracked child, remove the
 * clone, then re-raise the signal with the default action. Returns a function
 * that removes the listeners.
 */
export function installReplaySignalHandlers(controller: AbortController): () => void {
  const remove = (): void => {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
  };
  function onSignal(signal: NodeJS.Signals): void {
    controller.abort();
    killTrackedChildren();
    cleanupActiveWorktreesSync();
    // Listeners were registered with `once`; removing them makes the re-raise use the default action.
    remove();
    process.kill(process.pid, signal);
  }
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  return remove;
}

export interface ReplayDeps extends UsageViewDeps {
  /** Repository root holding `.ai-sdlc/reviews`. Defaults to `workDir` then cwd. */
  repoRoot?: string;
  /** Artifacts directory; the corpus and results files live under `replay/`. */
  artifactsDir?: string;
  /** Runs git (tests). */
  git?: Git;
  /** Runner behind the review-prompt builder (tests). */
  runner?: Runner;
  /** Creates the reviewer spawner for a model (tests inject a double). */
  createSpawner?: SpawnerFactory;
  /** Directory temporary worktrees are created under (tests). */
  tmpRoot?: string;
  /** Install SIGINT/SIGTERM handlers that kill the session and remove the clone. Default true. */
  handleSignals?: boolean;
  /** Help text of the installed claude CLI, for the sandbox check (tests). */
  claudeHelp?: () => Promise<string>;
  /** Process spawner behind the default reviewer spawner (tests). */
  processSpawn?: ProcessSpawner;
  /** Source environment of the Codex processes (tests). Defaults to the process environment. */
  codexEnv?: NodeJS.ProcessEnv;
}

const DEFAULT_BASE_REF = 'origin/main';

/**
 * The production reviewer spawner. It is sandboxed: read-only tools, no MCP, no
 * project settings, no bypassPermissions (see replay-sandbox.ts).
 */
function sandboxedSpawner(operatorRepo: string, processSpawn?: ProcessSpawner): SpawnerFactory {
  return ({ model, type }) =>
    new ShellClaudePSpawner({
      models: { [type]: model },
      permissionMode: SANDBOX_PERMISSION_MODE,
      extraArgs: SANDBOX_ARGS,
      spawn: trackedSpawner(processSpawn, { operatorRepo }),
    });
}

const REPLAY_HELP = [
  'Cost: a replay spends real model usage. It refuses to run without --confirm-spend and prints',
  'the capped unit cost (items x mean units per review on record, bounded by --max-units) first.',
  '--dry-run needs no flag and calls no model.',
  '',
  'Sandbox: each Claude review runs `claude -p` with read-only tools only (Read, Grep, Glob), no MCP,',
  'only user-level settings, no slash commands, no session transcript, permission mode dontAsk',
  'and prompts denied. It never uses bypassPermissions. If the installed claude lacks any of',
  'these flags the command refuses to run. The commit is checked out in a throwaway local clone',
  '(its own .git, no remote, hooks off, LFS and user git config off), never a linked worktree.',
  'The clone is stripped of every .claude/, .mcp.json and CLAUDE.md the commit carries, symlinks',
  'become plain files, and the session environment drops CLAUDE_PROJECT_DIR, CLAUDECODE and AI_SDLC_*.',
  'Codex (--cli codex): each review runs `codex exec` with no user config (so no MCP server or',
  'user hooks), no rules, plugins or apps, and a permission profile that reads only the clone',
  '(without its .git) and minimal system paths, with no write and no network. AGENTS.md,',
  '.codex/ and .agents/ are stripped too. A missing flag or feature, or a failed sandbox probe,',
  'refuses the run.',
  'Only the diff comes from the replayed commit, and it is marked untrusted in the prompt; the',
  'review policy and task spec come from your current checkout.',
  'Residual risk: the session is a model reading untrusted code with read-only tools. A',
  'malicious diff could still try to mislead the verdict or ask the model to echo file contents',
  'it can read inside the clone.',
  '',
  'Labels: known-defect means a reviewer role recorded a critical or major finding on that',
  'commit and a later iteration of the same task was approved by every recorded reviewer with',
  'no critical or major finding. This is an inference from the ledger, not proof the finding',
  'was a real defect or that the later change fixed it. clean means approved on the first pass.',
].join('\n');

const CORPUS_HELP = [
  'Labels: known-defect means a reviewer role recorded a critical or major finding on that',
  'commit and a later iteration of the same task was approved by every recorded reviewer with',
  'no critical or major finding. This is an inference from the ledger, not proof the finding',
  'was a real defect or that the later change fixed it. clean means approved on the first pass',
  'with no critical or major finding. Commits already on the base ref (empty diff) are skipped.',
  'The corpus is built from this checkout only.',
].join('\n');

function artifactsDirFor(deps: ReplayDeps, repoRoot: string): string {
  return resolveArtifactsDir(repoRoot, deps.artifactsDir);
}

/** Real path of the deepest existing ancestor of `path`, with the missing tail re-appended. */
function realDeepest(path: string): string {
  const full = resolve(path);
  let cur = full;
  const tail: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(cur), ...[...tail].reverse());
    } catch {
      const parent = dirname(cur);
      if (parent === cur) return full;
      tail.push(basename(cur));
      cur = parent;
    }
  }
}

/**
 * True when `path` must not be used for replay output: the repository's
 * `.ai-sdlc` directory or anything inside it, EXCEPT the single subdirectory
 * `.ai-sdlc/artifacts` (gitignored runtime output) and its descendants.
 *
 * Compared by real path (a symlinked parent does not hide it) and without
 * regard to case on case-insensitive file systems. A symlinked `.ai-sdlc` or
 * `.ai-sdlc/artifacts`, and a symlink beneath `artifacts` that resolves
 * outside it, are refused rather than followed.
 */
export function isUnderAiSdlc(
  path: string,
  repoRoot: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const fold = (p: string): string =>
    platform === 'darwin' || platform === 'win32' ? p.toLowerCase() : p;
  const within = (base: string, p: string): boolean => {
    const rel = relative(fold(base), fold(p));
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  };
  const isLink = (p: string): boolean => {
    try {
      return lstatSync(p).isSymbolicLink();
    } catch {
      return false;
    }
  };

  const aiLexical = resolve(repoRoot, '.ai-sdlc');
  const aiReal = realDeepest(aiLexical);
  const target = resolve(path);
  const real = realDeepest(target);

  const lexUnderAi = within(aiLexical, target);
  const realUnderAi = within(aiReal, real);
  if (!lexUnderAi && !realUnderAi) return false;

  const lexUnderArtifacts = within(join(aiLexical, 'artifacts'), target);
  const realUnderArtifacts = within(join(aiReal, 'artifacts'), real);
  // A path that is lexically `.ai-sdlc/artifacts/...` or really so is allowed
  // only when both views agree and no link on the way redirects it.
  if (
    realUnderArtifacts &&
    (lexUnderArtifacts || !lexUnderAi) &&
    !isLink(aiLexical) &&
    !isLink(join(aiLexical, 'artifacts'))
  ) {
    return false;
  }
  return true;
}

function fail(io: UsageIo, message: string): void {
  io.err(`${message}\n`);
  io.exit(1);
}

function runIdFor(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
}

export function registerReplayCommands(y: Argv, deps: ReplayDeps, io: UsageIo): Argv {
  const repoRootOf = (): string => resolve(deps.repoRoot ?? deps.workDir ?? process.cwd());

  return y
    .command(
      'replay-corpus',
      'Build the corpus of reviewed commits that reviewer replay uses',
      (c) =>
        c
          .command(
            'build',
            'Label reviewed commits from the reviews ledger and write the corpus file',
            (b) =>
              b
                .epilog(CORPUS_HELP)
                .option('base-ref', {
                  type: 'string',
                  default: DEFAULT_BASE_REF,
                  description: 'Ref each reviewed commit is diffed against (via its merge base)',
                })
                .option('out', {
                  type: 'string',
                  description: 'Corpus file (default: <artifacts>/replay/corpus.json)',
                })
                .option('merge', {
                  type: 'boolean',
                  default: false,
                  description: 'Keep items already in the corpus file and add only new ones',
                }),
            async (argv) => {
              const repoRoot = repoRootOf();
              if (!isSafeRef(argv['base-ref'])) {
                fail(io, `Invalid --base-ref "${argv['base-ref']}".`);
                return;
              }
              const out = resolve(
                argv.out ?? join(artifactsDirFor(deps, repoRoot), 'replay', 'corpus.json'),
              );
              if (isUnderAiSdlc(out, repoRoot)) {
                fail(io, 'Refusing to write the corpus under .ai-sdlc; choose another --out.');
                return;
              }
              const corpus = await buildCorpus({
                records: loadAllReviewLedgers(repoRoot),
                git: deps.git ?? createGit(deps.runner),
                repoRoot,
                baseRef: argv['base-ref'],
                now: deps.now?.() ?? new Date(),
              });
              let final = corpus;
              if (argv.merge) {
                const prior = readCorpus(out);
                if (typeof prior !== 'string') final = mergeCorpus(prior, corpus);
              }
              writeCorpus(out, final);
              io.out(`Artifacts directory: ${artifactsDirFor(deps, repoRoot)}\n`);
              io.out(renderCorpusSummary(final, out));
            },
          )
          .demandCommand(1, 'Specify a replay-corpus subcommand: build'),
      () => undefined,
    )
    .command(
      'replay',
      'Replay past reviewed commits against a candidate reviewer model and score the result',
      (c) =>
        c
          .option('role', {
            type: 'string',
            choices: [...REPLAY_ROLES],
            description: 'Reviewer role to replay (give this or --set)',
          })
          .option('set', {
            type: 'string',
            choices: [...REPLAY_SETS],
            description:
              'Replay a reviewer set against the gating set instead of one role (RFC-0052)',
          })
          .option('model', {
            type: 'string',
            demandOption: true,
            description: 'Candidate model id',
          })
          .option('reference-model', {
            type: 'string',
            description: 'Also replay this reference model on the same items',
          })
          .option('cli', {
            type: 'string',
            choices: [...REPLAY_CLIS],
            default: 'claude',
            description: 'CLI that runs the candidate model',
          })
          .option('reference-cli', {
            type: 'string',
            choices: [...REPLAY_CLIS],
            default: 'claude',
            description: 'CLI that runs the reference model',
          })
          .option('max-items', {
            type: 'number',
            demandOption: true,
            description: 'Stop after this many corpus items',
          })
          .option('max-units', {
            type: 'number',
            demandOption: true,
            description: 'Stop once this many weighted units are spent',
          })
          .option('corpus', {
            type: 'string',
            description: 'Corpus file (default: <artifacts>/replay/corpus.json)',
          })
          .option('dry-run', {
            type: 'boolean',
            default: false,
            description: 'List the items and an estimate; call no model',
          })
          .option('off-peak', {
            type: 'boolean',
            default: false,
            description: 'Run only inside an off-peak window (see --off-peak-window)',
          })
          .option('off-peak-window', {
            type: 'string',
            array: true,
            default: [] as string[],
            description: 'Off-peak window, TZ@HH-HH or TZ@HH-HH@Day,Day (repeatable)',
          })
          .option('timeout-minutes', {
            type: 'number',
            default: 20,
            description: 'Per-review timeout; a review that exceeds it is recorded as an error',
          })
          .option('confirm-spend', {
            type: 'boolean',
            default: false,
            description: 'Authorize the printed capped unit cost; required for a real run',
          })
          .epilog(REPLAY_HELP),
      async (argv) => {
        const repoRoot = repoRootOf();
        const set = argv.set;
        if (set !== undefined && (argv.role !== undefined || argv['reference-model'])) {
          fail(io, '--set cannot be combined with --role or --reference-model.');
          return;
        }
        // A set replay sends the diff through the code remit; the staged set is compared with
        // the gating set's outcome per commit.
        const role = set !== undefined ? 'code' : argv.role;
        if (!isValidRole(role)) {
          fail(io, set === undefined ? 'Give --role or --set.' : `Invalid --role "${role}".`);
          return;
        }
        const models = [argv.model, ...(argv['reference-model'] ? [argv['reference-model']] : [])];
        for (const m of models) {
          if (!isValidModel(m)) {
            fail(io, `Invalid model id "${m}".`);
            return;
          }
        }
        const candidateCli = argv.cli as ReplayCli;
        const referenceCli = argv['reference-cli'] as ReplayCli;
        if (argv['reference-model'] === argv.model && referenceCli !== candidateCli) {
          fail(io, 'Outcomes are keyed by model id: the two CLIs need different model ids.');
          return;
        }
        const clis = [candidateCli, ...(argv['reference-model'] ? [referenceCli] : [])];
        const maxItems = argv['max-items'];
        const maxUnits = argv['max-units'];
        if (!Number.isInteger(maxItems) || maxItems < 1) {
          fail(io, '--max-items must be a whole number of at least 1.');
          return;
        }
        if (!Number.isFinite(maxUnits) || maxUnits <= 0) {
          fail(io, '--max-units must be greater than 0.');
          return;
        }

        const timeoutMinutes = argv['timeout-minutes'];
        if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) {
          fail(io, '--timeout-minutes must be greater than 0.');
          return;
        }

        const now = deps.now?.() ?? new Date();
        const artifactsDir = artifactsDirFor(deps, repoRoot);
        if (isUnderAiSdlc(artifactsDir, repoRoot)) {
          fail(
            io,
            'Refusing to use an artifacts directory under .ai-sdlc (only .ai-sdlc/artifacts is allowed).',
          );
          return;
        }
        const runId = runIdFor(now);
        // Set results are not role results: the name keeps them out of `route propose`.
        const resultsPath = join(
          artifactsDir,
          'replay',
          set !== undefined ? `set-${set}-${runId}.json` : `results-${role}-${runId}.json`,
        );
        if (isUnderAiSdlc(resultsPath, repoRoot)) {
          fail(
            io,
            'Refusing to write replay results under .ai-sdlc (only .ai-sdlc/artifacts is allowed).',
          );
          return;
        }

        const corpus = readCorpus(
          resolve(argv.corpus ?? join(artifactsDir, 'replay', 'corpus.json')),
        );
        if (typeof corpus === 'string') {
          fail(io, corpus);
          return;
        }
        const items =
          set !== undefined
            ? setReplayItems(corpus.items)
            : corpus.items.filter((i) => i.role === role);
        if (items.length === 0) {
          fail(io, `The corpus has no items for role ${role}.`);
          return;
        }

        const config = (deps.loadConfig ?? loadUsageConfig)({
          dir: deps.usageDir,
          workDir: deps.workDir,
          readBaseConfig: deps.readBaseConfig,
        });
        for (const w of config.warnings) io.err(`${w}\n`);
        const weights = deriveUnitWeights(
          deps.priceRows ?? readPriceHistory({ dir: deps.usageDir }),
          now.toISOString(),
          config.weights,
        );
        const repoName = repoNameFor(repoRootOf());
        const records: ModelCallRecord[] = [];
        for await (const r of readModelCalls(
          { scope: 'framework', repo: repoName },
          { dir: deps.usageDir },
        )) {
          records.push(r);
        }

        const dirLine = `Artifacts directory: ${artifactsDir}\n`;
        if (argv['dry-run']) {
          io.out(dirLine);
          io.out(
            renderDryRun({
              items: interleaveByLabel(items),
              role,
              models,
              maxItems,
              maxUnits,
              estimate: estimateUnitsPerReview(records, role, weights),
            }),
          );
          return;
        }

        // Cost gate (before any off-peak deferral, so a missing flag is never hidden by a wait):
        // say what a run is allowed to spend, then refuse without an explicit flag.
        const shown = Math.min(maxItems, items.length);
        const mean = estimateUnitsPerReview(records, role, weights).meanUnitsPerReview;
        const estimated = mean === null ? null : mean * shown * models.length;
        const cap = estimated === null ? maxUnits : Math.min(maxUnits, estimated);
        const costLine =
          estimated === null
            ? `Spend cap: up to ${maxUnits.toLocaleString('en-US')} units (--max-units); no reviewer ` +
              `usage is on record, so there is no estimate. ${shown} item(s) x ${models.length} model(s).\n`
            : `Spend cap: about ${Math.round(cap).toLocaleString('en-US')} units ` +
              `(${shown} item(s) x ${models.length} model(s) x mean ${Math.round(mean as number).toLocaleString('en-US')} ` +
              `units per review, bounded by --max-units ${maxUnits.toLocaleString('en-US')}).\n`;
        io.out(costLine);
        io.out(dirLine);
        if (!argv['confirm-spend']) {
          fail(io, 'Refusing to spend model usage without --confirm-spend. No model was called.');
          return;
        }

        if (argv['off-peak']) {
          const windows: OffPeakWindow[] = [];
          for (const text of argv['off-peak-window'] as string[]) {
            const w = parseOffPeakWindow(text);
            if (typeof w === 'string') {
              fail(io, w);
              return;
            }
            windows.push(w);
          }
          if (windows.length === 0) {
            fail(io, '--off-peak needs at least one --off-peak-window, for example UTC@22-06.');
            return;
          }
          if (!isOffPeakNow(windows, now)) {
            const next = nextOffPeakStart(windows, now);
            io.out(
              `Deferred: outside the off-peak window. ${
                next
                  ? `The next window starts ${next.toISOString()}.`
                  : 'No window opens within a week.'
              } No model was called.\n`,
            );
            return;
          }
        }

        // Fail closed: the production spawner needs every sandbox flag the CLI must support.
        const injected = deps.createSpawner;
        if (!injected && clis.includes('claude')) {
          const refusal = checkSandboxSupport(
            await (deps.claudeHelp ?? (() => readClaudeHelp(deps.runner)))(),
          );
          if (refusal) {
            fail(io, refusal);
            return;
          }
        }
        let codex: CodexReviewer | undefined;
        if (!injected && clis.includes('codex')) {
          const prepared = await prepareCodexReviewer({
            repoRoot,
            type: reviewerTypeFor(role),
            ...(deps.codexEnv ? { env: deps.codexEnv } : {}),
          });
          if (typeof prepared === 'string') {
            fail(io, prepared);
            return;
          }
          codex = prepared;
        }
        const claudeSpawner = sandboxedSpawner(repoRoot, deps.processSpawn);
        const defaultSpawner: SpawnerFactory = (o) =>
          codex && (o.model === argv.model ? candidateCli : referenceCli) === 'codex'
            ? new CodexExecSpawner(codex, o.model)
            : claudeSpawner(o);
        sweepStaleReplayHolders();

        const controller = new AbortController();
        const useSignals = deps.handleSignals !== false;
        const removeSignalHandlers = useSignals
          ? installReplaySignalHandlers(controller)
          : (): void => undefined;
        try {
          const results = await runReplay({
            items,
            role,
            candidate: argv.model as string,
            ...(argv['reference-model'] ? { reference: argv['reference-model'] } : {}),
            candidateCli,
            referenceCli,
            maxItems,
            maxUnits,
            reviewTimeoutMs: Math.round(timeoutMinutes * 60_000),
            repoRoot,
            repoName,
            git: deps.git ?? createGit(deps.runner),
            createSpawner: injected ?? defaultSpawner,
            weights,
            usage: { dir: deps.usageDir },
            now: deps.now ?? (() => new Date()),
            runId,
            tmpRoot: deps.tmpRoot,
            runner: deps.runner,
            signal: controller.signal,
            onProgress: (line) => io.err(`${line}\n`),
          });
          // Re-check right before writing: the directory may have been swapped for a link mid-run.
          if (isUnderAiSdlc(resultsPath, repoRoot)) {
            fail(
              io,
              'Refusing to write replay results under .ai-sdlc (only .ai-sdlc/artifacts is allowed).',
            );
            return;
          }
          if (set !== undefined) {
            const setResults = toSetResults(set, results);
            writeJsonAtomic(resultsPath, setResults);
            io.out(renderSetResults(setResults));
            io.out(`Wrote ${resultsPath}\n`);
            return;
          }
          writeJsonAtomic(resultsPath, results);
          io.out(renderReplayResults(results));
          io.out(`Wrote ${resultsPath}\n`);
          io.out(`Reviewer type: ${reviewerTypeFor(role)}; usage recorded under task id replay.\n`);
        } catch (err) {
          fail(io, `The replay could not complete: ${(err as Error).message}`);
        } finally {
          removeSignalHandlers();
          killTrackedChildren();
          cleanupActiveWorktreesSync();
        }
      },
    );
}
