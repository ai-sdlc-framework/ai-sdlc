#!/usr/bin/env node
/**
 * Bin shim for `cli-capture-lifecycle` (RFC-0024 Refit Phase 6 / AISDLC-278).
 * Forwards to the compiled lifecycle CLI router in `dist/cli/capture-lifecycle.js`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runCaptureLifecycleCli } = await import('../dist/cli/capture-lifecycle.js');

runCaptureLifecycleCli().catch((err) => {
  process.stderr.write(`[cli-capture-lifecycle] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
