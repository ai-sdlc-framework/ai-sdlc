// Generated from ai-sdlc-plugin/hooks/lib/lease-push-guard.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * Own-branch force-with-lease guard (RFC-0051 section 10).
 *
 * Pure decision logic for `allowForcePush: leaseOnOwnBranch`. It is only
 * consulted when the trusted policy resolved to `leaseOnOwnBranch`; under
 * `never` the hook never calls it, so behavior there is unchanged.
 *
 * evaluateLeasePush(command, ctx) returns one of:
 *   { decision: 'none' }            not a force-ish git push — caller proceeds
 *                                   with its normal (unchanged) checks
 *   { decision: 'allow' }           a single, fully-parsed `git push` with a
 *                                   lease whose every target is the worktree's
 *                                   own, non-protected branch
 *   { decision: 'deny', reason }    force-ish push that is not positively
 *                                   allowed — block
 *
 * Posture: positively parse or block. The ALLOW shape is deliberately small:
 *   git push <configured-remote-name> [--force-with-lease[=<own>[:<sha>]]]
 *       [--force-if-includes] [-u|--set-upstream] [-q|-v] <refspec>...
 * with no quoting, no shell metacharacters, no wrapper/env prefix, no git
 * global options. The remote and a refspec are both required. Accepted refspecs have
 * a fully qualified destination: `HEAD:refs/heads/<own>`, `<own>:refs/heads/<own>`,
 * `refs/heads/<own>:refs/heads/<own>`. Every no-colon refspec (bare `HEAD`, `<own>`,
 * `refs/heads/<own>`) is refused: git maps it through remote.<name>.push /
 * push.default / branch.<own>.merge (or a local ref named HEAD) and it can land on
 * main. An omitted remote or refspec is refused for the same reason. A short
 * destination (`<own>:<own>`) is refused too: it is matched against remote refs we
 * cannot see (a tag of that name would win). Anything else that looks like a force-ish
 * push is denied.
 *
 * ctx (all injected so tests never touch git):
 *   ownRef:            string | null  — FULL ref the worktree has checked out
 *                                       (`git symbolic-ref -q HEAD`); must be
 *                                       `refs/heads/<name>`
 *   taskId:            string | null  — lower-case task id from the worktree's
 *                                       `.active-task` (null = absent/malformed)
 *   worktreeName:      string | null  — basename of the worktree root directory
 *   role:              string | undefined — AI_SDLC_HIERARCHY_ROLE (AISDLC-830: `planner`
 *                                       may push its own file-* filing branch)
 *   refAliasState:     (name) => 'clear' | 'collides' | 'error'
 *                                     — whether a local ref OTHER than
 *                                       refs/heads/<name> answers to the short
 *                                       name `<name>` (tag, refs/<name>,
 *                                       refs/remotes/<name>...); 'error' = unknown
 *   protectedBranches: string[]       — policy-listed protected names (exact
 *                                       or trailing `*` prefix)
 *   remotes:           string[]       — configured remote NAMES
 *   aliasLookup:       (name) => string | null — git alias value, if any
 *
 * Like the stash guard, a static matcher cannot defeat a deliberately hostile
 * agent (`X=--force; git push $X` style variable state is treated as
 * unparseable and denied only when the command also mentions a git push); it
 * exists to stop accidental and common-shape force pushes.
 */

'use strict';

// Always protected, merged with the policy's `protectedBranches`. Entries may
// use `*` (matches any run of characters).
const DEFAULT_PROTECTED = [
  'main',
  'master',
  'release-please--branches--*',
  'gh-pages',
  'production',
  'prod',
  'release/*',
  'releases/*',
];
// Pseudo-ref names git resolves from the git dir itself (rule `<name>`).
const PSEUDO_REF_RE = /^[A-Z_]+$/;
const WRAPPERS = new Set(['env', 'command', 'exec', 'sudo', 'nohup', 'time', 'builtin', 'xargs']);
const BRANCH_RE = /^[A-Za-z0-9._/-]+$/;
// First path segments git's short-name resolution can reinterpret as a
// different ref namespace (`heads/x` -> refs/heads/x, `tags/x`, `remotes/...`).
const AMBIGUOUS_FIRST_SEGMENTS = new Set(['refs', 'heads', 'tags', 'remotes']);
// Long options (after `--`) whose abbreviations must be treated as force-ish.
const FORCEISH_LONG = ['force', 'mirror', 'delete', 'prune', 'all'];
const FORCE_CONFIG_ENV_RE = /^GIT_CONFIG_(COUNT|KEY_|VALUE_|PARAMETERS)/;

