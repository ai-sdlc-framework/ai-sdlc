#!/usr/bin/env node
/**
 * Bin shim for `cli-capture` (RFC-0024 / AISDLC-269). Forwards to the
 * compiled capture CLI router. The router lives in `dist/cli/capture.js`
 * after `pnpm build`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runCaptureCli } = await import('../dist/cli/capture.js');

runCaptureCli().catch((err) => {
  process.stderr.write(`[cli-capture] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
