import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  SERVICE_HEARTBEAT_MS,
  SERVICE_STATE_FILE,
  readRegistry,
  removeServiceState,
  writeServiceState,
} from '@ai-sdlc/pipeline-cli/control-registry';
import { readBuildInfo, updateView } from '@ai-sdlc/pipeline-cli/self-update-state';
import {
  HOST_WARNINGS_FILE,
  hostWarningText,
  readTranscriptStatus,
  refreshTranscriptSize,
  TRANSCRIPT_MEASURE_INTERVAL_MS,
} from '@ai-sdlc/pipeline-cli/hierarchy';
import {
  CONTRACT_VERSION,
  DEFAULT_PORT,
  LOOPBACK_ADDRESS,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  calls,
  isCallName,
  terminalCallNames,
  writeCallNames,
  type TerminalCallName,
  type TerminalFrame,
  requestFrame,
  type ControlEvent,
  type ErrorCode,
  ERROR_REASONS,
  type ErrorReason,
  type EventSource,
  type ResourceSpan,
} from '@ai-sdlc/control-contract';
import { StoreReadUnsupportedError } from '@ai-sdlc/pipeline-cli/knowledge';
import { createFileLog, type FileLog } from '@ai-sdlc/reference/log';
import { now } from './clock.js';
import { authorize, chooseProtocol } from './auth.js';
import { handlers, type HandlerContext, type ProjectCallName } from './handlers.js';
import { addProject, operatorIdentity, setTranscripts } from './writes.js';
import { createResearchNotifier, type ResearchNotifierOptions } from './research-notify.js';
import { generateToken, defaultTokenFile, writeTokenFile } from './token.js';
import { startWatcher, type WatchDirectory, type Watcher } from './watcher.js';
import { isViewFile } from './view-files.js';
import { createReadCache, type ReadCache } from './read-cache.js';
import { createTerminals, type TerminalOptions } from './terminal.js';
import { readRecentSamples, readResources } from './resource-history.js';
import { createWarningMonitor, type WarningSystem } from './warnings.js';
import { startSampler, type SamplerOptions, type TimedSample } from './sampler.js';

export interface ControlServiceOptions {
  /** A project the service serves, by its root, besides the registered ones. */
  projectRoot?: string;
  /** The name events carry for `projectRoot`; defaults to the root's directory name. */
  projectId?: string;
  /**
   * The project registry (a file listing project roots). Read at every request, so a project
   * registered while the service runs is served from its next call. The service never scans the disk.
   */
  registryFile?: string;
  /** 0 picks a free port. Default {@link DEFAULT_PORT}. */
  port?: number;
  /** Where the token is written. Default: the user's configuration directory. */
  tokenFile?: string;
  /** Quiet time that closes a burst of file changes. Default 100 ms. */
  debounceMs?: number;
  /** Replaces the file system watcher (tests). */
  watch?: WatchDirectory;
  /** A client whose socket holds more unsent bytes than this misses events and sees a gap. */
  maxBufferedBytes?: number;
  /** Replaces the process runner of the hierarchy reads (tests). */
  run?: HandlerContext['run'];
  /** Replaces `git` in the worktree diff reads (tests). */
  git?: HandlerContext['git'];
  /** Home directory the memory folder is resolved from (tests). */
  home?: string;
  /** Who a write is recorded for; default: the local operator (`operatorIdentity`). */
  operator?: string;
  /** Replaces the seam functions the write calls reach (tests). */
  seam?: HandlerContext['seam'];
  /** Replaces the program launcher of the two launch calls (tests). */
  launch?: HandlerContext['launch'];
  /** Replaces the platform the launch calls choose their program by (tests). */
  platform?: HandlerContext['platform'];
  /** Replaces the tmux socket the Terminal app attaches through (tests). */
  tmuxSocket?: HandlerContext['tmuxSocket'];
  /** Replaces the pseudo-terminal library, the limits or the environment of the terminals (tests). */
  terminal?: TerminalOptions;
  /** Replaces the window or the log of the research notice (tests). */
  researchNotify?: ResearchNotifierOptions;
  /** Replaces the shared log file (tests). */
  log?: FileLog;
  /** Replaces the interval, the readings or the clock of the resource sampler (tests). */
  sampler?: SamplerOptions;
  /** Replaces the build record read at start, and the checkout it stands for (tests). */
  build?: { infoFile: string; checkout: string };
  /** Replaces the disk, launchd and watchdog readings of the host warnings (tests). */
  warnings?: WarningSystem;
}

export interface ServedProject {
  id: string;
  root: string;
  available: boolean;
}

