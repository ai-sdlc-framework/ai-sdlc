import WebSocket from 'ws';
import {
  SUBPROTOCOL,
  TOKEN_SUBPROTOCOL_PREFIX,
  createControlClient,
  type ClientOptions,
  type ControlClient,
  type Transport,
} from '@ai-sdlc/control-contract';
import type { ControlService } from '../server.js';

export function transportOf(ws: WebSocket): Transport {
  return {
    send: (d) => ws.send(d),
    close: () => ws.close(),
    onMessage: (cb) => ws.on('message', (d) => cb(d.toString())),
    onClose: (cb) => ws.on('close', (_c, r) => cb(r.toString())),
  };
}

export interface Opened {
  ws: WebSocket;
  client: ControlClient;
}

/** Opens a socket to the service, presenting the service's token the way a client does. */
export function open(
  service: ControlService,
  opts: ClientOptions & {
    token?: string | null;
    headers?: Record<string, string>;
    viaSubprotocol?: boolean;
  } = {},
): Promise<Opened> {
  const token = opts.token === undefined ? service.token : opts.token;
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  let protocols: string[] | undefined;
  if (token !== null && opts.viaSubprotocol) {
    protocols = [SUBPROTOCOL, `${TOKEN_SUBPROTOCOL_PREFIX}${token}`];
  } else if (token !== null) {
    headers.Authorization = `Bearer ${token}`;
  }
  const ws = new WebSocket(`ws://127.0.0.1:${service.address.port}`, protocols, { headers });
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve({ ws, client: createControlClient(transportOf(ws), opts) }));
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
  });
}
