import { invoke } from '@tauri-apps/api/core';

/** The one command the Rust core exposes: it reads the service's token file and returns the token. */
export const READ_TOKEN_COMMAND = 'read_token';

export function readToken(): Promise<string> {
  return invoke<string>(READ_TOKEN_COMMAND);
}
