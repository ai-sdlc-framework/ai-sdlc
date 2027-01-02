import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGovernanceReportCommand } from '../cli/commands/governance-report.js';
import { setClock } from '../clock.js';
import {
  compareReports,
  generateGovernanceReport,
  renderMarkdown,
  resolvePeriod,
  type GovernanceReport,
} from './index.js';

const SCHEMA_PATH = resolve(
  fileURLToPath(import.meta.url),
  '../../../../spec/schemas/governance-report.v1.schema.json',
);
const TODAY = new Date('2026-04-15T12:00:00Z');
const WEEK = resolvePeriod('weekly', TODAY, '2026-03-04');

let root: string;
let artifacts: string;
let usage: string;
let restore: () => void;

function write(path: string, records: unknown[]): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, records.map((r) => `${JSON.stringify(r)}\n`).join(''));
}

const verdict = (issueId: string, ts: string, failedGates: number[] = []) => ({
  ts,
  issueId,
  overallVerdict: failedGates.length ? 'needs-clarification' : 'admit',
  failedGates,
  outcome: '',
});

const review = (taskId: string, timestamp: string) => ({
  taskId,
  prNumber: null,
  commitSha: 'a'.repeat(40),
  iteration: 1,
  role: 'code',
  harness: 'claude-code',
  timestamp,
  verdict: 'approved',
  findings: [],
});

const call = (callId: string, ts: string, input: number) => ({
  schemaVersion: 'v1',
  callId,
  ts,
  harness: 'claude-code',
  provider: 'anthropic',
  model: 'm',
  tokens: { input, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 },
  billingPool: 'subscription-interactive',
  sessionId: 's',
  agentRole: 'main-session',
  scope: 'framework',
});

const calibrationPath = () => join(artifacts, '_dor', 'calibration.jsonl');
const overridesPath = () => join(artifacts, '_reviews', 'overrides.jsonl');
const ledgerPath = () => join(usage, 'ledger-2026-03.jsonl');

function fixtures(): void {
  write(calibrationPath(), [
    // First seen before the period, ready inside it on the second round.
    verdict('OLD', '2026-02-01T00:00:00Z', [1]),
    verdict('OLD', '2026-03-03T00:00:00Z'),
    verdict('A', '2026-03-02T00:00:00Z'),
    verdict('B', '2026-03-02T01:00:00Z', [5, 1]),
    verdict('B', '2026-03-03T01:00:00Z', [5]),
    verdict('B', '2026-03-04T01:00:00Z'),
    { ...verdict('C', '2026-03-05T00:00:00Z'), outcome: 'override' },
    verdict('AFTER', '2026-03-20T00:00:00Z', [2]),
  ]);
  write(join(root, '.ai-sdlc', 'reviews', 't.jsonl'), [
    review('T0', '2026-02-01T00:00:00Z'),
    review('T1', '2026-03-02T00:00:00Z'),
    review('T2', '2026-03-03T00:00:00Z'),
    review('T3', '2026-03-04T00:00:00Z'),
    review('T4', '2026-03-05T00:00:00Z'),
  ]);
  write(overridesPath(), [
    { ts: '2026-02-01T00:00:00Z', taskId: 'T0' },
    { ts: '2026-03-03T00:00:00Z', taskId: 'T2' },
  ]);
  write(ledgerPath(), [
    call('before', '2026-03-01T00:00:00Z', 9000),
    call('one', '2026-03-02T00:00:00Z', 1500),
    call('after', '2026-03-20T00:00:00Z', 9000),
  ]);
  write(join(usage, 'snapshots.jsonl'), [
    {
      ts: '2026-03-02T12:00:00Z',
      window: 'weekly',
      usedPercent: 50,
      units: 500,
      source: 'manual',
      modelMix: {},
    },
  ]);
}

const generate = (period = WEEK) =>
  generateGovernanceReport({
    project: 'demo',
    period,
    repoRoot: root,
    artifactsDir: artifacts,
    usageDir: usage,
    readBaseConfig: () => null,
  });

