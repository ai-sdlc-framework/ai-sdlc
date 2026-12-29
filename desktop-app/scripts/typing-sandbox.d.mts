import type { SpawnSyncReturns } from 'node:child_process';

export const SESSION: string;
export const PROJECT: string;

export function startSandbox(options?: {
  port?: number;
  service?: Record<string, unknown>;
}): Promise<{
  dir: string;
  home: string;
  config: string;
  service: { token: string; address: { port: number } };
  tmux: (...args: string[]) => SpawnSyncReturns<string>;
  close: () => Promise<void>;
  attached: () => boolean;
  screen: () => string;
}>;
