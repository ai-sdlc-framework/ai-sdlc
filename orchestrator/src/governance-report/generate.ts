/**
 * `generateGovernanceReport` (RFC-0033 section 5.2): read-only, no model call.
 */

import { join } from 'node:path';
import { sha256Hex, type LoadUsageConfigOptions } from '@ai-sdlc/pipeline-cli/governance-inputs';
import { resolveUsageDir } from '@ai-sdlc/reference';
import { now } from '../clock.js';
import { costSection } from './cost.js';
import type { ReportPeriod } from './period.js';
import { qualitySection } from './quality.js';
import { researchSection } from './research.js';
import {
  readDecisionLog,
  readDorCalibration,
  readReviewLedger,
  readReviewOverrides,
  readUsageLedger,
  readUsageSnapshots,
} from './sources.js';
import {
  REPORT_SECTIONS,
  type GovernanceReport,
  type ReportSection,
  type SourceRow,
} from './types.js';

export interface GenerateOptions {
  project: string;
  period: ReportPeriod;
  sections?: readonly ReportSection[];
  repoRoot: string;
  /** Defaults to `$ARTIFACTS_DIR`, then `<repoRoot>/artifacts`. */
  artifactsDir?: string;
  /** Defaults to `AI_SDLC_USAGE_DIR`, then the machine usage directory. */
  usageDir?: string;
  /** Base-ref usage config reader (tests). */
  readBaseConfig?: LoadUsageConfigOptions['readBaseConfig'];
}

export function resolveArtifactsDir(repoRoot: string, explicit?: string): string {
  return explicit ?? (process.env.ARTIFACTS_DIR || join(repoRoot, 'artifacts'));
}

/** JSON with object keys sorted, so equal content gives equal bytes. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const fields = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`);
    return `{${fields.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Fingerprint of the report without `generatedAt`, `outputPath` and the hash itself. */
export function contentHashOf(report: GovernanceReport): string {
  const { status, ...body } = report;
  return `sha256:${sha256Hex(canonical({ ...body, status: { sources: status.sources } }))}`;
}

export async function generateGovernanceReport(
  options: GenerateOptions,
): Promise<GovernanceReport> {
  const { period, repoRoot } = options;
  const sections = REPORT_SECTIONS.filter((s) => (options.sections ?? REPORT_SECTIONS).includes(s));
  const artifactsDir = resolveArtifactsDir(repoRoot, options.artifactsDir);
  const usageDir = resolveUsageDir({ dir: options.usageDir });
  const sources: SourceRow[] = [];

  const report: GovernanceReport = {
    apiVersion: 'ai-sdlc.io/v1alpha1',
    kind: 'GovernanceReport',
    metadata: { name: period.slug.replace('-', '-governance-') },
    spec: {
      project: options.project,
      formatVersion: 'v1',
      period: period.duration,
      startedAt: new Date(period.start).toISOString(),
      endedAt: new Date(period.end).toISOString(),
      format: 'structured-json+markdown',
      sections,
      shardScope: 'all-shards',
    },
    status: {
      generatedAt: now().toISOString(),
      contentHash: '',
      sources,
      // Written as a variable so a committed copy carries no local path.
      outputPath: `$ARTIFACTS_DIR/_governance/${period.slug}.json`,
    },
  };

  if (sections.includes('quality')) {
    const calibration = readDorCalibration(artifactsDir, period.end);
    const reviews = readReviewLedger(repoRoot, period.end);
    const overrides = readReviewOverrides(artifactsDir, period.end);
    sources.push(calibration.row, reviews.row, overrides.row);
    report.quality = qualitySection(calibration, reviews, overrides, period.start);
  }
  if (sections.includes('cost')) {
    const ledger = await readUsageLedger(usageDir, period.end);
    const snapshots = readUsageSnapshots(usageDir, period.end);
    sources.push(ledger.row, snapshots.row);
    report.cost = costSection({
      ledger,
      snapshots,
      start: period.start,
      end: period.end,
      usageDir,
      repoRoot,
      readBaseConfig: options.readBaseConfig,
    });
  }

  if (sections.includes('rd')) {
    const decisions = readDecisionLog(repoRoot, period.end);
    sources.push(decisions.row);
    report.rd = researchSection(decisions, repoRoot, period.start, period.end);
  }

  report.status.contentHash = contentHashOf(report);
  return report;
}
