/**
 * The `@ai-sdlc/pipeline-cli/decisions-read` entry point (RFC-0066 phase 1): the `cli-decisions`
 * library seams plus `answerDecision`, which lives in its own module so the CLI entry does not load
 * it at startup (AISDLC-1658).
 *
 * @module cli/decisions-read
 */

export * from './decisions.js';
export * from './decisions-answer.js';
// AISDLC-1662: the research request of an open decision, served to the control app.
export { readResearchState, requestResearch } from '../decisions/research-request.js';
export type { ResearchState } from '../decisions/research-request.js';
