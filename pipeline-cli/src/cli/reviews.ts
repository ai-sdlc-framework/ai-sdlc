/**
 * `cli-reviews` — reviewer marginal-value analysis CLI (AISDLC-616).
 *
 * Reads the append-only reviews ledger (`.ai-sdlc/reviews/*.jsonl`, written
 * by `cli-attestation emit-leaf`) and reports, per reviewer role, the
 * metrics that answer the motivating question: **does running 3 reviewers
 * catch materially more blocking defects than 1 would?**
 *
 * Subcommands:
 *   analyze [--repo-root ...] [--json]  — compute + print the analysis
 *   compare [--bar] [--since <date>]    — staged (shadow) vs gating reviewers, per case
 *   check-config [--ref <ref>]          — validate `.ai-sdlc/reviewers.yaml` (RFC-0038)
 *
 * `--repo-root` may be repeated to aggregate a ledger corpus across multiple
 * checkouts (e.g. this repo + a sibling dogfood repo) — see
 * `docs/operations/attestation-runbook.md` (or the relevant runbook section)
 * for the multi-repo workflow.
 *
 * @module cli/reviews
 */

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import yargs, { type Argv } from 'yargs';
import { hideBin } from 'yargs/helpers';
import { loadAllReviewLedgers, type ReviewLedgerRecord } from '../attestation/reviews-ledger.js';
import {
  corpusToJsonl,
  gitDiffInputResolver,
  isSafeRef,
  ledgerToReviewerSetCorpus,
} from '../judgment/reviewer-set-corpus.js';
import {
  formatRoundReport,
  loadAllRoundRecords,
  summarizeRounds,
} from '../incremental-review/review-rounds.js';
import { analyzeReviewLedger, formatReviewAnalysis } from '../attestation/reviews-analysis.js';
import {
  compareStagedToGating,
  formatComparison,
  parseSince,
} from '../attestation/reviews-compare.js';
import { writeEvent, type OrchestratorEvent } from '../orchestrator/events.js';
import { loadReviewerRegistry, REVIEWERS_CONFIG_PATH } from '../steps/reviewer-registry.js';

function emitText(text: string): void {
  process.stdout.write(text.endsWith('\n') ? text : text + '\n');
}

