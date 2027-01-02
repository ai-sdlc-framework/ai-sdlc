/**
 * ai-sdlc governance-report --period <p> [--sections <list>] [--end <date>]
 * ai-sdlc governance-report compare <a> <b>
 */

import { dirname, resolve } from 'node:path';
import { repoNameFor } from '@ai-sdlc/pipeline-cli/governance-inputs';
import { Command } from 'commander';
import { now } from '../../clock.js';
import {
  REPORT_SECTIONS,
  compareReports,
  generateGovernanceReport,
  resolveArtifactsDir,
  resolvePeriod,
  writeReport,
  type ReportSection,
} from '../../governance-report/index.js';

function parseSections(value: string): ReportSection[] {
  const names = value.split(',').map((s) => s.trim());
  const unknown = names.filter((n) => !(REPORT_SECTIONS as readonly string[]).includes(n));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown --sections "${unknown.join(', ')}"; available: ${REPORT_SECTIONS.join(', ')}.`,
    );
  }
  return names as ReportSection[];
}

function fail(err: unknown): void {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}

export function createGovernanceReportCommand(): Command {
  const command = new Command('governance-report')
    .description('Write a governance report with quality, cost and research sections (RFC-0033)')
    .option('--period <period>', 'weekly, sprint, quarterly, annual or YYYY-QN')
    .option('--sections <list>', 'Comma-separated sections', REPORT_SECTIONS.join(','))
    .option('--end <date>', 'A day in the period (sprint: its last day), YYYY-MM-DD')
    .option('--project <name>', 'Project name (default: the repository folder name)')
    .action(async (opts, cmd) => {
      try {
        if (!opts.period) throw new Error('--period is required.');
        const repoRoot = dirname(resolve(cmd.parent?.opts().config ?? '.ai-sdlc'));
        const period = resolvePeriod(opts.period, now(), opts.end);
        const artifactsDir = resolveArtifactsDir(repoRoot);
        const report = await generateGovernanceReport({
          project: opts.project ?? repoNameFor(repoRoot),
          period,
          sections: parseSections(opts.sections),
          repoRoot,
          artifactsDir,
        });
        for (const path of writeReport(report, period.kind, period.slug, {
          artifactsDir,
          repoRoot,
        })) {
          console.log(path);
        }
        for (const source of report.status.sources.filter((s) => s.state !== 'present')) {
          console.error(`warning: source ${source.name} is ${source.state}`);
        }
      } catch (err) {
        fail(err);
      }
    });

  command
    .command('compare')
    .description('Say whether two report JSON copies match')
    .argument('<a>', 'First report JSON file')
    .argument('<b>', 'Second report JSON file')
    .action((a: string, b: string) => {
      try {
        const { match, reasons } = compareReports(a, b);
        console.log(match ? 'match' : ['different', ...reasons].join('\n'));
        if (!match) process.exitCode = 1;
      } catch (err) {
        fail(err);
      }
    });

  return command;
}

export const governanceReportCommand = createGovernanceReportCommand();
