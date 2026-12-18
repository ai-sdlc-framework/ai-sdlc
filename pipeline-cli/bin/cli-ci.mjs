#!/usr/bin/env node
/**
 * Bin shim for `cli-ci` (AISDLC-799). Forwards to the compiled router.
 * Compiled entry lives in `dist/cli/ci.js` after `pnpm build`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runCiCli } = await import('../dist/cli/ci.js');

runCiCli().catch((err) => {
  process.stderr.write(`[cli-ci] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
