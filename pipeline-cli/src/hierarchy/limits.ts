/**
 * Every configured limit that can hold work, in one read (AISDLC-1736). No value is kept here:
 * each row is read from the module that enforces it. A row whose use is not measured says so and
 * carries no number for it.
 *
 * Environment values are those of the process that reads; a session started with another
 * environment can run under another value.
 *
 * @module hierarchy/limits
 */

import { existsSync, readFileSync, readdirSync, statfsSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { LOG_LIMITS, resolveLogDir } from '@ai-sdlc/reference/log';

import { resolveMaxWorkers, VITEST_TEST_TIMEOUT_MS } from '../../shared/vitest-limits.mjs';
import { now as clockNow } from '../clock.js';
import { DEFAULT_AGENT_TIMEOUT_MS } from '../harness-defaults.js';
import { listVerifySlots, VERIFY_SLOT_COUNT, verifySlotsRoot } from '../runtime/verify-slots.js';
import { DEFAULT_VERIFY_TIMEOUT_MS } from '../steps/verify-commands.js';
import {
  budgetStatus,
  DEFAULT_FIVE_HOUR_MARGIN,
  DEFAULT_SEVEN_DAY_MARGIN,
  resolveMargins,
  type BudgetStatus,
  type WindowName,
} from './budget.js';
import { describeIdleCpu, MIN_IDLE_PERCENT } from './cpu-idle.js';
import { DISK_LIMITS, DISK_UNITS, readDiskReport } from './disk-report.js';
import { dynamicExecutors } from './ephemeral-tick.js';
import { HOST_WARNING_THRESHOLDS } from './host-warnings.js';
import {
  readTranscriptLimitGb,
  readTranscriptSize,
  TRANSCRIPT_GB,
  TRANSCRIPT_WARN_PERCENT,
  transcriptLimitFile,
} from './transcripts.js';
import { DEFAULT_EXECUTORS_MAX, executorCap, resolveExecutorsMaxSource } from './executor-cap.js';
import {
  DEFAULT_QUOTA_FLOOR,
  ghCallsPath,
  ledgerQuota,
  lowestRemaining,
  parseQuotaFloor,
  readGhCallsTail,
} from './gh-calls.js';
import {
  loadPrLifecycleConfig,
  PR_LIFECYCLE_DEFAULTS,
  PR_LIFECYCLE_PATH,
  readPrLifecycleFromBaseRef,
} from './pr-lifecycle-config.js';
import { MIN_AVAILABLE_BYTES } from './preflight.js';
import { readDeps, type ReadTarget } from './read.js';
import { readScaleCeiling, SCALE_FILENAME } from './scale.js';
import { configPath } from './thresholds.js';
import type { CommandRunner, ResourceSnapshot } from './types.js';

export type LimitSource = 'env' | 'file' | 'code';

export interface LimitRow {
  name: string;
  /** The limit; null when none is set or it cannot be computed. */
  value: number | boolean | null;
  unit: string;
  /** Current use; null when `measured` is false. */
  current: number | null;
  measured: boolean;
  default: number | boolean | null;
  source: LimitSource;
  /** The env variable, the file, or the module of the constant. */
  sourceName: string;
  whenReached: string;
  detail?: string;
  /** On the effective cap: the name of the row that set it. */
  limitedBy?: string;
}

export interface LimitsRead {
  measuredAt: string;
  rows: LimitRow[];
}

export interface LimitsOptions {
  env?: Record<string, string | undefined>;
  home?: string;
  run?: CommandRunner;
  now?: Date;
  /** Replaces the machine reading (tests). */
  resources?: () => ResourceSnapshot;
}

type Source = Pick<LimitRow, 'source' | 'sourceName'>;
const code = (module: string): Source => ({ source: 'code', sourceName: module });
const env = (name: string): Source => ({ source: 'env', sourceName: name });
const file = (name: string): Source => ({ source: 'file', sourceName: name });

/** The current use of a row: null and unmeasured when there is no reading. */
const use = (current: number | null | undefined): Pick<LimitRow, 'current' | 'measured'> =>
  typeof current === 'number' && Number.isFinite(current)
    ? { current, measured: true }
    : { current: null, measured: false };

const finite = (n: number): number | null => (Number.isFinite(n) ? n : null);

function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

function boardConfig(boardDir: string): Record<string, Record<string, unknown> | undefined> {
  return (
    attempt(() =>
      existsSync(configPath(boardDir))
        ? (JSON.parse(readFileSync(configPath(boardDir), 'utf-8')) as Record<
            string,
            Record<string, unknown>
          >)
        : {},
    ) ?? {}
  );
}

function executorRows(
  boardDir: string,
  nowMs: number,
  vars: Record<string, string | undefined>,
  budget: BudgetStatus | undefined,
  resources: ResourceSnapshot | undefined,
): LimitRow[] {
  const live = attempt(() => dynamicExecutors(boardDir).length);
  const max = resolveExecutorsMaxSource(boardDir, vars);
  const ceiling = readScaleCeiling(boardDir);
  const cap = executorCap(boardDir, nowMs, vars, budget, { resources, live: live ?? 0 });
  const configFile = configPath(boardDir);
  const scaleFile = path.join(boardDir, SCALE_FILENAME);
  const holdsSpawns = 'no new executor is started';

  const lowMemory =
    resources?.availableBytes !== null &&
    resources?.availableBytes !== undefined &&
    resources.availableBytes < MIN_AVAILABLE_BYTES;
  const paces = [budget?.sevenDay, budget?.fiveHour].filter((p) => p !== undefined);
  const over = paces.filter((p) => p.ahead > p.margin).map((p) => p.name);

  return [
    {
      name: 'executors.max',
      value: max.max,
      unit: 'executors',
      ...use(live),
      default: DEFAULT_EXECUTORS_MAX,
      ...(max.source === 'env'
        ? env('AI_SDLC_EXECUTORS_MAX')
        : max.source === 'file'
          ? file(configFile)
          : code('hierarchy/executor-cap')),
      whenReached: holdsSpawns,
    },
    {
      name: 'board ceiling',
      value: ceiling?.max ?? null,
      unit: 'executors',
      ...use(live),
      default: null,
      ...(ceiling ? file(scaleFile) : code('hierarchy/scale')),
      whenReached: holdsSpawns,
      detail: ceiling ? ceiling.reason : 'no ceiling is set',
    },
    {
      name: 'pacer allowance',
      value: finite(cap.allowance),
      unit: 'executors',
      ...use(live),
      default: null,
      ...code('hierarchy/executor-cap'),
      whenReached: holdsSpawns,
      detail: !budget
        ? 'unlimited: no usage sample'
        : over.length > 0
          ? `over the budget line: ${over.join(', ')}`
          : Number.isFinite(cap.allowance)
            ? 'inside the margin of the budget line'
            : 'unlimited',
    },
    {
      name: 'load headroom',
      value: finite(cap.headroom),
      unit: 'executors',
      ...use(live),
      default: null,
      ...code('hierarchy/executor-cap'),
      whenReached: holdsSpawns,
      detail: !resources
        ? 'unlimited: the machine was not measured'
        : lowMemory
          ? 'available memory is under the floor'
          : describeIdleCpu(cap.idle ?? { percent: null }),
    },
    {
      name: 'executor cap',
      value: cap.cap,
      unit: 'executors',
      ...use(live),
      default: null,
      ...code('hierarchy/executor-cap'),
      whenReached: holdsSpawns,
      limitedBy: cap.winner,
    },
    {
      name: 'idle CPU',
      value: MIN_IDLE_PERCENT,
      unit: '% idle over 5 min, at least',
      ...use(typeof cap.idle?.percent === 'number' ? Math.round(cap.idle.percent) : null),
      default: MIN_IDLE_PERCENT,
      ...code('hierarchy/cpu-idle'),
      whenReached: 'under it, no new executor is started',
    },
    {
      name: 'load against cores',
      value: resources?.cpus ?? os.cpus().length,
      unit: 'load',
      // Windows has no load average: it reads as 0, which is not a measurement.
      ...use(process.platform === 'win32' ? null : resources?.loadAvg1),
      default: null,
      ...code('hierarchy/preflight'),
      whenReached: 'with resourceGate on, `up` is refused',
    },
    {
      name: 'available memory floor',
      value: MIN_AVAILABLE_BYTES,
      unit: 'bytes',
      ...use(resources?.availableBytes),
      default: MIN_AVAILABLE_BYTES,
      ...code('hierarchy/preflight'),
      whenReached: 'under it, load headroom is 0; with resourceGate on, `up` is refused',
    },
  ];
}

function resourceGateRow(root: string): LimitRow {
  const raw = attempt(() => {
    const text = readPrLifecycleFromBaseRef(root, 'origin/main');
    return text === null
      ? undefined
      : (yamlLoad(text) as { spec?: { hierarchy?: { resourceGate?: unknown } } } | null)?.spec
          ?.hierarchy?.resourceGate;
  });
  return {
    name: 'resourceGate',
    value: loadPrLifecycleConfig(root).hierarchy.resourceGate,
    unit: 'on/off',
    ...use(undefined),
    default: PR_LIFECYCLE_DEFAULTS.hierarchy.resourceGate,
    ...(raw === undefined ? code('hierarchy/pr-lifecycle-config') : file(PR_LIFECYCLE_PATH)),
    whenReached: 'when on, `up` is refused on low memory or high load',
  };
}

/** The transcripts row reads the limit the app stores and the service's own measurement. */
function transcriptRow(home: string): LimitRow {
  const size = readTranscriptSize(home);
  return {
    name: 'disk.transcriptBytes',
    value: readTranscriptLimitGb(home) * TRANSCRIPT_GB,
    unit: DISK_UNITS.transcriptBytes,
    ...use(size?.bytes),
    default: DISK_LIMITS.transcriptBytes,
    ...(existsSync(transcriptLimitFile(home))
      ? file(transcriptLimitFile(home))
      : code('hierarchy/transcripts')),
    whenReached: `a warning from ${TRANSCRIPT_WARN_PERCENT}% of it; nothing is deleted`,
    ...(size ? { detail: `measured ${size.measuredAt}` } : {}),
  };
}

function diskRows(boardDir: string, home: string): LimitRow[] {
  const report = readDiskReport(boardDir);
  const keys = (Object.keys(DISK_LIMITS) as (keyof typeof DISK_LIMITS)[]).filter(
    (key) => key !== 'transcriptBytes',
  );
  const rows = keys.map((key): LimitRow => ({
    name: `disk.${key}`,
    value: DISK_LIMITS[key],
    unit: DISK_UNITS[key],
    ...use(report?.metrics.find((m) => m.key === key)?.value),
    default: DISK_LIMITS[key],
    ...code('hierarchy/disk-report'),
    whenReached: 'doctor and the disk-growth watchdog row report it',
    ...(report
      ? {
          detail: `measured ${report.measuredAt}${report.partial ? ', a lower bound' : ''}`,
        }
      : {}),
  }));
  return [...rows, transcriptRow(home)];
}

function logRows(
  vars: Record<string, string | undefined>,
  home: string,
  nowMs: number,
): LimitRow[] {
  const dir = resolveLogDir(vars as NodeJS.ProcessEnv, home);
  const files: Array<{ size: number; day: string }> = [];
  for (const name of (dir ? attempt(() => readdirSync(dir)) : undefined) ?? []) {
    const day = /-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)?.[1];
    const size = day ? attempt(() => statSync(path.join(dir!, name)).size) : undefined;
    if (day && size !== undefined) files.push({ day, size });
  }
  const some = files.length > 0;
  const oldest = files.map((f) => f.day).sort()[0];
  const row = (
    name: keyof typeof LOG_LIMITS,
    unit: string,
    current: number | undefined,
    whenReached: string,
  ): LimitRow => ({
    name: `log.${name}`,
    value: LOG_LIMITS[name],
    unit,
    ...use(current),
    default: LOG_LIMITS[name],
    ...code('reference/log'),
    whenReached,
  });
  return [
    row(
      'maxAgeDays',
      'days',
      some ? Math.floor((nowMs - Date.parse(oldest!)) / 86_400_000) : undefined,
      'older log files are deleted',
    ),
    row(
      'maxDirBytes',
      'bytes',
      some ? files.reduce((n, f) => n + f.size, 0) : undefined,
      'the oldest log files are deleted',
    ),
    row(
      'maxFileBytes',
      'bytes',
      some ? Math.max(...files.map((f) => f.size)) : undefined,
      'that file takes no more records that day',
    ),
  ];
}

