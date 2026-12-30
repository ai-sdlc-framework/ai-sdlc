// Generated from ai-sdlc-plugin/hooks/lib/prompt-rules.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * Single source for the "never do X" rules that agent and command prompts carry
 * (AISDLC-651.2).
 *
 * Why one source: the same rule used to be pasted, in slightly different words,
 * into every agent and command prompt (and escalated in some). Every copy is
 * re-read on every turn and the copies drift. Each rule here is ONE line that
 * names the sanctioned alternative and says whether a hook enforces it. A prompt
 * opts in by carrying a generated block:
 *
 *   <!-- prompt-rules:begin ids=merge,force-push -->
 *   - ...
 *   <!-- prompt-rules:end -->
 *
 * `ai-sdlc-plugin/scripts/sync-prompt-rules.mjs` rewrites the block;
 * `ai-sdlc-plugin/commands/prompt-rules.test.mjs` fails when a block drifts from
 * this file or when a rule appears more than once in a prompt.
 *
 * Policy-configurable rules (merge, force-push, close, delete) name the config key
 * instead of restating the resolved policy: the SessionStart / SubagentStart hooks
 * render the resolved policy for the live session (governance-resolver.js).
 */

/**
 * @typedef {{ id: string, text: string, detect: RegExp, promptOnly?: boolean }} PromptRule
 * `detect` matches a restatement of the rule anywhere in a prompt; the block line
 * for the rule must match it exactly once and nothing else in the file may.
 * `promptOnly` rules render only in the prompts whose block names them, never in the
 * session-wide fixed prefix (fixed-prefix.js), so a role-specific rule costs no other session.
 */