/** `refs/heads/<x>` -> `<x>`; otherwise null. */
function branchFromRef(ref) {
  return typeof ref === 'string' && ref.startsWith('refs/heads/')
    ? ref.slice('refs/heads/'.length)
    : null;
}

/** A branch short name safe to compare textually against refspec text. */
function isPlainBranchName(name) {
  if (typeof name !== 'string' || !BRANCH_RE.test(name) || name.startsWith('-')) return false;
  if (PSEUDO_REF_RE.test(name)) return false;
  if (name.startsWith('/') || name.endsWith('/') || name.includes('//') || name.includes('..')) {
    return false;
  }
  return !AMBIGUOUS_FIRST_SEGMENTS.has(name.split('/')[0]);
}
const SAFE_COMPANION_FLAGS = new Set([
  '--force-if-includes',
  '-u',
  '--set-upstream',
  '-q',
  '--quiet',
  '-v',
  '--verbose',
]);

/** Echoes a refused flag, except force/hook-skipping spellings (never repeated back as options). */
function describeFlag(t) {
  if (/^--?[A-Za-z-]+$/.test(t) && !/force(?!-)|verify|^-[^-]*f/.test(t)) return `'${t}'`;
  return '(a plain force or hook-skipping flag)';
}
const META_RE = /[;&|<>`$\\()\n\r*?[\]{}!#~'"]/;

/** Simple `*` glob, case-insensitive; an odd pattern fails closed (matches everything). */
function globMatch(pattern, name) {
  const p = pattern.toLowerCase();
  if (!/^[a-z0-9._/*-]+$/.test(p)) return true;
  const re = new RegExp(
    `^${p
      .split('*')
      .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
  );
  return re.test(name.toLowerCase());
}

