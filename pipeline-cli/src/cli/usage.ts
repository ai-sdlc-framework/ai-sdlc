/**
 * `cli-usage` - usage ledger and model price tooling (RFC-0050).
 *
 * Subcommands:
 *   ingest [--backfill] [--json]                read Claude Code transcripts and Codex sessions into the ledger
 *   report [--group-by ...] [--format ...]      usage by model, role, task, repo, pool, day, window
 *   window | task <id>                          fixed views: allotment windows, one task
 *   by-task | by-role | by-day [--since 7d]     spend with work and polling in separate columns
 *   scorecard [--role ...] [--write-evidence d] quality and cost per role, model, task class
 *   route propose [--dry-run] [--json]          file one Decision for qualifying cheaper-model changes
 *   replay-corpus build [--base-ref r]          label reviewed commits for reviewer replay
 *   replay --role r --model m --max-items n --max-units n --confirm-spend [--dry-run] [--off-peak]
 *                                               replay past reviews against a candidate model
 *   snapshot --window <n> --used-pct <p>        record a calibration point
 *   allotment [--window <n>]                    implied allotment series and change detection
 *   audit [--days N] [--digest] [--json]        spend by project, loop, role, model; idle and no-clear flags
 *   prices refresh [--source <name>] [--json]   fetch public price sources
 *   prices list [--json]                        prices in force, source, age, held rows
 *   prices confirm <model>                      promote a held row to active
 *   prices set <model> --input ... --output ... manual price row
 *
 * `ingest` reads Claude Code transcripts and appends one record per model call
 * to the ledger. It prints counts only, never any transcript content.
 *
 * Each command family lives in its own `register*Commands` function; add
 * further top-level subcommands in `buildUsageCli`.
 *
 * @module cli/usage
 */

import {
  DEFAULT_CHANGE_FACTOR,
  DEFAULT_STALE_AFTER_DAYS,
  DEFAULT_TOLERANCE,
  confirmHeldPrice,
  defaultPriceSources,
  listPrices,
  refreshPrices,
  reportCapabilityOutcome,
  resolveUsageDir,
  setManualPrice,
  type FetchFn,
  type PriceListEntry,
  type PriceSource,
  type RefreshResult,
} from '@ai-sdlc/reference';
import yargs, { type Argv } from 'yargs';
import { hideBin } from 'yargs/helpers';
import { now as clockNow } from '../clock.js';
import { writeEvent, type OrchestratorEvent } from '../orchestrator/events.js';
import { emitPriceChanges } from '../orchestrator/price-refresh.js';
import { registerReplayCommands, type ReplayDeps } from '../usage/replay-commands.js';
import { registerRouteApplyCommand, type CommandRunner } from '../usage/route-apply.js';
import { registerRouteCommands, type RouteDeps } from '../usage/route-commands.js';
import { registerScorecardCommands, type ScorecardDeps } from '../usage/scorecard-commands.js';
import { registerUsageViewCommands, type UsageViewDeps } from '../usage/commands.js';
import {
  emptyCodexIngestResult,
  ingestCodexSessions,
  type CodexIngestResult,
} from '../usage/codex-ingester.js';
import {
  DEFAULT_CONTEXT_THRESHOLD,
  renderAudit,
  renderDigest,
  runAudit,
  type AuditDeps,
} from '../usage/audit.js';
import { homedir } from 'node:os';
import path from 'node:path';
import { loadRosterSessionRoles } from '../usage/roster-roles.js';
import {
  DEFAULT_MAX_SECONDS,
  ingestClaudeTranscripts,
  resolveMaxSeconds,
  type IngestResult,
} from '../usage/ingest-claude.js';

