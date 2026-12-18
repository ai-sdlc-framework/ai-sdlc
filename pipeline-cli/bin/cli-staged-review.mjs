#!/usr/bin/env node
/**
 * Bin shim for `cli-staged-review`: drives the staged review set (`reviewerSet: staged`).
 *
 * Subcommands:
 *   prepare | plan | execute | synth-prompt | finalize | status
 *
 * Compiled entry lives in `dist/cli/staged-review.js` after `pnpm build`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runStagedReviewCli } = await import('../dist/cli/staged-review.js');

runStagedReviewCli().catch((err) => {
  process.stderr.write(`[cli-staged-review] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
