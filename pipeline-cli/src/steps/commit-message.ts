/**
 * The one builder for the commit messages the pipeline writes (AISDLC-1732), and
 * the two project settings it follows.
 *
 * `spec.governance.commitAttribution` (default `true`) and
 * `spec.governance.completionCommitSubject` (default `chore: mark {taskId} complete`)
 * are read from the trusted copy of `.ai-sdlc/agent-role.yaml`: the verified main
 * checkout, never a worktree. A missing or unreadable file, or a checkout that does
 * not verify, keeps the defaults. Neither setting touches human authorship.
 *
 * @module steps/commit-message
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { verifiedMainRoot } from '../hierarchy/trusted-root.js';
import { load } from '../util/yaml.js';

/** Names no model: the pipeline cannot vouch for which one wrote the commit. */
export const COAUTHOR_TRAILER = 'Co-Authored-By: Claude <noreply@anthropic.com>';
export const DEFAULT_COMPLETION_SUBJECT = 'chore: mark {taskId} complete';
const TASK_ID_TOKEN = '{taskId}';

export interface CommitSettings {
  attribution: boolean;
  /** As configured; validated by {@link completionSubject} when a completion commit is written. */
  completionSubject: unknown;
}

export function loadCommitSettings(projectDir: string): CommitSettings {
  let gov: { commitAttribution?: unknown; completionCommitSubject?: unknown } = {};
  try {
    const root = verifiedMainRoot(projectDir);
    if (root) {
      const doc = load(readFileSync(path.join(root, '.ai-sdlc', 'agent-role.yaml'), 'utf8')) as {
        spec?: { governance?: typeof gov };
      } | null;
      gov = doc?.spec?.governance ?? {};
    }
  } catch {
    // Unreadable or unparseable: the defaults apply.
  }
  return {
    attribution: gov.commitAttribution !== false,
    completionSubject: gov.completionCommitSubject ?? DEFAULT_COMPLETION_SUBJECT,
  };
}

/** The completion commit subject for `taskId`; refuses a template that does not name the task. */
export function completionSubject(taskId: string, settings: CommitSettings): string {
  const template = settings.completionSubject;
  if (typeof template !== 'string' || !template.includes(TASK_ID_TOKEN)) {
    throw new Error(
      `governance.completionCommitSubject in .ai-sdlc/agent-role.yaml must contain ${TASK_ID_TOKEN} ` +
        `(for example "${DEFAULT_COMPLETION_SUBJECT}"); got ${JSON.stringify(template)}`,
    );
  }
  return template.split(TASK_ID_TOKEN).join(taskId);
}

const CI_SKIP_REWRITES: Array<[RegExp, string]> = [
  [/\[skip ci\]/gi, '(skip ci marker)'],
  [/\[ci skip\]/gi, '(ci skip marker)'],
  [/\[no ci\]/gi, '(no ci marker)'],
  [/\[skip actions\]/gi, '(skip actions marker)'],
  [/\[actions skip\]/gi, '(actions skip marker)'],
];

/**
 * Rewrite the five GitHub Actions CI-skip magic tokens to their paren-quoted
 * form (AISDLC-88, hard rule 7). A commit that carries one silently disables
 * verify-attestation and ai-sdlc-review.
 */
export function sanitizeCiSkipTokens(text: string): string {
  return CI_SKIP_REWRITES.reduce((acc, [re, to]) => acc.replace(re, to), text);
}

/** Subject, optional body and the trailer the settings allow, free of CI-skip tokens. */
export function buildCommitMessage(
  settings: CommitSettings,
  subject: string,
  body?: string,
): string {
  const parts = [subject, body, settings.attribution ? COAUTHOR_TRAILER : undefined];
  return sanitizeCiSkipTokens(parts.filter(Boolean).join('\n\n'));
}
