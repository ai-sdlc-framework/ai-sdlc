#!/usr/bin/env node
/**
 * Bin shim for `cli-orchestrator-corpus` (AISDLC-169.5 / RFC-0015 §11 Phase 5).
 * Forwards to the compiled router. Compiled entry lives in
 * `dist/cli/orchestrator-corpus.js` after `pnpm build`.
 *
 * The CLI aggregates downloaded orchestrator events.jsonl artifacts into
 * an unattended-completion + quota-burn report and recommendation
 * envelope. See `pipeline-cli/src/cli/orchestrator-corpus.ts` for the
 * full contract and `docs/operations/cli-hierarchy.md` for how
 * the recommendation drives the AI_SDLC_AUTONOMOUS_ORCHESTRATOR
 * default-on promotion decision.
 */
// AISDLC-1414: time this command (first import, so it runs before the CLI loads).
import '../dist/cli/command-span.js';
import { enableCompileCache } from 'node:module';

// AISDLC-1658: the CLI loads after the compile cache is on (node default directory, under the OS temp).
enableCompileCache?.();
const { runOrchestratorCorpusCli } = await import('../dist/cli/orchestrator-corpus.js');

runOrchestratorCorpusCli().catch((err) => {
  process.stderr.write(`[cli-orchestrator-corpus] error: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
