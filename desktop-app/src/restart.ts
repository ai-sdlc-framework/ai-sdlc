import { invoke } from '@tauri-apps/api/core';
import { logError } from './logging.js';

export const RESTART_COMMAND = 'restart_app';

/** Starts the app again. Outside the Tauri shell there is nothing to start. */
export function restartApp(): void {
  invoke(RESTART_COMMAND).catch((e: unknown) => logError(`restart failed: ${String(e)}`));
}
