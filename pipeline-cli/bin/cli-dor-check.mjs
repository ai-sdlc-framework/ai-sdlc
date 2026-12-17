#!/usr/bin/env node
/**
 * Bin shim for `cli-dor-check` (AISDLC-370).
 * Pre-push DoR gate. Forwards to the compiled router at
 * `dist/cli/dor-check.js` after `pnpm build`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { exitAfterFlush } = await import('../dist/cli/exit-flush.js');
const { runDorCheckCli } = await import('../dist/cli/dor-check.js');

runDorCheckCli()
  .then((code) => exitAfterFlush(code))
  .catch((err) => {
    process.stderr.write(`[cli-dor-check] error: ${err?.message ?? String(err)}\n`);
    process.exit(2);
  });
