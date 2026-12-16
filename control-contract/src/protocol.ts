import { z } from 'zod';
import { calls, type CallName } from './calls.js';
import { controlEvent } from './events.js';

/** The error codes a response can carry. */
export const ERROR_CODES = [
  'bad-request',
  'unknown-call',
  'invalid-params',
  'failed',
  'response-too-large',
  'unknown-project',
  'project-unavailable',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * Why a `failed` call failed, for the causes a client words itself. A client shows its own text for
 * a reason it knows and the error's message for any other.
 */
export const ERROR_REASONS = {
  /** The project's knowledge store does not serve this kind of read (graph, related entries). */
  storeReadUnsupported: 'store-read-unsupported',
} as const;
export type ErrorReason = (typeof ERROR_REASONS)[keyof typeof ERROR_REASONS];

/**
 * A request frame: one call by name with its parameters. `project` names the project the call is for;
 * it may be left out only when the service serves exactly one project.
 */
export const requestFrame = z.object({
  kind: z.literal('request'),
  id: z.union([z.string().max(128), z.number().int()]),
  call: z.string().max(128),
  params: z.unknown().optional(),
  project: z.string().min(1).max(256).optional(),
});
export type RequestFrame = z.infer<typeof requestFrame>;

const responseOk = z.object({
  kind: z.literal('response'),
  id: z.union([z.string(), z.number()]),
  ok: z.literal(true),
  result: z.unknown(),
});

const responseError = z.object({
  kind: z.literal('response'),
  id: z.union([z.string(), z.number(), z.null()]),
  ok: z.literal(false),
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    // Text, not an enum: a client must be able to read a reason added after it was built.
    reason: z.string().optional(),
  }),
});

const eventFrame = z.object({ kind: z.literal('event'), event: controlEvent });

/**
 * Output of a terminal, sent only to the connection that opened it. It is never an event and the
 * service never logs it. `exited` ends the terminal.
 */
export const terminalFrame = z.union([
  z.object({ kind: z.literal('terminal'), terminal: z.string(), data: z.string() }),
  z.object({ kind: z.literal('terminal'), terminal: z.string(), exited: z.literal(true) }),
]);
export type TerminalFrame = z.infer<typeof terminalFrame>;

/** Every frame the service sends. A result is checked against the call's schema by the client. */
export const serverFrame = z.union([responseOk, responseError, eventFrame, terminalFrame]);
export type ServerFrame = z.infer<typeof serverFrame>;

/** Build a request frame for a call. */
export function requestFor<N extends CallName>(
  id: string | number,
  call: N,
  params: z.input<(typeof calls)[N]['request']>,
  project?: string,
): RequestFrame {
  return { kind: 'request', id, call, params, ...(project ? { project } : {}) };
}
