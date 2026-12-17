#!/usr/bin/env node
/**
 * Bin shim for `cli-estimate` (AISDLC-279, RFC-0016 Phase 1).
 * Forwards to the compiled estimate CLI router in `dist/cli/estimate.js`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runEstimateCli } = await import('../dist/cli/estimate.js');

runEstimateCli().catch((err) => {
  process.stderr.write(`[cli-estimate] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