function testRows(vars: Record<string, string | undefined>): LimitRow[] {
  const workers = resolveMaxWorkers(vars);
  const slots = attempt(() => listVerifySlots(verifySlotsRoot(vars)).filter((s) => s.alive).length);
  const timeout = (name: string, ms: number, module: string, whenReached: string): LimitRow => ({
    name,
    value: ms,
    unit: 'ms',
    ...use(undefined),
    default: ms,
    ...code(module),
    whenReached,
  });
  return [
    {
      name: 'vitest workers',
      value: workers,
      unit: 'workers',
      ...use(undefined),
      default: resolveMaxWorkers({}),
      // An override the preset accepts is one that reads back as the value in force.
      ...(Number(vars.AI_SDLC_VITEST_MAX_WORKERS) === workers
        ? env('AI_SDLC_VITEST_MAX_WORKERS')
        : code('pipeline-cli/shared/vitest-limits')),
      whenReached: 'further test files wait for a free worker',
    },
    {
      name: 'verify slots',
      value: VERIFY_SLOT_COUNT,
      unit: 'runs',
      ...use(slots),
      default: VERIFY_SLOT_COUNT,
      ...code('runtime/verify-slots'),
      whenReached: 'the next verify run waits for a slot',
    },
    timeout(
      'test timeout',
      VITEST_TEST_TIMEOUT_MS,
      'pipeline-cli/shared/vitest-limits',
      'the test fails',
    ),
    timeout(
      'verify timeout',
      DEFAULT_VERIFY_TIMEOUT_MS,
      'steps/verify-commands',
      'the verify command is ended and the run is red',
    ),
    timeout(
      'agent timeout',
      DEFAULT_AGENT_TIMEOUT_MS,
      'harness-defaults',
      'the agent run is ended',
    ),
  ];
}

