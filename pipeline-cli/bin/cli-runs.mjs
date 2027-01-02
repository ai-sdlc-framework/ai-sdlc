#!/usr/bin/env node
/**
 * Bin shim for `cli-runs`. Forwards to the compiled router in `dist/cli/runs.js`.
 *
 * Invoke via:
 *   node pipeline-cli/bin/cli-runs.mjs list [--task <id>] [--since 7d] [--json]
 *   node pipeline-cli/bin/cli-runs.mjs transcript <run> [--agent <id>] [--json]
 */
// AISDLC-1414: first import, as in every shim; it records nothing for this read-only command.
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runRuns } = await import('../dist/cli/runs.js');

try {
  process.exitCode = await runRuns(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`[cli-runs] error: ${err?.message ?? String(err)}\n`);
  process.exitCode = 1;
}
