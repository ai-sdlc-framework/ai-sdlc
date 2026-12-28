import { SUBPROTOCOL, TOKEN_SUBPROTOCOL_PREFIX } from '@ai-sdlc/control-contract';
import type { SocketFactory, SocketLike } from '../ws-transport.js';

export interface FakeProject {
  id: string;
  available?: boolean;
  decisions: string[];
  sessions: string[];
  failed: number;
  /** Rows of `hierarchy.status`: role, name, state of the session. */
  statusRows?: { role: string; name: string; state: string; attached?: boolean }[];
  worktrees?: {
    path: string;
    branch: string | null;
    taskId: string | null;
    pr: { number: number; state: 'open' | 'merged' | 'closed' } | null;
  }[];
  /** The reply of `worktrees.diffSummary`. */
  summary?: unknown;
  /** The reply of `worktrees.fileDiff`. */
  fileDiff?: unknown;
  /** The reply of `config.files`. */
  config?: unknown;
  /** The reply of `hierarchy.loadout`. */
  loadout?: unknown;
  /** Task ids of failed items on the board. */
  failedItems?: string[];
  /** Task ids with an escalation that has no answer. */
  escalations?: string[];
  /** Numbers of open PRs that carry a hold. */
  heldPrs?: number[];
}

/** A stand-in for the local control service: speaks the frames of the contract over fake sockets. */
export class FakeService {
  up = true;
  token = 'token-1';
  contractVersion = '1.0.0';
  /** The reply of `update.status`. */
  update: unknown = {
    behind: false,
    autoUpdate: true,
    build: { status: 'none' },
    newerBuildWaiting: false,
  };
  projects: FakeProject[] = [];
  readonly sockets: FakeSocket[] = [];
  readonly requests: { call: string; project?: string }[] = [];
  /** Calls that answer with an error. */
  readonly failing = new Set<string>();
  /** Replaces the answer of `projects.add`. */
  addResult: ((root: string) => unknown) | null = null;
  private seq = new Map<string, number>();

  readonly factory: SocketFactory = (_url, protocols) => {
    const socket = new FakeSocket(this);
    this.sockets.push(socket);
    const ok =
      this.up &&
      protocols.includes(SUBPROTOCOL) &&
      protocols.includes(`${TOKEN_SUBPROTOCOL_PREFIX}${this.token}`);
    queueMicrotask(() => (ok ? socket.open() : socket.refuse()));
    return socket;
  };

  /** Restarts the service: every connection drops and the token changes. */
  restart(newToken: string): void {
    this.token = newToken;
    for (const s of this.sockets.splice(0)) s.drop();
  }

  /** Sends a change event; `seq` defaults to the next number of the project. */
  emit(project: string, source: 'board' | 'decisions' | 'orchestrator', seq?: number): void {
    const n = seq ?? (this.seq.get(project) ?? 0) + 1;
    this.seq.set(project, n);
    const frame = JSON.stringify({
      kind: 'event',
      event: { type: 'changed', project, seq: n, source },
    });
    for (const s of this.sockets) s.deliver(frame);
  }

