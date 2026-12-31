// Generated from ai-sdlc-plugin/hooks/codex-session-start.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * Codex SessionStart hook (AISDLC-1921, RFC-0074 OQ-3).
 *
 * Writes one marker for each NEW Codex session, as `subagent-start.js` does for
 * a Claude Code subagent. `attestation/codex-review-proof.ts` reads it.
 *
 * A resumed, cleared or compacted session gets no marker, and a marker that is
 * there is never written again. The folder lies in CODEX_HOME, outside what a
 * sandboxed agent can write to.
 *
 * Prints nothing (Codex would add it to the context) and never fails the
 * session: a missing marker only makes a review fail its checks.
 */

const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');

try {
  const input = JSON.parse(readFileSync(0, 'utf-8'));
  const id = input && input.session_id;
  if (input.source === 'startup' && typeof id === 'string' && /^[0-9a-f-]+$/i.test(id)) {
    const home = process.env.CODEX_HOME || join(homedir(), '.codex');
    const dir = join(home, 'ai-sdlc-codex-review', 'markers');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${id}.json`),
      `${JSON.stringify({ sessionId: id, source: input.source, firedAt: new Date().toISOString() })}\n`,
      { flag: 'wx' },
    );
  }
} catch {
  // never fails the session
}
