// Generated from ai-sdlc-plugin/hooks/lib/fixed-prefix.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * Fixed-prefix renderer (RFC-0053 OQ-4, AISDLC-782).
 *
 * The fixed prefix is defined by what it may contain, not only by size:
 *   1. governance controls rendered from `spec.governance` configuration (RFC-0048),
 *   2. the role and task frame,
 *   3. pointers (path-bound rule files and runbooks).
 * Nothing else. It stays under `prefix.maxBytes` (10240); a test fails on growth.
 * Supersedes the one-time diets in AISDLC-742 and AISDLC-651.2.
 */
const { PROMPT_RULES } = require('./prompt-rules.js');
const {
  renderSessionStartHardRules,
  resolveGovernanceFromYaml,
} = require('./governance-resolver.js');

const PREFIX_MAX_BYTES = 10240;

/**
 * AISDLC-1544: the one table that selects which controls a session carries by hierarchy role.
 * A rule absent from the table, and any session with no known role, gets the full set; a row
 * lists the roles that do NOT carry the rule (they cannot break it). Rule text stays defined
 * once: prompt-rules.js for `PROMPT_RULES` ids, session-start.js for the two `extra` ids.
 */
const PLANNER_ROLES = ['planner', 'operator-dispatch'];
// `branch-delete` stays for planners: they run git and gh and can delete a branch.
// `operational-rules` has no row: renderOperationalRules already selects by hierarchy role
// and applies to every role.
const RULE_EXCLUDED_ROLES = {
  'destructive-git': PLANNER_ROLES,
  stash: PLANNER_ROLES,
  'worktree-cwd': PLANNER_ROLES,
  'pre-work': PLANNER_ROLES,
  'executor-no-question': PLANNER_ROLES,
  'hook-git-env': PLANNER_ROLES,
  'pre-commit': PLANNER_ROLES,
  'review-policy': PLANNER_ROLES,
};

/** Goal stated in the frame of a role whose work is not the agent-role.yaml developer goal. */
const ROLE_GOALS = {
  planner:
    'Plan and route work: file tasks, decisions and RFCs, read landing records, hold or release the drain; commit nothing in a task worktree.',
  'operator-dispatch':
    'Dispatch backlog tasks to executors and route their results; commit nothing in a task worktree.',
};

/** @param {string} id @param {string | undefined} role */
function appliesToRole(id, role) {
  return !(role && (RULE_EXCLUDED_ROLES[id] || []).includes(role));
}

/**
 * @param {{ governanceYaml?: string, resolved?: object, role?: string, taskId?: string, pointers?: string[], frameExtra?: string[], controlsExtra?: string[] }} input
 * @returns {{ controls: string[], frame: string[], pointers: string[] }}
 */
function buildFixedPrefix({
  governanceYaml = '',
  resolved: resolvedIn,
  role,
  hierarchyRole,
  taskId,
  pointers = [],
  frameExtra = [],
  controlsExtra = [],
} = {}) {
  // `controlsExtra` entries may be `{ id, text }` so the role table can select them.
  const extras = controlsExtra
    .filter((c) => (typeof c === 'string' ? c : c && appliesToRole(c.id, hierarchyRole)))
    .map((c) => (typeof c === 'string' ? c : c.text));
  const resolved = resolvedIn || resolveGovernanceFromYaml(governanceYaml);
  const controls = [
    ...renderSessionStartHardRules(resolved).split('\n'),
    ...PROMPT_RULES.filter((r) => !r.promptOnly && appliesToRole(r.id, hierarchyRole)).map(
      (r) => r.text,
    ),
    ...extras,
  ].filter((c) => c.trim());
  const frame = [];
  if (role) frame.push(`Role: ${role}`);
  if (taskId) frame.push(`Task: ${taskId}`);
  const roleGoal = ROLE_GOALS[hierarchyRole];
  frame.push(...(roleGoal ? [`Goal: ${roleGoal}`] : frameExtra));
  return { controls, frame, pointers: [...pointers] };
}

/** @param {ReturnType<typeof buildFixedPrefix>} p */
function renderFixedPrefix(p) {
  const parts = [];
  if (p.frame.length) parts.push(['## Frame', ...p.frame].join('\n'));
  parts.push(['## Governance controls', ...p.controls.map((c) => `- ${c}`)].join('\n'));
  if (p.pointers.length) parts.push(['## Pointers', ...p.pointers.map((x) => `- ${x}`)].join('\n'));
  return parts.join('\n\n') + '\n';
}

module.exports = {
  PREFIX_MAX_BYTES,
  RULE_EXCLUDED_ROLES,
  ROLE_GOALS,
  buildFixedPrefix,
  renderFixedPrefix,
};
