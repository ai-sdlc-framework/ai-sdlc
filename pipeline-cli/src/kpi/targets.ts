/**
 * Flow KPI targets (RFC-0063 phase 2, AISDLC-1532): the loader for `.ai-sdlc/kpi.yaml` and the
 * one-time seed. The seed is the only writer of the file and creates it with the `wx` flag, so no
 * code path rewrites a target: changing one is a committed edit.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { validateKpiConfig } from '@ai-sdlc/reference';

import * as yaml from '../util/yaml.js';
import { readHistory } from './flow.js';
import { classifyPr, percentile, type PrRecord } from './pr-throughput.js';
import { KPI_REGISTRY, type KpiOwner } from './registry.js';

export const KPI_CONFIG_REL = '.ai-sdlc/kpi.yaml';
/** Below this many landed task PRs in the 30 days the seed writes fixed defaults. */
export const SEED_MIN_LANDED = 20;
export const SEED_DEFAULT_TIME_TO_LAND_HOURS = 24;
/** The acknowledgement window when a target sets no `acknowledgeWithin`. */
export const DEFAULT_ACKNOWLEDGE_WITHIN = '4h';

const DAY_MS = 86_400_000;

interface Entry<T> {
  target: T;
  /** How long the KPI must stay within target before an episode closes. */
  window: string;
  owner: KpiOwner;
  /** How long the KPI must stay past target before an episode opens. */
  breachAfter: string;
  /** How long the owner has to record a cause and mitigations (AISDLC-1533); {@link DEFAULT_ACKNOWLEDGE_WITHIN} when unset. */
  acknowledgeWithin?: string;
}

export interface KpiTargets {
  'time-to-land'?: Entry<number>;
  'open-task-prs'?: Entry<{ count: number; oldestAgeHours: number }>;
  'landing-ratio'?: Entry<number>;
  'closed-unmerged'?: Entry<number>;
}

export type KpiTargetName = keyof KpiTargets;

export type KpiTargetsLoad =
  | { status: 'absent' }
  | { status: 'invalid'; error: string }
  | { status: 'ok'; targets: KpiTargets };