function budgetRows(boardDir: string, budget: BudgetStatus | undefined): LimitRow[] {
  const margins = resolveMargins(boardDir);
  const config = boardConfig(boardDir).budget;
  const windows: Array<[WindowName, string, string, number]> = [
    ['sevenDay', 'budget pacer 7d', 'marginPoints', DEFAULT_SEVEN_DAY_MARGIN],
    ['fiveHour', 'budget pacer 5h', 'fiveHourMarginPoints', DEFAULT_FIVE_HOUR_MARGIN],
  ];
  return windows.map(([window, name, key, fallback]) => {
    const pace = budget?.[window];
    return {
      name,
      value: margins[window],
      unit: 'points above the line',
      ...use(pace?.ahead),
      default: fallback,
      ...(config?.[key] === margins[window]
        ? file(configPath(boardDir))
        : code('hierarchy/budget')),
      whenReached: 'new claims are held until the burn is back under the line',
      ...(pace
        ? {
            detail: `used ${pace.utilization.toFixed(1)}%, line ${pace.line.toFixed(1)}%${pace.overridden ? ', override active' : ''}`,
          }
        : {}),
    };
  });
}

function quotaRow(boardDir: string, vars: Record<string, string | undefined>, now: Date): LimitRow {
  const raw = vars.AI_SDLC_GH_QUOTA_FLOOR;
  const floor = parseQuotaFloor(raw);
  const fromEnv = raw !== undefined && raw.trim() !== '' && Number(raw) === floor;
  return {
    name: 'github quota floor',
    value: floor,
    unit: 'requests remaining',
    ...use(
      attempt(() => lowestRemaining(ledgerQuota(readGhCallsTail(ghCallsPath(boardDir)), now))),
    ),
    default: DEFAULT_QUOTA_FLOOR,
    ...(fromEnv ? env('AI_SDLC_GH_QUOTA_FLOOR') : code('hierarchy/gh-calls')),
    whenReached: 'under it, the dispatch tick skips its GitHub reads',
  };
}

