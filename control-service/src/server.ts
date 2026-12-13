import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  CONTRACT_VERSION,
  DEFAULT_PORT,
  LOOPBACK_ADDRESS,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  calls,
  isCallName,
  requestFrame,
  type ControlEvent,
  type ErrorCode,
  type EventSource,
} from '@ai-sdlc/control-contract';
import { authorize, chooseProtocol } from './auth.js';
import { handlers, type HandlerContext } from './handlers.js';
import { generateToken, defaultTokenFile, writeTokenFile } from './token.js';
import { startWatcher } from './watcher.js';

export interface ControlServiceOptions {
  /** The project the service serves, by its root. */
  projectRoot: string;
  /** The name events carry; defaults to the root's directory name. */
  projectId?: string;
  /** 0 picks a free port. Default {@link DEFAULT_PORT}. */
  port?: number;
  /** Where the token is written. Default: the user's configuration directory. */
  tokenFile?: string;
  /** Quiet time that closes a burst of file changes. Default 100 ms. */
  debounceMs?: number;
  /** A client whose socket holds more unsent bytes than this misses events and sees a gap. */
  maxBufferedBytes?: number;
  /** Replaces the process runner of the hierarchy reads (tests). */
  run?: HandlerContext['run'];
  /** Replaces `git` in the worktree diff reads (tests). */
  git?: HandlerContext['git'];
  /** Home directory the memory folder is resolved from (tests). */
  home?: string;
}

export interface ControlService {
  /** The loopback address the server is bound to, as the socket reports it. */
  address: { address: string; port: number };
  token: string;
  tokenFile: string;
  projectId: string;
  /** The sequence number of the last event sent; 0 before the first. */
  lastSeq(): number;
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

function refuse(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

/**
 * Starts the service for one project. It listens on the loopback address only; a new token is
 * generated and written (mode 0600) at every start; every connection passes `authorize` before
 * it is upgraded; no call changes state.
 */
export async function startControlService(opts: ControlServiceOptions): Promise<ControlService> {
  const projectRoot = realpathSync(path.resolve(opts.projectRoot));
  const projectId = opts.projectId ?? path.basename(projectRoot);
  const tokenFile = opts.tokenFile ?? defaultTokenFile();
  const token = generateToken();

  const ctx: HandlerContext = {
    projectRoot,
    projectId,
    serviceVersion: serviceVersion(),
    contractVersion: CONTRACT_VERSION,
    run: opts.run,
    git: opts.git,
    home: opts.home,
  };
  const maxBuffered = opts.maxBufferedBytes ?? 1024 * 1024;
  let boundPort = 0;

  const http: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    // No route serves anything: a request that passes the gate is told to use the WebSocket.
    const refusal = authorize(req, boundPort, token);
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
      refuse(socket, refusal.status, refusal.text);
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  function reply(ws: WebSocket, frame: unknown): void {
    ws.send(JSON.stringify(frame));
  }

  function fail(ws: WebSocket, id: string | number | null, code: ErrorCode, message: string): void {
    reply(ws, { kind: 'response', id, ok: false, error: { code, message } });
  }

  wss.on('connection', (ws) => {
    // An oversized or malformed frame closes the socket (ws sends the close code); nothing else.
    ws.on('error', () => ws.terminate());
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
      const { id, call, params } = frame.data;
      if (!isCallName(call)) return fail(ws, id, 'unknown-call', `no call named ${call}`);
      const parsed = calls[call].request.safeParse(params ?? {});
      if (!parsed.success) {
        return fail(ws, id, 'invalid-params', parsed.error.issues.map((i) => i.message).join('; '));
      }
      let result: unknown;
      try {
        const handler = handlers[call] as (p: unknown, c: HandlerContext) => unknown;
        result = handler(parsed.data, ctx);
      } catch (err) {
        return fail(ws, id, 'failed', err instanceof Error ? err.message : String(err));
      }
      Promise.resolve(result).then(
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
        (err: unknown) => fail(ws, id, 'failed', err instanceof Error ? err.message : String(err)),
      );
    });
  });

  // Events: one per burst of changes under a source, numbered per project.
  let seq = 0;
  const watcher = startWatcher({
    debounceMs: opts.debounceMs,
    onChange: (source: EventSource) => {
      seq += 1;
      const event: ControlEvent = { type: 'changed', project: projectId, seq, source };
      const text = JSON.stringify({ kind: 'event', event });
      for (const ws of wss.clients) {
        // A client that cannot keep up misses this event; its next one shows the gap.
        if (ws.readyState === ws.OPEN && ws.bufferedAmount <= maxBuffered) ws.send(text);
      }
    },
    targets: [
      { source: 'board', dir: path.join(projectRoot, '.ai-sdlc', 'dispatch') },
      { source: 'decisions', dir: path.join(projectRoot, '.ai-sdlc', '_decisions') },
      {
        source: 'orchestrator',
        dir: path.resolve(projectRoot, process.env.ARTIFACTS_DIR ?? 'artifacts', '_orchestrator'),
      },
    ],
  });

  try {
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(opts.port ?? DEFAULT_PORT, LOOPBACK_ADDRESS, () => resolve());
    });
  } catch (err) {
    watcher.close();
    wss.close();
    throw err;
  }
  const address = http.address() as AddressInfo;
  boundPort = address.port;
  // The token is published only once the service is listening.
  writeTokenFile(tokenFile, token);

  return {
    address: { address: address.address, port: address.port },
    token,
    tokenFile,
    projectId,
    lastSeq: () => seq,
    close: async () => {
      watcher.close();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      http.closeAllConnections();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
