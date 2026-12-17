#!/usr/bin/env node
/**
 * Bin shim for `cli-estimate-classes` (AISDLC-284, RFC-0016 Phase 6).
 * Forwards to the compiled estimate-classes CLI router in
 * `dist/cli/estimate-classes.js`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runEstimateClassesCli } = await import('../dist/cli/estimate-classes.js');

runEstimateClassesCli().catch((err) => {
  process.stderr.write(`[cli-estimate-classes] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
