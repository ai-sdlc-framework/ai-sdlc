#!/usr/bin/env node
/**
 * Bin shim for `cli-deps` (AISDLC-117). Forwards to the compiled deps CLI
 * router. The router lives in `dist/cli/deps.js` after `pnpm build`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runDepsCli } = await import('../dist/cli/deps.js');

runDepsCli().catch((err) => {
  process.stderr.write(`[cli-deps] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
