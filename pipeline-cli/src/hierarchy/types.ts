/**
 * Types shared by the session-hierarchy bootstrap (`cli-hierarchy`).
 *
 * Roster schema: spec/schemas/hierarchy-roster.v1.schema.json
 */

import type { EventEmitter } from './emit.js';
import type { LaunchProfile } from '../routing/default-table.js';

/** Tier a session belongs to. */
export type HierarchyRole = 'planner' | 'operator-dispatch' | 'executor';

/** Lifecycle of a roster entry. */
export type RosterStatus = 'starting' | 'running';

/** Names one role's sessions load (AISDLC-1740). An absent setting keeps the harness default. */
export interface RoleLoadout {
  mcpServers?: string[];
  plugins?: Record<string, boolean>;
  connectors?: boolean;
}

/** One started session. Matches the roster schema's `session` definition. */
export interface RosterEntry {
  role: HierarchyRole;
  /**
   * Project the session belongs to (the repository basename unless `--project` was
   * given). Absent only in rosters written before project scoping; the reader fills
   * it in with the repository basename.
   */
  project?: string;
  /** Task a spawned (ephemeral) executor serves (RFC-0059); absent on static entries. */
  taskId?: string;
  name: string;
  tmuxSession: string;
  tmuxWindow: string;
  paneId: string;
  pid: number;
  model: string;
  permissionMode: string;
  /** Name of the launch profile the session started with (AISDLC-1151); absent when none. */
  launchProfile?: string;
  /** The loadout the session started with (AISDLC-1740); absent when it was the default. */
  loadout?: RoleLoadout;
  startedAt: string;
  /** Full Node version `up` activated for the session (AISDLC-906); absent when not pinned. */
  nodeVersion?: string;
  status: RosterStatus;
}

/** Contents of `.ai-sdlc/dispatch/hierarchy.json`. */
export interface Roster {
  schemaVersion: 'v1';
  sessions: RosterEntry[];
}

/** Result of one external command. */
export interface CommandResult {
  /** Exit status, or null when the process could not be spawned or was signalled. */
  status: number | null;
  stdout: string;
  stderr: string;
  /** True when the runner killed the process for exceeding `timeoutMs` (AISDLC-1255). */
  timedOut?: boolean;
}

/**
 * Injectable command runner. Every tmux and `claude` invocation goes through
 * one, so tests never touch a real tmux server or start a real session.
 * Arguments are passed as an argv array and are never interpreted by a shell.
 */
export type CommandRunner = (
  file: string,
  args: readonly string[],
  options?: { cwd?: string; timeoutMs?: number },
) => CommandResult;

/**
 * A command runner that waits for the process asynchronously. Used for commands
 * that can run for a long time and must be killed as a whole process group.
 */
export type AsyncCommandRunner = (
  file: string,
  args: readonly string[],
  options?: { cwd?: string; timeoutMs?: number },
) => Promise<CommandResult>;

/** Entry of the harness session registry (one JSON file per live session). */
export interface RegistrySession {
  pid: number;
  name: string;
  /** Epoch milliseconds the session started. */
  startedAt: number;
  /** Harness-reported state, typically `busy` or `idle`. */
  status: string;
  cwd?: string;
  /** Harness session id; names the transcript file (AISDLC-1066). */
  sessionId?: string;
  /** The process start time the harness recorded (`ps -o lstart`); tells a reused pid apart (AISDLC-1392). */
  procStart?: string;
  /** The unix socket path the session listens on, e.g. `/tmp/cc-socks/<pid>.sock`. */
  messagingSocketPath?: string;
}

/** A point-in-time view of machine headroom used by the resource gate. */
export interface ResourceSnapshot {
  /** Available memory in bytes, or null when it cannot be measured. */
  availableBytes: number | null;
  loadAvg1: number;
  cpus: number;
  /** Summed CPU time counters, for the idle CPU readings of the tick (AISDLC-1808). */
  cpuTimes?: CpuTimes;
}

/** `os.cpus()` times summed over all cores, in milliseconds since boot. */
export interface CpuTimes {
  idle: number;
  total: number;
}

