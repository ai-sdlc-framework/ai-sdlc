// Generated from ai-sdlc-plugin/hooks/lib/pr-create-guard.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
'use strict';
/**
 * AISDLC-1799: `gh pr create` is refused when the pull request could not be landed or would be a
 * second one for the same work:
 *
 *  - an `ai-sdlc/*` head name that no merge lane accepts (other namespaces are a person's to merge);
 *  - a head that shares commits, beyond its base, with an open pull request. Stacking on it is
 *    allowed when `--base` names that pull request's branch.
 *
 * Applies to repositories with an `.ai-sdlc/` directory. The accepted names are read from the
 * pipeline-cli file that the merge gate reads. A read that fails lets the command through with
 * one line.
 *
 * evaluatePrCreate(command, { cwd }) returns { decision: 'none' | 'deny', reason?, notice? }.
 */

const { existsSync, readFileSync } = require('fs');
const { join, resolve } = require('path');
const { execFileSync } = require('child_process');
const { segments, splitHeredocs } = require('./approval-fence');

const DEFINITION = join('shared', 'landing-branches.json');
const PACKAGE = join('node_modules', '@ai-sdlc', 'pipeline-cli');

/** The accepted-names definition, or null when no installed pipeline-cli carries it. */
function loadLandingNames(env = process.env, pluginDir = join(__dirname, '..', '..')) {
  const roots = [];
  if (env.CLAUDE_PLUGIN_ROOT) roots.push(join(env.CLAUDE_PLUGIN_ROOT, PACKAGE));
  roots.push(join(pluginDir, PACKAGE), join(pluginDir, '..', 'pipeline-cli'));
  for (const root of roots) {
    try {
      return JSON.parse(readFileSync(join(root, DEFINITION), 'utf-8'));
    } catch {
      // next candidate
    }
  }
  return null;
}

/** The value of `--long v`, `--long=v`, `-s v` or `-sv`. */
function option(args, long, short) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === long || a === short) return args[i + 1] ?? null;
    if (a.startsWith(`${long}=`)) return a.slice(long.length + 1);
    if (a.startsWith(short) && !a.startsWith('--') && a.length > 2) {
      return a.slice(2).replace(/^=/, '');
    }
  }
  return null;
}

/** Each `gh pr create` in the command, with the directory a preceding `cd` leaves it in. */
function findCreates(command, cwd) {
  const all = segments(splitHeredocs(command).code) || [];
  const found = [];
  let dir = cwd;
  for (const words of all) {
    if (words[0] === 'cd' && words[1] && !words[1].includes('$')) dir = resolve(dir, words[1]);
    const gh = words.findIndex((w) => w === 'gh' || w.endsWith('/gh'));
    if (gh === -1) continue;
    const args = words.slice(gh + 1);
    const pr = args.indexOf('pr');
    if (pr === -1 || !['create', 'new'].includes(args[pr + 1])) continue;
    if (args.includes('--help') || args.includes('-h')) continue;
    found.push({ args, cwd: dir });
  }
  return found;
}

function run(file, args, cwd) {
  try {
    return execFileSync(file, args, {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15000,
    }).trim();
  } catch {
    return null;
  }
}

const git = (cwd, ...args) => run('git', args, cwd);
const isAncestor = (cwd, a, b) => git(cwd, 'merge-base', '--is-ancestor', a, b) !== null;
const commitOf = (cwd, ref) => git(cwd, 'rev-parse', '--verify', '-q', `${ref}^{commit}`);

/** `owner/repo` of a remote URL or `--repo` value, lowercased. */
const slug = (value) =>
  String(value)
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .split(/[/:]/)
    .slice(-2)
    .join('/')
    .toLowerCase();

