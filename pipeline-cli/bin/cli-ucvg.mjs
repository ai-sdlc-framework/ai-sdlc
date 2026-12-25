#!/usr/bin/env node
/**
 * Bin shim for `cli-ucvg` — RFC-0043 Phase 5 UCVG CLI.
 *
 * Subcommands: classify, ast-gate, budget-check, sandbox-run, review-degraded, clean-room-sign, local-review
 * See pipeline-cli/src/cli/ucvg.ts for the full implementation.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runUcvgCli } = await import('../dist/cli/ucvg.js');

runUcvgCli().catch((err) => {
  process.stderr.write(`[cli-ucvg] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