/** Everything the bootstrap needs from the outside world, injected for tests. */
export interface HierarchyDeps {
  /** Runs tmux and the `claude` command line. */
  run: CommandRunner;
  /** Directory of the dispatch board (holds the roster and `inflight/`). */
  boardDir: string;
  /** Working directory the sessions start in (the repository root). */
  cwd: string;
  /** Directory of the harness session registry. */
  registryDir: string;
  /** Settings files in precedence order, lowest first. */
  settingsFiles: readonly string[];
  /** Settings file named in the instructions when the inbound setting is missing. */
  userSettingsFile: string;
  /** Machine headroom probe for the resource gate. */
  resources: () => ResourceSnapshot;
  /** Overrides `hierarchy.resourceGate` from the config (tests); absent reads the config. */
  resourceGate?: boolean;
  /** Environment. */
  env: NodeJS.ProcessEnv;
  /** Clock. */
  now: () => Date;
  /** Delay between registry polls. */
  sleep: (ms: number) => Promise<void>;
  /** Writes one line of user-facing output. */
  log: (line: string) => void;
  /**
   * Runs one interactive tmux command with the terminal's stdio inherited
   * (`attach-session` or `switch-client`); `args` is the tmux argv, for example
   * `['attach-session', '-t', '=planner']`. Returns the exit code.
   */
  attach: (args: readonly string[]) => number;
  /** Test injection: the routing table text for the model fallback (AISDLC-1364); absent reads the base ref. */
  readRoutingTable?: (workDir: string, baseRef: string) => string | null;
  /** Name of the `claude` executable. */
  claudeBin: string;
  /** Poll attempts and spacing when waiting for the registry or for a window to close. */
  pollAttempts: number;
  pollIntervalMs: number;
  /** Absolute path of the running `cli-hierarchy.mjs`, written into generated VS Code tasks. Absent: `process.argv[1]`. */
  binPath?: string;
  /** The real user's home directory the watchdog job may install under (AISDLC-1578). Absent: `os.homedir()`. */
  realHome?: string;
  /** Liveness probe for a pid, used by the cross-project collision check. Absent: `process.kill(pid, 0)`. */
  /** Whether 127.0.0.1:<port> can be bound (webhook port selection); default probes with node. */
  isPortFree?: (port: number) => boolean;
  /** Spawns the detached webhook receiver; default spawns `cli-hierarchy webhook serve`. */
  spawnWebhook?: (file: string, args: readonly string[]) => void;
  /** Whether a file is an executable regular file (forwarder `gh` lookup). Absent: `fs.accessSync(X_OK)`. */
  isExecutable?: (file: string) => boolean;
  /** Blocks for `ms` (forwarder start settle). Absent: `Atomics.wait`. */
  sleepMs?: (ms: number) => void;
  isAlive?: (pid: number) => boolean;
  /** Identifier of the build this CLI runs (AISDLC-1780). Absent: a hash of the loaded code. */
  buildId?: () => string | undefined;
  /** Asks the listener on a port who it is (`/health`); undefined when it does not answer (AISDLC-1349). */
  probeWebhookIdentity?: (
    port: number,
  ) =>
    | { repo: string | null; boardDir: string }
    | { failure: 'refused' | 'timeout' | 'wrong-answer' }
    | undefined;
  /** Whether nvm has the given node version installed. Absent: looks under `$NVM_DIR/versions/node`. */
  nodeInstalled?: (version: string) => boolean;
  /** Parent of a process, or null when unreadable (register's pane ancestry check). Absent: `ps`. */
  parentPid?: (pid: number) => number | null;
  /** Starts the detached reconcile scheduler and returns its pid. Absent: a real detached spawn. */
  spawnScheduler?: (file: string, args: readonly string[]) => number | undefined;
  /** Sends SIGTERM to a pid when `restart --all` stops the scheduler or receiver. Absent: the default SIGTERM via `process.kill`. */
  killProcess?: (pid: number) => void;
  /** Records orchestrator events (session started, context cleared). Absent: nothing is recorded. */
  emit?: EventEmitter;
  /** Resolves a launch profile by name (AISDLC-1151). Absent: read from `.ai-sdlc/model-routing.yaml` on the base ref. */
  resolveLaunchProfile?: (name: string) => LaunchProfile | undefined;
  /** Resolves the repository root `cwd` belongs to, or null (AISDLC-664.6). Absent: the verified git main checkout. */
  resolveRoot?: (cwd: string) => string | null;
  /** Loads the dispatch policy the executors will see (AISDLC-664.6). Absent: read from the verified main checkout. */
  loadPolicy?: (root: string) => {
    forcePushMode: string;
    operational: Iterable<string>;
    allowMerge?: string;
    mergeAuthors?: readonly string[];
  };
}

/**
 * Name of the single tmux session that hosted every hierarchy window in the old
 * layout. New rosters use one session per agent; this name is kept only so rosters
 * written by the old layout can still be stopped, inspected and attached.
 */
export const HIERARCHY_TMUX_SESSION = 'ai-sdlc-hierarchy';
