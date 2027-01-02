import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setClock } from '../clock.js';
import { generateGovernanceReport, renderMarkdown, resolvePeriod } from './index.js';
import { SIGNAL_CLUSTER_FIELDS, type GovernanceReport } from './types.js';

// A model is reached through the network or a harness process; both fail the test.
const processCalls = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({
  spawn: processCalls,
  spawnSync: processCalls,
  exec: processCalls,
  execSync: processCalls,
  execFile: processCalls,
  execFileSync: processCalls,
  fork: processCalls,
}));

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SCHEMA = JSON.parse(
  readFileSync(resolve(HERE, '../../../spec/schemas/governance-report.v1.schema.json'), 'utf8'),
);
const validate = new Ajv2020({ strict: false, validateFormats: false }).compile(SCHEMA);
const WEEK = resolvePeriod('weekly', new Date('2026-04-15T12:00:00Z'), '2026-03-04');
const IN = '2026-03-03T10:00:00.000Z';
const QUOTE = 'RFC-0001 OQ-1: "should it | or not?"\nA second line.';

let root: string;
let events: object[];
let restore: () => void;

interface RecordSpec {
  source?: string;
  scope?: string;
  summary?: string;
  answeredAt?: string | null;
  ledger?: boolean;
}

const event = (type: string, decisionId: string, ts: string, rest: object) => ({
  eventVersion: 'v1',
  type,
  ts,
  decisionId,
  by: 'planner',
  ...rest,
});

function record(id: string, spec: RecordSpec = {}): void {
  events.push(
    event('decision-opened', id, '2026-02-01T00:00:00.000Z', {
      source: spec.source ?? 'rfc-open-question',
      scope: spec.scope ?? 'rfc:RFC-0001',
      summary: spec.summary ?? `summary of ${id}`,
      options: [
        { id: 'a', description: 'a' },
        { id: 'b', description: 'b' },
      ],
    }),
  );
  if (spec.answeredAt !== null) answer(id, spec.answeredAt ?? IN);
  if (spec.ledger !== false) {
    const dir = join(root, '.ai-sdlc', 'decisions', 'evidence');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${id}.json`), '{}');
  }
}

function answer(id: string, ts: string): void {
  events.push(event('operator-answered', id, ts, { chosenOptionId: 'a' }));
}

async function generate(): Promise<GovernanceReport> {
  const dir = join(root, '.ai-sdlc', '_decisions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'events.jsonl'), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
  return generateGovernanceReport({
    project: 'demo',
    period: WEEK,
    sections: ['rd'],
    repoRoot: root,
    artifactsDir: join(root, 'artifacts'),
    usageDir: join(root, 'usage'),
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'governance-research-'));
  events = [];
  restore = setClock(() => new Date('2026-04-15T12:00:00Z'));
});

afterEach(() => {
  restore();
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

describe('governance report: research section', () => {
  it('lists matching records of the period with id, both dates and the source quote', async () => {
    record('DEC-0002', { summary: QUOTE });
    record('DEC-0001', { answeredAt: '2026-03-05T00:00:00.000Z' });
    // A correction after the period does not move the first answer.
    answer('DEC-0002', '2026-03-20T00:00:00.000Z');
    const report = await generate();

    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    expect(report.rd!.decisionRecords).toEqual([
      { id: 'DEC-0002', openedAt: '2026-02-01T00:00:00.000Z', answeredAt: IN, quote: QUOTE },
      {
        id: 'DEC-0001',
        openedAt: '2026-02-01T00:00:00.000Z',
        answeredAt: '2026-03-05T00:00:00.000Z',
        quote: 'summary of DEC-0001',
      },
    ]);
    expect(report.rd!.leftOutCount).toBe(0);
    const markdown = renderMarkdown(report);
    expect(markdown).toContain('## Research and development');
    expect(markdown).toContain(`- DEC-0002, opened 2026-02-01T00:00:00.000Z, answered ${IN}`);
    expect(markdown).toContain('  > RFC-0001 OQ-1: "should it | or not?"\n  > A second line.');
  });

  it('leaves out records outside the period or the rule and prints their count', async () => {
    record('DEC-0001');
    record('DEC-0002', { answeredAt: '2026-02-20T00:00:00.000Z' });
    record('DEC-0003', { answeredAt: '2026-03-20T00:00:00.000Z' });
    record('DEC-0004', { source: 'ad-hoc', scope: 'kpi-alarm:late-pr' });
    record('DEC-0005');
    events.push(
      event('superseded', 'DEC-0005', '2026-03-04T00:00:00.000Z', {
        supersededBy: 'DEC-0001',
        reason: 'replaced',
      }),
    );
    record('DEC-0006', { ledger: false });
    // Never answered: not listed and not counted.
    record('DEC-0007', { answeredAt: null });
    const report = await generate();

    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    expect(report.rd!.decisionRecords).toMatchObject([{ id: 'DEC-0001' }]);
    expect(report.rd!.leftOutCount).toBe(3);
    const markdown = renderMarkdown(report);
    expect(markdown).toContain('Answered records in the period left out: 3');
    expect(markdown).toContain(report.rd!.rule);
    expect(markdown).not.toMatch(/DEC-000[2-7]/);
  });

  it('prints "none" for a period without records and "no data" without a log', async () => {
    record('DEC-0001', { answeredAt: '2026-02-20T00:00:00.000Z' });
    expect(renderMarkdown(await generate())).toContain('### Decision records\n\nnone');

    const empty = await generateGovernanceReport({
      project: 'demo',
      period: WEEK,
      sections: ['rd'],
      repoRoot: join(root, 'elsewhere'),
      usageDir: join(root, 'usage'),
    });
    expect(validate(empty), JSON.stringify(validate.errors)).toBe(true);
    expect(empty.rd).toMatchObject({ decisionRecords: 'no data', leftOutCount: 'no data' });
    expect(empty.status.sources).toMatchObject([{ name: 'decision-log', state: 'missing' }]);
    expect(renderMarkdown(empty)).toContain('### Decision records\n\nno data');
  });

  it('allows a signal cluster entry no field but cluster id and signal count', async () => {
    const allowed = ['clusterId', 'signalCount'];
    const items = SCHEMA.properties.rd.properties.signalClusters.anyOf[0].items;
    expect([...SIGNAL_CLUSTER_FIELDS]).toEqual(allowed);
    expect(Object.keys(items.properties)).toEqual(allowed);
    expect(items.additionalProperties).toBe(false);

    const report = await generate();
    expect(report.rd!.signalClusters).toBe('no data');
    const entry = { clusterId: 'c-1', signalCount: 4 };
    report.rd!.signalClusters = [entry];
    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    report.rd!.signalClusters = [{ ...entry, customer: 'Acme' } as typeof entry];
    expect(validate(report)).toBe(false);
    expect(renderMarkdown(report)).toContain('| c-1 | 4 |');
    expect(renderMarkdown(report)).not.toContain('Acme');
  });

  it('calls no model', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    record('DEC-0001');
    renderMarkdown(await generate());
    expect(fetched).not.toHaveBeenCalled();
    expect(processCalls).not.toHaveBeenCalled();

    // The section can reach no model client: these are all its imports.
    const source = readFileSync(join(HERE, 'research.ts'), 'utf8');
    expect([...source.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort()).toEqual([
      './sources.js',
      './types.js',
      '@ai-sdlc/pipeline-cli/governance-inputs',
      'node:fs',
      'node:path',
    ]);
  });
});
