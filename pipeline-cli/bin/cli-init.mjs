#!/usr/bin/env node
/**
 * Bin shim for `cli-init` (AISDLC-910): scaffold the required consumer
 * configuration from the manifest. Forwards to `dist/cli/init.js`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { exitAfterFlush } from '../dist/cli/exit-flush.js';
import { runInitCli } from '../dist/cli/init.js';

runInitCli()
  .then((code) => exitAfterFlush(code))
  .catch((err) => {
    process.stderr.write(`[cli-init] error: ${err?.message ?? String(err)}\n`);
    process.exit(2);
  });
