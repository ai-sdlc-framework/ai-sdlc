import { describe, expect, it } from 'vitest';
import {
  isTraceId,
  mintTraceId,
  setTraceEnv,
  traceBodyLine,
  traceFields,
  traceIdFromBody,
  traceIdFromEnv,
} from './trace.js';

const ID = 'a'.repeat(32);

describe('trace id', () => {
  it('mints valid, distinct ids', () => {
    const a = mintTraceId();
    expect(isTraceId(a)).toBe(true);
    expect(mintTraceId()).not.toBe(a);
  });

  it('exports both variables and keeps a matching TRACEPARENT', () => {
    const env: NodeJS.ProcessEnv = {};
    setTraceEnv(env, ID);
    expect(env.AI_SDLC_TRACE_ID).toBe(ID);
    expect(env.TRACEPARENT).toMatch(new RegExp(`^00-${ID}-[0-9a-f]{16}-01$`));
    const parent = env.TRACEPARENT;
    setTraceEnv(env, ID);
    expect(env.TRACEPARENT).toBe(parent);
    setTraceEnv(env, 'b'.repeat(32));
    expect(env.TRACEPARENT).toContain('b'.repeat(32));
  });

  it('ignores malformed values', () => {
    for (const bad of ['', 'xyz', '0'.repeat(32), ID.toUpperCase(), `${ID}0`]) {
      expect(traceIdFromEnv({ AI_SDLC_TRACE_ID: bad })).toBeUndefined();
      const env: NodeJS.ProcessEnv = {};
      setTraceEnv(env, bad);
      expect(env).toEqual({});
    }
    for (const bad of ['junk', `ff-${ID}-${'1'.repeat(16)}-01`, `00-${ID}-${'0'.repeat(16)}-01`]) {
      expect(traceFields({ TRACEPARENT: bad })).toEqual({});
    }
    expect(traceFields({ TRACEPARENT: `00-${ID}-${'1'.repeat(16)}-01` })).toEqual({ traceId: ID });
  });

  it('parses a PR body with and without the line', () => {
    expect(traceIdFromBody(`x\n\n${traceBodyLine(ID)}\nReferences AISDLC-1\n`)).toBe(ID);
    expect(traceIdFromBody('x\n\nReferences AISDLC-1\n')).toBeUndefined();
    expect(traceIdFromBody('Trace id: nope\n')).toBeUndefined();
  });
});