interface Served extends ServedProject {
  ctx?: HandlerContext;
  seq: number;
  watcher?: Watcher;
  cache: ReadCache;
}

export interface ControlService {
  /** The loopback address the server is bound to, as the socket reports it. */
  address: { address: string; port: number };
  token: string;
  tokenFile: string;
  /** The name of the first project served, or '' when there is none. */
  projectId: string;
  /** The sequence number of the last event sent for a project (default: the first); 0 before the first. */
  lastSeq(project?: string): number;
  /** The projects served now, available or not. */
  projects(): ServedProject[];
  /** The resource samples of the last hour, oldest first. */
  samples(): TimedSample[];
  /** Refuses new write calls and resolves when those in progress are answered. */
  drain(): Promise<void>;
  close(): Promise<void>;
}

function serviceVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** The running build: what it was built from, and the checkout it runs from. */
function runningBuild(build: ControlServiceOptions['build']) {
  const packageDir = fileURLToPath(new URL('..', import.meta.url));
  const checkout = build?.checkout ?? path.dirname(path.resolve(packageDir));
  const info = readBuildInfo(build?.infoFile ?? path.join(packageDir, 'dist', 'build-info.json'));
  return { ...info, ...(existsSync(path.join(checkout, '.git')) ? { checkout } : {}) };
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

/**
 * Starts the service for the projects it is given: `projectRoot` and every root of the registry. It
 * listens on the loopback address only; a new token is generated and written (mode 0600) at every
 * start; every connection passes `authorize` before it is upgraded; only the closed set of write calls
 * (`writeCallNames`) changes state, each through a seam function of pipeline-cli. Every call
 * and every event names its project; a project's events are numbered by its own sequence.
 */
export async function startControlService(opts: ControlServiceOptions): Promise<ControlService> {
  const tokenFile = opts.tokenFile ?? defaultTokenFile();
  const token = generateToken();
  const version = serviceVersion();
  const operator = opts.operator ?? operatorIdentity();
  const home = opts.home ?? os.homedir();
  const researchNotifier = createResearchNotifier(opts.researchNotify);
  const maxBuffered = opts.maxBufferedBytes ?? 1024 * 1024;
  let boundPort = 0;
  const running = runningBuild(opts.build);
  const writesInProgress = new Set<Promise<unknown>>();
  let draining = false;
  let closing = false;
  // The service serves several projects, so a record names one only when it is about one.
  const log = opts.log ?? createFileLog('control-service', { projectRoot: null });

  const served = new Map<string, Served>();
  const terminals = createTerminals({ platform: opts.platform, ...opts.terminal });

  function canonical(root: string): string {
    const abs = path.resolve(root);
    try {
      return realpathSync(abs);
    } catch {
      return abs;
    }
  }

  function baseName(root: string): string {
    return path.basename(root) || root;
  }

  /** Brings the served set in line with the registry: starts, stops and renames nothing else. */
  function sync(): void {
    if (closing) return;
    const wanted: { root: string; id?: string }[] = [];
    if (opts.projectRoot) wanted.push({ root: canonical(opts.projectRoot), id: opts.projectId });
    if (opts.registryFile) {
      for (const r of readRegistry(opts.registryFile)) {
        const root = canonical(r);
        if (!wanted.some((w) => w.root === root)) wanted.push({ root });
      }
    }
    const taken = new Set<string>();
    const ids = new Map<string, string>();
    for (const w of wanted) {
      let id = w.id ?? baseName(w.root);
      if (taken.has(id))
        id = `${id}-${createHash('sha1').update(w.root).digest('hex').slice(0, 8)}`;
      taken.add(id);
      ids.set(w.root, id);
    }
    for (const [root, p] of served) {
      if (!ids.has(root)) {
        p.watcher?.close();
        served.delete(root);
      }
    }
    for (const w of wanted) {
      const id = ids.get(w.root)!;
      const available = existsSync(w.root);
      let p = served.get(w.root);
      if (!p) {
        p = { id, root: w.root, available, seq: 0, cache: createReadCache() };
        served.set(w.root, p);
      }
      p.id = id;
      p.available = available;
      if (!available) {
        p.watcher?.close();
        p.watcher = undefined;
        p.cache.clear();
        p.ctx = undefined;
        continue;
      }
      p.ctx = {
        projectRoot: w.root,
        projectId: id,
        serviceVersion: version,
        contractVersion: CONTRACT_VERSION,
        run: opts.run,
        git: opts.git,
        home: opts.home,
        operator,
        seam: opts.seam,
        launch: opts.launch,
        platform: opts.platform,
        tmuxSocket: opts.tmuxSocket,
        researchNotifier,
      };
      if (!p.watcher) p.watcher = watchProject(p);
    }
  }

  function emit(p: Served, source: EventSource): void {
    p.seq += 1;
    const event: ControlEvent = { type: 'changed', project: p.id, seq: p.seq, source };
    const text = JSON.stringify({ kind: 'event', event });
    for (const ws of wss.clients) {
      // A client that cannot keep up misses this event; its next one shows the gap.
      if (ws.readyState === ws.OPEN && ws.bufferedAmount <= maxBuffered) ws.send(text);
    }
  }

  /** Events: one per burst of changes to what a view reads under a source, numbered per project. */
  function watchProject(p: Served): Watcher {
    return startWatcher({
      debounceMs: opts.debounceMs,
      watch: opts.watch,
      onChange: (source: EventSource) => emit(p, source),
      onDirty: (source: EventSource) => p.cache.clear(source),
      targets: [
        {
          source: 'board',
          dir: path.join(p.root, '.ai-sdlc', 'dispatch'),
          accepts: (rel) => isViewFile('board', rel),
        },
        // Board reads show task titles and what is done on main; no event is sent for them.
        { source: 'board', dir: path.join(p.root, 'backlog'), silent: true },
        {
          source: 'decisions',
          dir: path.join(p.root, '.ai-sdlc', '_decisions'),
          accepts: (rel) => isViewFile('decisions', rel),
        },
        {
          source: 'orchestrator',
          dir: path.resolve(p.root, process.env.ARTIFACTS_DIR ?? 'artifacts', '_orchestrator'),
          accepts: (rel) => isViewFile('orchestrator', rel),
        },
      ],
    });
  }

  const listed = (): ServedProject[] =>
    [...served.values()].map(({ id, root, available }) => ({ id, root, available }));

  const http: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    // No route serves anything: a request that passes the gate is told to use the WebSocket.
    const refusal = authorize(req, boundPort, token);
    if (refusal) log.warn('connection refused', { attrs: { status: refusal.status } });
    res.writeHead(refusal?.status ?? 426, { 'Content-Length': 0, Connection: 'close' }).end();
  });
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_REQUEST_BYTES,
    handleProtocols: chooseProtocol,
  });

  http.on('upgrade', (req, socket, head) => {
    const refusal = authorize(req, boundPort, token);
    if (refusal) {
      log.warn('connection refused', { attrs: { status: refusal.status } });
      refuse(socket, refusal.status, refusal.text);
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  function reply(ws: WebSocket, frame: unknown): void {
    ws.send(JSON.stringify(frame));
  }

  function fail(
    ws: WebSocket,
    id: string | number | null,
    code: ErrorCode,
    message: string,
    reason?: ErrorReason,
  ): void {
    reply(ws, { kind: 'response', id, ok: false, error: { code, message, reason } });
  }

  /** The answer to a call that threw, naming the cause when a client words it itself. */
  function failCall(
    ws: WebSocket,
    id: string | number,
    err: unknown,
    call: string,
    projectRoot?: string,
  ): void {
    log.error('request failed', { attrs: { call }, err, projectRoot });
    fail(
      ws,
      id,
      'failed',
      err instanceof Error ? err.message : String(err),
      err instanceof StoreReadUnsupportedError ? ERROR_REASONS.storeReadUnsupported : undefined,
    );
  }

  /** The project a call is for: the one it names, or the only one there is. */
  function projectFor(named: string | undefined): Served | { code: ErrorCode; message: string } {
    const all = [...served.values()];
    let p: Served | undefined;
    if (named === undefined) {
      if (all.length !== 1) {
        return {
          code: 'bad-request',
          message: all.length === 0 ? 'no project is registered' : 'name the project of the call',
        };
      }
      p = all[0];
    } else {
      p = all.find((x) => x.id === named);
      if (!p) return { code: 'unknown-project', message: `no project named ${named}` };
    }
    if (!p?.available || !p.ctx) {
      return { code: 'project-unavailable', message: `the root of ${p?.id} no longer exists` };
    }
    return p;
  }

  wss.on('connection', (ws) => {
    log.info('client connected', { attrs: { count: wss.clients.size } });
    // An oversized or malformed frame closes the socket (ws sends the close code); nothing else.
    ws.on('error', (err) => {
      log.warn('connection error', { err });
      ws.terminate();
    });
    // Closing the connection ends its terminals; the tmux sessions keep running.
    ws.on('close', (code) => {
      log.info('client disconnected', { attrs: { code } });
      terminals.release(ws);
    });
    ws.on('message', (data, isBinary) => {
      if (isBinary) return fail(ws, null, 'bad-request', 'binary frames are not accepted');
      let raw: unknown;
      try {
        raw = JSON.parse(data.toString());
      } catch {
        return fail(ws, null, 'bad-request', 'a frame is one JSON object');
      }
      const frame = requestFrame.safeParse(raw);
      if (!frame.success) return fail(ws, null, 'bad-request', 'not a request frame');
      const { id, call, params, project } = frame.data;
      if (!isCallName(call)) return fail(ws, id, 'unknown-call', `no call named ${call}`);
      const parsed = calls[call].request.safeParse(params ?? {});
      if (!parsed.success) {
        return fail(ws, id, 'invalid-params', parsed.error.issues.map((i) => i.message).join('; '));
      }
      const isWrite = (writeCallNames as readonly string[]).includes(call);
      if (draining && isWrite) {
        return fail(ws, id, 'failed', 'the service is restarting for an update; send it again');
      }
      sync();
      let result: unknown;
      let projectRoot: string | undefined;
      try {
        if (call === 'projects.list') {
          result = { projects: listed() };
        } else if (call === 'resources.read') {
          // Of the machine, not of a project: answered from the sampler and its log.
          const span = (parsed.data as { span?: ResourceSpan }).span ?? '1h';
          result = recent.then((earlier) => readResources(span, sampler.samples(), { earlier }));
        } else if (call === 'resources.warnings') {
          result = {
            warnings: monitor
              .open()
              .map((w) => ({ id: w.id, since: w.since, text: hostWarningText(w) })),
          };
        } else if (call === 'transcripts.read') {
          result = readTranscriptStatus(home);
        } else if (call === 'transcripts.set') {
          result = setTranscripts(parsed.data as Parameters<typeof setTranscripts>[0], {
            seam: opts.seam,
            operator,
            home,
          });
        } else if (call === 'update.status') {
          // With no checkout and no commit (a release archive) nothing is followed, so the records
          // a checkout on this machine may have left are not this service's.
          result =
            running.checkout || running.commit
              ? updateView(path.dirname(tokenFile), running)
              : {
                  behind: false,
                  autoUpdate: true,
                  build: { status: 'none' },
                  newerBuildWaiting: false,
                };
        } else if (call === 'projects.add') {
          const before = new Set(served.keys());
          result = addProject(parsed.data as { root: string }, {
            seam: opts.seam,
            registryFile: opts.registryFile,
            registered: (root) => {
              sync();
              const p = served.get(canonical(root));
              if (p && !before.has(p.root)) {
                // The app reloads its projects list when an event names a project it does not know.
                emit(p, 'board');
              }
              return p && { id: p.id, root: p.root, available: p.available };
            },
          });
        } else if (call === 'meta' && project === undefined && served.size !== 1) {
          // No project to name: the versions only.
          result = {
            serviceVersion: version,
            contractVersion: CONTRACT_VERSION,
            project: '',
            operator,
          };
        } else {
          const target = projectFor(project);
          if ('code' in target) return fail(ws, id, target.code, target.message);
          projectRoot = target.root;
          if ((terminalCallNames as readonly string[]).includes(call)) {
            const sink = {
              send: (f: TerminalFrame) => {
                if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(f));
              },
              buffered: () => ws.bufferedAmount,
            };
            result = terminals.handle(
              ws,
              sink,
              call as TerminalCallName,
              parsed.data,
              target.ctx!.projectRoot,
            );
          } else {
            const handler = handlers[call as ProjectCallName] as (
              p: unknown,
              c: HandlerContext,
            ) => unknown;
            const load = () => handler(parsed.data, target.ctx!);
            if ((writeCallNames as readonly string[]).includes(call)) {
              target.cache.clear();
              result = load();
            } else {
              // A directory that is not watched reports no change: nothing is kept then.
              const watched =
                target.watcher?.watching('board') && target.watcher.watching('decisions');
              // A limit also changes with no file change (load, quota), and the run record and
              // transcripts are outside the watched folders, so none of these is ever kept.
              result =
                watched && call !== 'resources.limits' && !call.startsWith('runs.')
                  ? target.cache.read(call, parsed.data, load)
                  : load();
            }
          }
        }
      } catch (err) {
        return failCall(ws, id, err, call, projectRoot);
      }
      log.debug('request', { attrs: { call }, projectRoot });
      const answered = Promise.resolve(result).then(
        (value) => {
          if (!calls[call].response.safeParse(value).success) {
            return fail(ws, id, 'failed', `the result of ${call} does not match the contract`);
          }
          const text = JSON.stringify({ kind: 'response', id, ok: true, result: value });
          if (Buffer.byteLength(text) > MAX_RESPONSE_BYTES) {
            return fail(ws, id, 'response-too-large', 'ask for a smaller page');
          }
          if (ws.readyState === ws.OPEN) ws.send(text);
        },
        (err: unknown) => failCall(ws, id, err, call, projectRoot),
      );
      if (isWrite) {
        writesInProgress.add(answered);
        void answered.finally(() => writesInProgress.delete(answered));
      }
    });
  });

  sync();

  try {
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(opts.port ?? DEFAULT_PORT, LOOPBACK_ADDRESS, () => resolve());
    });
  } catch (err) {
    closing = true;
    for (const p of served.values()) p.watcher?.close();
    wss.close();
    throw err;
  }
  const address = http.address() as AddressInfo;
  boundPort = address.port;
  // The token is published only once the service is listening.
  writeTokenFile(tokenFile, token);
  // So a reader that never connects (the watchdog) can tell the service is up.
  const stateFile = path.join(path.dirname(tokenFile), SERVICE_STATE_FILE);
  const startedAt = now().toISOString();
  const state = {
    pid: process.pid,
    port: address.port,
    serviceVersion: version,
    contractVersion: CONTRACT_VERSION,
    startedAt,
    ...running,
  };
  writeServiceState(stateFile, { ...state, lastSeenAt: startedAt });
  // The sign of life: a frozen process stops refreshing it. The writes are synchronous, so none is
  // pending once the timer is cleared.
  const heartbeat = setInterval(() => {
    try {
      writeServiceState(stateFile, { ...state, lastSeenAt: now().toISOString() });
    } catch {
      // A write that fails (a full disk) must not end the service; the next run tries again.
    }
  }, SERVICE_HEARTBEAT_MS);
  heartbeat.unref();

  log.info('service started', {
    attrs: { port: address.port },
    projectRoot: opts.projectRoot,
  });
  // It runs with no client connected: what used the machine is known afterwards.
  const current = (): ServedProject[] => {
    sync();
    return listed();
  };
  // Raised here and not by a launchd job: the service keeps running when those do not.
  const monitor = createWarningMonitor({
    file: path.join(path.dirname(tokenFile), HOST_WARNINGS_FILE),
    log,
    projects: current,
    system: opts.warnings,
    now: opts.sampler?.now,
    transcripts: () => readTranscriptStatus(home),
    // A client re-reads what waits for a person on any change event.
    onChange: () => {
      for (const p of served.values()) emit(p, 'board');
    },
  });
  // Away from the request path: a sample starts it, and it measures once the figures are an hour old.
  let measuring = false;
  let failedAt = -Infinity;
  const measureTranscripts = (): void => {
    const at = (opts.sampler?.now ?? now)();
    if (measuring || at.getTime() - failedAt < TRANSCRIPT_MEASURE_INTERVAL_MS) return;
    measuring = true;
    void refreshTranscriptSize(home, at)
      .catch((err: unknown) => {
        failedAt = at.getTime();
        log.warn('transcript measurement failed', { err });
      })
      .finally(() => (measuring = false));
  };
  // Before the first sample of this process: what the service before it left in the log.
  const recent = readRecentSamples({ now: (opts.sampler?.now ?? now)() });
  const sampler = startSampler(log, current, {
    ...opts.sampler,
    onSample: (sample) => {
      measureTranscripts();
      void monitor.check(sample);
    },
  });

  return {
    address: { address: address.address, port: address.port },
    token,
    tokenFile,
    get projectId() {
      return [...served.values()][0]?.id ?? '';
    },
    lastSeq: (project) => {
      const all = [...served.values()];
      return (project === undefined ? all[0] : all.find((p) => p.id === project))?.seq ?? 0;
    },
    projects: () => {
      sync();
      return listed();
    },
    samples: () => sampler.samples(),
    drain: async () => {
      draining = true;
      await Promise.allSettled([...writesInProgress]);
      // The replies are sent before the sockets are ended; a client that reads nothing is left.
      for (let i = 0; i < 100 && [...wss.clients].some((ws) => ws.bufferedAmount > 0); i += 1) {
        await new Promise((r) => setTimeout(r, 10));
      }
    },
    close: async () => {
      closing = true;
      clearInterval(heartbeat);
      sampler.stop();
      log.info('service stopping', { projectRoot: opts.projectRoot });
      removeServiceState(stateFile);
      researchNotifier.flush();
      for (const p of served.values()) p.watcher?.close();
      for (const ws of wss.clients) {
        terminals.release(ws);
        ws.terminate();
      }
      wss.close();
      http.closeAllConnections();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
