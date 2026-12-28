import {
  UnsupportedContractError,
  createControlClient,
  majorOf,
  writeCallNames,
  type ControlClient,
  type CallName,
  type CallRequest,
  type CallResponse,
  type ControlEvent,
  type TerminalFrame,
} from '@ai-sdlc/control-contract';
import { readProjectNotices } from './home/notices.js';
import { openTransport, type SocketFactory } from './ws-transport.js';

export const INSTALL_HINT = 'cli-hierarchy service install';
/** How to get the service without a checkout (AISDLC-1848). */
export const DOWNLOAD_HINT =
  'Download ai-sdlc-service for your platform from the desktop app release on GitHub, unpack it and run ./ai-sdlc-service install inside your project';
/** What a call fails with while there is no connection. */
export const NOT_CONNECTED = 'Not connected to the service.';

export interface Counts {
  /** Decisions waiting for a person. */
  waiting: number;
  /** Sessions running. */
  running: number;
  /** Failed items on the board. */
  failed: number;
  /** Notices: everything of this project that waits for a person, as the Waiting home lists it. */
  notices?: number;
}

export interface ProjectRow {
  id: string;
  root: string;
  available: boolean;
  counts: Counts | null;
}

export type Status =
  | { kind: 'connecting' }
  | { kind: 'connected'; serviceVersion: string; contractVersion: string }
  | { kind: 'not-installed'; message: string }
  | { kind: 'unsupported'; message: string }
  | { kind: 'reconnecting'; message: string };

export type UpdateStatus = CallResponse<'update.status'>;

export interface Snapshot {
  status: Status;
  projects: ProjectRow[];
  /** The running version and the automatic rebuild; absent from a service that does not say. */
  update?: UpdateStatus;
}

export interface ServiceDeps {
  readToken: () => Promise<string>;
  socketFactory?: SocketFactory;
  url?: string;
  /** Waits before the next connection attempt. */
  sleep?: (ms: number) => Promise<void>;
  /** How often the running version is read again. */
  updatePollMs?: number;
}

const RETRY_MS = 2000;
export const UPDATE_POLL_MS = 30_000;
const PAGE_LIMIT = 200;
const MAX_PAGES = 50;

/** The message for a service whose contract major differs from the one this app knows. */
export function unsupportedMessage(e: UnsupportedContractError): string {
  const serviceMajor = majorOf(e.serviceContractVersion);
  const older = serviceMajor !== null && serviceMajor < e.clientMajor;
  return older
    ? `The service is older than this app: it speaks contract ${e.serviceContractVersion}, this app knows major version ${e.clientMajor}. Update the service, then run ${INSTALL_HINT}.`
    : `This app is older than the service: the service speaks contract ${e.serviceContractVersion}, this app knows major version ${e.clientMajor}. Update the app.`;
}

const notInstalledMessage = `The local service is not installed or is not answering. ${DOWNLOAD_HINT}. From a checkout: ${INSTALL_HINT}`;

async function pages<T>(
  fetchPage: (cursor?: string) => Promise<{ items: T[]; next: string | null }>,
): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await fetchPage(cursor);
    all.push(...page.items);
    if (page.next === null) break;
    cursor = page.next;
  }
  return all;
}

