#!/usr/bin/env node
/** Bin shim for `cli-self-update` (AISDLC-1768). Forwards to `dist/cli/self-update.js`. */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

enableCompileCache?.();
const { fileURLToPath } = await import('node:url');
const { selfUpdateCli } = await import('../dist/cli/self-update.js');

process.exitCode = selfUpdateCli(process.argv.slice(2), fileURLToPath(import.meta.url));
