/**
 * `cli-deps` subcommand router.
 *
 * Exposes the dependency-graph queries as top-level subcommands so the
 * orchestrator (Tier 1, slash command body) and operators on the terminal
 * can call them without spinning up the full pipeline.
 *
 * Subcommands:
 *  - `frontier`            — list open tasks whose dependencies are all completed
 *  - `blockers <task-id>`  — list open tasks that gate the target (transitive)
 *  - `impact <task-id>`    — list open tasks that would unblock if target ships
 *  - `validate`            — detect cycles + dangling refs
 *  - `graph`               — emit mermaid or DOT
 *  - `preflight <task-id>` — refuse to start a task whose deps aren't all Done
 *
 * Output is JSON on stdout by default; pass `--format table` (where applicable)
 * for a human-readable column layout. Errors emit JSON on stderr + non-zero exit.
 *
 * @module cli/deps
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import yargs, { type Argv } from 'yargs';
import { hideBin } from 'yargs/helpers';
import {
  blockers,
  buildDependencyGraph,
  type DependencyGraph,
  type DependencyNode,
  frontier,
  impact,
  preflight,
  renderGraph,
  validate,
} from '../deps/dependency-graph.js';
import { sortFrontierByEffectivePriority, type RankedFrontierEntry } from '../deps/dispatch.js';
import {
  extractEstimatedTokens,
  loadDispatchConfig,
  readQuotaUtilization,
  recommendWorkerKind,
} from '../dispatch/recommend-worker.js';
import type { ManifestWorkerKind } from '../dispatch/types.js';
import { fetchedCompletedOnMain } from '../dispatch/retire-landed.js';
import { loadEligibilityContext, readInflightManifest, TASK_ID_RE } from '../dispatch/board.js';
import { appendOverrideEntry, loadOverrides } from '../deps/override-log.js';
import {
  gcRollingSnapshots,
  inspectSnapshots,
  isCompositionEnabled,
  SNAPSHOT_TAGS,
  type SnapshotTag,
  writeSnapshot,
} from '../deps/snapshot.js';
import { parseSimpleYaml, parseTaskFile } from '../steps/01-validate.js';
import { computeBranchName } from '../steps/02-compute-branch.js';
import {
  checkDispatchReadinessBatch,
  type DispatchReadinessVerdict,
} from '../dor/dispatch-readiness.js';

function emit(result: unknown): void {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

/**
 * AISDLC-1717: blockers that count as completed for `preflight`: those on origin/main, plus,
 * for a claimed `fixesPr` task, those delivered onto the same PR (the board's chain rule).
 */
export function satisfiedBlockers(
  workDir: string,
  taskId: string,
): ReadonlyMap<string, string> | undefined {
  const onMain = fetchedCompletedOnMain(workDir);
  const boardDir = join(workDir, '.ai-sdlc', 'dispatch');
  const fixesPr = TASK_ID_RE.test(taskId)
    ? readInflightManifest(boardDir, taskId)?.fixesPr
    : undefined;
  if (fixesPr === undefined) return onMain;
  const all = new Map(onMain);
  for (const [id, pr] of loadEligibilityContext(boardDir, workDir).deliveredFixesPr ?? []) {
    if (pr === fixesPr) all.set(id.toUpperCase(), `PR #${pr}`);
  }
  return all;
}

function emitText(text: string): void {
  process.stdout.write(text);
  if (!text.endsWith('\n')) process.stdout.write('\n');
}

function fail(reason: string, code = 1): never {
  process.stderr.write(JSON.stringify({ ok: false, reason }, null, 2) + '\n');
  process.exit(code);
}

/**
 * Print one-line warnings (e.g. stale-task notices from the dependency graph
 * builder) to stderr so they don't pollute machine-readable JSON on stdout but
 * still surface to the human operator.
 */
function warnToStderr(msg: string): void {
  process.stderr.write(`warning: ${msg}\n`);
}

/**
 * Render a small ASCII table for human-readable output. We intentionally avoid
 * a third-party table dependency — three columns and right-padding is enough
 * for the cli-deps surface.
 */
function renderTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const fmt = (cells: string[]): string =>
    cells
      .map((c, i) => (c ?? '').padEnd(widths[i]))
      .join('  ')
      .trimEnd();
  const sep = widths.map((w) => '-'.repeat(w)).join('  ');
  const out: string[] = [fmt(headers), sep];
  for (const r of rows) out.push(fmt(r));
  return out.join('\n') + '\n';
}

