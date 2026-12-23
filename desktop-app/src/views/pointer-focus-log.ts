import { logInfo } from '../logging.js';

/**
 * Pointer and focus evidence for AISDLC-1651 (DEC-0557), written to the app log while a terminal
 * pane is mounted, and in the terminal window of AISDLC-1652, whose records carry its name
 * (AISDLC-1706). Privacy: an element is named by tag and class names only. There is no keyboard,
 * input, paste, clipboard or composition listener, and no value, text, label, title, selection or
 * terminal data is read, because the emulator's helper textarea holds what a person typed.
 */
export const DIAG_PREFIX = 'terminal-diag';

function name(target: EventTarget | null): string {
  if (target instanceof Element) {
    return [target.tagName.toLowerCase(), ...target.classList].join('.');
  }
  // Not compared with `window`: an event's window is not always that same object.
  return target === document ? 'document' : 'window';
}

/**
 * Starts the records; the returned function removes every listener. `windowName` marks the records
 * of a window other than the app window.
 */
export function logPointerAndFocus(windowName?: string): () => void {
  const prefix = windowName ? `${DIAG_PREFIX} window=${windowName}` : DIAG_PREFIX;
  // The last thing a mouse event said, for the focus records, which say nothing about the pointer.
  let pointer: { x: number; y: number; buttons: number; under: EventTarget | null } | null = null;
  let movedOver: EventTarget | null = null;
  let movedCursor = '';

  const cursorOf = (el: EventTarget | null) =>
    el instanceof Element ? window.getComputedStyle(el).cursor || 'auto' : 'unknown';

  const write = (event: string, target: EventTarget | null) => {
    const at = pointer
      ? `left=${pointer.x} top=${pointer.y} right=${window.innerWidth - pointer.x}` +
        ` bottom=${window.innerHeight - pointer.y}`
      : 'unknown';
    logInfo(
      `${prefix} ${event} target=${name(target)} active=${name(document.activeElement)}` +
        ` buttons=${pointer?.buttons ?? 'unknown'} cursor=${cursorOf(pointer?.under ?? target)}` +
        ` pointer ${at}`,
    );
  };
  const keep = (e: MouseEvent) => {
    pointer = { x: e.clientX, y: e.clientY, buttons: e.buttons, under: e.target };
  };
  const onButton = (e: Event) => {
    keep(e as MouseEvent);
    write(e.type, e.target);
  };
  const onMove = (e: Event) => {
    keep(e as MouseEvent);
    const cursor = cursorOf(e.target);
    if (e.target === movedOver && cursor === movedCursor) return;
    movedOver = e.target;
    movedCursor = cursor;
    write('under-pointer', e.target);
  };
  const onFocus = (e: Event) => write(e.type, e.target);
  const onWindow = (e: Event) => write(`window-${e.type}`, e.target);

  // Capture: a handler on the page that stops an event must not hide it from the log.
  const captured: [string, (e: Event) => void][] = [
    ['pointerdown', onButton],
    ['mousedown', onButton],
    ['mouseup', onButton],
    ['pointermove', onMove],
    ['focusin', onFocus],
    ['focusout', onFocus],
  ];
  for (const [type, listener] of captured) window.addEventListener(type, listener, true);
  // Not captured: only the window's own blur and focus, not those of its elements.
  window.addEventListener('blur', onWindow);
  window.addEventListener('focus', onWindow);
  return () => {
    for (const [type, listener] of captured) window.removeEventListener(type, listener, true);
    window.removeEventListener('blur', onWindow);
    window.removeEventListener('focus', onWindow);
  };
}
