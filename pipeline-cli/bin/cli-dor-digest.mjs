#!/usr/bin/env node
/**
 * Bin shim for `cli-dor-digest` (AISDLC-115.6 / RFC-0011 Phase 5).
 * Forwards to the compiled router. Compiled entry lives in
 * `dist/cli/dor-digest.js` after `pnpm build`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runDorDigestCli } = await import('../dist/cli/dor-digest.js');

runDorDigestCli().catch((err) => {
  process.stderr.write(`[cli-dor-digest] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
