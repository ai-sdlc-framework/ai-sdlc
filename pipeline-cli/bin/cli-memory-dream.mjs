#!/usr/bin/env node
/**
 * Bin shim for `cli-memory-dream` (AISDLC-729): consolidate, prune and refine
 * an agent memory folder. Subcommands: run, apply, undo.
 *
 *   node pipeline-cli/bin/cli-memory-dream.mjs run --dry-run
 *
 * See docs/operations/memory-dream.md.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runMemoryDreamCli } = await import('../dist/cli/memory-dream.js');

runMemoryDreamCli().catch((err) => {
  process.stderr.write(`[cli-memory-dream] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
