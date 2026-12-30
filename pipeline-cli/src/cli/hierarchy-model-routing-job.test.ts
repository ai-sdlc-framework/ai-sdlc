/** The model routing tick job (AISDLC-1934): price refresh, routing revert, routing proposal. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  writeRoster,
  type CommandRunner,
  type HierarchyDeps,
  type IdentityDeps,
} from '../hierarchy/index.js';
import { runDailyPriceRefresh } from '../orchestrator/price-refresh.js';
import { runWeeklyRoutingProposal } from '../orchestrator/routing-proposal.js';
import { runRoutingReverts } from '../orchestrator/routing-revert.js';
import { resolveModel } from '../routing/resolve-model.js';
import { overridesPath } from '../routing/overrides.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runHierarchyCli } from './hierarchy.js';

vi.mock('../orchestrator/capability-liveness.js', () => ({
  runCapabilityLiveness: vi.fn(() => ({ degraded: [], filed: [] })),
}));
vi.mock('../dispatch/board-recovery.js', async (original) => ({
  ...(await original<typeof import('../dispatch/board-recovery.js')>()),
  launchBoardBackupDetached: vi.fn(),
}));
vi.mock('../orchestrator/price-refresh.js', async (original) => {
  const real = await original<typeof import('../orchestrator/price-refresh.js')>();
  return { ...real, runDailyPriceRefresh: vi.fn(real.runDailyPriceRefresh) };
});
vi.mock('../orchestrator/routing-proposal.js', async (original) => {
  const real = await original<typeof import('../orchestrator/routing-proposal.js')>();
  return { ...real, runWeeklyRoutingProposal: vi.fn(real.runWeeklyRoutingProposal) };
});
vi.mock('../orchestrator/routing-revert.js', async (original) => {
  const real = await original<typeof import('../orchestrator/routing-revert.js')>();
  return { ...real, runRoutingReverts: vi.fn(real.runRoutingReverts) };
});

const TABLE = `
apiVersion: ai-sdlc.io/v1alpha1
kind: ModelRouting
spec:
  strength: [sonnet, opus]
  cells:
    developer:
      '*': { model: sonnet, previousModel: opus, evidence: evidence/developer.json }
    security-reviewer:
      '*': { model: opus }
`;
const REPO_ID = 'repo-id-1';

let tmp: string;
let board: string;
let artifacts: string;
let logs: string[];
let spawned: string[][];

const identity: IdentityDeps = {
  readSessions: () => [
    { name: 'operator-dispatch', role: 'operator-dispatch', pid: 400, status: 'running' },
  ],
  parentPid: (pid) => (pid === 500 ? 400 : null),
  comm: (pid) => (pid === 400 ? 'claude' : 'zsh'),
  startPid: 500,
};

const run: CommandRunner = () => ({ status: 1, stdout: '', stderr: '' });

const deps = (): Partial<HierarchyDeps> => ({
  run,
  resolveRoot: (c) => c,
  loadPolicy: () => ({ forcePushMode: 'lease', operational: [] }),
  env: {},
  boardDir: board,
  registryDir: path.join(tmp, 'sessions'),
  settingsFiles: [path.join(tmp, 'settings.json')],
  userSettingsFile: path.join(tmp, 'settings.json'),
  resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
  log: (l) => logs.push(l),
  sleep: async () => {},
  pollAttempts: 1,
});

type Extras = NonNullable<Parameters<typeof runHierarchyCli>[2]>;

const extras = (over: Extras = {}): Extras => ({
  identity,
  lease: { forcePushMode: 'never', protectedBranches: [], ownWorktree: () => 'none' },
  operational: new Set(),
  enqueue: () => [],
  usageIngest: () => {},
  detachTickJobs: (args) => {
    spawned.push(args);
    return process.pid;
  },
  ...over,
});

/** One tick, then the job it started. Returns both exit codes. */
async function tickAndJob(modelRouting: Extras['modelRouting']): Promise<[number, number]> {
  const tick = await runHierarchyCli(
    ['tick', '--worker', 'operator-dispatch', '--work-dir', tmp],
    deps(),
    extras(),
  );
  const started = spawned.filter((a) => a[1] === 'model-routing');
  expect(started).toHaveLength(1);
  const job = await runHierarchyCli(
    ['tick-job', 'model-routing', '--work-dir', tmp, '--ticket', started[0]!.at(-1) as string],
    deps(),
    extras({ modelRouting }),
  );
  return [tick, job];
}

