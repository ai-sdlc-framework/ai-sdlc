#!/usr/bin/env node
/**
 * Bin shim for `cli-file` (AISDLC-801). Forwards to `dist/cli/file.js`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { exitAfterFlush } = await import('../dist/cli/exit-flush.js');
const { runFileCli } = await import('../dist/cli/file.js');

runFileCli()
  .then((code) => exitAfterFlush(code))
  .catch((err) => {
    process.stderr.write(`[cli-file] error: ${err?.message ?? String(err)}\n`);
    process.exit(2);
  });
