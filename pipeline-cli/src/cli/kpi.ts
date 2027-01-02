/**
 * `cli-kpi` router (AISDLC-877). `pr-throughput` fetches `gh pr list --state
 * all` (cached per UTC day in `.ai-sdlc/kpi/`), computes the throughput
 * report and refreshes the "PR throughput" section of the KPI page. `status` shows the flow KPIs
 * and their targets; `seed-targets` writes `.ai-sdlc/kpi.yaml` once (RFC-0063).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import yargs from 'yargs';
import { DEFAULT_BOARD_DIR } from '../dispatch/board.js';
import {
  computeFlowKpis,
  listStart,
  readObservations,
  renderFlowText,
  type FlowPr,
} from '../kpi/flow.js';
import { KPI_REGISTRY } from '../kpi/registry.js';
import { KPI_CONFIG_REL, loadKpiTargets, renderTargets, seedKpiTargets } from '../kpi/targets.js';
import { hideBin } from 'yargs/helpers';
import { now } from '../clock.js';
import {
  computeThroughput,
  refreshPage,
  summaryLine,
  type PrRecord,
} from '../kpi/pr-throughput.js';
import { computeSpend, loadSpendEvents, renderSpendText } from '../kpi/spend.js';

export const KPI_PAGE = 'docs/operations/kpi.md';
/** `status` is run by hand, so it lists far past one week of PRs. */
export const STATUS_LIST_LIMIT = 2000;

function fetchPrs(cacheFile: string): PrRecord[] {
  if (existsSync(cacheFile)) return JSON.parse(readFileSync(cacheFile, 'utf8')) as PrRecord[];
  const out = execFileSync(
    'gh',
    [
      'pr',
      'list',
      '--state',
      'all',
      '--limit',
      '5000',
      '--json',
      'headRefName,createdAt,mergedAt,closedAt',
    ],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  mkdirSync(dirname(cacheFile), { recursive: true });
  writeFileSync(cacheFile, out);
  return JSON.parse(out) as PrRecord[];
}

export async function runKpiCli(argv: string[] = hideBin(process.argv)): Promise<void> {
  await yargs(argv)
    .scriptName('cli-kpi')
    .command(
      'pr-throughput',
      'PR opened vs landed per day, task/record split, task merge latency',
      (y) =>
        y
          .option('since', { type: 'string', describe: 'first UTC day (YYYY-MM-DD)' })
          .option('days', { type: 'number', default: 4, describe: 'window length in days' })
          .option('json', { type: 'boolean', default: false })
          .option('write', {
            type: 'boolean',
            default: true,
            describe: 'refresh the KPI page (--no-write skips)',
          })
          .option('dir', { type: 'string', default: process.cwd() }),
      (args) => {
        const today = now().toISOString().slice(0, 10);
        const from =
          args.since ??
          new Date(Date.parse(today) - (args.days - 1) * 86_400_000).toISOString().slice(0, 10);
        const prs = fetchPrs(join(args.dir, '.ai-sdlc', 'kpi', `pr-list-${today}.json`));
        const report = computeThroughput(prs, from, today);
        if (args.write) {
          const page = join(args.dir, KPI_PAGE);
          const current = existsSync(page) ? readFileSync(page, 'utf8') : '# KPIs\n';
          mkdirSync(dirname(page), { recursive: true });
          writeFileSync(page, refreshPage(current, report));
        }
        process.stdout.write(
          args.json ? JSON.stringify(report, null, 2) + '\n' : summaryLine(report) + '\n',
        );
      },
    )
    .command(
      'status',
      'Every flow KPI with its current value and window (computed from GitHub)',
      (y) =>
        y
          .option('format', { type: 'string', choices: ['text', 'json'], default: 'text' })
          .option('dir', { type: 'string', default: process.cwd() })
          .option('board-dir', { type: 'string', describe: 'default: <dir>/.ai-sdlc/dispatch' }),
      (args) => {
        const out = execFileSync(
          'gh',
          [
            'pr',
            'list',
            '--state',
            'all',
            '--limit',
            String(STATUS_LIST_LIMIT),
            '--json',
            'number,headRefName,state,createdAt,closedAt,mergedAt',
          ],
          { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, cwd: args.dir },
        );
        const boardDir = args['board-dir'] ?? join(args.dir, DEFAULT_BOARD_DIR);
        const listed = JSON.parse(out) as FlowPr[];
        const report = computeFlowKpis(
          listed,
          readObservations(boardDir),
          now(),
          listStart(listed, STATUS_LIST_LIMIT),
        );
        const targets = loadKpiTargets(args.dir);
        process.stdout.write(
          args.format === 'json'
            ? JSON.stringify({ kpis: KPI_REGISTRY, ...report, targets }, null, 2) + '\n'
            : renderFlowText(report) + renderTargets(targets),
        );
      },
    )
    .command(
      'seed-targets',
      'Write .ai-sdlc/kpi.yaml once from the last 30 days; refuses to overwrite',
      (y) =>
        y
          .option('dir', { type: 'string', default: process.cwd() })
          .option('board-dir', { type: 'string', describe: 'default: <dir>/.ai-sdlc/dispatch' }),
      (args) => {
        const result = seedKpiTargets({
          workDir: args.dir,
          boardDir: args['board-dir'] ?? join(args.dir, DEFAULT_BOARD_DIR),
          listPrs: () =>
            JSON.parse(
              execFileSync(
                'gh',
                [
                  'pr',
                  'list',
                  '--state',
                  'all',
                  '--limit',
                  '5000',
                  '--json',
                  'headRefName,createdAt,mergedAt',
                ],
                { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, cwd: args.dir },
              ),
            ) as PrRecord[],
          now: now(),
        });
        process.stdout.write(
          [
            `wrote ${KPI_CONFIG_REL} from ${result.landed} landed task PRs in 30 days; review and commit it`,
            ...result.notes,
          ].join('\n') + '\n',
        );
      },
    )
    .command(
      'spend',
      'Per-PR, per-rung model spend from the usage ledger (report only, no cap)',
      (y) =>
        y
          .option('pr', { type: 'number', describe: 'one PR number' })
          .option('since', { type: 'string', describe: 'ISO date or timestamp' })
          .option('json', { type: 'boolean', default: false })
          .option('dir', { type: 'string', default: process.cwd() })
          .option('board-dir', { type: 'string', describe: 'default: <dir>/.ai-sdlc/dispatch' }),
      async (args) => {
        const events = await loadSpendEvents({
          dir: args.dir,
          ...(args['board-dir'] ? { boardDir: args['board-dir'] } : {}),
          ...(args.pr !== undefined ? { pr: args.pr } : {}),
          ...(args.since ? { since: args.since } : {}),
        });
        const report = computeSpend(events);
        process.stdout.write(
          args.json
            ? JSON.stringify(report, null, 2) + '\n'
            : renderSpendText(report, args.pr !== undefined),
        );
      },
    )
    .demandCommand(1)
    .strict()
    .help()
    .parseAsync();
}
