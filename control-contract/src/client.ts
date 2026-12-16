import { calls, type CallName, type CallRequest, type CallResponse } from './calls.js';
import { type ControlEvent } from './events.js';
import { serverFrame, type ErrorCode, type TerminalFrame } from './protocol.js';
import { CONTRACT_MAJOR, majorOf } from './version.js';

/** The service reports a contract major version this client does not know. */
export class UnsupportedContractError extends Error {
  constructor(
    readonly serviceContractVersion: string,
    readonly clientMajor: number = CONTRACT_MAJOR,
  ) {
    super(
      `the service speaks contract ${serviceContractVersion}; this client knows major version ${clientMajor}`,
    );
    this.name = 'UnsupportedContractError';
  }
}

/** The service answered a call with an error. */
export class ControlCallError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    /** One of `ERROR_REASONS` when the service names the cause. */
    readonly reason?: string,
  ) {
    super(message);
    this.name = 'ControlCallError';
  }
}

/** The connection closed or a frame could not be read. */
export class ControlTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ControlTransportError';
  }
}

/** Throws unless `contractVersion` has the major version this client knows. */
export function assertSupportedContract(contractVersion: string): void {
  if (majorOf(contractVersion) !== CONTRACT_MAJOR) {
    throw new UnsupportedContractError(contractVersion);
  }
}

/**
 * Follows the sequence number of each project's events. `observe` says whether an event is the
 * next one, a repeat, or follows a gap; on a gap the client re-reads and calls `reset`.
 */
export function createSequenceTracker() {
  const last = new Map<string, number>();
  return {
    observe(event: ControlEvent): 'ok' | 'gap' | 'stale' {
      const prev = last.get(event.project);
      if (prev !== undefined && event.seq <= prev) return 'stale';
      last.set(event.project, event.seq);
      return prev !== undefined && event.seq !== prev + 1 ? 'gap' : 'ok';
    },
    reset(project: string): void {
      last.delete(project);
    },
  };
}

/** What the client needs from a WebSocket: any implementation that can do these four things. */
export interface Transport {
  send(data: string): void;
  close(): void;
  onMessage(listener: (data: string) => void): void;
  onClose(listener: (reason: string) => void): void;
}

export interface ClientOptions {
  /** Called for every event, after the sequence check. */
  onEvent?: (event: ControlEvent, sequence: 'ok' | 'gap') => void;
  /** Called for every output frame of a terminal this connection opened. */
  onTerminal?: (frame: TerminalFrame) => void;
}

export interface ControlClient {
  /** Calls `meta` and refuses a service of another major version. */
  connect(): Promise<CallResponse<'meta'>>;
  /** `project` names the project of the call; it may be left out when the service serves one. */
  call<N extends CallName>(
    name: N,
    params: CallRequest<N>,
    project?: string,
  ): Promise<CallResponse<N>>;
  close(): void;
}

interface Pending {
  resolve(value: unknown): void;
  reject(reason: unknown): void;
  name: CallName;
}

/** A client of the contract over any transport. Every result is parsed against its schema. */
export function createControlClient(transport: Transport, opts: ClientOptions = {}): ControlClient {
  const pending = new Map<string | number, Pending>();
  const tracker = createSequenceTracker();
  let nextId = 1;
  let closed: string | null = null;

  function failAll(reason: string): void {
    closed = reason;
    for (const p of pending.values()) p.reject(new ControlTransportError(reason));
    pending.clear();
  }

  transport.onClose((reason) => failAll(reason || 'connection closed'));
  transport.onMessage((data) => {
    let frame;
    try {
      frame = serverFrame.parse(JSON.parse(data));
    } catch {
      failAll('the service sent a frame this client cannot read');
      transport.close();
      return;
    }
    if (frame.kind === 'event') {
      const seq = tracker.observe(frame.event);
      if (seq === 'stale') return;
      opts.onEvent?.(frame.event, seq);
      return;
    }
    if (frame.kind === 'terminal') {
      opts.onTerminal?.(frame);
      return;
    }
    if (frame.id === null) return;
    const p = pending.get(frame.id);
    if (!p) return;
    pending.delete(frame.id);
    if (!frame.ok) {
      p.reject(new ControlCallError(frame.error.code, frame.error.message, frame.error.reason));
      return;
    }
    const parsed = calls[p.name].response.safeParse(frame.result);
    if (parsed.success) p.resolve(parsed.data);
    else
      p.reject(new ControlTransportError(`the response to ${p.name} does not match the contract`));
  });

  function call<N extends CallName>(
    name: N,
    params: CallRequest<N>,
    project?: string,
  ): Promise<CallResponse<N>> {
    if (closed !== null) return Promise.reject(new ControlTransportError(closed));
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject, name });
      transport.send(JSON.stringify({ kind: 'request', id, call: name, params, project }));
    });
  }

  return {
    async connect() {
      const meta = await call('meta', {});
      assertSupportedContract(meta.contractVersion);
      return meta;
    },
    call,
    close: () => transport.close(),
  };
}
