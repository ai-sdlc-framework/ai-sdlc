import type { CreateTerm, TermLike } from '../xterm-term.js';
import { CHANNEL_NAME, type ToApp, type ToWindow } from './channel.js';

/** The first output of an attachment, kept whole: it sets the modes of the terminal. */
const HEAD_CHARS = 4 * 1024;
/** The most later output kept for a new window; a resize makes the session draw again anyway. */
const TAIL_CHARS = 512 * 1024;

interface Attachment {
  head: string;
  tail: string[];
  tailLength: number;
  onData: (data: string) => void;
  onResize: (size: { cols: number; rows: number }) => void;
}

export interface Mirror {
  /** The emulator of the pane, which the terminal window can stand in for. */
  wrap(create: CreateTerm): CreateTerm;
  /** A terminal window is about to open for `session`. */
  popOut(session: string): void;
  /** The terminal is the pane's again; the window, if any, is told to close. */
  bringBack(): void;
  /** What the service last refused, for the window to show. */
  refusal(text: string | null): void;
  /** Starts listening to the window; returns the function that stops it. */
  listen(): () => void;
}

/**
 * Stands between the pane and the terminal window. The pane keeps its own emulator, which gets all
 * output, so it is complete when the terminal comes back. While popped out, the keys and the size
 * come from the window, and the pane's own emulator is not heard.
 */
export function createMirror(): Mirror {
  let channel: BroadcastChannel | null = null;
  let attachment: Attachment | null = null;
  let session: string | null = null;
  let greeted = false;
  let refused: string | null = null;
  const post = (m: ToWindow) => channel?.postMessage(m);

  const receive = (m: ToApp) => {
    if (m.type === 'ready') {
      if (session === null || !attachment) {
        post({ type: 'close' });
        return;
      }
      greeted = true;
      const replay = attachment.head + attachment.tail.join('');
      post({ type: 'hello', session, replay, refusal: refused });
      return;
    }
    if (session === null) return;
    if (m.type === 'input') attachment?.onData(m.data);
    else attachment?.onResize({ cols: m.cols, rows: m.rows });
  };

  const keep = (a: Attachment, data: string) => {
    if (a.head.length < HEAD_CHARS) {
      a.head += data;
      return;
    }
    a.tail.push(data);
    a.tailLength += data.length;
    while (a.tailLength > TAIL_CHARS && a.tail.length > 1) a.tailLength -= a.tail.shift()!.length;
  };

  return {
    wrap: (create) => () => {
      const inner: TermLike = create();
      const mine: Attachment = {
        head: '',
        tail: [],
        tailLength: 0,
        onData: () => {},
        onResize: () => {},
      };
      attachment = mine;
      return {
        open: (host) => inner.open(host),
        write: (data, done) => {
          keep(mine, data);
          inner.write(data, done);
          if (greeted && attachment === mine) post({ type: 'data', data });
        },
        onData: (l) => {
          mine.onData = l;
          // While popped out only the window's emulator answers the session's queries.
          inner.onData((data) => {
            if (session === null) l(data);
          });
        },
        onResize: (l) => {
          mine.onResize = l;
          inner.onResize((size) => {
            if (session === null) l(size);
          });
        },
        fit: () => inner.fit(),
        focus: () => inner.focus(),
        dispose: () => {
          if (attachment === mine) attachment = null;
          inner.dispose();
        },
      };
    },
    popOut: (name) => {
      session = name;
      greeted = false;
    },
    bringBack: () => {
      if (session === null) return;
      session = null;
      greeted = false;
      post({ type: 'close' });
    },
    refusal: (text) => {
      refused = text;
      if (greeted) post({ type: 'refusal', refusal: text });
    },
    listen: () => {
      const open = new BroadcastChannel(CHANNEL_NAME);
      open.onmessage = (e: MessageEvent<ToApp>) => receive(e.data);
      channel = open;
      return () => {
        open.close();
        if (channel === open) channel = null;
      };
    },
  };
}
