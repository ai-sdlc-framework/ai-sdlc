/**
 * The trace id of one task run (RFC-0071 phase 3, AISDLC-1694): a W3C trace id carried as
 * `AI_SDLC_TRACE_ID` and `TRACEPARENT` in the environment and as `traceId` in records.
 * A malformed value counts as absent and never throws.
 *
 * @module log/trace
 */

import { randomBytes } from 'node:crypto';

export const TRACE_ID_ENV = 'AI_SDLC_TRACE_ID';
export const TRACEPARENT_ENV = 'TRACEPARENT';

const TRACE_ID = /^(?!0{32})[0-9a-f]{32}$/;
const TRACEPARENT = /^(?!ff)[0-9a-f]{2}-([0-9a-f]{32})-(?!0{16})[0-9a-f]{16}-[0-9a-f]{2}$/;
const BODY_LINE = /^Trace id: ([0-9a-f]{32})\s*$/m;

export const isTraceId = (v: unknown): v is string => typeof v === 'string' && TRACE_ID.test(v);

export const mintTraceId = (): string => randomBytes(16).toString('hex');

function traceparentId(v: string | undefined): string | undefined {
  const id = v === undefined ? undefined : TRACEPARENT.exec(v)?.[1];
  return isTraceId(id) ? id : undefined;
}

/** The valid id of `env`: `AI_SDLC_TRACE_ID`, else the one inside `TRACEPARENT`. */
export function traceIdFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const id = env[TRACE_ID_ENV];
  return isTraceId(id) ? id : traceparentId(env[TRACEPARENT_ENV]);
}

/** `{ traceId }` to spread into a record; empty when none is set. */
export function traceFields(env: NodeJS.ProcessEnv = process.env): { traceId?: string } {
  const traceId = traceIdFromEnv(env);
  return traceId ? { traceId } : {};
}

/** Export `id` in both variables; a `TRACEPARENT` that already carries it is kept. */
export function setTraceEnv(env: NodeJS.ProcessEnv, id: string): void {
  if (!isTraceId(id)) return;
  env[TRACE_ID_ENV] = id;
  if (traceparentId(env[TRACEPARENT_ENV]) !== id) {
    env[TRACEPARENT_ENV] = `00-${id}-${randomBytes(8).toString('hex')}-01`;
  }
}

/** The line a PR body footer carries. */
export const traceBodyLine = (id: string): string => `Trace id: ${id}`;

/** The id named by a PR body; undefined for a body without one. */
export function traceIdFromBody(body: string): string | undefined {
  const id = BODY_LINE.exec(body)?.[1];
  return isTraceId(id) ? id : undefined;
}