/** Collaborators, injectable so tests never touch the network, home dir or clock. */
export interface UsageCliDeps
  extends
    UsageViewDeps,
    Pick<ScorecardDeps, 'repoRoot' | 'artifactsDir' | 'assignmentLogPath'>,
    Pick<RouteDeps, 'loadTable' | 'decisionsWorkDir' | 'env' | 'readBaseTable' | 'afterPrecheck'>,
    Pick<ReplayDeps, 'git' | 'runner' | 'createSpawner' | 'tmpRoot' | 'handleSignals'> {
  fetch?: FetchFn;
  /** Replaces the git/gh runner used by `route apply` (tests). */
  routeExec?: CommandRunner;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  onCapability?: (outcome: 'live' | 'degraded', reason?: string) => void;
  /** Reports the `usage.ingest` capability (tests). */
  onIngestCapability?: (outcome: 'live' | 'degraded', reason?: string) => void;
  /** Replaces the transcript ingester (tests). */
  ingest?: typeof ingestClaudeTranscripts;
  /** Replaces the Codex session ingester (tests). */
  ingestCodex?: typeof ingestCodexSessions;
  /** Replaces the default sources (tests). */
  sources?: readonly PriceSource[];
  /** Replaces transcript discovery and reading for `audit` (tests). */
  audit?: AuditDeps;
  /** Exit code sink; defaults to `process.exitCode`. */
  setExitCode?: (code: number) => void;
}

function formatPrice(n: number): string {
  return Number(n.toPrecision(6)).toString();
}

