import { afterEach, describe, expect, it, vi } from 'vitest';
import { exitAfterFlush } from './exit-flush.js';

describe('exitAfterFlush (AISDLC-1550)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('exits only after both streams called back', () => {
    const cbs: Array<() => void> = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(((_c: string, cb: () => void) => {
      cbs.push(cb);
      return true;
    }) as never);
    vi.spyOn(process.stderr, 'write').mockImplementation(((_c: string, cb: () => void) => {
      cbs.push(cb);
      return true;
    }) as never);
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    exitAfterFlush(3);
    expect(exit).not.toHaveBeenCalled();
    cbs[0]!();
    expect(exit).not.toHaveBeenCalled();
    cbs[1]!();
    expect(exit).toHaveBeenCalledWith(3);
  });
});
