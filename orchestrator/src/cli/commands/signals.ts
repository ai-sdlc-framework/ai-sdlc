/**
 * ai-sdlc signals add|run|unquarantine — the RFC-0030 pipeline from the
 * command line (AISDLC-1858).
 */

import { dirname, resolve } from 'node:path';
import {
  appendDecisionEvent,
  isDecisionCatalogEnabled,
  listDecisions,
  makeDecisionOpenedEvent,
  nextDecisionId,
  withEventLogLock,
} from '@ai-sdlc/pipeline-cli/decisions';
import { Command, Option } from 'commander';
import { now } from '../../clock.js';
import { utcDateKey } from '../../signal-ingestion/adapters/manual.js';
import {
  ManualSignalIncomplete,
  ManualSignalRateLimitExceeded,
} from '../../signal-ingestion/errors.js';
import {
  addManualSignal,
  runSignalPipeline,
  unquarantineSignals,
  type PipelineDecision,
  type PipelineReport,
} from '../../signal-ingestion/pipeline.js';

/** Record each decision once in the Decision Catalog. A catalog fault only warns. */
function forwardDecisions(configDir: string, decisions: PipelineDecision[]): void {
  if (decisions.length === 0 || !isDecisionCatalogEnabled()) return;
  const workDir = dirname(resolve(configDir));
  try {
    withEventLogLock({ workDir }, () => {
      const known = new Set(listDecisions({ workDir }).decisions.map((d) => d.metadata.scope));
      for (const { decision, subject, message } of decisions) {
        const scope = `signal-ingestion:${decision}:${subject}`;
        if (known.has(scope)) continue;
        known.add(scope);
        appendDecisionEvent(
          makeDecisionOpenedEvent({
            decisionId: nextDecisionId({ workDir }),
            source: 'emergent-finding',
            scope,
            summary: `${decision}: ${subject}`,
            body: message,
            reversible: true,
            options: [
              { id: 'review', description: 'Review the finding in the signal report' },
              { id: 'dismiss', description: 'Take no action' },
            ],
            recommendedOptionId: 'review',
            recommendationReason: 'The signal pipeline flagged this for a person to look at.',
            by: 'signal-pipeline',
          }),
          { workDir },
        );
      }
    });
  } catch (err) {
    console.error(`[signals] decision catalog write failed: ${(err as Error).message}`);
  }
}

function formatReport(report: PipelineReport, reportPath: string): string {
  const lines = [
    `${report.signalCount} signal(s), ${report.clusters.length} cluster(s), soul: ${report.didName ?? 'none'}`,
  ];
  for (const c of report.clusters) {
    lines.push(
      `${c.clusterId}  signals=${c.signalIds.length}  quarantined=${c.quarantinedSignalIds.length}` +
        `  sa=${c.saResonance?.toFixed(3) ?? '-'} (${c.saBucket})  ${c.significance}` +
        `  d1=${c.eligibleForD1 ? c.d1.toFixed(3) : 'excluded'}`,
    );
  }
  for (const q of report.quarantine) {
    lines.push(`quarantine ${q.decisionId}: ${q.signalCount} signal(s) until ${q.expiresAt}`);
  }
  for (const d of report.decisions) lines.push(`decision ${d.decision}: ${d.subject}`);
  for (const w of report.warnings) lines.push(`warning: ${w}`);
  lines.push(`report: ${reportPath}`);
  return lines.join('\n');
}

function fail(message: string): void {
  console.error(message);
  process.exitCode = 1;
}

function parseDate(value: string | undefined): Date | undefined {
  if (value === undefined) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`invalid --observed-at: ${value}`);
  return date;
}

export function createSignalsCommand(): Command {
  const signals = new Command('signals').description('Enter demand signals and run the pipeline');
  const globals = (cmd: Command): { config: string; format?: string } => ({
    config: '.ai-sdlc',
    ...(cmd.optsWithGlobals() as { config?: string; format?: string }),
  });

  signals
    .command('add')
    .description('Record a manual signal')
    .argument('<text...>', 'What was heard')
    .option('--attested-by <who>', 'Who vouches for it (default: git committer email)')
    .option('--evidence-url <url>', 'Recording, ticket or transcript link')
    .option('--customer <id>', 'Customer identifier')
    .addOption(
      new Option('--tier <tier>', 'Customer tier').choices([
        'enterprise',
        'mid',
        'smb',
        'free',
        'churned',
      ]),
    )
    .option('--region <region>', 'Residency region of the signal')
    .option('--observed-at <iso>', 'When the demand was observed (default: now)')
    .action(async (text: string[], opts, cmd: Command) => {
      const { config } = globals(cmd);
      try {
        const result = await addManualSignal(
          { configDir: config },
          {
            text: text.join(' '),
            attestedBy: opts.attestedBy,
            evidenceUrl: opts.evidenceUrl,
            customerId: opts.customer,
            customerTier: opts.tier,
            region: opts.region,
            observedAt: parseDate(opts.observedAt),
          },
        );
        if (result.status === 'disabled') {
          fail(`signal ingestion is disabled (${result.reason}); nothing was recorded`);
          return;
        }
        console.log(`added ${result.sourceId} (attested by ${result.attestedBy})`);
      } catch (err) {
        if (err instanceof ManualSignalRateLimitExceeded) {
          forwardDecisions(config, [
            {
              decision: 'manual-signal-rate-limit-exceeded',
              subject: utcDateKey(now()),
              message: `An operator reached the cap of ${err.dailyCap} manual signals on ${err.utcDate}.`,
            },
          ]);
          fail(`manual-signal-rate-limit-exceeded: ${err.message}`);
        } else if (err instanceof ManualSignalIncomplete) {
          fail(`manual-signal-incomplete: pass --attested-by`);
        } else {
          fail((err as Error).message);
        }
      }
    });

  signals
    .command('run')
    .description('Run the pipeline and print the clusters')
    .option('--did <name>', 'Soul DID to score against, when there are several')
    .action(async (opts, cmd: Command) => {
      const { config, format } = globals(cmd);
      try {
        const result = await runSignalPipeline({ configDir: config, didName: opts.did });
        if (result.status === 'disabled') {
          console.log(`signal ingestion is disabled (${result.reason}); nothing was done`);
          return;
        }
        forwardDecisions(config, result.report.decisions);
        console.log(
          format === 'json'
            ? JSON.stringify(result.report, null, 2)
            : formatReport(result.report, result.reportPath),
        );
      } catch (err) {
        fail((err as Error).message);
      }
    });

  signals
    .command('unquarantine')
    .description('Release the signals a flooding decision quarantined')
    .argument('<decisionId>', 'The flooding-... id printed by `signals run`')
    .action(async (decisionId: string, _opts, cmd: Command) => {
      const { config } = globals(cmd);
      try {
        const result = await unquarantineSignals({ configDir: config }, decisionId);
        if (result.status === 'disabled') {
          fail(`signal ingestion is disabled (${result.reason}); nothing was released`);
        } else if (result.status === 'not-found') {
          fail(`no quarantine to release for ${decisionId}`);
        } else {
          forwardDecisions(config, [result.decision]);
          console.log(`released ${result.signalCount} signal(s)`);
        }
      } catch (err) {
        fail((err as Error).message);
      }
    });

  return signals;
}

export const signalsCommand = createSignalsCommand();
