/**
 * The contract's version. The major number changes only when a call, a request field, a response
 * field or an event changes in a way an older client cannot read. Within a major version a change
 * is additive only: a new call, a new optional request field, a new response field, a new event
 * type. A client built for major N refuses a service that reports another major.
 */
export const CONTRACT_VERSION = '1.16.0';

/** The major version of {@link CONTRACT_VERSION}. */
export const CONTRACT_MAJOR = 1;

/** The WebSocket subprotocol the service speaks; a browser client presents its token beside it. */
export const SUBPROTOCOL = 'ai-sdlc-control.v1';

/** Prefix of the subprotocol entry that carries the token for a client that cannot set headers. */
export const TOKEN_SUBPROTOCOL_PREFIX = 'token.';

/** The address the service binds and the only Host header it accepts (with the port). */
export const LOOPBACK_ADDRESS = '127.0.0.1';

/** The port the service listens on unless told otherwise. */
export const DEFAULT_PORT = 47821;

/** The largest response frame the service sends, in bytes of JSON. Larger results are refused. */
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

/** The largest request frame the service accepts, in bytes. */
export const MAX_REQUEST_BYTES = 64 * 1024;

/** The major number of a `x.y.z` version string, or null when it is not one. */
export function majorOf(version: string): number | null {
  const m = /^(\d+)\.\d+\.\d+/.exec(version);
  return m ? Number(m[1]) : null;
}