const source = (report: GovernanceReport, name: string) =>
  report.status.sources.find((s) => s.name === name)!;

/** Contents and modification time of every file under `dir`. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    const path = join(dir, entry);
    if (statSync(path).isFile()) {
      out[path] = `${statSync(path).mtimeMs} ${readFileSync(path, 'utf8')}`;
    }
  }
  return out;
}

async function cli(...args: string[]): Promise<string> {
  const lines: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((s) => void lines.push(String(s)));
  const error = vi.spyOn(console, 'error').mockImplementation((s) => void lines.push(String(s)));
  const program = new Command().option('-c, --config <dir>', 'config', join(root, '.ai-sdlc'));
  program.addCommand(createGovernanceReportCommand());
  try {
    await program.parseAsync(['governance-report', ...args], { from: 'user' });
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  return lines.join('\n');
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'governance-report-'));
  artifacts = join(root, 'artifacts');
  usage = join(root, 'usage');
  vi.stubEnv('ARTIFACTS_DIR', artifacts);
  vi.stubEnv('AI_SDLC_USAGE_DIR', usage);
  restore = setClock(() => TODAY);
});

afterEach(() => {
  restore();
  vi.unstubAllEnvs();
  process.exitCode = 0;
  rmSync(root, { recursive: true, force: true });
});

describe('governance report', () => {
  const validate = new Ajv2020({ strict: false, validateFormats: false }).compile(
    JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')),
  );

  it('validates against the schema and names the project and format version', async () => {
    fixtures();
    const report = await generate();
    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    expect(report.spec.project).toBe('demo');
    expect(report.spec.formatVersion).toBe('v1');
    expect(report.metadata.name).toBe('weekly-governance-2026-W10');
    expect(renderMarkdown(report)).toContain('# Governance report: demo');
  });

  it('reads "no data" for a missing source and says so in both formats', async () => {
    const report = await generate();
    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    for (const row of report.status.sources) expect(row.state).toBe('missing');
    expect(Object.values(report.quality!)).toEqual(Array(5).fill('no data'));
    expect(Object.values(report.cost!)).toEqual(Array(4).fill('no data'));
    const markdown = renderMarkdown(report);
    expect(markdown).toContain('| dorPassRate | no data |');
    expect(markdown).toContain('| spilloverSpend | no data |');
    expect(markdown).toContain('| dor-calibration | missing | 0 | no data |');
  });

  it('marks a source with no records as empty', async () => {
    write(calibrationPath(), []);
    write(overridesPath(), []);
    write(ledgerPath(), []);
    write(join(usage, 'snapshots.jsonl'), []);
    mkdirSync(join(root, '.ai-sdlc', 'reviews'), { recursive: true });
    mkdirSync(join(root, '.ai-sdlc', '_decisions', 'events'), { recursive: true });
    const report = await generate();
    for (const row of report.status.sources) expect(row.state).toBe('empty');
    expect(report.quality!.dorCommonFailures).toBe('no data');
    expect(renderMarkdown(report)).toContain('| usage-ledger | empty |');
  });

  it('keeps the content hash for the same inputs and changes it for a changed record', async () => {
    fixtures();
    const first = await generate();
    restore();
    restore = setClock(() => new Date('2026-05-01T00:00:00Z'));
    const second = await generate();
    expect(second.status.generatedAt).not.toBe(first.status.generatedAt);
    expect(second.status.contentHash).toBe(first.status.contentHash);

    appendFileSync(calibrationPath(), `${JSON.stringify(verdict('L', '2026-06-01T00:00:00Z'))}\n`);
    expect((await generate()).status.contentHash).toBe(first.status.contentHash);

    write(ledgerPath(), [call('one', '2026-03-02T00:00:00Z', 1501)]);
    expect((await generate()).status.contentHash).not.toBe(first.status.contentHash);
  });

  it('counts only the records of the period in the quality and cost figures', async () => {
    fixtures();
    const report = await generate();
    expect(report.quality).toEqual({
      // A passed first time, B did not.
      dorPassRate: 0.5,
      dorRoundsToReady: { '1': 1, '2': 1, '3': 1 },
      dorCommonFailures: [
        { gate: 5, count: 2, pattern: 'Affected surface is named' },
        { gate: 1, count: 1, pattern: 'Acceptance criteria are binary-testable' },
      ],
      reviewerOverrideRate: 0.25,
      postShipDefectsAttributed: 'no data',
    });
    // Allotment 1000 units; the one call in the period used 1500.
    expect(report.cost).toEqual({
      subscriptionUtilization: 1,
      spilloverSpend: 500,
      meanERCostEffortAtAdmission: 'no data',
      tierRecommendation: 'no data',
    });
    expect(source(report, 'dor-calibration')).toMatchObject({
      recordCount: 7,
      newestRecordAt: '2026-03-05T00:00:00.000Z',
      state: 'present',
    });
    expect(renderMarkdown(report)).toContain('1 round(s): 1; 2 round(s): 1; 3 round(s): 1');
  });

  it('reads no cost figure without a recorded allotment', async () => {
    fixtures();
    rmSync(join(usage, 'snapshots.jsonl'));
    expect((await generate()).cost!.subscriptionUtilization).toBe('no data');
    write(join(usage, 'limit-events.jsonl'), [
      { ts: '2026-03-02T12:00:00Z', window: 'weekly', usedPercent: 100, windowMinutes: 1440 },
    ]);
    expect((await generate()).cost!.spilloverSpend).toBe(0);
  });

  it('changes no source file during a run', async () => {
    fixtures();
    const before = snapshot(root);
    await cli('--period', 'quarterly', '--end', '2026-03-04');
    const after = snapshot(root);
    for (const [path, content] of Object.entries(before)) expect(after[path]).toBe(content);
    const written = Object.keys(after).filter((p) => !(p in before));
    expect(written.every((p) => /_governance|governance-reports/.test(p))).toBe(true);
  });

  it.each([
    ['weekly', 'weekly-2026-W15', false],
    ['sprint', 'sprint-2026-04-01', false],
    ['quarterly', 'quarterly-2026-Q1', true],
    ['annual', 'annual-2025', true],
  ])('writes a %s report, with a committed copy: %s %s', async (period, slug, committed) => {
    fixtures();
    await cli('--period', period);
    for (const extension of ['json', 'md']) {
      const name = `${slug}.${extension}`;
      expect(existsSync(join(artifacts, '_governance', name))).toBe(true);
      expect(existsSync(join(root, '.ai-sdlc', 'governance-reports', name))).toBe(committed);
    }
  });

  it('compare reports an edited copy as different', async () => {
    fixtures();
    await cli('--period', '2026-Q1', '--project', 'demo');
    const original = join(artifacts, '_governance', 'quarterly-2026-Q1.json');
    const copy = join(root, '.ai-sdlc', 'governance-reports', 'quarterly-2026-Q1.json');
    expect(await cli('compare', original, copy)).toBe('match');
    expect(process.exitCode || 0).toBe(0);

    const report = JSON.parse(readFileSync(copy, 'utf8')) as GovernanceReport;
    report.quality!.dorPassRate = 1;
    writeFileSync(copy, JSON.stringify(report));
    expect(compareReports(original, copy).match).toBe(false);
    expect(await cli('compare', original, copy)).toContain('different');
    expect(process.exitCode).toBe(1);
  });

  it('refuses bad input with a message', async () => {
    expect(await cli()).toContain('--period is required');
    expect(await cli('--period', 'daily')).toContain('Invalid --period');
    expect(await cli('--period', 'weekly', '--end', '2026-02-31')).toContain('Invalid --end');
    expect(await cli('--period', 'weekly', '--sections', 'scoring')).toContain(
      'Unknown --sections',
    );
    writeFileSync(join(root, 'x.json'), '{}');
    expect(await cli('compare', join(root, 'x.json'), join(root, 'x.json'))).toContain('not a');
  });
});
