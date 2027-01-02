/**
 * Rendering, writing and comparing reports.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { contentHashOf } from './generate.js';
import {
  NO_DATA,
  SIGNAL_CLUSTER_FIELDS,
  type GovernanceReport,
  type PeriodKind,
  type ResearchSection,
} from './types.js';

/** Where the copy meant for a pull request goes (RFC-0033 section 9.5). */
export const COMMITTED_DIR = join('.ai-sdlc', 'governance-reports');

function show(value: unknown): string {
  if (Array.isArray(value)) {
    if (value.length === 0) return 'none';
    return value
      .map((f: { gate: number; count: number; pattern: string }) => {
        return `gate ${f.gate} (${f.pattern}): ${f.count}`;
      })
      .join('; ');
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value)
      .map(([rounds, items]) => `${rounds} round(s): ${String(items)}`)
      .join('; ');
  }
  return String(value);
}

const SECTION_TITLES = { quality: 'Quality', cost: 'Cost', rd: 'Research and development' };

function renderResearch(rd: ResearchSection): string[] {
  const lines = [rd.rule, '', `Answered records in the period left out: ${rd.leftOutCount}`];
  lines.push('', '### Decision records', '');
  if (rd.decisionRecords === NO_DATA) lines.push(NO_DATA);
  else if (rd.decisionRecords.length === 0) lines.push('none');
  else {
    for (const r of rd.decisionRecords) {
      lines.push(`- ${r.id}, opened ${r.openedAt}, answered ${r.answeredAt}`, '');
      lines.push(...r.quote.split('\n').map((line) => `  > ${line}`), '');
    }
    lines.pop();
  }
  lines.push('', '### Signal clusters', '');
  if (rd.signalClusters === NO_DATA) lines.push(NO_DATA);
  else {
    // Only the allowed fields are ever printed (DEC-0613).
    lines.push(`| ${SIGNAL_CLUSTER_FIELDS.join(' | ')} |`, '| --- | --- |');
    for (const cluster of rd.signalClusters) {
      lines.push(`| ${SIGNAL_CLUSTER_FIELDS.map((f) => cluster[f]).join(' | ')} |`);
    }
  }
  return lines;
}

export function renderMarkdown(report: GovernanceReport): string {
  const { spec, status } = report;
  const lines = [
    `# Governance report: ${spec.project}`,
    '',
    `- Name: ${report.metadata.name}`,
    `- Format version: ${spec.formatVersion}`,
    `- Period: ${spec.period}, from ${spec.startedAt} up to ${spec.endedAt}`,
    `- Generated: ${status.generatedAt}`,
    `- Content hash: ${status.contentHash}`,
  ];
  for (const name of spec.sections) {
    lines.push('', `## ${SECTION_TITLES[name]}`, '');
    if (name === 'rd') {
      if (report.rd) lines.push(...renderResearch(report.rd));
      continue;
    }
    if (name === 'cost') {
      lines.push('These figures cover the whole subscription, not only this project.', '');
    }
    lines.push('| Figure | Value |', '| --- | --- |');
    for (const [figure, value] of Object.entries(report[name] ?? {})) {
      lines.push(`| ${figure} | ${show(value)} |`);
    }
  }
  lines.push('', '## Sources', '', '| Source | State | Records | Newest record |');
  lines.push('| --- | --- | --- | --- |');
  for (const s of status.sources) {
    lines.push(`| ${s.name} | ${s.state} | ${s.recordCount} | ${s.newestRecordAt ?? 'no data'} |`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Writes JSON and markdown under `<artifactsDir>/_governance/`, and for
 * quarterly and annual reports a second copy under `.ai-sdlc/governance-reports/`.
 * Returns the paths written.
 */
export function writeReport(
  report: GovernanceReport,
  kind: PeriodKind,
  slug: string,
  dirs: { artifactsDir: string; repoRoot: string },
): string[] {
  const targets = [join(dirs.artifactsDir, '_governance')];
  if (kind === 'quarterly' || kind === 'annual') targets.push(join(dirs.repoRoot, COMMITTED_DIR));
  const files = {
    json: `${JSON.stringify(report, null, 2)}\n`,
    md: renderMarkdown(report),
  };
  return targets.flatMap((dir) => {
    mkdirSync(dir, { recursive: true });
    return Object.entries(files).map(([extension, text]) => {
      const path = join(dir, `${slug}.${extension}`);
      writeFileSync(path, text, 'utf8');
      return path;
    });
  });
}

function readReport(path: string): GovernanceReport {
  const value = JSON.parse(readFileSync(path, 'utf8')) as GovernanceReport;
  if (value?.kind !== 'GovernanceReport' || !value.status) {
    throw new Error(`${path} is not a GovernanceReport JSON file.`);
  }
  return value;
}

export interface Comparison {
  match: boolean;
  reasons: string[];
}

/**
 * Two copies match when neither was edited after it was written and both have
 * the same body. The hash is recomputed, never taken from the file.
 */
export function compareReports(pathA: string, pathB: string): Comparison {
  const reasons: string[] = [];
  const [a, b] = [pathA, pathB].map((path) => {
    const report = readReport(path);
    const actual = contentHashOf(report);
    if (actual !== report.status.contentHash) {
      reasons.push(`${path}: the content does not match its own contentHash`);
    }
    return actual;
  });
  if (a !== b) reasons.push('the two copies have different content');
  return { match: reasons.length === 0, reasons };
}
