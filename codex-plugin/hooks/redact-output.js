// Generated from ai-sdlc-plugin/hooks/redact-output.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * AI-SDLC output redaction hook (PostToolUse on Bash and Read, AISDLC-1975).
 *
 * Returns `updatedToolOutput` in the shape of the tool when the output holds a secret,
 * and nothing otherwise. No message of this hook ever carries tool output or an error
 * text: either can quote the secret. See docs/operations/tool-output-redaction.md.
 */

'use strict';

const { readStdinSync } = require('./lib/read-stdin');
const { loadPatterns, redactResponse } = require('./lib/output-redaction');

const emit = (result) => process.stdout.write(JSON.stringify(result) + '\n');

async function main() {
  const input = JSON.parse(readStdinSync());
  const response = input?.tool_response;
  if (response === undefined || response === null) return;
  const patterns = await loadPatterns();
  if (!patterns) {
    emit({
      systemMessage:
        'AI-SDLC: tool output is NOT checked for secrets, the redactor was not found. ' +
        'Install the plugin runtime dependencies, or run pnpm build in the monorepo.',
    });
    return;
  }
  const { changed, value } = redactResponse(response, patterns);
  if (!changed) return;
  emit({
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      updatedToolOutput: value,
      additionalContext:
        '[ai-sdlc] A secret in this tool output was replaced with [REDACTED:...]. Do not print it again.',
    },
  });
}

main().catch(() => {
  emit({ systemMessage: 'AI-SDLC: tool output was NOT checked for secrets, the hook failed.' });
});
