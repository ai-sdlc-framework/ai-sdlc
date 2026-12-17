#!/usr/bin/env node
/**
 * Bin shim for `cli-merge-if-eligible` (RFC-0048 Phase 3 / AISDLC-603).
 * Forwards to the compiled router. Compiled entry lives in
 * `dist/cli/merge-if-eligible.js` after `pnpm build`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runMergeIfEligibleCli } = await import('../dist/cli/merge-if-eligible.js');

runMergeIfEligibleCli().catch((err) => {
  process.stderr.write(`[cli-merge-if-eligible] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
