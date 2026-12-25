import { useEffect, useRef, useState } from 'react';
import { now } from '../../clock.js';

export interface Polled<T> {
  /** The last answer, kept when a later read fails. */
  value: T | null;
  /** Set when the last read failed. */
  error: Error | null;
  /** When `value` arrived. */
  readAt: number;
}

/**
 * Reads when it mounts, then every `ms` while the window is visible, and at once when it becomes
 * visible again. A read still running is waited for. A change of `key` starts again.
 */
export function usePolled<T>(read: () => Promise<T>, ms: number, key: string): Polled<T> {
  const [state, setState] = useState<Polled<T>>({ value: null, error: null, readAt: 0 });
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    let live = true;
    let running = false;
    setState({ value: null, error: null, readAt: 0 });
    const run = () => {
      if (running) return;
      running = true;
      readRef
        .current()
        .then(
          (value) => live && setState({ value, error: null, readAt: now().getTime() }),
          (e: unknown) =>
            live &&
            setState((s) => ({ ...s, error: e instanceof Error ? e : new Error(String(e)) })),
        )
        .finally(() => (running = false));
    };
    const shown = () => document.visibilityState !== 'hidden';
    const onShow = () => {
      if (shown()) run();
    };
    run();
    const timer = setInterval(onShow, ms);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [ms, key]);
  return state;
}

/** The time, read again every `ms`, so an age on the screen grows while nothing else changes. */
export function useNow(ms: number): number {
  const [at, setAt] = useState(() => now().getTime());
  useEffect(() => {
    const timer = setInterval(() => setAt(now().getTime()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  // A read may have arrived since the last tick.
  return Math.max(at, now().getTime());
}