  handle(socket: FakeSocket, raw: string): void {
    const req = JSON.parse(raw) as { id: number; call: string; project?: string };
    this.requests.push({ call: req.call, project: req.project });
    const p = this.projects.find((x) => x.id === req.project);
    const result = (r: unknown) =>
      socket.deliver(JSON.stringify({ kind: 'response', id: req.id, ok: true, result: r }));
    if (this.failing.has(req.call)) {
      return socket.deliver(
        JSON.stringify({
          kind: 'response',
          id: req.id,
          ok: false,
          error: { code: 'failed', message: `${req.call} broke` },
        }),
      );
    }
    switch (req.call) {
      case 'hierarchy.status':
        return result({
          items: (p?.statusRows ?? []).map((r) => ({
            entry: {
              role: r.role,
              name: r.name,
              tmuxSession: r.name,
              tmuxWindow: 'w',
              paneId: '%1',
              pid: 1,
              model: 'm',
              permissionMode: 'default',
              startedAt: '2026-01-01T00:00:00Z',
              status: 'running',
            },
            state: r.state,
            attached: r.attached ?? false,
          })),
          cursor: null,
          total: p?.statusRows?.length ?? 0,
        });
      case 'worktrees.list':
        return result({
          items: (p?.worktrees ?? []).map((w) => ({ ...w, main: false })),
          cursor: null,
          total: p?.worktrees?.length ?? 0,
        });
      case 'worktrees.diffSummary':
        return result(p?.summary);
      case 'worktrees.fileDiff':
        return result(p?.fileDiff);
      case 'transcripts.read':
        return result({
          days: 30,
          daysIsDefault: true,
          settingsError: null,
          limitGb: 60,
          measuredAt: null,
          bytes: null,
          files: null,
          oldestAt: null,
          growthBytesPerDay: null,
          expectedBytes: null,
        });
      case 'hierarchy.loadout':
        return result(p?.loadout ?? { ok: false, reason: 'no loadout in this fake' });
      case 'config.files':
        return result(p?.config);
      case 'update.status':
        return result(this.update);
      case 'resources.warnings':
        return result({ warnings: [] });
      case 'meta':
        return result({
          serviceVersion: '0.1.0',
          contractVersion: this.contractVersion,
          project: 'one',
        });
      case 'projects.add': {
        const root = (JSON.parse(raw) as { params: { root: string } }).params.root;
        if (this.addResult) return result(this.addResult(root));
        const id = root.split('/').pop()!;
        const known = this.projects.some((x) => x.id === id);
        if (!known) this.projects.push({ id, decisions: [], sessions: [], failed: 0 });
        return result({ ok: true, project: { id, root, available: true }, added: !known });
      }
      case 'projects.list':
        return result({
          projects: this.projects.map((x) => ({
            id: x.id,
            root: `/work/${x.id}`,
            available: x.available ?? true,
          })),
        });
      case 'decisions.list':
        return result({
          items: (p?.decisions ?? []).map((lifecycle, i) => ({
            metadata: { id: `DEC-${i}` },
            spec: { options: [] },
            status: { lifecycle },
          })),
          total: p?.decisions.length ?? 0,
          nextCursor: null,
          skipped: 0,
        });
      case 'hierarchy.roster':
        return result({
          items: (p?.sessions ?? []).map((status, i) => ({
            role: 'executor',
            name: `s${i}`,
            tmuxSession: 't',
            tmuxWindow: 'w',
            paneId: '%1',
            pid: 1,
            model: 'm',
            permissionMode: 'default',
            startedAt: '2026-01-01T00:00:00Z',
            status,
          })),
          cursor: null,
          total: p?.sessions.length ?? 0,
        });
      case 'hierarchy.boardItems': {
        const state = (JSON.parse(raw) as { params?: { state?: string } }).params?.state;
        const items =
          state === 'failed'
            ? (p?.failedItems ?? []).map((taskId) => ({ taskId, state: 'failed', title: taskId }))
            : [];
        return result({ items, cursor: null, total: items.length });
      }
      case 'hierarchy.escalations': {
        const items = (p?.escalations ?? []).map((taskId) => ({
          taskId,
          file: `${taskId}-1.json`,
          answered: false,
          message: `help with ${taskId}`,
        }));
        return result({ items, cursor: null, total: items.length });
      }
      case 'hierarchy.heldPrs': {
        const items = (p?.heldPrs ?? []).map((pr) => ({
          pr,
          state: 'open',
          holdUntil: '2026-12-20T00:00:00.000Z',
          source: 'landing-record',
        }));
        return result({ items, cursor: null, total: items.length });
      }
      case 'hierarchy.boardCounts':
        return result({ queued: 0, inflight: 0, done: 0, failed: p?.failed ?? 0 });
    }
  }
}

export class FakeSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { reason?: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  private isOpen = false;
  private isClosed = false;

  constructor(private readonly service: FakeService) {}

  open(): void {
    this.isOpen = true;
    this.onopen?.();
  }
  refuse(): void {
    this.isClosed = true;
    this.onerror?.();
    this.onclose?.({});
  }
  drop(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.onclose?.({ reason: 'service restarted' });
  }
  deliver(data: string): void {
    if (this.isOpen && !this.isClosed) queueMicrotask(() => this.onmessage?.({ data }));
  }
  send(data: string): void {
    this.service.handle(this, data);
  }
  close(): void {
    this.drop();
  }
}
