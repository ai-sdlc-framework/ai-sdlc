import '../../scripts/sync-meta.mjs';
#!/usr/bin/env node
/**
 * Bin shim for `cli-classify-budget` (AISDLC-147 patch 2). Forwards to the
 * compiled router. Compiled entry lives in `dist/cli/classify-budget.js`
 * after `pnpm build`.
 *
 * Wraps the Anthropic API budget-exhaustion classifier so the report job in
 * `.github/workflows/ai-sdlc-review.yml` can suppress noisy CHANGES_REQUESTED
 * when ALL three reviewers fail with credit-exhausted errors.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runClassifyBudgetCli } = await import('../dist/cli/classify-budget.js');

runClassifyBudgetCli().catch((err) => {
  process.stderr.write(`[cli-classify-budget] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
