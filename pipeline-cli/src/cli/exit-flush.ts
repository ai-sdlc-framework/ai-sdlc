/**
 * Exit once stdout and stderr have drained (AISDLC-1550).
 *
 * `process.exit` does not wait for a pipe to drain, so a reader on a pipe got only the first 64 KB of a
 * larger output. An empty write's callback runs after every earlier write on that stream was flushed.
 *
 * @module cli/exit-flush
 */

export function exitAfterFlush(code: number): void {
  let waiting = 2;
  const done = (): void => {
    waiting -= 1;
    if (waiting === 0) process.exit(code);
  };
  process.stdout.write('', done);
  process.stderr.write('', done);
}