const priceRefresh = (fail = false) => ({
  usageDir: path.join(tmp, 'usage'),
  dir: path.join(tmp, 'usage'),
  sources: fail
    ? [
        {
          name: 'down',
          fetchPrices: async (): Promise<never> => {
            throw new Error('offline');
          },
        },
      ]
    : [],
});

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'model-routing-job-'));
  board = path.join(tmp, 'dispatch');
  artifacts = path.join(tmp, '.ai-sdlc', 'artifacts');
  logs = [];
  spawned = [];
  vi.stubEnv('ARTIFACTS_DIR', artifacts);
  mkdirSync(board, { recursive: true });
  mkdirSync(artifacts, { recursive: true });
  writeRoster(board, {
    schemaVersion: 'v1',
    sessions: [
      {
        role: 'operator-dispatch',
        name: 'operator-dispatch',
        tmuxSession: 'ai-sdlc-hierarchy',
        tmuxWindow: 'operator-dispatch',
        paneId: '%3',
        pid: 1,
        model: 'sonnet',
        permissionMode: 'bypassPermissions',
        startedAt: '2026-09-30T12:00:00.000Z',
        status: 'running',
      },
    ],
  });
  vi.mocked(runDailyPriceRefresh).mockClear();
  vi.mocked(runWeeklyRoutingProposal).mockClear();
  vi.mocked(runRoutingReverts).mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  removeFixtureDir(tmp);
});

describe('model routing tick job', () => {
  it('is started by one tick and calls all three functions', async () => {
    expect(await tickAndJob({ priceRefresh: priceRefresh() })).toEqual([0, 0]);
    expect(runDailyPriceRefresh).toHaveBeenCalledTimes(1);
    expect(runRoutingReverts).toHaveBeenCalledTimes(1);
    expect(runWeeklyRoutingProposal).toHaveBeenCalledTimes(1);
  });

  it('leaves the tick green and reports pricing.feed degraded when the price source fails', async () => {
    expect(await tickAndJob({ priceRefresh: priceRefresh(true) })).toEqual([0, 0]);
    const state = JSON.parse(
      readFileSync(path.join(artifacts, '_capabilities', 'state.json'), 'utf-8'),
    ) as { capabilities: Record<string, { lastOutcome: string }> };
    expect(state.capabilities['pricing.feed']?.lastOutcome).toBe('degraded');
  });

  it('writes an override that changes what resolveModel returns', async () => {
    mkdirSync(path.join(artifacts, 'evidence'), { recursive: true });
    writeFileSync(
      path.join(artifacts, 'evidence', 'developer.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        repoId: REPO_ID,
        generatedAt: '2026-09-10T00:00:00.000Z',
        cell: { role: 'developer', model: 'sonnet', taskClass: 'chore' },
        row: { tasks: 40, approved: 32 },
      }),
    );
    const readBaseTable = (): string => TABLE;
    const resolve = () => resolveModel({ role: 'developer', workDir: tmp, readBaseTable });
    expect(resolve().model).toBe('sonnet');

    await tickAndJob({
      priceRefresh: priceRefresh(),
      routingDeps: { readBaseTable, newDecisionId: () => 'DEC-0001' },
      collectEvidence: async () =>
        ({
          card: {
            rows: [
              { role: 'developer', model: 'sonnet', taskClass: 'chore', tasks: 30, approved: 15 },
            ],
            noOutcome: 0,
            noOutcomeTaskIds: [],
            minTasks: 30,
          },
          minTasks: 30,
          repoId: REPO_ID,
          legacyRecords: 0,
          unavailableRecords: 0,
        }) as never,
    });

    expect(resolve()).toMatchObject({ model: 'opus', reason: 'override' });
    const file = JSON.parse(readFileSync(overridesPath(artifacts), 'utf-8')) as {
      overrides: Array<{ reason?: string }>;
    };
    expect(file.overrides[0]?.reason).toBeTruthy();
  });
});
