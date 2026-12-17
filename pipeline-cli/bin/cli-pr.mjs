#!/usr/bin/env node
/**
 * Bin shim for `cli-pr` (AISDLC-881). Compiled entry: `dist/cli/pr.js`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runPrCli } = await import('../dist/cli/pr.js');

runPrCli().catch((err) => {
  process.stderr.write(`[cli-pr] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
