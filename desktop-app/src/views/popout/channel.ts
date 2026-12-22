/**
 * The messages between the app window and the terminal window (AISDLC-1652). Both pages have the
 * same origin, so they talk over a BroadcastChannel and need no Tauri event permission. The
 * terminal window is only a screen and a keyboard: the service connection, and the one attachment,
 * stay in the app window.
 */
export const CHANNEL_NAME = 'ai-sdlc-terminal';

/** The window event the core raises in the app window when the terminal window is gone. */
export const WINDOW_CLOSED_EVENT = 'ai-sdlc-terminal-closed';

export const TERMINAL_LABEL = 'terminal';

/** From the app window to the terminal window. */
export type ToWindow =
  | { type: 'hello'; session: string; replay: string; refusal: string | null }
  | { type: 'data'; data: string }
  | { type: 'refusal'; refusal: string | null }
  | { type: 'close' };

/** From the terminal window to the app window. */
export type ToApp =
  | { type: 'ready' }
  | { type: 'size'; cols: number; rows: number }
  | { type: 'input'; data: string };
