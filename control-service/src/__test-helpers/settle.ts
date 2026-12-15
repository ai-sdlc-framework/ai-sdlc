export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls until the condition holds; the only wait a test needs besides {@link quiet}. */
export async function until(cond: () => boolean, ms = 20000): Promise<void> {
  for (let waited = 0; !cond(); waited += 20) {
    if (waited > ms) throw new Error('timed out waiting for a condition');
    await sleep(20);
  }
}

/** The margin after a debounce window in which a late file system report can still arrive. */
export const quietMs = (debounceMs: number): number => debounceMs * 4;

/** Waits one quiet period: after an expected event, proves that no further event arrives. */
export const quiet = (debounceMs: number): Promise<unknown> => sleep(quietMs(debounceMs));

/**
 * Waits until `count()` has not changed for a quiet period, so what the file system still reports
 * from a fixture's setup is counted before the test starts and cannot land in its window.
 */
export async function settle(count: () => number, debounceMs: number): Promise<void> {
  let seen = -1;
  while (seen !== count()) {
    seen = count();
    await quiet(debounceMs);
  }
}

/**
 * Waits for an event that a write should cause, repeating the write each quiet period until it
 * arrives. A file system stream that is not yet live, or is starved under load, drops a write
 * made too early; a write repeated until the event is seen cannot be lost that way.
 */
export async function untilEvent(
  cond: () => boolean,
  write: (attempt: number) => void,
  debounceMs: number,
  ms = 60000,
): Promise<void> {
  let attempt = 0;
  write(attempt++);
  for (let waited = 0; !cond(); waited += 20) {
    if (waited > ms) throw new Error('timed out waiting for an event');
    if (waited > 0 && waited % quietMs(debounceMs) < 20) write(attempt++);
    await sleep(20);
  }
}