/** @type {PromptRule[]} */
const PROMPT_RULES = [
  {
    id: 'merge',
    text: '**Merge:** only via `cli-merge-if-eligible` when `governance.allowMerge` permits it; the raw `gh pr merge` (any form, `--auto` included) is not a sanctioned path; branch protection on `main` and the `ai-sdlc/pr-ready` rollup are the controls.',
    detect: /gh pr merge/g,
  },
  {
    id: 'force-push',
    text: '**Force-push:** only `git push --force-with-lease origin HEAD:refs/heads/<your-branch>` to your own task branch after a rebase (from the parent cwd, prefix `git -C <main>/.worktrees/<task-id>`); plain `git push --force`/`-f` and any push to `main`/`master` are refused (lease guard hook, branch protection).',
    detect: /git push --force(?!-with-lease)/g,
  },
  {
    id: 'close',
    text: '**Close:** never close PRs or issues (`gh pr close`, `gh issue close`); report in `notes` instead (instruction only, no hook).',
    detect: /gh pr close/g,
  },
  {
    id: 'branch-delete',
    text: '**Delete branches:** never (`git branch -D`/`-d`); leave cleanup to `/ai-sdlc cleanup`; `cli-file --pr` removes its own local `ai-sdlc/file-<id>` branch after the push (AISDLC-1221) (instruction only, no hook).',
    detect: /git branch -D/g,
  },
  {
    id: 'destructive-git',
    text: '**Destructive git:** never `git reset --hard`, `git checkout -- .` or `git restore .`; use a WIP commit plus `git reset --soft` to set work aside (instruction only, no hook).',
    detect: /git reset --hard/g,
  },
  {
    id: 'stash',
    text: '**Stash:** never `git stash pop`, `git stash clear` or a bare `git stash drop`; the stack is shared across worktrees, so prefer a WIP commit, or `git stash push -u -m <tag>` then `git stash apply <ref>` (instruction only, no hook).',
    detect: /git stash pop/g,
  },
  {
    id: 'ci-skip',
    text: '**CI-skip markers:** never write `[skip ci]`, `[ci skip]`, `[no ci]`, `[skip actions]` or `[actions skip]` in a commit message (backticks do not help); write the paren form `(skip ci marker)`; `check-skip-ci-marker.sh` blocks the push.',
    detect: /\[skip ci\]/g,
  },
  {
    id: 'governance-config',
    text: '**Governance config:** edit `.ai-sdlc/**` only when the task names the file and the change; write runtime artifacts through their CLIs; for untrusted runs the PreToolUse hook blocks it, so ask a maintainer in the PR instead of retrying (`.github/workflows/**` is blocked only when `blockedPaths` lists it).',
    detect: /\.ai-sdlc\/\*\*/g,
  },
  {
    id: 'oq-resolution',
    text: '**RFC Open Questions:** never add a `**Resolution:**` marker (AISDLC-298); on a blocking OQ run `cli-decisions escalate` (scope `rfc:RFC-XXXX`), return `prUrl: null` with the RFC, OQ and options in `notes`; a non-blocking OQ gets a PR-body assumption only.',
    detect: /\*\*Resolution:\*\*/g,
  },
  {
    id: 'pre-work',
    text: '**Pre-work flags:** when the task says "Pre-work required", "Pre-conditions:" or "operator walkthrough needed", STOP and return `prUrl: null` naming the unmet precondition; never self-authorize scope expansion (AISDLC-308).',
    detect: /Pre-work required/gi,
  },
  {
    id: 'worktree-cwd',
    text: '**Worktree cwd (AISDLC-1019):** every git write (commit, rebase, push) runs with the task worktree as cwd, never the Pattern C parent (a parent push of main overwrites the task branch and auto-closes the PR; the PreToolUse hook denies it); never run `gh pr reopen`, report a closed PR in `notes` for dispatch.',
    detect: /gh pr reopen/g,
  },
  {
    id: 'no-cd-remove',
    text: '**Removals without cd (AISDLC-1549):** run commands from the worktree with absolute paths or `git -C`/`pnpm --dir`; never `cd` inside a compound command that removes files (the executor permission hook denies it; instruction plus hook).',
    detect: /never `cd` inside a compound command/g,
    promptOnly: true,
  },
  {
    id: 'executor-no-question',
    text: '**Executor questions:** no channel reaches an executor, so never wait on a question; when a step cannot proceed, write the exact refusal and the options into the verdict notes, report `failed` or `iterate-needed`, release nothing by force and stop; the dispatch tick routes it, and a class (c) question goes through `cli-decisions escalate`.',
    detect: /never wait on a question/g,
  },
  {
    id: 'hold-reporting',
    text: '**A hold limits actions, never reporting:** the planner pauses the drain with `cli-hierarchy hold --reason <text>` (never a prose "stay idle"), which blocks claims and relaunches only; every blocker, verdict and merge sha still goes to the parent tier by `SendMessage` as it happens, and pane text is not a report.',
    detect: /hold limits actions/g,
  },
  {
    id: 'hook-git-env',
    text: '**Hook-spawned processes (AISDLC-1129):** a change that spawns a process from a git hook (husky, pre-push, lint-staged) must state how it handles `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` and `GIT_PREFIX` (unset, scrub with `gitSafeEnv()`, or justify keeping one); an undeclared inheritance is a critical finding (the 2026-10-30 parent-checkout deletion).',
    detect: /Hook-spawned processes/g,
  },
  {
    id: 'knowledge-context',
    text: '**Knowledge context:** give a filed task, decision or RFC draft a `## Context` section citing knowledge entry ids found with `cli-context query`; `cli-file` and `cli-decisions add --file` warn on none, never refuse.',
    detect: /citing knowledge entry ids/g,
    promptOnly: true,
  },
  {
    id: 'watchdog-report',
    text: '**Watchdog reports:** a message starting `[watchdog-report <id>]` is a gap the watchdog found; act on each item, and file one automation task for each gap kind the watchdog does not know (DEC-0401); a repeat after 60 minutes means the gap is still open (instruction only, no hook).',
    detect: /\[watchdog-report/g,
    promptOnly: true,
  },
  {
    id: 'dependency-limit',
    text: '**Dependency limits go to the operator:** when a rate limit, API quota or other limit of a dependency (GitHub, Actions, npm, the Claude Code harness) blocks or slows work, escalate it with `cli-decisions escalate` or `add --scope dependency-limit:<dependency>`, giving the error, when it hit, the call volume and the options; never ship a throttle, sleep, spacing, cap or degraded mode against it without an operator decision record; a reviewer flags one as critical.',
    detect: /Dependency limits go to the operator/g,
  },
  {
    id: 'tmux-socket',
    text: 'Never run a tmux command from code or a shell without a private socket (`-L` or `-S`); `TMUX` and the default server run every agent session; a hook refuses it.',
    detect: /without a private socket/g,
  },
];

const BEGIN_RE = /<!-- prompt-rules:begin ids=([a-z0-9,-]+) -->/;
const END = '<!-- prompt-rules:end -->';

/** @param {string} id @returns {PromptRule} */
function getRule(id) {
  const rule = PROMPT_RULES.find((r) => r.id === id);
  if (!rule) throw new Error(`unknown prompt rule id: ${id}`);
  return rule;
}

/**
 * Renders the generated block (markers included) for the given rule ids, in the
 * given order.
 * @param {string[]} ids
 */
function renderPromptRulesBlock(ids) {
  const lines = ids.map((id) => `- ${getRule(id).text}`);
  return [`<!-- prompt-rules:begin ids=${ids.join(',')} -->`, ...lines, END].join('\n');
}

/**
 * Finds the generated block in a prompt file.
 * @param {string} content
 * @returns {{ ids: string[], start: number, end: number, block: string } | null}
 */
function findPromptRulesBlock(content) {
  const m = BEGIN_RE.exec(content);
  if (!m) return null;
  const endIdx = content.indexOf(END, m.index);
  if (endIdx === -1) return null;
  const end = endIdx + END.length;
  return {
    ids: m[1].split(','),
    start: m.index,
    end,
    block: content.slice(m.index, end),
  };
}

/**
 * Returns `content` with its generated block regenerated from the source.
 * @param {string} content
 */
function syncPromptRules(content) {
  const found = findPromptRulesBlock(content);
  if (!found) return content;
  return (
    content.slice(0, found.start) + renderPromptRulesBlock(found.ids) + content.slice(found.end)
  );
}

/**
 * Counts how many times each rule is restated in a prompt.
 * @param {string} content
 * @returns {Record<string, number>}
 */
function countRuleRestatements(content) {
  /** @type {Record<string, number>} */
  const counts = {};
  for (const rule of PROMPT_RULES) {
    counts[rule.id] = (content.match(rule.detect) || []).length;
  }
  return counts;
}

// ── Standing decision rules (AISDLC-873) ─────────────────────────────────────

const STANDING_BEGIN = '<!-- standing-rules:begin -->';
const STANDING_END = '<!-- standing-rules:end -->';

/**
 * Projects the catalog events to the standing rules that may render: a decision
 * whose `decision-opened` event carries a one-line `standingRule`, that has an
 * `operator-answered` event, and that is not superseded, archived or overridden.
 * A rule tagged as a weakening governance change never renders (a standing rule
 * can narrow what a session does, never loosen a control). Pure and
 * deterministic; sorted by decision id. Calls no model.
 * @param {Array<Record<string, any>>} events
 * @returns {Array<{ decisionId: string, rule: string }>}
 */
function projectStandingRules(events) {
  /** @type {Map<string, { rule?: string, weakening: boolean, answered: boolean, dead: boolean }>} */
  const byId = new Map();
  for (const e of events) {
    if (!e || typeof e.decisionId !== 'string') continue;
    const cur = byId.get(e.decisionId) || { weakening: false, answered: false, dead: false };
    if (e.type === 'decision-opened') {
      const rule = typeof e.standingRule === 'string' ? e.standingRule.trim() : '';
      cur.rule = rule && !/[\r\n\u2028\u2029]/.test(rule) ? rule : undefined;
      cur.weakening = e.governanceChange?.kind === 'weakening';
    } else if (e.type === 'operator-answered') {
      cur.answered = true;
    } else if (e.type === 'superseded' || e.type === 'archived' || e.type === 'overridden') {
      cur.dead = true;
    }
    byId.set(e.decisionId, cur);
  }
  return [...byId.entries()]
    .filter(([, d]) => d.rule && d.answered && !d.dead && !d.weakening)
    .map(([decisionId, d]) => ({ decisionId, rule: /** @type {string} */ (d.rule) }))
    .sort((a, b) => (a.decisionId < b.decisionId ? -1 : a.decisionId > b.decisionId ? 1 : 0));
}

/**
 * Reads the decision events that are ON MAIN (`<root>/.ai-sdlc/_decisions/events/*.json`
 * as committed at `origin/main`, else `main`), in file-name order. A record that
 * exists only in the working tree or on a feature branch is never read, so it
 * cannot render. Returns [] when no main ref resolves or the catalog is absent.
 * @param {string} root repository root
 * @param {{ ref?: string }} [opts] override the ref (tests)
 * @returns {Array<Record<string, any>>}
 */
function loadCatalogEvents(root, opts = {}) {
  const { execFileSync } = require('node:child_process');
  const git = (/** @type {string[]} */ args) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
  const dir = '.ai-sdlc/_decisions/events';
  for (const ref of opts.ref ? [opts.ref] : ['origin/main', 'main']) {
    let names;
    try {
      names = git(['ls-tree', '--name-only', `${ref}:${dir}`]);
    } catch {
      continue;
    }
    return names
      .split('\n')
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => JSON.parse(git(['show', `${ref}:${dir}/${f}`])));
  }
  return [];
}

