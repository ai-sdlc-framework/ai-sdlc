#!/usr/bin/env node
/**
 * Bin shim for `cli-evals` (RFC-0055). Forwards to the compiled router in `dist/cli/evals.js`.
 *
 * Invoke via:
 *   node pipeline-cli/bin/cli-evals.mjs validate | grade | summarize | select
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runEvalsCli } = await import('../dist/cli/evals.js');

try {
  process.exitCode = runEvalsCli(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`[cli-evals] error: ${err?.message ?? String(err)}\n`);
  process.exitCode = 1;
}