function emitJson(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

/**
 * Load and concatenate ledger records from every `--repo-root` given
 * (defaulting to `process.cwd()` when none are passed).
 */
export function loadCorpus(repoRoots: string[]): ReviewLedgerRecord[] {
  const roots = repoRoots.length > 0 ? repoRoots : [process.cwd()];
  const records: ReviewLedgerRecord[] = [];
  for (const root of roots) {
    records.push(...loadAllReviewLedgers(resolve(root)));
  }
  return records;
}

/**
 * `check-config`: print every fault in the added-reviewer file and set exit code 1.
 * Without `repoRoot` the repository holding the current directory is checked.
 */
function checkReviewersConfig(opts: { repoRoot?: string; ref?: string }): void {
  let workDir: string;
  try {
    workDir = resolve(
      opts.repoRoot ??
        execFileSync('git', ['rev-parse', '--show-toplevel'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        }).trim(),
    );
  } catch {
    process.stderr.write('not inside a git repository; pass --repo-root\n');
    process.exitCode = 1;
    return;
  }
  const result = loadReviewerRegistry({
    workDir,
    ...(opts.ref !== undefined ? { ref: opts.ref } : {}),
  });
  if (result.ok) {
    emitText(`${REVIEWERS_CONFIG_PATH}: ok, ${result.reviewers.length} added reviewer(s)`);
    for (const r of result.reviewers) {
      emitText(`  ${r.id} (${r.gating ? 'gating' : 'advisory'}): ${r.agentDefinition}`);
    }
  } else {
    for (const error of result.errors) process.stderr.write(`error: ${error}\n`);
    process.exitCode = 1;
  }
  emitText('Note: review runs do not use this file yet.');
}

/** Records one orchestrator event; a no-op unless the orchestrator events stream is enabled. */
export type ReviewsEventEmitter = (event: {
  type: OrchestratorEvent['type'];
  taskId?: string;
  [k: string]: unknown;
}) => void;

const defaultEmitter: ReviewsEventEmitter = (event) => writeEvent({ ...event, ts: '' });

export function buildReviewsCli(
  argv: string[],
  deps: { emit?: ReviewsEventEmitter } = {},
): ReturnType<typeof yargs> {
  const emit = deps.emit ?? defaultEmitter;
  return yargs(argv)
    .scriptName('cli-reviews')
    .usage('Usage: $0 <command> [options]')
    .strict()
    .command(
      'analyze',
      'Analyze the append-only reviews ledger and report per-role block rate, ' +
        'sole-blocker rate, cross-reviewer finding overlap, and McNemar-style ' +
        'discordant-pair counts (AISDLC-616).',
      (y: Argv) =>
        y
          .option('repo-root', {
            type: 'array',
            string: true,
            default: [] as string[],
            describe:
              'Absolute path to a repo root containing .ai-sdlc/reviews/. Repeatable to ' +
              'aggregate a corpus across multiple checkouts. Defaults to process.cwd().',
          })
          .option('json', {
            type: 'boolean',
            default: false,
            describe: 'Emit JSON instead of a human-readable table.',
          }),
      (args) => {
        const repoRoots = (args['repo-root'] as string[] | undefined) ?? [];
        const records = loadCorpus(repoRoots);
        const result = analyzeReviewLedger(records);

        if (args['json']) {
          emitJson(result);
        } else {
          emitText(formatReviewAnalysis(result));
        }
      },
    )
    .command(
      'compare',
      'RFC-0052: compare the staged review set (shadow, gating: false) with the gating reviewers ' +
        'per case: staged-only, standalone-only and agreed findings, a separate security ' +
        'section, and flagged cases (a blocking finding only one side raised) listed first. ' +
        'Each flagged case emits ReviewComparisonFlagged. --bar reports the relax-bar status.',
      (y: Argv) =>
        y
          .option('repo-root', {
            type: 'array',
            string: true,
            default: [] as string[],
            describe: 'Repo root holding .ai-sdlc/reviews/. Repeatable. Defaults to cwd.',
          })
          .option('bar', {
            type: 'boolean',
            default: false,
            describe: 'Report compared PRs and act-band precision against 50 PRs and 0.95.',
          })
          .option('since', {
            type: 'string',
            describe:
              'Count only rounds whose staged run was recorded from this ISO date ' +
              '(YYYY-MM-DD, UTC) or date-time (with Z or an offset) on.',
          })
          .option('events', {
            type: 'boolean',
            default: true,
            describe: 'Emit ReviewComparisonFlagged per flagged case (--no-events to skip).',
          })
          .option('json', { type: 'boolean', default: false }),
      (args) => {
        const sinceArg = args['since'] as string | undefined;
        const since = sinceArg === undefined ? undefined : parseSince(sinceArg);
        if (since === null) {
          process.stderr.write(
            `invalid --since '${sinceArg}': use YYYY-MM-DD or an ISO date-time with Z or an offset\n`,
          );
          process.exitCode = 2;
          return;
        }
        const report = compareStagedToGating(
          loadCorpus((args['repo-root'] as string[] | undefined) ?? []),
          since ? { since } : {},
        );
        if (args['events']) {
          for (const c of report.cases.filter((x) => x.flagged)) {
            emit({
              type: 'ReviewComparisonFlagged',
              taskId: c.taskId,
              commitSha: c.commitSha,
              iteration: c.iteration,
              stagedOnlyBlocking: c.stagedOnlyBlocking,
              standaloneOnlyBlocking: c.standaloneOnlyBlocking,
            });
          }
        }
        if (args['json']) emitJson(report);
        else emitText(formatComparison(report, { bar: args['bar'] as boolean }));
      },
    )
    .command(
      'rounds',
      'AISDLC-725: report the share of 2nd+ review rounds that ran as delta reviews and the ' +
        'average tokens per round by round number, from the per-task local review state.',
      (y: Argv) =>
        y
          .option('repo-root', {
            type: 'array',
            string: true,
            default: [] as string[],
            describe: 'Repo root (its .worktrees/* are scanned too). Defaults to cwd.',
          })
          .option('json', { type: 'boolean', default: false }),
      (args) => {
        const roots = (args['repo-root'] as string[] | undefined) ?? [];
        const records = (roots.length > 0 ? roots : [process.cwd()]).flatMap((r) =>
          loadAllRoundRecords(resolve(r)),
        );
        const report = summarizeRounds(records);
        if (args['json']) emitJson(report);
        else emitText(formatRoundReport(report));
      },
    )
    .command(
      'check-config',
      `Validate ${REVIEWERS_CONFIG_PATH} (added reviewers, RFC-0038). Exits non-zero on any fault.`,
      (y: Argv) =>
        y
          .option('repo-root', {
            type: 'string',
            describe: 'Repository root. Defaults to the repository holding the cwd.',
          })
          .option('ref', {
            type: 'string',
            describe: 'Check the files as committed at this git ref instead of the checkout.',
          }),
      (args) => {
        checkReviewersConfig({
          repoRoot: args['repo-root'] as string | undefined,
          ref: args['ref'] as string | undefined,
        });
      },
    )
    .command(
      'reviewer-set-corpus',
      'Convert the ledger to a labelled JSONL corpus for ' +
        '`cli-judgment eval review.reviewer-set`. A PR is labelled as disagreeing with a ' +
        'merged-set selection when a code or test reviewer recorded a critical or major ' +
        'first-pass finding.',
      (y: Argv) =>
        y
          .option('repo-root', {
            type: 'string',
            describe: 'Repo root holding .ai-sdlc/reviews/ and the commits. Defaults to cwd.',
          })
          .option('base-ref', {
            type: 'string',
            default: 'origin/main',
            describe: 'Ref the recorded commits are diffed against.',
          })
          .option('out', {
            type: 'string',
            describe: 'Write the JSONL here instead of stdout.',
          }),
      (args) => {
        const baseRef = args['base-ref'] as string;
        if (!isSafeRef(baseRef)) {
          process.stderr.write(`invalid --base-ref '${baseRef}': must not start with '-'\n`);
          process.exitCode = 2;
          return;
        }
        const root = resolve((args['repo-root'] as string | undefined) ?? process.cwd());
        const { items, skipped } = ledgerToReviewerSetCorpus(
          loadCorpus([root]),
          gitDiffInputResolver(root, baseRef),
        );
        const text = corpusToJsonl(items);
        const out = args['out'] as string | undefined;
        if (out) writeFileSync(resolve(out), text);
        else process.stdout.write(text);
        process.stderr.write(`${items.length} PRs written, ${skipped.length} skipped\n`);
      },
    )
    .demandCommand(1, 'Specify a subcommand (e.g. analyze)')
    .help()
    .alias('h', 'help')
    .version(false);
}

/** Entry point for the bin shim. */
export async function runReviewsCli(): Promise<void> {
  await buildReviewsCli(hideBin(process.argv)).parseAsync();
}
