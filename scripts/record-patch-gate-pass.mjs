#!/usr/bin/env node
/**
 * scripts/record-patch-gate-pass.mjs (AISDLC-1845)
 *
 * The verification step calls this after its tests and patch gate passed, so a push of the same
 * tree starts no second run. `--whole-packages`: every covered package ran in full.
 */
import { gateFacts, gitSafeEnv, packagesToCover, writePass } from './pre-push-patch-coverage.mjs';
import { listChangedFiles } from './check-pr-patch-coverage.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packages = packagesToCover(
  listChangedFiles({ base: 'origin/main', head: 'HEAD', cwd: root }),
);
writePass(gateFacts(gitSafeEnv()), { packages, full: process.argv.includes('--whole-packages') });
