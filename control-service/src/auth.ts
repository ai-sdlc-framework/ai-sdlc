import type { IncomingMessage } from 'node:http';
import { LOOPBACK_ADDRESS, SUBPROTOCOL, TOKEN_SUBPROTOCOL_PREFIX } from '@ai-sdlc/control-contract';
import { tokenMatches } from './token.js';

export interface Refusal {
  status: 401 | 403;
  text: string;
}

/** Subprotocol entries the client offered, in order. */
function offeredProtocols(req: IncomingMessage): string[] {
  const raw = req.headers['sec-websocket-protocol'];
  const joined = Array.isArray(raw) ? raw.join(',') : (raw ?? '');
  return joined
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p !== '');
}

/** The token a request presents: a Bearer header, or a `token.<value>` subprotocol entry. */
export function presentedToken(req: IncomingMessage): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const m = /^Bearer (\S+)$/.exec(auth);
    if (m) return m[1];
  }
  for (const p of offeredProtocols(req)) {
    if (p.startsWith(TOKEN_SUBPROTOCOL_PREFIX)) return p.slice(TOKEN_SUBPROTOCOL_PREFIX.length);
  }
  return undefined;
}

/**
 * The one gate every request passes before anything is served: the Host header must be the
 * loopback address with the port the service listens on, and the token must match. Returns null
 * when the request may proceed.
 */
export function authorize(req: IncomingMessage, port: number, token: string): Refusal | null {
  if (req.headers.host !== `${LOOPBACK_ADDRESS}:${port}`) {
    return { status: 403, text: 'Forbidden' };
  }
  if (!tokenMatches(presentedToken(req), token)) return { status: 401, text: 'Unauthorized' };
  return null;
}

/** The subprotocol to answer with: ours when offered, never the one that carries the token. */
export function chooseProtocol(protocols: Set<string>): string | false {
  return protocols.has(SUBPROTOCOL) ? SUBPROTOCOL : false;
}
