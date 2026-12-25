/**
 * The number of processes an idle dispatch tick starts (AISDLC-1738). Every program is reached
 * through a `PATH` directory of counting wrappers, so calls made inside shell scripts count too;
 * each detached tick job counts as one. `gh` and `tmux` are fakes: no tmux server is touched.
 */
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  createSystemRunner,
  writeRoster,
  type HierarchyDeps,
  type IdentityDeps,
  type RosterEntry,
} from '../hierarchy/index.js';
import { runHierarchyCli } from './hierarchy.js';

vi.mock('../orchestrator/capability-liveness.js', () => ({
  runCapabilityLiveness: vi.fn(() => ({ degraded: [], filed: [] })),
}));

/** Lower it when a change saves processes; raising it needs a reason in the pull request. */
const IDLE_TICK_PROCESSES = 30;

const PLUGIN_ROOT = fileURLToPath(new URL('../../../ai-sdlc-plugin', import.meta.url));
const TOOLS = ['git', 'bash', 'sh', 'node', 'ps', 'dirname', 'sort', 'grep', 'sed', 'head', 'wc'];
const FAKES: Record<string, string> = { gh: 'echo "[]"', tmux: 'exit 0', launchctl: 'exit 1' };

let tmp: string;
let repo: string;
let board: string;
let log: string;
let jobs: string[][];

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });

function wrappers(dir: string): void {
  mkdirSync(dir);
  const bodies: Record<string, string> = { ...FAKES };
  for (const tool of TOOLS) {
    const real = execFileSync('/bin/sh', ['-c', `command -v ${tool}`], {
      encoding: 'utf-8',
    }).trim();
    bodies[tool] = `exec "${real}" "$@"`;
  }
  for (const [name, body] of Object.entries(bodies)) {
    const file = path.join(dir, name);
    writeFileSync(file, `#!/bin/sh\necho "${name} $1 $2" >> "${log}"\n${body}\n`);
    chmodSync(file, 0o755);
  }
}

const entry = (role: RosterEntry['role']): RosterEntry => ({
  role,
  name: role,
  tmuxSession: 'ai-sdlc-hierarchy',
  tmuxWindow: role,
  paneId: '%3',
  pid: 1,
  model: 'sonnet',
  permissionMode: 'bypassPermissions',
  startedAt: '2026-09-30T12:00:00.000Z',
  status: 'running',
});

const identity: IdentityDeps = {
  readSessions: () => [
    { name: 'operator-dispatch', role: 'operator-dispatch', pid: 400, status: 'running' },
  ],
  parentPid: (pid) => (pid === 500 ? 400 : null),
  comm: (pid) => (pid === 400 ? 'claude' : 'zsh'),
  startPid: 500,
};

async function cli(argv: string[]): Promise<void> {
  const overrides: Partial<HierarchyDeps> = {
    run: createSystemRunner(),
    cwd: repo,
    boardDir: board,
    env: { PATH: process.env.PATH, HOME: tmp, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
    registryDir: path.join(tmp, 'sessions'),
    settingsFiles: [path.join(tmp, 'settings.json')],
    userSettingsFile: path.join(tmp, 'settings.json'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
    log: () => {},
    sleep: async () => {},
    pollAttempts: 1,
  };
  const code = await runHierarchyCli(argv, overrides, {
    identity,
    usageIngest: () => {},
    boardBackup: () => {},
    // The reconcile pass is its own process with its own count.
    reconcileNow: () => {},
    landEligible: async () => ({ landed: [], refused: [] }),
    detachTickJobs: (args) => {
      jobs.push(args);
      return process.pid;
    },
  });
  expect(code).toBe(0);
}

/** One tick and the jobs it started, as the installed CLI runs them. */
async function tick(): Promise<string[]> {
  writeFileSync(log, '');
  jobs = [];
  await cli(['tick', '--worker', 'operator-dispatch', '--work-dir', repo]);
  const started = jobs;
  for (const args of started) {
    appendFileSync(log, `node ${args[0]} ${args[1]}\n`);
    await cli([...args, '--work-dir', repo]);
  }
  return readFileSync(log, 'utf-8').split('\n').filter(Boolean);
}

beforeEach(() => {
  for (const key of Object.keys(process.env)) {
    if (/^(GIT_|AI_SDLC_|CLAUDE_)/.test(key)) vi.stubEnv(key, undefined);
  }
  tmp = realpathSync(mkdtempSync(path.join(tmpdir(), 'idle-tick-')));
  repo = path.join(tmp, 'repo');
  board = path.join(repo, '.ai-sdlc', 'dispatch');
  log = path.join(tmp, 'spawns.log');
  git(tmp, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  git(tmp, 'clone', '-q', 'origin.git', 'repo');
  for (const [k, v] of [
    ['user.email', 't@example.com'],
    ['user.name', 't'],
    ['commit.gpgsign', 'false'],
    ['core.hooksPath', '/dev/null'],
  ]) {
    git(repo, 'config', k as string, v as string);
  }
  git(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  writeFileSync(path.join(repo, '.gitignore'), '.worktrees/\n.ai-sdlc/\nartifacts/\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'init');
  git(repo, 'push', '-q', 'origin', 'main');
  for (const n of [1, 2, 3]) {
    git(repo, 'worktree', 'add', '-q', `.worktrees/aisdlc-${n}`, '-b', `ai-sdlc/aisdlc-${n}`);
  }
  mkdirSync(board, { recursive: true });
  writeRoster(board, {
    schemaVersion: 'v1',
    sessions: [entry('operator-dispatch'), entry('planner')],
  });
  const bin = path.join(tmp, 'bin');
  wrappers(bin);
  vi.stubEnv('PATH', [bin, '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':'));
  vi.stubEnv('HOME', tmp);
});

afterEach(() => {
  vi.unstubAllEnvs();
  removeFixtureDir(tmp);
});

describe('an idle dispatch tick', () => {
  it(`starts at most ${IDLE_TICK_PROCESSES} processes`, async () => {
    await tick();
    await tick();
    const spawned = await tick();
    expect(spawned.length, spawned.join('\n')).toBeLessThanOrEqual(IDLE_TICK_PROCESSES);
    expect(spawned).not.toContainEqual(expect.stringMatching(/^bash /));
  }, 60_000);
});
