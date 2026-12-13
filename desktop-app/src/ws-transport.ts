import {
  DEFAULT_PORT,
  LOOPBACK_ADDRESS,
  SUBPROTOCOL,
  TOKEN_SUBPROTOCOL_PREFIX,
  type Transport,
} from '@ai-sdlc/control-contract';

/** The part of a browser WebSocket this client uses. */
export interface SocketLike {
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { reason?: string }) => void) | null;
  onerror: (() => void) | null;
  send(data: string): void;
  close(): void;
}

export type SocketFactory = (url: string, protocols: string[]) => SocketLike;

export const defaultSocketFactory: SocketFactory = (url, protocols) =>
  new WebSocket(url, protocols) as unknown as SocketLike;

export const serviceUrl = (port: number = DEFAULT_PORT): string =>
  `ws://${LOOPBACK_ADDRESS}:${port}`;

/** Opens a socket to the service, presenting the token beside the subprotocol; rejects if it never opens. */
export function openTransport(
  token: string,
  factory: SocketFactory = defaultSocketFactory,
  url: string = serviceUrl(),
): Promise<Transport> {
  return new Promise((resolve, reject) => {
    const socket = factory(url, [SUBPROTOCOL, `${TOKEN_SUBPROTOCOL_PREFIX}${token}`]);
    const messageListeners: ((data: string) => void)[] = [];
    const closeListeners: ((reason: string) => void)[] = [];
    let opened = false;
    socket.onopen = () => {
      opened = true;
      resolve({
        send: (data) => socket.send(data),
        close: () => socket.close(),
        onMessage: (l) => void messageListeners.push(l),
        onClose: (l) => void closeListeners.push(l),
      });
    };
    socket.onmessage = (ev) => {
      if (typeof ev.data === 'string') for (const l of messageListeners) l(ev.data);
    };
    socket.onerror = () => {
      if (!opened) reject(new Error('the service did not answer'));
    };
    socket.onclose = (ev) => {
      if (!opened) reject(new Error('the service did not answer'));
      for (const l of closeListeners) l(ev.reason ?? '');
    };
  });
}