export function formatPriceList(entries: readonly PriceListEntry[]): string {
  if (entries.length === 0) return 'No prices on record.\n';
  const lines: string[] = [];
  for (const e of entries) {
    if (e.active) {
      const a = e.active;
      const flags = [e.stale ? 'STALE' : undefined, a.status === 'manual' ? 'manual' : undefined]
        .filter(Boolean)
        .join(' ');
      lines.push(
        `${e.model}  in=${formatPrice(a.inputPer1M)} out=${formatPrice(a.outputPer1M)} ` +
          `read=${formatPrice(a.cacheReadPer1M)} w5m=${formatPrice(a.cacheWrite5mPer1M)} ` +
          `w1h=${formatPrice(a.cacheWrite1hPer1M)}  source=${a.source}  age=${e.ageDays}d` +
          (flags ? `  [${flags}]` : ''),
      );
    } else {
      lines.push(`${e.model}  (no active price)`);
    }
    if (e.held) {
      const h = e.held;
      lines.push(
        `  HELD ${e.model}  in=${formatPrice(h.inputPer1M)} out=${formatPrice(h.outputPer1M)} ` +
          `read=${formatPrice(h.cacheReadPer1M)} w5m=${formatPrice(h.cacheWrite5mPer1M)} ` +
          `w1h=${formatPrice(h.cacheWrite1hPer1M)}  source=${h.source}  ` +
          `(run: cli-usage prices confirm ${e.model})`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

export function formatRefreshSummary(r: RefreshResult): string {
  const lines = r.sources.map(
    (s) => `source ${s.name}: ${s.ok ? `${s.rows} models` : `FAILED (${s.error ?? 'error'})`}`,
  );
  lines.push(
    `appended=${r.appended} held=${r.held.length} unchanged=${r.unchanged} ` +
      `incomplete=${r.incomplete.length} rejected=${r.rejected.length}`,
  );
  for (const h of r.held) {
    lines.push(`held ${h.model}: ${h.reason}${h.comparison ? ` (vs ${h.comparison})` : ''}`);
  }
  if (!r.anySourceSucceeded)
    lines.push('Every source failed; the last known prices stay in force.');
  return `${lines.join('\n')}\n`;
}

export function formatCodexIngestSummary(r: CodexIngestResult): string {
  const lines = [
    `Codex sessions scanned: ${r.filesScanned}`,
    `Calls written: ${r.written}`,
    `Repeats skipped: ${r.skipped}`,
    `Invalid records: ${r.invalid}`,
    `Limit observations: ${r.limitEvents}`,
    `Errors: ${r.errors}`,
  ];
  if (r.oversized > 0) lines.push(`Oversized files or lines skipped: ${r.oversized}`);
  if (r.deferred > 0) lines.push(`Total-only sessions held until finished: ${r.deferred}`);
  if (r.timedOut) lines.push('Codex ingest timed out; the next run continues.');
  return `${lines.join('\n')}\n`;
}

export function renderIngestResult(result: IngestResult): string {
  if (result.disabled === 'remote-sandbox') {
    return 'Usage ingestion is not available in a remote sandbox; nothing was read.\n';
  }
  if (result.disabled === 'switched-off') {
    return 'Usage ingestion is switched off (AI_SDLC_USAGE_INGEST); nothing was read.\n';
  }
  const lines = [
    `Files scanned:   ${result.filesScanned}`,
    `Calls written:   ${result.callsWritten}`,
    `Repeats skipped: ${result.repeatsSkipped}`,
    `Errors:          ${result.errors}`,
    `Limit events:    ${result.limitEvents}`,
  ];
  if (result.replayTranscriptsSkipped > 0) {
    lines.push(`Replay transcripts skipped: ${result.replayTranscriptsSkipped}`);
  }
  if (result.otherScopeSkipped > 0) {
    lines.push(`Other-scope skipped: ${result.otherScopeSkipped}`);
  }
  if (result.timedOut) lines.push('Stopped at the time limit; the next run continues.');
  return `${lines.join('\n')}\n`;
}

const PRICE_FLAGS = [
  ['input', 'Input price, USD per million tokens'],
  ['output', 'Output price, USD per million tokens'],
  ['cache-read', 'Cache read price, USD per million tokens'],
  ['cache-write-5m', '5-minute cache write price, USD per million tokens'],
  ['cache-write-1h', '1-hour cache write price, USD per million tokens'],
] as const;

function registerPricesCommands(
  y: Argv,
  deps: UsageCliDeps,
  io: { out: (t: string) => void; err: (t: string) => void; exit: (c: number) => void },
): Argv {
  const emit =
    deps.emit ??
    ((event: Omit<OrchestratorEvent, 'ts'>): void => {
      writeEvent({ ...event, ts: (deps.now?.() ?? new Date()).toISOString() } as OrchestratorEvent);
    });
  const store = { dir: deps.usageDir };

  return y
    .command(
      'refresh',
      'Fetch public price sources and append changed prices to the history',
      (c) =>
        c
          .option('source', { type: 'string', description: 'Only this source (by name)' })
          .option('json', { type: 'boolean', default: false })
          .option('tolerance', {
            type: 'number',
            default: DEFAULT_TOLERANCE,
            description: 'Relative disagreement between sources that holds a row',
          })
          .option('change-factor', {
            type: 'number',
            default: DEFAULT_CHANGE_FACTOR,
            description: 'Multiplicative move against the last row that holds a row',
          }),
      async (argv) => {
        const all = deps.sources ?? defaultPriceSources({ fetch: deps.fetch, now: deps.now });
        const sources = argv.source ? all.filter((s) => s.name === argv.source) : all;
        if (sources.length === 0) {
          io.err(
            `Unknown price source "${argv.source}". Known: ${all.map((s) => s.name).join(', ')}\n`,
          );
          io.exit(1);
          return;
        }
        const result = await refreshPrices({
          ...store,
          sources,
          now: deps.now,
          tolerance: argv.tolerance,
          changeFactor: argv['change-factor'],
          onCapability:
            deps.onCapability ??
            ((outcome, reason): void =>
              reportCapabilityOutcome('pricing.feed', outcome, { reason })),
        });
        emitPriceChanges(result.changes, emit);
        io.out(argv.json ? `${JSON.stringify(result, null, 2)}\n` : formatRefreshSummary(result));
      },
    )
    .command(
      'list',
      'Show the price in force per model, its source and age, and any held row',
      (c) =>
        c.option('json', { type: 'boolean', default: false }).option('stale-days', {
          type: 'number',
          default: DEFAULT_STALE_AFTER_DAYS,
          description: 'Days without a successful refresh before prices are stale',
        }),
      (argv) => {
        const entries = listPrices({ ...store, now: deps.now, staleAfterDays: argv['stale-days'] });
        io.out(argv.json ? `${JSON.stringify(entries, null, 2)}\n` : formatPriceList(entries));
      },
    )
    .command(
      'confirm <model>',
      'Promote a held price row to active',
      (c) => c.positional('model', { type: 'string', demandOption: true }),
      (argv) => {
        const done = confirmHeldPrice(String(argv.model), { ...store, now: deps.now });
        if (!done) {
          io.err(`No held price row for ${argv.model}.\n`);
          io.exit(1);
          return;
        }
        emitPriceChanges(done.changes, emit);
        io.out(`Confirmed held price for ${argv.model}.\n`);
      },
    )
    .command(
      'set <model>',
      'Write a manual price row, which wins over fetched rows',
      (c) => {
        let b = c.positional('model', { type: 'string', demandOption: true });
        for (const [flag, description] of PRICE_FLAGS) {
          b = b.option(flag, { type: 'number', demandOption: true, description });
        }
        return b.option('effective-from', {
          type: 'string',
          description: 'Date the price applies from (default today)',
        });
      },
      (argv) => {
        try {
          const row = setManualPrice(
            String(argv.model),
            {
              input: argv.input as number,
              output: argv.output as number,
              cacheRead: argv['cache-read'] as number,
              cacheWrite5m: argv['cache-write-5m'] as number,
              cacheWrite1h: argv['cache-write-1h'] as number,
            },
            { ...store, now: deps.now, effectiveFrom: argv['effective-from'] },
          );
          io.out(`Manual price written for ${row.model} effective ${row.effectiveFrom}.\n`);
        } catch (err) {
          io.err(`${err instanceof Error ? err.message : String(err)}\n`);
          io.exit(1);
        }
      },
    )
    .demandCommand(1, 'Specify a prices subcommand: refresh, list, confirm or set');
}

/** Build the `cli-usage` parser. Exported so tests drive it without `process.argv`. */
export function buildUsageCli(
  args: string[] = hideBin(process.argv),
  deps: UsageCliDeps = {},
): Argv {
  const io = {
    out: deps.stdout ?? ((t: string): void => void process.stdout.write(t)),
    err: deps.stderr ?? ((t: string): void => void process.stderr.write(t)),
    exit:
      deps.setExitCode ??
      ((code: number): void => {
        process.exitCode = code;
      }),
  };
  const cli = yargs(args)
    .scriptName('cli-usage')
    .usage('Usage: $0 <command> [options]')
    .command(
      'ingest',
      'Read Claude Code transcripts and append their model calls to the usage ledger.',
      (y) =>
        y
          .option('backfill', {
            describe: 'Ignore stored cursors and read every transcript from the start.',
            type: 'boolean',
            default: false,
          })
          .option('projects-dir', {
            describe: "Transcript projects directory. Defaults to the harness's standard location.",
            type: 'string',
          })
          .option('sessions-dir', {
            describe:
              'Codex sessions directory. Defaults to $CODEX_HOME/sessions, then ~/.codex/sessions.',
            type: 'string',
          })
          .option('max-seconds', {
            describe: 'Stop starting new work after this many seconds.',
            type: 'number',
            default: DEFAULT_MAX_SECONDS,
          })
          .option('json', {
            describe: 'Print the result as JSON.',
            type: 'boolean',
            default: false,
          }),
      async (args) => {
        const report =
          deps.onIngestCapability ??
          ((outcome: 'live' | 'degraded', reason?: string): void =>
            reportCapabilityOutcome('usage.ingest', outcome, {
              reason,
              // The ingester often runs detached with no repository cwd, so state
              // goes to $ARTIFACTS_DIR when set, else to the usage directory.
              artifactsDir: process.env.ARTIFACTS_DIR || resolveUsageDir({ dir: deps.usageDir }),
              now: deps.now,
            }));
        // One deadline for both phases.
        const clock = (): number => (deps.now ?? clockNow)().getTime();
        const deadline = clock() + resolveMaxSeconds(args['max-seconds']) * 1000;
        let result: IngestResult;
        try {
          result = await (deps.ingest ?? ingestClaudeTranscripts)({
            backfill: args.backfill,
            ...(typeof args['projects-dir'] === 'string'
              ? { projectsDir: args['projects-dir'] }
              : {}),
            maxSeconds: args['max-seconds'],
            sessionRoles: loadRosterSessionRoles(
              path.resolve('.ai-sdlc', 'dispatch'),
              path.join(
                process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude'),
                'sessions',
              ),
            ),
          });
        } catch (err) {
          report('degraded', 'ingest failed');
          throw err;
        }
        // A switched-off or sandboxed ingest never ran; it says nothing about health,
        // and the Codex ingester follows the same switches.
        let codex: CodexIngestResult | undefined;
        if (!result.disabled) {
          let codexFailed = false;
          const secondsLeft = (deadline - clock()) / 1000;
          if (result.timedOut || secondsLeft <= 0) {
            codex = { ...emptyCodexIngestResult(), timedOut: true };
          } else {
            try {
              codex = await (deps.ingestCodex ?? ingestCodexSessions)({
                backfill: args.backfill,
                maxSeconds: secondsLeft,
                now: clock,
                ...(typeof args['sessions-dir'] === 'string'
                  ? { sessionsDir: args['sessions-dir'] }
                  : {}),
                ...(deps.usageDir ? { dir: deps.usageDir } : {}),
              });
            } catch {
              // Codex ingestion must never fail the Claude Code ingest that already ran.
              codexFailed = true;
            }
          }
          const errors = result.errors + (codex?.errors ?? 0);
          if (codexFailed) report('degraded', 'codex ingest failed');
          else if (errors > 0) report('degraded', `${errors} transcript errors`);
          else report('live');
        }
        io.out(
          args.json
            ? `${JSON.stringify(codex ? { ...result, codex } : result)}\n`
            : renderIngestResult(result) + (codex ? formatCodexIngestSummary(codex) : ''),
        );
      },
    )
    .command(
      'audit',
      'Audit Claude Code transcripts: spend by project, loop, role and model, idle noop-wakeup turns, large no-clear sessions.',
      (y) =>
        y
          .option('days', { type: 'number', default: 7, description: 'Look back this many days.' })
          .option('context-threshold', {
            type: 'number',
            default: DEFAULT_CONTEXT_THRESHOLD,
            description: 'Flag sessions whose peak context exceeds this many tokens with no clear.',
          })
          .option('projects-dir', { type: 'string', description: 'Transcript projects directory.' })
          .option('digest', {
            type: 'boolean',
            default: false,
            description: 'Print the short paste-ready weekly digest.',
          })
          .option('json', { type: 'boolean', default: false }),
      (args) => {
        const report = runAudit(args.days, args['context-threshold'], {
          now: deps.now,
          ...deps.audit,
          ...(typeof args['projects-dir'] === 'string'
            ? { projectsDir: args['projects-dir'] }
            : {}),
        });
        io.out(
          args.json
            ? `${JSON.stringify(report, null, 2)}\n`
            : args.digest
              ? renderDigest(report)
              : renderAudit(report),
        );
      },
    )
    .command('prices', 'Model price feed and price history', (y) =>
      registerPricesCommands(y, deps, io),
    );
  const viewDeps: UsageViewDeps = {
    ...deps,
    emit:
      deps.emit ??
      ((event: Omit<OrchestratorEvent, 'ts'>): void => {
        writeEvent({
          ...event,
          ts: (deps.now?.() ?? new Date()).toISOString(),
        } as OrchestratorEvent);
      }),
  };
  registerScorecardCommands(
    cli,
    {
      ...viewDeps,
      repoRoot: deps.repoRoot,
      artifactsDir: deps.artifactsDir,
      assignmentLogPath: deps.assignmentLogPath,
    },
    io,
  );
  registerRouteCommands(
    cli,
    {
      ...viewDeps,
      repoRoot: deps.repoRoot,
      artifactsDir: deps.artifactsDir,
      assignmentLogPath: deps.assignmentLogPath,
      loadTable: deps.loadTable,
      decisionsWorkDir: deps.decisionsWorkDir,
      env: deps.env,
      readBaseTable: deps.readBaseTable,
      afterPrecheck: deps.afterPrecheck,
    },
    io,
    (r) =>
      registerRouteApplyCommand(
        r,
        {
          ...viewDeps,
          repoRoot: deps.repoRoot,
          artifactsDir: deps.artifactsDir,
          assignmentLogPath: deps.assignmentLogPath,
          loadTable: deps.loadTable,
          decisionsWorkDir: deps.decisionsWorkDir,
          env: deps.env,
          readBaseTable: deps.readBaseTable,
          exec: deps.routeExec,
        },
        io,
      ),
  );
  registerReplayCommands(
    cli,
    {
      ...viewDeps,
      repoRoot: deps.repoRoot,
      artifactsDir: deps.artifactsDir,
      git: deps.git,
      runner: deps.runner,
      createSpawner: deps.createSpawner,
      tmpRoot: deps.tmpRoot,
      handleSignals: deps.handleSignals,
    },
    io,
  );
  return registerUsageViewCommands(cli, viewDeps, io)
    .demandCommand(1, 'Specify a command, for example: ingest, report or prices')
    .strict()
    .help();
}

export async function runUsageCli(deps: UsageCliDeps = {}): Promise<void> {
  await buildUsageCli(hideBin(process.argv), deps).parseAsync();
}