function taskPrefix(top) {
  try {
    const yaml = readFileSync(join(top, 'backlog', 'config.yml'), 'utf-8');
    const m = /^task_prefix:\s*['"]?([A-Za-z][A-Za-z0-9]*)['"]?\s*$/m.exec(yaml);
    if (m) return m[1];
  } catch {
    // default below
  }
  return 'AISDLC';
}

/** A refusal for an `ai-sdlc/*` head no lane accepts, else null. */
function nameRefusal(head, title, prefix, names) {
  if (!head.startsWith('ai-sdlc/')) return null;
  const shape = (p) =>
    new RegExp(
      p.replace('<prefix>', () => prefix),
      'i',
    );
  const prefixes = [names.filePrefix, names.updatePrefix, names.closePrefix];
  const accepted =
    prefixes.some((p) => head.startsWith(p)) ||
    head === names.decisionsSyncHead ||
    new RegExp(names.envelopeHeadPattern).test(head) ||
    new RegExp(names.issueBranchPattern).test(head) ||
    shape(names.taskBranchPattern).test(head) ||
    shape(names.taskTitlePattern).test((title ?? '').trim());
  if (accepted) return null;
  return (
    `no merge lane accepts the head branch "${head}" (AISDLC-1799). Accepted: ` +
    `ai-sdlc/<${prefix}-n>-<slug> (or a title ending "(${prefix}-n)"), ` +
    `${prefixes.map((p) => `${p}*`).join(', ')}, ${names.docsPrefix}* (docs-only changes), ` +
    `ai-sdlc/issue-<n>, ${names.decisionsSyncHead}. Next step: create the branch under an ` +
    `accepted name ('git switch -c <accepted-name>'), push it and open the pull request from it.`
  );
}

/** A refusal when an open pull request already holds commits of `head`, else a notice or nothing. */
function overlapVerdict(cwd, head, base) {
  const headSha = commitOf(cwd, head) || commitOf(cwd, `origin/${head}`);
  const baseSha =
    (base ? commitOf(cwd, `origin/${base}`) || commitOf(cwd, base) : null) ||
    commitOf(cwd, 'origin/HEAD') ||
    commitOf(cwd, 'origin/main');
  if (!headSha || !baseSha) return { notice: 'the head or base commit could not be read' };
  const fields = 'number,headRefName,headRefOid,baseRefName';
  const listed = run(
    'gh',
    ['pr', 'list', '--state', 'open', '--limit', '300', '--json', fields],
    cwd,
  );
  let open;
  try {
    open = JSON.parse(listed);
    if (!Array.isArray(open)) throw new Error('not a list');
  } catch {
    return { notice: 'the open pull requests could not be read from GitHub' };
  }
  for (const pr of open) {
    // gh itself refuses a second PR for one branch; a PR stacked on this branch is its child.
    if (pr.headRefName === head || pr.baseRefName === head || pr.headRefName === base) continue;
    // A head that was never fetched has no merge base here, so it is not in this history.
    const shared = git(cwd, 'merge-base', headSha, pr.headRefOid);
    if (!shared || isAncestor(cwd, shared, baseSha)) continue;
    return {
      reason:
        `the commits of "${head}" are already in open pull request #${pr.number} ` +
        `(branch "${pr.headRefName}") (AISDLC-1799). Next step: push to that pull request instead, ` +
        `or, to stack new commits on it, pass --base ${pr.headRefName}.`,
    };
  }
  return {};
}

function checkCreate({ args, cwd }, env) {
  const top = git(cwd, 'rev-parse', '--show-toplevel');
  if (!top || !existsSync(join(top, '.ai-sdlc'))) return {};
  const repo = option(args, '--repo', '-R');
  if (repo) {
    const origin = git(cwd, 'remote', 'get-url', 'origin');
    if (origin && slug(origin) !== slug(repo)) return {};
  }
  const flag = option(args, '--head', '-H');
  // `owner:branch` names a fork's branch, and `$x` is not readable here.
  if (flag && /[:$]/.test(flag)) return {};
  const head = flag || git(cwd, 'symbolic-ref', '--short', '-q', 'HEAD');
  if (!head) return {};
  const names = loadLandingNames(env);
  const refusal = names
    ? nameRefusal(head, option(args, '--title', '-t'), taskPrefix(top), names)
    : null;
  if (refusal) return { reason: refusal };
  const verdict = overlapVerdict(cwd, head, option(args, '--base', '-B'));
  if (!names) verdict.notice = 'the accepted branch names could not be read';
  return verdict;
}

function evaluatePrCreate(command, opts = {}) {
  const env = opts.env || process.env;
  let notice;
  try {
    if (typeof command !== 'string' || !/\bpr\b/.test(command)) return { decision: 'none' };
    for (const create of findCreates(command, opts.cwd || process.cwd())) {
      const verdict = checkCreate(create, env);
      if (verdict.reason) return { decision: 'deny', reason: verdict.reason };
      if (verdict.notice) notice = `pull request not checked: ${verdict.notice} (AISDLC-1799)`;
    }
  } catch {
    notice = 'pull request not checked: the guard hit an internal error (AISDLC-1799)';
  }
  return notice ? { decision: 'none', notice } : { decision: 'none' };
}

module.exports = { evaluatePrCreate, loadLandingNames };
