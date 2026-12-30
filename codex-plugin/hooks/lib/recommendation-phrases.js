// Generated from ai-sdlc-plugin/hooks/lib/recommendation-phrases.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * The phrases that mark a planner reply as recommending an action or asking for
 * a go (AISDLC-1798). This is the one list; `lib/recommendation-gate.js` matches
 * it case-insensitively against each block of the reply.
 */

'use strict';

const RECOMMENDATION_PHRASES = [
  // asks for a go
  /\b(?:shall|should|may) I\b/,
  /\bdo you want\b/,
  /\bwould you like\b/,
  /\bwant me to\b/,
  // not "filed on your go" or "your approval is noted": those report, they do not ask
  /(?<!\b(?:filed|done|made|merged) on )\byour (?:go|go-ahead|approval|sign-?off|ok)\b(?! is (?:noted|recorded))/,
  /\b(?:give|tell) me (?:the |a )?go\b/,
  /\bsay (?:the word|go|yes)\b/,
  /\bif you (?:agree|approve|want|like|say so|are ok(?:ay)?)\b/,
  /\b(?:ok|okay) to (?:go|proceed|file|send|post|merge|dispatch)\b[^.\n]*\?/,
  /\blet me know (?:if|whether|which)\b/,
  /\b(?:awaiting|waiting (?:for|on)) (?:your|you)\b/,
  /\b(?:please )?confirm (?:that|whether|and I)\b/,
  // recommends an action
  /\bI(?:'d| would)? (?:recommend|suggest|propose)\b/,
  /\bmy (?:recommendation|suggestion|proposal)\b/,
  /^\W*(?:recommendation|recommended)\b\W*:/,
  /\bI (?:can|could) (?:also )?(?:file|draft|open|send|post|add|fix)\b/,
  /\bworth (?:filing|a task|fixing)\b/,
];

module.exports = { RECOMMENDATION_PHRASES };
