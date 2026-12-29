#!/usr/bin/env node
/**
 * Bin shim for `cli-reviews` (AISDLC-616).
 *
 * Reviewer marginal-value analysis over the append-only reviews ledger
 * (`.ai-sdlc/reviews/*.jsonl`): per-role block rate, sole-blocker rate,
 * cross-reviewer finding overlap, and McNemar-style discordant-pair counts.
 *
 * Subcommands:
 *   analyze [--repo-root ...] [--json]
 *   check-config [--repo-root <path>] [--ref <ref>]
 *
 * Compiled entry lives in `dist/cli/reviews.js` after `pnpm build`.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runReviewsCli } = await import('../dist/cli/reviews.js');

runReviewsCli().catch((err) => {
  process.stderr.write(`[cli-reviews] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