/** `30m`, `24h` or `7d` in milliseconds; the schema has already checked the shape. */
export function durationMs(text: string): number {
  const unit = text.endsWith('d') ? DAY_MS : text.endsWith('h') ? 3_600_000 : 60_000;
  return Number(text.slice(0, -1)) * unit;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The schema's "additional property" error does not name the key, so find it first. */
function unknownKey(doc: unknown): string | undefined {
  if (!isRecord(doc) || !isRecord(doc.spec)) return undefined;
  const known = new Set<string>(KPI_REGISTRY.map((k) => k.id));
  known.delete('rework-rounds');
  known.delete('time-blocked');
  for (const [name, entry] of Object.entries(doc.spec)) {
    if (!known.has(name)) return `spec.${name}: not a KPI that takes a target`;
    if (!isRecord(entry)) continue;
    for (const key of Object.keys(entry)) {
      if (!['target', 'window', 'owner', 'breachAfter', 'acknowledgeWithin'].includes(key)) {
        return `spec.${name}.${key}: unknown key`;
      }
    }
  }
  return undefined;
}

export function loadKpiTargets(workDir: string): KpiTargetsLoad {
  const file = path.join(workDir, KPI_CONFIG_REL);
  if (!existsSync(file)) return { status: 'absent' };
  let doc: unknown;
  try {
    doc = yaml.load(readFileSync(file, 'utf-8'));
  } catch (err) {
    return { status: 'invalid', error: `not valid YAML: ${(err as Error).message.split('\n')[0]}` };
  }
  const unknown = unknownKey(doc);
  if (unknown) return { status: 'invalid', error: unknown };
  const result = validateKpiConfig<{ spec: KpiTargets }>(doc ?? {});
  if (!result.valid) {
    const first = result.errors?.[0];
    const key = (first?.path ?? '').split('/').filter(Boolean).join('.') || '(document)';
    return { status: 'invalid', error: `${key}: ${first?.message ?? 'failed schema validation'}` };
  }
  return { status: 'ok', targets: result.data!.spec };
}

/** Lines for `cli-kpi status`. */
export function renderTargets(load: KpiTargetsLoad): string {
  if (load.status === 'absent') {
    return `targets: not set (no ${KPI_CONFIG_REL}; run cli-kpi seed-targets once)\n`;
  }
  if (load.status === 'invalid') return `targets: invalid ${KPI_CONFIG_REL}: ${load.error}\n`;
  return (
    Object.entries(load.targets)
      .map(
        ([name, e]) =>
          `target ${name}: ${JSON.stringify(e.target)} (window ${e.window}, breachAfter ${e.breachAfter}, owner ${e.owner})`,
      )
      .join('\n') + '\n'
  );
}

// ---- one-time seed (OQ-2, option d) ----

export interface SeedResult {
  targets: KpiTargets;
  landed: number;
  notes: string[];
}

/** Twice the measured figure, rounded up to two decimals and never zero. */
const twice = (n: number): number => Math.max(0.01, Math.ceil(n * 200) / 100);

const ownerOf = (id: KpiTargetName): KpiOwner =>
  KPI_REGISTRY.find((k) => k.id === id)!.defaultOwner;

function entry<T>(id: KpiTargetName, target: T, window: string, breachAfter: string): Entry<T> {
  return { target, window, owner: ownerOf(id), breachAfter };
}

/** Derive the targets from the last 30 days of PRs and the open-task-PR history samples. */
export function deriveTargets(prs: readonly PrRecord[], boardDir: string, now: Date): SeedResult {
  const since = now.getTime() - 30 * DAY_MS;
  const hours = prs
    .filter(
      (p) => classifyPr(p.headRefName) === 'task' && p.mergedAt && Date.parse(p.mergedAt) >= since,
    )
    .map((p) => (Date.parse(p.mergedAt!) - Date.parse(p.createdAt)) / 3_600_000)
    .sort((a, b) => a - b);
  const landed = hours.length;
  const notes: string[] = [];
  const enough = landed >= SEED_MIN_LANDED;

  const targets: KpiTargets = {
    'time-to-land': entry(
      'time-to-land',
      enough ? twice(percentile(hours, 0.9)) : SEED_DEFAULT_TIME_TO_LAND_HOURS,
      '7d',
      '24h',
    ),
  };
  if (!enough) {
    notes.push(
      `only ${landed} landed task PRs in 30 days (fewer than ${SEED_MIN_LANDED}): fixed defaults written, no open-task-prs target`,
    );
  } else {
    const samples = readHistory(boardDir).filter((s) => Date.parse(s.at) >= since);
    const count = Math.max(0, ...samples.map((s) => s.count));
    const oldestMs = Math.max(0, ...samples.map((s) => s.oldestAgeMs));
    if (count === 0 || oldestMs === 0) {
      notes.push(
        'no open-task-PR peak in the history file: no open-task-prs target written (add one by a committed edit)',
      );
    } else {
      targets['open-task-prs'] = entry(
        'open-task-prs',
        { count: count * 2, oldestAgeHours: twice(oldestMs / 3_600_000) },
        '24h',
        '24h',
      );
      const first = Math.min(...samples.map((s) => Date.parse(s.at)));
      notes.push(
        `open-task-prs peaks read from ${samples.length} samples covering ${Math.round((now.getTime() - first) / DAY_MS)} days`,
      );
    }
  }
  targets['landing-ratio'] = entry('landing-ratio', 1.0, '3d', '48h');
  targets['closed-unmerged'] = entry('closed-unmerged', 0, '7d', '24h');
  return { targets, landed, notes };
}

/** Write the targets file once; throws when it already exists. */
export function seedKpiTargets(opts: {
  workDir: string;
  boardDir: string;
  /** Read lazily, so a refusal makes no gh call. */
  listPrs: () => readonly PrRecord[];
  now: Date;
}): SeedResult {
  const file = path.join(opts.workDir, KPI_CONFIG_REL);
  const refusal = `${KPI_CONFIG_REL} already exists; refusing to overwrite it (change a target by a committed edit)`;
  if (existsSync(file)) throw new Error(refusal);
  const result = deriveTargets(opts.listPrs(), opts.boardDir, opts.now);
  const body = yaml.dump({
    apiVersion: 'ai-sdlc.io/v1alpha1',
    kind: 'KpiConfig',
    metadata: { name: 'kpi' },
    spec: result.targets,
  });
  const header = `# Flow KPI targets (RFC-0063). Seeded once on ${opts.now.toISOString().slice(0, 10)} by \`cli-kpi seed-targets\`.\n# Nothing re-derives these: change a target by a committed edit. See docs/operations/kpi.md.\n`;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, header + body, { encoding: 'utf-8', flag: 'wx' });
  return result;
}
