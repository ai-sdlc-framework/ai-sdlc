#!/usr/bin/env node
/**
 * Bin shim for `cli-verify` (AISDLC-1830): run the repository's verification with the pipeline's
 * test scope and a verify slot.
 *
 * Usage: node pipeline-cli/bin/cli-verify.mjs   (from inside the worktree)
 *
 * Compiled entry lives in `dist/cli/verify.js` after `pnpm build`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runVerifyCli } = await import('../dist/cli/verify.js');

runVerifyCli()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    process.stderr.write(`[cli-verify] error: ${err?.message ?? String(err)}\n`);
    process.exit(1);
  });
