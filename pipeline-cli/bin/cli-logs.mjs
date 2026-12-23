#!/usr/bin/env node
/**
 * Bin shim for `cli-logs`. Forwards to the compiled router in `dist/cli/logs.js`.
 *
 * Invoke via:
 *   node pipeline-cli/bin/cli-logs.mjs --task AISDLC-N [--since 2h] [--level warn] [--json]
 */
// AISDLC-1414: first import, as in every shim; it records nothing for this read-only command.
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runLogs } = await import('../dist/cli/logs.js');

try {
  process.exitCode = runLogs(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`[cli-logs] error: ${err?.message ?? String(err)}\n`);
  process.exitCode = 1;
}