/** A call that has not answered after this long fails, so a view never loads forever. */
export const CALL_TIMEOUT_MS = 30_000;
/** A write may start or stop sessions, which waits for tmux; it gets more time than a read. */
export const WRITE_CALL_TIMEOUT_MS = 300_000;

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${what} did not answer within ${ms / 1000} s.`)),
      ms,
    );
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

type Part = keyof Counts;

/** What a view needs of the service: a call and the change events. Nothing else reaches it. */
export interface ViewApi {
  call<N extends CallName>(
    name: N,
    params: CallRequest<N>,
    project: string,
  ): Promise<CallResponse<N>>;
  /** Calls `listener` for every change event, after the sequence check; returns the unsubscribe. */
  subscribeEvents(listener: (event: ControlEvent) => void): () => void;
  /** Calls `listener` for every output frame of a terminal this connection opened. */
  subscribeTerminal(listener: (frame: TerminalFrame) => void): () => void;
}

/** The connection to the service and what the project list shows, kept current from events. */
export function createServiceStore(deps: ServiceDeps) {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const listeners = new Set<() => void>();
  let snapshot: Snapshot = { status: { kind: 'connecting' }, projects: [] };
  let stopped = true;
  let client: ControlClient | null = null;
  const eventListeners = new Set<(event: ControlEvent) => void>();
  const terminalListeners = new Set<(frame: TerminalFrame) => void>();

  function set(next: Partial<Snapshot>): void {
    snapshot = { ...snapshot, ...next };
    for (const l of listeners) l();
  }

  async function count(c: ControlClient, project: string, part: Part): Promise<number> {
    if (part === 'waiting') {
      const items = await pages(async (cursor) => {
        const r = await c.call('decisions.list', { cursor, limit: PAGE_LIMIT }, project);
        return { items: r.items, next: r.nextCursor };
      });
      return items.filter((d) => d.status.lifecycle === 'open').length;
    }
    if (part === 'notices') {
      const call = ((n: CallName, p: never, pr: string) =>
        c.call(n, p, pr)) as unknown as ViewApi['call'];
      return (await readProjectNotices(call, project)).length;
    }
    if (part === 'running') {
      const items = await pages(async (cursor) => {
        const r = await c.call('hierarchy.roster', { cursor, limit: PAGE_LIMIT }, project);
        return { items: r.items, next: r.cursor };
      });
      return items.filter((s) => s.status === 'running').length;
    }
    return (await c.call('hierarchy.boardCounts', {}, project)).failed;
  }

  async function refresh(c: ControlClient, project: string, parts: Part[]): Promise<void> {
    const values = await Promise.all(parts.map((p) => count(c, project, p)));
    if (c !== client) return;
    const patch: Partial<Counts> = {};
    parts.forEach((p, i) => (patch[p] = values[i]));
    set({
      projects: snapshot.projects.map((p) =>
        p.id === project
          ? { ...p, counts: { waiting: 0, running: 0, failed: 0, ...p.counts, ...patch } }
          : p,
      ),
    });
  }

  const ALL: Part[] = ['waiting', 'running', 'failed', 'notices'];

  async function loadProjects(c: ControlClient): Promise<void> {
    const { projects } = await c.call('projects.list', {});
    const known = new Map(snapshot.projects.map((p) => [p.id, p]));
    set({
      projects: projects.map((p) => ({ ...p, counts: known.get(p.id)?.counts ?? null })),
    });
    await Promise.all(projects.filter((p) => p.available).map((p) => refresh(c, p.id, ALL)));
  }

  function onEvent(c: ControlClient, event: ControlEvent, sequence: 'ok' | 'gap'): void {
    for (const l of eventListeners) l(event);
    const known = snapshot.projects.some((p) => p.id === event.project);
    const work = !known
      ? loadProjects(c)
      : refresh(
          c,
          event.project,
          sequence === 'gap'
            ? ALL
            : event.source === 'decisions'
              ? ['waiting', 'notices']
              : event.source === 'board'
                ? ['failed', 'notices']
                : ['running', 'failed', 'notices'],
        );
    // A failed re-read keeps the last counts; the next event or reconnect reads again.
    work.catch(() => undefined);
  }

  function readUpdate(c: ControlClient): void {
    c.call('update.status', {}).then(
      (update) => {
        if (c === client) set({ update });
      },
      // An older service has no such call; the next read tries again.
      () => undefined,
    );
  }

  /** One connection: resolves when it ends. */
  async function session(): Promise<void> {
    let token: string;
    try {
      token = await deps.readToken();
    } catch {
      set({ status: { kind: 'not-installed', message: notInstalledMessage } });
      return;
    }
    let transport;
    try {
      transport = await openTransport(token, deps.socketFactory, deps.url);
    } catch {
      set({ status: { kind: 'not-installed', message: notInstalledMessage } });
      return;
    }
    let ended: () => void = () => undefined;
    const closed = new Promise<void>((r) => (ended = r));
    transport.onClose(() => ended());
    const c: ControlClient = createControlClient(transport, {
      onEvent: (e, s) => onEvent(c, e, s),
      onTerminal: (f) => {
        for (const l of terminalListeners) l(f);
      },
    });
    client = c;
    let poll: ReturnType<typeof setInterval> | undefined;
    try {
      const meta = await c.connect();
      set({
        status: {
          kind: 'connected',
          serviceVersion: meta.serviceVersion,
          contractVersion: meta.contractVersion,
        },
      });
      readUpdate(c);
      poll = setInterval(() => readUpdate(c), deps.updatePollMs ?? UPDATE_POLL_MS);
      await loadProjects(c);
    } catch (e) {
      if (e instanceof UnsupportedContractError) {
        set({ status: { kind: 'unsupported', message: unsupportedMessage(e) }, projects: [] });
        c.close();
        stopped = true;
        return;
      }
      transport.close();
    }
    await closed;
    clearInterval(poll);
    if (client === c) client = null;
    if (!stopped) {
      set({
        status: {
          kind: 'reconnecting',
          message: 'The connection to the service ended. Reconnecting.',
        },
      });
    }
  }

  async function run(): Promise<void> {
    while (!stopped) {
      await session();
      if (stopped) break;
      await sleep(RETRY_MS);
    }
  }

  return {
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    getSnapshot: (): Snapshot => snapshot,
    /** The surface the views use: calls on the live connection, and its events. */
    api: {
      call<N extends CallName>(
        name: N,
        params: CallRequest<N>,
        project: string,
      ): Promise<CallResponse<N>> {
        if (client === null) return Promise.reject(new Error(NOT_CONNECTED));
        const ms = (writeCallNames as readonly string[]).includes(name)
          ? WRITE_CALL_TIMEOUT_MS
          : CALL_TIMEOUT_MS;
        return withTimeout(client.call(name, params, project), ms, name);
      },
      subscribeEvents(listener: (event: ControlEvent) => void): () => void {
        eventListeners.add(listener);
        return () => void eventListeners.delete(listener);
      },
      subscribeTerminal(listener: (frame: TerminalFrame) => void): () => void {
        terminalListeners.add(listener);
        return () => void terminalListeners.delete(listener);
      },
    } satisfies ViewApi,
    /**
     * Registers a folder with the service and, when it is accepted, reads the project list again so
     * the new project is in the snapshot before this resolves.
     */
    async addProject(root: string): Promise<CallResponse<'projects.add'>> {
      const c = client;
      if (c === null) throw new Error(NOT_CONNECTED);
      const r = await withTimeout(
        c.call('projects.add', { root }),
        WRITE_CALL_TIMEOUT_MS,
        'projects.add',
      );
      if (r.ok) await loadProjects(c).catch(() => undefined);
      return r;
    },
    /** Starts connecting; resolves when `stop` is called or the service is refused. */
    start(): Promise<void> {
      if (!stopped) return Promise.resolve();
      stopped = false;
      return run();
    },
    stop(): void {
      stopped = true;
      client?.close();
    },
  };
}

export type ServiceStore = ReturnType<typeof createServiceStore>;
