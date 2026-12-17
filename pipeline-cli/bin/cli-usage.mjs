#!/usr/bin/env node
/**
 * Bin shim for `cli-usage`. Forwards to the compiled router in
 * `dist/cli/usage.js`.
 *
 * Invoke via:
 *   node pipeline-cli/bin/cli-usage.mjs ingest [--backfill] [--json]
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runUsageCli } = await import('../dist/cli/usage.js');

runUsageCli().catch((err) => {
  process.stderr.write(`[cli-usage] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
