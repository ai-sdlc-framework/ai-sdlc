#!/usr/bin/env node
/**
 * Bin shim for `cli-embedding-gc` (AISDLC-338 / RFC-0019 Phase 2).
 * Forwards to the compiled embedding GC CLI router.
 * The router lives in `dist/cli/embedding-gc.js` after `pnpm build`.
 *
 * Invoke via:
 *   node pipeline-cli/bin/cli-embedding-gc.mjs run --artifacts-dir <dir>
 *   node pipeline-cli/bin/cli-embedding-gc.mjs stats --artifacts-dir <dir>
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runEmbeddingGcCli } = await import('../dist/cli/embedding-gc.js');

runEmbeddingGcCli().catch((err) => {
  process.stderr.write(`[cli-embedding-gc] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