/** AISDLC-1739: where the control service raises a warning about the host. None holds work. */
function warningRows(root: string, resources: ResourceSnapshot | undefined): LimitRow[] {
  const t = HOST_WARNING_THRESHOLDS;
  const disk = attempt(() => statfsSync(root));
  const row = (name: string, value: number, unit: string, current?: number | null): LimitRow => ({
    name: `warning.${name}`,
    value,
    unit,
    ...use(current),
    default: value,
    ...code('hierarchy/host-warnings'),
    whenReached: 'a warning in the desktop app and a watchdog gap; nothing is stopped',
  });
  return [
    row(
      'diskFree',
      t.diskFreePercent,
      '% free, under',
      disk && disk.blocks > 0 ? Math.round((disk.bavail / disk.blocks) * 100) : undefined,
    ),
    row('memoryWithSwap', MIN_AVAILABLE_BYTES, 'bytes available, under', resources?.availableBytes),
    row('load', t.loadPerCore * (resources?.cpus ?? os.cpus().length), 'load', resources?.loadAvg1),
    row('processLaunches', t.launches, 'launches since the host started'),
    row('launchdJobSilent', t.jobSilentMs, 'ms'),
  ];
}

/** Every limit of one project. Reads only. */
export function readLimits(target: ReadTarget, opts: LimitsOptions = {}): LimitsRead {
  const deps = readDeps(target, opts.run);
  const { boardDir, cwd: root } = deps;
  const vars = opts.env ?? process.env;
  const now = opts.now ?? clockNow();
  const resources = attempt(opts.resources ?? deps.resources);
  const budget = attempt(() => budgetStatus(boardDir, now.getTime()));
  return {
    measuredAt: now.toISOString(),
    rows: [
      ...executorRows(boardDir, now.getTime(), vars, budget, resources),
      resourceGateRow(root),
      ...diskRows(boardDir, opts.home ?? os.homedir()),
      ...logRows(vars, opts.home ?? os.homedir(), now.getTime()),
      ...testRows(vars),
      ...budgetRows(boardDir, budget),
      quotaRow(boardDir, vars, now),
      ...warningRows(root, resources),
    ],
  };
}
