#!/usr/bin/env node
/**
 * Bin shim for `cli-hierarchy`.
 *
 * Starts, inspects and stops the planner / dispatch / executor session
 * hierarchy, one named tmux session per agent.
 *
 * Usage:
 *   node pipeline-cli/bin/cli-hierarchy.mjs up --executors 2
 *   node pipeline-cli/bin/cli-hierarchy.mjs attach planner
 *   node pipeline-cli/bin/cli-hierarchy.mjs status
 *   node pipeline-cli/bin/cli-hierarchy.mjs down --role executor-beta
 *
 * Compiled entry lives in `dist/cli/hierarchy.js` after `pnpm build`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { exitAfterFlush } = await import('../dist/cli/exit-flush.js');
const { runHierarchyCli } = await import('../dist/cli/hierarchy.js');

// AISDLC-1681.1: the slow tick parts run detached.
runHierarchyCli(undefined, {}, { detachTickJobs: true }).then(
  (code) => exitAfterFlush(code),
  (err) => {
    process.stderr.write(`[cli-hierarchy] error: ${err?.message ?? String(err)}\n`);
    process.exit(1);
  },
);
