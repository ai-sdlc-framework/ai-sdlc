import { error as writeError, info as writeInfo } from '@tauri-apps/plugin-log';

/**
 * The webview's side of the app log (AISDLC-1673). Records go to the Rust log plugin, which names
 * them `desktop-web` and removes the service token. A record that cannot be written (the plain
 * browser of `pnpm dev`, a closing window) is dropped: reporting it would log again.
 */
function send(write: (message: string) => Promise<void>, message: string): void {
  try {
    void write(message).catch(() => undefined);
  } catch {
    // nothing to report to
  }
}

export function logInfo(message: string): void {
  send(writeInfo, message);
}

export function logError(message: string): void {
  send(writeError, message);
}

/**
 * A value as log text. Errors and primitives are written; any other object is named by its type
 * only, because its content may be terminal data.
 */
export function describe(value: unknown): string {
  if (value instanceof Error) {
    const head = `${value.name}: ${value.message}`;
    if (!value.stack) return head;
    return value.stack.includes(head) ? value.stack : `${head}\n${value.stack}`;
  }
  if (typeof value === 'function') return '[function]';
  if (typeof value === 'object' && value !== null) {
    return `[${value.constructor?.name ?? 'object'}]`;
  }
  return String(value);
}

/**
 * Forwards `console.error`, uncaught errors (the event behind `window.onerror`) and unhandled
 * rejections to the log. Returns the function that undoes it.
 */
export function installLogging(): () => void {
  const original = console.error;
  console.error = (...args: unknown[]) => {
    original.apply(console, args);
    logError(`console.error: ${args.map(describe).join(' ')}`);
  };
  const onError = (e: ErrorEvent) => {
    const detail = e.error === undefined || e.error === null ? e.message : describe(e.error);
    logError(`window.onerror: ${detail} (${e.filename}:${e.lineno}:${e.colno})`);
  };
  const onRejection = (e: PromiseRejectionEvent) => {
    logError(`unhandledrejection: ${describe(e.reason)}`);
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    console.error = original;
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