/**
 * Renders the standing-rules block (markers included): one line per rule.
 * @param {Array<Record<string, any>>} events
 */
function renderStandingRulesBlock(events) {
  // Adopter-visible text carries no internal ids (the command tests enforce
  // /\b[A-Z]{3,}-\d+\b/ is absent), so the decision id orders the lines but is
  // not printed; the catalog is the place to look a rule's record up.
  const lines = projectStandingRules(events).map((r) => `- **Standing rule:** ${r.rule}`);
  // No rules: one line, so an empty block costs a prompt a single line.
  if (lines.length === 0) return STANDING_BEGIN + STANDING_END;
  return [STANDING_BEGIN, ...lines, STANDING_END].join('\n');
}

/**
 * Regenerates the standing-rules block in `content`; unchanged when it has none.
 * @param {string} content
 * @param {Array<Record<string, any>>} events
 */
function syncStandingRules(content, events) {
  const start = content.indexOf(STANDING_BEGIN);
  if (start === -1) return content;
  const endIdx = content.indexOf(STANDING_END, start);
  if (endIdx === -1) return content;
  return (
    content.slice(0, start) +
    renderStandingRulesBlock(events) +
    content.slice(endIdx + STANDING_END.length)
  );
}

module.exports = {
  PROMPT_RULES,
  projectStandingRules,
  loadCatalogEvents,
  renderStandingRulesBlock,
  syncStandingRules,
  getRule,
  renderPromptRulesBlock,
  findPromptRulesBlock,
  syncPromptRules,
  countRuleRestatements,
};