function isProtectedBranch(name, protectedBranches) {
  const short = name.replace(/^refs\/heads\//, '');
  for (const p of [...DEFAULT_PROTECTED, ...(protectedBranches || [])]) {
    if (globMatch(p, short)) return true;
  }
  return false;
}

/** Strips quotes/backslashes, then splits into shell segments of tokens. */
function toSegments(command) {
  const flat = command.replace(/['"\\]/g, '');
  return flat
    .split(/[;&|\n\r`(){}]|\$\(/)
    .map((seg) => seg.split(/[ \t]+/).filter(Boolean)) // bash word splitting, not JS \s
    .filter((toks) => toks.length > 0);
}

function basename(tok) {
  const i = tok.lastIndexOf('/');
  return i === -1 ? tok : tok.slice(i + 1);
}

/** Index of the `git` token in a segment, allowing only wrapper/assignment prefixes. */
function findGitIndex(toks) {
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    if (basename(t) === 'git') return i;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t) || WRAPPERS.has(t) || t.startsWith('-')) continue;
    return -1;
  }
  return -1;
}

function isForceish(tok) {
  if (tok.startsWith('--')) {
    const body = tok.slice(2).split('=')[0];
    if (body === '') return false;
    // Any (abbreviated) prefix of a force-class option; `--follow-tags` is not.
    return FORCEISH_LONG.some((o) => o.startsWith(body) || body.startsWith('force'));
  }
  if (tok.startsWith('-')) return /^-[^-]*[fd]/.test(tok);
  return tok.startsWith('+') || tok.startsWith(':') || /:$/.test(tok);
}

/** True when the segment is (or may be) a `git push`. Returns reason-ish info. */
function classifySegment(toks, aliasLookup) {
  const gi = findGitIndex(toks);
  if (gi === -1) return { push: false };
  const after = toks.slice(gi + 1);
  const envConfig = toks.slice(0, gi).some((t) => FORCE_CONFIG_ENV_RE.test(t));
  const hasDollar = toks.some((t) => t.includes('$'));
  // Skip git global options to find the subcommand.
  let i = 0;
  let aliasOverride = false;
  while (i < after.length && after[i].startsWith('-')) {
    const o = after[i];
    if (o === '-c') {
      if (/^alias\./i.test(after[i + 1] || '')) aliasOverride = true;
      i += 2;
    } else if (['-C', '--git-dir', '--work-tree', '--namespace', '--exec-path'].includes(o)) {
      i += 2;
    } else {
      i += 1;
    }
  }
  const sub = after[i];
  if (sub === undefined) return { push: false };
  let isPush = sub === 'push';
  if (!isPush && typeof aliasLookup === 'function' && /^[A-Za-z0-9_-]+$/.test(sub)) {
    const a = aliasLookup(sub);
    if (typeof a === 'string' && /push/.test(a)) {
      isPush = true;
      // A force flag baked into the alias body cannot be bounded: treat as force-ish.
      if (a.split(/\s+/).some(isForceish)) aliasOverride = true;
    }
  }
  if (aliasOverride || (hasDollar && after.some((t) => t === 'push' || t.includes('$')))) {
    isPush = isPush || after.some((t) => t === 'push' || t.includes('push'));
  }
  if (envConfig) isPush = true; // injected git config can define any alias
  return {
    push: isPush,
    rest: after.slice(i + 1),
    unparseable: aliasOverride || hasDollar || envConfig,
  };
}

/**
 * The task-binding half of the lease decision, shared with the preflight in
 * `trusted-policy.js` (`evaluateLeasePush`) so both name the same condition:
 * the sentinel task id must exist, the worktree directory must be named after
 * it, and the branch must be `ai-sdlc/<id>` or `ai-sdlc/<id>-*`. Returns null
 * when all three agree, else `{ condition, found, expected, reason }`.
 */
/**
 * AISDLC-830 (DEC-0088): the planner-filing shape. Session role `planner`, worktree
 * directory `file-<x>`, checked-out branch exactly `ai-sdlc/file-<x>`. Never a task
 * branch, never main/master (the branch must equal ai-sdlc/<worktree dir>).
 */
function isPlannerFilingShape(role, worktreeName, own) {
  return (
    role === 'planner' &&
    typeof worktreeName === 'string' &&
    /^file-[A-Za-z0-9._-]+$/.test(worktreeName) &&
    own === `ai-sdlc/${worktreeName}`
  );
}

function taskBindingProblem(own, taskId, worktreeName, role) {
  // AISDLC-830 (DEC-0088): the planner updates its own filing branch in place.
  if (isPlannerFilingShape(role, worktreeName, own)) return null;
  if (!taskId) {
    return {
      condition: 'active-task-sentinel',
      found: 'no valid .active-task sentinel and no board claim naming a task',
      expected: 'a task id bound to this worktree',
      reason: 'no valid .active-task sentinel in this worktree',
    };
  }
  if (worktreeName !== taskId) {
    return {
      condition: 'worktree-name',
      found: `worktree directory '${worktreeName}'`,
      expected: `a directory named '${taskId}'`,
      reason: `worktree directory '${worktreeName}' does not match task '${taskId}'`,
    };
  }
  if (own !== `ai-sdlc/${taskId}` && !own.startsWith(`ai-sdlc/${taskId}-`)) {
    return {
      condition: 'branch',
      found: `branch '${own}'`,
      expected: `ai-sdlc/${taskId} or ai-sdlc/${taskId}-*`,
      reason: `branch '${own}' is not this task's branch (ai-sdlc/${taskId} or ai-sdlc/${taskId}-*)`,
    };
  }
  return null;
}

function isFixPrBranch(own, ctx) {
  const b = ctx.fixPrBranch;
  return (
    typeof b === 'string' &&
    b === own &&
    isPlainBranchName(b) &&
    !b.includes(':') &&
    !isProtectedBranch(b, ctx.protectedBranches)
  );
}

function parseAllowedShape(command, ctx) {
  if (/[^\x20-\x7e\t]/.test(command)) return 'non-printable or non-ASCII characters present';
  if (META_RE.test(command)) return 'shell metacharacters, quoting or expansion present';
  const toks = command.trim().split(/[ \t]+/);
  if (toks[0] !== 'git' || toks[1] !== 'push') {
    return 'must be exactly `git push ...` (no wrapper, env prefix or git global options)';
  }
  const own = branchFromRef(ctx.ownRef);
  if (!own || !isPlainBranchName(own)) {
    return 'current worktree branch cannot be determined or has an ambiguous name';
  }
  if (isProtectedBranch(own, ctx.protectedBranches)) {
    return `own branch '${own}' is protected`;
  }
  // Bind "own" to the dispatched TASK branch: the task id comes from the
  // worktree's .active-task, the worktree directory must be named after it, and
  // the branch must be exactly `ai-sdlc/{issueIdLower}` or carry the task prefix
  // `ai-sdlc/{issueIdLower}-{slug}` (DEC-0083).
  // All three must agree; any missing piece denies (operator sessions without a
  // sentinel get no lease push).
  // AISDLC-1363 (DEC-0421): a fix task works on the head branch of the PR it fixes, recorded by
  // the filing CLI on the inflight manifest (ctx.fixPrBranch). Only the branch condition is
  // widened, and only to that exact, non-protected, plain branch name.
  const binding = taskBindingProblem(own, ctx.taskId, ctx.worktreeName, ctx.role);
  if (binding && !(binding.condition === 'branch' && isFixPrBranch(own, ctx)))
    return binding.reason;
  // Short-name aliasing: git resolves a bare name against local refs with every
  // rule (refs/tags/<x>, refs/<x>, refs/remotes/<x>, ...). Refuse unless no
  // other local ref answers to the name (unknown counts as colliding).
  if (typeof ctx.refAliasState !== 'function' || ctx.refAliasState(own) !== 'clear') {
    return `a ref other than refs/heads/${own} answers to the name '${own}' (or this could not be checked)`;
  }
  let lease = false;
  const positionals = [];
  for (const t of toks.slice(2)) {
    if (t === '--force-with-lease') {
      lease = true;
    } else if (t.startsWith('--force-with-lease=')) {
      const val = t.slice('--force-with-lease='.length);
      const m = val.match(/^([A-Za-z0-9._/-]+)(?::[0-9a-fA-F]{7,64})?$/);
      if (!m) return 'malformed --force-with-lease value';
      const leaseRef = m[1].replace(/^refs\/heads\//, '');
      if (leaseRef !== own) return 'lease must name the own branch (or none)';
      lease = true;
    } else if (SAFE_COMPANION_FLAGS.has(t)) {
      // safe companions
    } else if (t.startsWith('-')) {
      return `flag ${describeFlag(t)} is not permitted with a lease push`;
    } else {
      positionals.push(t);
    }
  }
  if (!lease) return 'no --force-with-lease';
  const full = `refs/heads/${own}`;
  // The remote and an explicit refspec are both required: with either omitted git
  // resolves the destination through config (remote.<name>.push, push.default,
  // branch.<own>.pushRemote ...) which a static check cannot bound.
  const [remote, ...refspecs] = positionals;
  if (!remote || refspecs.length === 0) {
    return 'the remote and an explicit refspec are required (git resolves an omitted one through git config)';
  }
  if (!/^[A-Za-z0-9._-]+$/.test(remote) || !(ctx.remotes || []).includes(remote)) {
    return `remote '${remote}' is not a configured remote name`;
  }
  for (const spec of refspecs) {
    const parts = spec.split(':');
    if (parts.length > 2) return `refspec '${spec}' is not a simple branch refspec`;
    const [src, dst] = parts;
    if (!src || (parts.length === 2 && !dst)) return `refspec '${spec}' is empty or a delete`;
    if (parts.length === 1) {
      // No-colon refspecs (`HEAD`, `<own>`, `refs/heads/<own>`) are mapped by git
      // through remote.<name>.push / push.default / branch.<own>.merge, so they can
      // land on another ref (even main) via config or a local ref named like HEAD.
      return (
        `the no-colon refspec '${spec}' is refused (git may map it through git config to another ` +
        `ref, not necessarily ${full}); spell it 'HEAD:${full}'`
      );
    }
    // Colon form: git resolves a destination that is not fully qualified
    // against the REMOTE with every rule (`<x>`, refs/<x>, refs/tags/<x>,
    // refs/heads/<x>, ...), tags before heads, so `<own>` could overwrite a
    // remote tag/notes/meta ref of that name. Only the fully-qualified form is
    // unambiguous, so it is the only one accepted: aliasing is impossible by
    // construction and no remote lookup is needed.
    if (src !== 'HEAD' && src !== own && src !== full) {
      return `refspec source '${src}' is not the own branch`;
    }
    if (dst !== full) {
      return `destination '${dst}' must be spelled refs/heads/${own} (e.g. HEAD:refs/heads/${own})`;
    }
  }
  return null;
}

/**
 * `allowForcePush: lease` (AISDLC-1005, DEC-0264): returns null when the command is
 * a plain lease push (force-with-lease) to non-protected branches only, else the
 * reason. No task binding: any cwd, any session. Same positive-parse posture:
 * no metacharacters, wrapper, env prefix or git global option; no plain force,
 * `+refspec`, delete, mirror or alias. The remote must be a configured remote and an
 * explicit refspec is required, in the colon form with a fully qualified
 * `refs/heads/<name>` destination (no-colon and unqualified destinations are
 * resolved by git through config or against remote tags, so they are refused).
 */
function parseAnyBranchShape(command, ctx) {
  if (/[^\x20-\x7e\t]/.test(command)) return 'non-printable or non-ASCII characters present';
  if (META_RE.test(command)) return 'shell metacharacters, quoting or expansion present';
  const toks = command.trim().split(/[ \t]+/);
  if (toks[0] !== 'git' || toks[1] !== 'push') {
    return 'must be exactly `git push ...` (no wrapper, env prefix or git global options)';
  }
  let lease = false;
  const positionals = [];
  for (const t of toks.slice(2)) {
    if (t === '--force-with-lease') {
      lease = true;
    } else if (t.startsWith('--force-with-lease=')) {
      const val = t.slice('--force-with-lease='.length);
      if (!/^[A-Za-z0-9._/-]+(?::[0-9a-fA-F]{7,64})?$/.test(val)) {
        return 'malformed --force-with-lease value';
      }
      lease = true;
    } else if (SAFE_COMPANION_FLAGS.has(t)) {
      // safe companions
    } else if (t.startsWith('-')) {
      return `flag ${describeFlag(t)} is not permitted with a lease push`;
    } else {
      positionals.push(t);
    }
  }
  if (!lease) return 'no --force-with-lease';
  const [remote, ...refspecs] = positionals;
  if (!remote || refspecs.length === 0) {
    return 'the remote and an explicit refspec are required (git resolves an omitted one through git config)';
  }
  if (!/^[A-Za-z0-9._-]+$/.test(remote) || !(ctx.remotes || []).includes(remote)) {
    return `remote '${remote}' is not a configured remote name`;
  }
  for (const spec of refspecs) {
    const parts = spec.split(':');
    if (parts.length > 2) return `refspec '${spec}' is not a simple branch refspec`;
    const [src, dstRaw] = parts;
    if (!src || (parts.length === 2 && !dstRaw)) return `refspec '${spec}' is empty or a delete`;
    if (parts.length === 1) {
      // A no-colon refspec is mapped by git through remote.<name>.push /
      // push.default, so it can land on another ref (even main) via config.
      return (
        `the no-colon refspec '${spec}' is refused (git may map it through git config to another ` +
        `ref); spell it 'HEAD:refs/heads/<branch>'`
      );
    }
    // A destination that is not fully qualified is resolved by git against the
    // REMOTE with every rule, tags before heads, so it could rewrite a tag. Only
    // `refs/heads/<name>` is unambiguous.
    if (!dstRaw.startsWith('refs/heads/')) {
      return `destination '${dstRaw}' must be spelled refs/heads/<branch> (e.g. HEAD:refs/heads/<branch>)`;
    }
    const dst = dstRaw.slice('refs/heads/'.length);
    if (!isPlainBranchName(dst)) return `destination '${dstRaw}' is not a plain branch name`;
    if (isProtectedBranch(dst, ctx.protectedBranches)) {
      return `destination '${dst}' is protected`;
    }
    if (!/^[A-Za-z0-9._/-]+$/.test(src)) {
      return `refspec source '${src}' is not a plain ref`;
    }
  }
  return null;
}

function evaluateLeasePush(command, ctx, mode = 'leaseOnOwnBranch') {
  if (typeof command !== 'string' || !command.trim()) return { decision: 'none' };
  const segments = toSegments(command);
  let anyForcePush = false;
  for (const toks of segments) {
    const c = classifySegment(toks, ctx.aliasLookup);
    if (!c.push) continue;
    // `-c alias.*` or `$` expansion on a push is unparseable: treat as force-ish.
    const forceish = c.unparseable || (c.rest || []).some(isForceish);
    if (forceish) anyForcePush = true;
  }
  if (!anyForcePush) return { decision: 'none' };
  if (mode === 'lease') {
    const whyAny = parseAnyBranchShape(command, ctx);
    if (whyAny === null) return { decision: 'allow' };
    return {
      decision: 'deny',
      reason:
        `force-push under spec.governance.allowForcePush=lease (.ai-sdlc/agent-role.yaml) ` +
        `is limited to a lease push (git push, force-with-lease flag, <remote> <src>:refs/heads/<branch>) to a ` +
        `non-protected branch (${whyAny}). Plain force pushes, +refspecs, deletes, mirror, aliases and ` +
        `pushes to main/master or protected branches are never permitted. Next step: spell the push as ` +
        `the lease flag, then 'origin HEAD:refs/heads/<branch>'.`,
    };
  }
  const why = parseAllowedShape(command, ctx);
  if (why === null) return { decision: 'allow' };
  const ownName = branchFromRef(ctx.ownRef);
  const shown = ownName && isPlainBranchName(ownName) ? ownName : '<own-branch>';
  const taskBranch = ctx.taskId ? `ai-sdlc/${ctx.taskId}` : 'ai-sdlc/<task-id>';
  const fixBranch =
    typeof ctx.fixPrBranch === 'string' && isPlainBranchName(ctx.fixPrBranch)
      ? ctx.fixPrBranch
      : null;
  const allowedBranches =
    `This task's own branch is '${taskBranch}' (or '${taskBranch}-*')` +
    (fixBranch
      ? `; the head branch of the PR it fixes${ctx.fixesPr ? ` (#${ctx.fixesPr})` : ''} is '${fixBranch}'. `
      : '. ');
  return {
    decision: 'deny',
    reason:
      `force-push under spec.governance.allowForcePush=leaseOnOwnBranch (.ai-sdlc/agent-role.yaml) ` +
      `is limited to a 'git push --force-with-lease' on this task's own branch (non-protected) (${why}). ` +
      `Plain force pushes, +refspecs, pushes to main/master or protected branches, and pushes to a ` +
      `branch this task does not own are never permitted. ${allowedBranches}From the task worktree, push with ` +
      `'git push --force-with-lease origin HEAD:refs/heads/${shown}'.`,
  };
}

/**
 * Force-push detection for the DEFAULT (`never`) policy: true when a `git push`
 * segment carries a force option, `--force-with-lease`, or a `+refspec`
 * anywhere in its args. Narrower than the lease-mode force-ish test on purpose
 * (no delete/mirror/all/`:ref`, no `$`/alias/env heuristics) and needs no git.
 */
function hasForcePushOption(command) {
  if (typeof command !== 'string') return false;
  for (const toks of toSegments(command)) {
    const c = classifySegment(toks, undefined);
    if (!c.push) continue;
    for (const t of c.rest || []) {
      if (t.startsWith('--')) {
        const body = t.slice(2).split('=')[0];
        if (body.startsWith('force') || (body.length >= 3 && 'force'.startsWith(body))) return true;
      } else if (t.startsWith('-')) {
        if (/^-[^-]*f/.test(t)) return true;
      } else if (t.startsWith('+')) {
        return true;
      }
    }
  }
  return false;
}

module.exports = {
  evaluateLeasePush,
  isProtectedBranch,
  hasForcePushOption,
  taskBindingProblem,
  isPlannerFilingShape,
};
