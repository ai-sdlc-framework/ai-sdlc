#!/usr/bin/env node
/**
 * Bin shim for `cli-decisions` (RFC-0035 / AISDLC-285). Forwards to the
 * compiled router in `dist/cli/decisions.js`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runDecisionsCli } = await import('../dist/cli/decisions.js');

runDecisionsCli().catch((err) => {
  process.stderr.write(`[cli-decisions] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
