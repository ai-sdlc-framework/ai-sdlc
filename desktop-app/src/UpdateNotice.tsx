import { useEffect } from 'react';
import { now } from './clock.js';
import { Button } from './design/index.js';
import type { UpdateStatus } from './service.js';

/** No key, click or scroll for this long counts as idle. */
export const IDLE_MS = 5 * 60_000;
const CHECK_MS = 15_000;
const ACTIVITY = ['keydown', 'pointerdown', 'pointermove', 'wheel'] as const;

const ownStamp = (): string => (typeof __APP_BUILD_STAMP__ === 'string' ? __APP_BUILD_STAMP__ : '');

/**
 * Whether a field of the page holds text that was not sent. The terminal's hidden input is not one:
 * what is typed there is sent at once.
 */
export function hasUnsentText(doc: Document = document): boolean {
  const fields = doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'textarea:not(.xterm-helper-textarea), input:not([type]), input[type="text"], input[type="search"]',
  );
  if ([...fields].some((f) => f.value.trim() !== '')) return true;
  return [...doc.querySelectorAll('[contenteditable="true"]')].some(
    (e) => (e.textContent ?? '').trim() !== '',
  );
}

/** Restarts once the person has been away and nothing typed would be lost. */
function useRestartWhenIdle(ready: boolean, restart: () => void): void {
  useEffect(() => {
    if (!ready) return;
    let last = now().getTime();
    const touched = (): void => {
      last = now().getTime();
    };
    for (const e of ACTIVITY) window.addEventListener(e, touched, true);
    const timer = setInterval(() => {
      if (now().getTime() - last < IDLE_MS || hasUnsentText()) return;
      clearInterval(timer);
      restart();
    }, CHECK_MS);
    return () => {
      clearInterval(timer);
      for (const e of ACTIVITY) window.removeEventListener(e, touched, true);
    };
  }, [ready, restart]);
}

const short = (sha: string | undefined): string => sha?.slice(0, 9) ?? 'unknown';

/** The running commit and main, a failed build, and the restart into a newer app build. */
export function UpdateNotice(props: {
  update: UpdateStatus;
  restart: () => void;
  appStamp?: string;
}) {
  const { update, restart } = props;
  const stamp = props.appStamp ?? ownStamp();
  // Later than this build, not merely different: a build made by hand afterwards asks nothing.
  const ready = stamp !== '' && update.appBuildStamp !== undefined && update.appBuildStamp > stamp;
  useRestartWhenIdle(ready, restart);
  return (
    <div data-testid="update">
      {(update.running || update.main) && (
        <span>
          Running {short(update.running)}, main {short(update.main)}.
        </span>
      )}
      {update.build.status === 'failed' && (
        <span role="alert" title={update.build.error}>
          {' '}
          The automatic build failed: {update.build.error?.split('\n')[0]}
        </span>
      )}
      {ready && (
        <span role="status">
          {' '}
          Update ready <Button onClick={restart}>Restart</Button>
        </span>
      )}
    </div>
  );
}