/**
 * AISDLC-243 — check whether a task in the dependency graph has
 * `dispatchable: false` in its frontmatter. Used by the frontier table
 * to annotate non-dispatchable tasks with `[non-dispatchable]` so
 * operators can see at a glance which frontier entries the orchestrator
 * will never pick up.
 *
 * Returns `false` when the field is absent (backward-compatible default:
 * all pre-243 tasks are dispatchable unless explicitly opted out).
 * Returns `false` if the file can't be read (conservative: don't annotate
 * on read errors).
 */
function isNonDispatchable(graph: DependencyGraph, taskId: string): boolean {
  const node = graph.nodes.get(taskId.toLowerCase());
  if (!node?.filePath || !existsSync(node.filePath)) return false;
  try {
    const raw = readFileSync(node.filePath, 'utf8');
    const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
    if (!fmMatch) return false;
    const fm = parseSimpleYaml(fmMatch[1]);
    return fm.dispatchable === false;
  } catch {
    return false;
  }
}

/**
 * Build the cli-deps yargs program. Exported so tests can drive the parser
 * without going through process.argv.
 */
export function buildDepsCli(): Argv {
  const cwdDefault = (): string => process.cwd();

  return yargs(hideBin(process.argv))
    .scriptName('cli-deps')
    .usage('Usage: $0 <command> [options]')
    .option('work-dir', {
      alias: 'w',
      describe: 'Project root (defaults to cwd).',
      type: 'string',
      default: cwdDefault(),
    })
    .command(
      'frontier',
      'List open tasks whose dependencies are all in backlog/completed/ (ready to dispatch). When AI_SDLC_DEPS_COMPOSITION is ON, sorted by effectivePriority DESC → criticalPathLength DESC → recency DESC.',
      (y) =>
        y
          .option('format', {
            type: 'string',
            choices: ['json', 'table'] as const,
            default: 'json' as const,
          })
          .option('artifacts-dir', {
            type: 'string',
            describe:
              'Override $ARTIFACTS_DIR when reading the subscription ledger for the recommendedWorkerKind heuristic (RFC-0041 Phase 3.2).',
          })
          .option('check-dispatch-readiness', {
            type: 'boolean',
            default: false,
            describe:
              'AISDLC-451 — run the dispatch-readiness rubric on every frontier entry: ' +
              'flag tasks that are already shipped on origin/main, have a closed prior PR, ' +
              'carry a `blocked.reason`, or reference a missing task ID. Adds ~100-300ms ' +
              'per entry (one git log + one gh pr list call) so off by default; the ' +
              'orchestrator-tick Step 5 fill-to-cap loop turns it on to skip stale candidates.',
          }),
      async (argv) => {
        const workDir = argv['work-dir'] as string;
        const g = buildDependencyGraph({ workDir }, warnToStderr);
        const baseline = frontier(g);
        // RFC-0014 Phase 2 — when the feature flag is OFF this is a no-op
        // re-render of the baseline order; when ON the depth-aware sort
        // bubbles critical-path leaves to the top per §12 Q1.
        const ranked = sortFrontierByEffectivePriority(g, baseline);
        const compositionOn = isCompositionEnabled();
        // RFC-0041 Phase 3.2 — resolve the inputs to the recommendedWorkerKind
        // heuristic once per call. The three inputs are static across frontier
        // entries (the per-task signal is `estimatedTokens`, fetched per-row).
        const cfg = loadDispatchConfig(workDir);
        const claudePShellMaxConcurrent = cfg?.claudePShellMaxConcurrent ?? 0;
        const artifactsDir =
          (argv['artifacts-dir'] as string | undefined) ??
          process.env.ARTIFACTS_DIR ??
          join(workDir, 'artifacts');
        const quotaUtilization = readQuotaUtilization(artifactsDir);
        const computeRecKind = (taskId: string): ManifestWorkerKind => {
          const node = g.nodes.get(taskId.toLowerCase());
          const tokens = node?.filePath ? extractEstimatedTokens(node.filePath) : undefined;
          return recommendWorkerKind({
            estimatedTokens: tokens,
            quotaUtilization,
            claudePShellMaxConcurrent,
          });
        };

        // AISDLC-451 — frontier triage rubric. When `--check-dispatch-readiness`
        // is set, run the dispatch-readiness rubric once for every frontier
        // entry and surface the verdict in the output. Each check does ~1 git
        // log + ~1 gh pr list, so we run them lazily (one batch call); the
        // module is otherwise hermetic against the workDir + injected runners.
        const checkReadiness = argv['check-dispatch-readiness'] as boolean;
        const readinessVerdicts: Map<string, DispatchReadinessVerdict> = checkReadiness
          ? checkDispatchReadinessBatch(
              ranked.map((r) => r.id),
              { workDir },
            )
          : new Map();
        const getReadiness = (taskId: string): DispatchReadinessVerdict | undefined =>
          readinessVerdicts.get(taskId.toUpperCase());

        if ((argv.format as string) === 'table') {
          const rows = ranked.map((e: RankedFrontierEntry) => {
            // AISDLC-243 — annotate non-dispatchable tasks so operators can
            // see at a glance which frontier entries the orchestrator will skip.
            const nonDispatchable = isNonDispatchable(g, e.id);
            // AISDLC-451 — annotate dispatch-readiness verdicts so operators
            // can see at a glance which frontier entries the orchestrator
            // will skip (stale-shipped, closed-prior-pr, blocked, missing-id).
            const verdict = getReadiness(e.id);
            const annotations: string[] = [];
            if (nonDispatchable) annotations.push('[non-dispatchable]');
            if (verdict && verdict.readiness !== 'ready') {
              annotations.push(`[${verdict.readiness}]`);
            }
            const idCell = annotations.length > 0 ? `${e.id} ${annotations.join(' ')}` : e.id;
            return [
              idCell,
              e.title || '(no title)',
              String(e.effectivePriority),
              String(e.criticalPathLength),
              computeRecKind(e.id),
              e.dependencies.length === 0 ? '(none)' : e.dependencies.join(', '),
            ];
          });
          emitText(
            renderTable(
              ['ID', 'Title', 'EffPri', 'CPL', 'RecKind', 'Dependencies (all completed)'],
              rows,
            ),
          );
        } else {
          // Compatibility: keep the same `frontier` array shape callers
          // already parse, plus a new `ranked` field that includes the
          // composition metadata. `frontier` order matches `ranked` order
          // so consumers that still index into `frontier[0]` get the
          // dispatcher's first pick automatically.
          // AISDLC-243 — include `dispatchable` on each entry so JSON consumers
          // can filter non-dispatchable tasks without re-reading task files.
          // RFC-0041 Phase 3.2 — `recommendedWorkerKind` field added per
          // task so json consumers can read the heuristic output without
          // re-running it.
          // AISDLC-451 — when the readiness rubric ran, expose the verdict
          // per-entry as `dispatchReadiness` so the orchestrator-tick Step 5
          // fill-to-cap loop (and any json-driven dashboard) can filter out
          // stale-shipped / closed-prior-pr / missing-id entries without
          // re-walking the rubric. When the flag is off, the field is absent
          // (back-compat with consumers that only read the existing fields).
          emit({
            ok: true,
            compositionEnabled: compositionOn,
            dispatchReadinessChecked: checkReadiness,
            frontier: ranked.map((r) => {
              const v = getReadiness(r.id);
              const base = {
                id: r.id,
                title: r.title,
                dependencies: r.dependencies,
                dispatchable: !isNonDispatchable(g, r.id),
                recommendedWorkerKind: computeRecKind(r.id),
              };
              return v
                ? {
                    ...base,
                    dispatchReadiness: v.readiness,
                    dispatchReadinessReason: v.reason,
                    dispatchReadinessEvidence: v.evidence,
                  }
                : base;
            }),
            ranked: ranked.map((r) => {
              const v = getReadiness(r.id);
              return v
                ? {
                    ...r,
                    recommendedWorkerKind: computeRecKind(r.id),
                    dispatchReadiness: v.readiness,
                    dispatchReadinessReason: v.reason,
                    dispatchReadinessEvidence: v.evidence,
                  }
                : {
                    ...r,
                    recommendedWorkerKind: computeRecKind(r.id),
                  };
            }),
          });
        }
      },
    )
    .command(
      'blockers <task-id>',
      'List open tasks gating the target (transitive dependency closure).',
      (y) =>
        y
          .positional('task-id', {
            describe: 'Backlog task ID (e.g. AISDLC-117)',
            type: 'string',
            demandOption: true,
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'table'] as const,
            default: 'json' as const,
          }),
      async (argv) => {
        const g = buildDependencyGraph({ workDir: argv['work-dir'] as string }, warnToStderr);
        const target = String(argv['task-id']);
        if (!g.nodes.has(target.toLowerCase())) fail(`unknown task ${target}`);
        const list = blockers(g, target);
        if ((argv.format as string) === 'table') {
          const rows = list.map((n: DependencyNode) => [n.id, n.title || '(no title)', n.status]);
          emitText(renderTable(['ID', 'Title', 'Status'], rows));
        } else {
          emit({ ok: true, target, blockers: list.map(serialiseNode) });
        }
      },
    )
    .command(
      'impact <task-id>',
      'List open tasks that would unblock if the target closes (reverse closure).',
      (y) =>
        y.positional('task-id', { type: 'string', demandOption: true }).option('format', {
          type: 'string',
          choices: ['json', 'table'] as const,
          default: 'json' as const,
        }),
      async (argv) => {
        const g = buildDependencyGraph({ workDir: argv['work-dir'] as string }, warnToStderr);
        const target = String(argv['task-id']);
        if (!g.nodes.has(target.toLowerCase())) fail(`unknown task ${target}`);
        const list = impact(g, target);
        if ((argv.format as string) === 'table') {
          const rows = list.map((n) => [n.id, n.title || '(no title)', n.status]);
          emitText(renderTable(['ID', 'Title', 'Status'], rows));
        } else {
          emit({ ok: true, target, impact: list.map(serialiseNode) });
        }
      },
    )
    .command(
      'validate',
      'Detect cycles + dangling references in the dependency graph. Exit 0 if clean, 1 otherwise.',
      (y) => y,
      async (argv) => {
        const g = buildDependencyGraph({ workDir: argv['work-dir'] as string }, warnToStderr);
        const r = validate(g);
        emit({ ok: r.ok, cycles: r.cycles, dangling: r.dangling });
        if (!r.ok) process.exit(1);
      },
    )
    .command(
      'graph',
      'Emit the dependency graph in mermaid (default) or DOT format.',
      (y) =>
        y.option('format', {
          type: 'string',
          choices: ['mermaid', 'dot'] as const,
          default: 'mermaid' as const,
        }),
      async (argv) => {
        const g = buildDependencyGraph({ workDir: argv['work-dir'] as string }, warnToStderr);
        const out = renderGraph(g, argv.format as 'mermaid' | 'dot');
        process.stdout.write(out);
      },
    )
    .command(
      'preflight <task-id>',
      "Refuse to start a task whose dependencies aren't all Done. Exit 0 if ok, 1 otherwise.",
      (y) =>
        y.positional('task-id', {
          describe: 'Backlog task ID',
          type: 'string',
          demandOption: true,
        }),
      async (argv) => {
        const g = buildDependencyGraph({ workDir: argv['work-dir'] as string }, warnToStderr);
        const workDir = argv['work-dir'] as string;
        const r = preflight(g, String(argv['task-id']), {
          completedOnMain: () => satisfiedBlockers(workDir, String(argv['task-id'])),
        });
        emit({
          ok: r.ok,
          reason: r.reason,
          blockers: r.blockers.map(serialiseNode),
          dangling: r.dangling,
        });
        if (!r.ok) process.exit(1);
      },
    )
    .command(
      'snapshot',
      'RFC-0014 — write a JSONL snapshot of the dependency graph to $ARTIFACTS_DIR/_deps/. Active by default (AISDLC-410); no-op when AI_SDLC_DEPS_COMPOSITION=off.',
      (y) =>
        y
          .option('tag', {
            type: 'string',
            describe: 'Event tag (rolling | dispatch | calibration | lifecycle-transition)',
            choices: SNAPSHOT_TAGS as unknown as readonly string[],
            default: 'rolling',
          })
          .option('artifacts-dir', {
            type: 'string',
            describe: 'Override $ARTIFACTS_DIR for this invocation',
          }),
      async (argv) => {
        const tag = argv.tag as SnapshotTag;
        const workDir = argv['work-dir'] as string;
        const artifactsDir = argv['artifacts-dir'] as string | undefined;
        if (!isCompositionEnabled()) {
          // Operator explicitly opted out of RFC-0014 (default-ON since
          // AISDLC-410). Surface a clear no-op message naming the opt-out env.
          emit({
            ok: true,
            written: false,
            reason:
              'AI_SDLC_DEPS_COMPOSITION=off — snapshot skipped (unset the env var to re-enable)',
            tag,
          });
          return;
        }
        const r = writeSnapshot(tag, { workDir, artifactsDir, onWarn: warnToStderr });
        emit({
          ok: true,
          written: r.written,
          path: r.path,
          tag: r.tag,
          recordCount: r.recordCount,
          bytes: r.bytes,
        });
      },
    )
    .command(
      'gc',
      'RFC-0014 Phase 1 — trim rolling-tagged snapshots older than --max-age-days (default 30). Event-tagged snapshots are preserved.',
      (y) =>
        y
          .option('max-age-days', {
            type: 'number',
            default: 30,
            describe: 'Age cutoff in days for rolling-tagged snapshots',
          })
          .option('artifacts-dir', {
            type: 'string',
            describe: 'Override $ARTIFACTS_DIR for this invocation',
          }),
      async (argv) => {
        const maxAgeDays = argv['max-age-days'] as number;
        const workDir = argv['work-dir'] as string;
        const artifactsDir = argv['artifacts-dir'] as string | undefined;
        const r = gcRollingSnapshots({
          workDir,
          artifactsDir,
          maxAgeDays,
          onWarn: warnToStderr,
        });
        emit({
          ok: true,
          trimmedCount: r.trimmed.length,
          keptCount: r.kept.length,
          bytesFreed: r.bytesFreed,
          trimmed: r.trimmed,
        });
      },
    )
    .command(
      'inspect',
      'RFC-0014 Phase 1 — list snapshots by tag, sorted by embedded ISO timestamp.',
      (y) =>
        y
          .option('tag', {
            type: 'string',
            describe: 'Filter by tag (omit for all)',
            choices: SNAPSHOT_TAGS as unknown as readonly string[],
          })
          .option('artifacts-dir', {
            type: 'string',
            describe: 'Override $ARTIFACTS_DIR for this invocation',
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'table'] as const,
            default: 'json' as const,
          }),
      async (argv) => {
        const tag = argv.tag as SnapshotTag | undefined;
        const workDir = argv['work-dir'] as string;
        const artifactsDir = argv['artifacts-dir'] as string | undefined;
        const list = inspectSnapshots({ workDir, artifactsDir, tag });
        if ((argv.format as string) === 'table') {
          const rows = list.map((e) => [
            e.isoTimestamp,
            e.tag,
            String(e.recordCount),
            String(e.size),
          ]);
          emitText(renderTable(['Timestamp', 'Tag', 'Records', 'Bytes'], rows));
        } else {
          emit({ ok: true, snapshots: list });
        }
      },
    )
    .command(
      'log-override',
      "RFC-0014 Phase 5 — log a dispatch override (operator picked a task other than the dispatcher's top-of-frontier). Writes to $ARTIFACTS_DIR/_deps/overrides.jsonl. Consumed by `cli-deps-corpus aggregate`.",
      (y) =>
        y
          .option('picked', {
            type: 'string',
            demandOption: true,
            describe: 'Backlog task ID the operator actually dispatched.',
          })
          .option('reason', {
            type: 'string',
            describe: 'Optional free-text rationale for the override (operator note).',
          })
          .option('snapshot-path', {
            type: 'string',
            describe:
              'Path of the snapshot artifact the operator was looking at. Defaults to "" (the aggregator still counts the override but cannot join to a specific snapshot).',
          })
          .option('artifacts-dir', {
            type: 'string',
            describe: 'Override $ARTIFACTS_DIR for this invocation',
          }),
      async (argv) => {
        const picked = String(argv.picked);
        const workDir = argv['work-dir'] as string;
        const artifactsDir = argv['artifacts-dir'] as string | undefined;
        const reason = argv.reason as string | undefined;
        const snapshotPath = (argv['snapshot-path'] as string | undefined) ?? '';

        const g = buildDependencyGraph({ workDir }, warnToStderr);
        // Use the EFFECTIVE-PRIORITY (composition) sort for the dispatcher
        // top-pick — this is the surface the operator is overriding when
        // they pick something else. Forced ON regardless of the env flag
        // because the override IS the soak signal we're collecting; we
        // need to record what composition would have picked even when
        // the env flag isn't set yet.
        const ranked = sortFrontierByEffectivePriority(g, frontier(g), {
          forceComposition: true,
        });

        const dispatcherTopId = ranked[0]?.id ?? '';
        const ranking = ranked.slice(0, 10).map((r, i) => ({ id: r.id, position: i + 1 }));

        // Refuse to log a no-op override (operator picked the same thing
        // the dispatcher would have). Surface a clear error so the
        // operator doesn't accidentally pollute the corpus with non-
        // overrides.
        if (dispatcherTopId !== '' && dispatcherTopId === picked) {
          fail(
            `picked=${picked} is already the dispatcher's top pick — nothing to override. Use \`cli-deps frontier\` to inspect the ranking.`,
          );
        }

        // Refuse to log an override for a task that isn't even on the
        // ranked frontier (operator typo, or task isn't ready yet).
        if (!ranking.some((r) => r.id === picked)) {
          fail(
            `picked=${picked} is not on the current ranked frontier — refusing to log. Use \`cli-deps frontier\` to inspect the ranking.`,
          );
        }

        const entry = appendOverrideEntry(
          {
            snapshotPath,
            dispatcherTopId,
            operatorPickedId: picked,
            ranking,
            ...(reason ? { reason } : {}),
            mode: 'composition',
          },
          { artifactsDir },
        );
        emit({ ok: true, entry });
      },
    )
    .command(
      'list-overrides',
      'RFC-0014 Phase 5 — list logged dispatch overrides from $ARTIFACTS_DIR/_deps/overrides.jsonl. Useful for quick eyeballing without spawning the aggregator.',
      (y) =>
        y
          .option('artifacts-dir', {
            type: 'string',
            describe: 'Override $ARTIFACTS_DIR for this invocation',
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'table'] as const,
            default: 'json' as const,
          }),
      async (argv) => {
        const artifactsDir = argv['artifacts-dir'] as string | undefined;
        const result = loadOverrides({ artifactsDir });
        if ((argv.format as string) === 'table') {
          const rows = result.entries.map((e) => [
            e.ts,
            e.dispatcherTopId || '(none)',
            e.operatorPickedId,
            e.reason ?? '',
          ]);
          emitText(renderTable(['Timestamp', 'Dispatcher top', 'Operator picked', 'Reason'], rows));
        } else {
          emit({
            ok: true,
            entries: result.entries,
            skipped: result.skipped,
            count: result.entries.length,
          });
        }
      },
    )
    .command(
      'print-canonical-branch <task-id>',
      'AISDLC-356 — print the canonical branch slug the orchestrator would compute for a given task ID. Operators creating manual worktrees should use this to ensure the branch name matches what resume-from-draft will look up.',
      (y) =>
        y
          .positional('task-id', {
            describe: 'Backlog task ID (e.g. AISDLC-356)',
            type: 'string',
            demandOption: true,
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
            describe:
              'Output format: "text" prints just the branch name; "json" emits { branch, worktreePath, slug, taskIdLower }',
          }),
      async (argv) => {
        const taskId = argv['task-id'] as string;
        const workDir = argv['work-dir'] as string;

        // Locate the task file in backlog/tasks/ or backlog/completed/.
        const taskIdLower = taskId.toLowerCase();

        let taskFile: string | undefined;
        for (const dir of ['backlog/tasks', 'backlog/completed']) {
          const candidate = join(workDir, dir);
          if (!existsSync(candidate)) continue;
          const found = readdirSync(candidate)
            .filter((f: string) => f.toLowerCase().startsWith(taskIdLower) && f.endsWith('.md'))
            .map((f: string) => join(candidate, f));
          if (found.length > 0) {
            taskFile = found[0];
            break;
          }
        }

        if (!taskFile || !existsSync(taskFile)) {
          fail(`Task file for ${taskId} not found under ${workDir}/backlog/{tasks,completed}/`);
        }

        let task: Awaited<ReturnType<typeof parseTaskFile>>;
        try {
          task = parseTaskFile(taskFile!);
        } catch (err) {
          fail(`Failed to parse task file ${taskFile}: ${(err as Error).message}`);
        }

        const result = await computeBranchName({
          taskId,
          task: task!,
          workDir,
        });

        if ((argv.format as string) === 'json') {
          emit({
            ok: true,
            branch: result.branch,
            worktreePath: result.worktreePath,
            slug: result.slug,
            taskIdLower: result.taskIdLower,
          });
        } else {
          emitText(result.branch);
        }
      },
    )
    .demandCommand(1, 'A subcommand is required. Run with --help for the list.')
    .strict()
    .help()
    .alias('h', 'help')
    .version(false);
}

function serialiseNode(n: DependencyNode): {
  id: string;
  title: string;
  status: string;
  dependencies: string[];
} {
  return { id: n.id, title: n.title, status: n.status, dependencies: n.dependencies };
}

/**
 * Run the cli-deps CLI. Used by the cli-deps bin shim and integration tests.
 */
export async function runDepsCli(): Promise<void> {
  await buildDepsCli().parseAsync();
}
