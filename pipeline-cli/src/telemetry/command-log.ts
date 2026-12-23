/**
 * One record in the shared log for every pipeline-cli command (RFC-0071, AISDLC-1691): how it
 * ended, and the error when it crashed. Nothing is printed and the exit code is not touched.
 *
 * @module telemetry/command-log
 */

import { createFileLog, type FileLog } from '@ai-sdlc/reference/log';
import { READ_ONLY_COMMANDS, commandName, subcommand } from './timings.js';

export interface CommandLogOptions {
  argv?: readonly string[];
  startMs?: number;
  now?: () => number;
  log?: FileLog;
}

export function installCommandLog(
  proc: { on(event: string, listener: (...args: unknown[]) => void): unknown },
  opts: CommandLogOptions = {},
): void {
  const argv = opts.argv ?? process.argv;
  const name = commandName(argv[1]);
  if (!name || READ_ONLY_COMMANDS.has(name)) return;
  const sub = subcommand(argv);
  const now = opts.now ?? Date.now;
  const start = opts.startMs ?? now();
  const log = opts.log ?? createFileLog('pipeline-cli');
  // Observes the crash only: Node's own handling and exit code stay as they are.
  proc.on('uncaughtExceptionMonitor', (err) => {
    log.error('command crashed', { attrs: { name, sub }, err });
  });
  proc.on('exit', (code) => {
    const exitCode = typeof code === 'number' ? code : 0;
    log[exitCode === 0 ? 'info' : 'warn']('command finished', {
      attrs: { name, sub, exitCode, durationMs: now() - start },
    });
  });
}
