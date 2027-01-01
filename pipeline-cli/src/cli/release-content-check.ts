/**
 * `cli-release-content-check` (AISDLC-717): re-runs the release content allowlist
 * against the release-please branch. CI runs it on every push so a release PR armed
 * for auto-merge cannot merge content that was not eligible when it was armed.
 * Exit 0 when eligible, 1 with the offending path named otherwise.
 *
 * `--open-release-pr` (AISDLC-1963) runs the same check on the head of the open
 * release PR against its merge base with main. With `--request-refresh`, a failing
 * head does not fail the command: the PR body is marked so that the next
 * release-please run rewrites the PR from current main, and `refresh=true` is
 * written to `$GITHUB_OUTPUT`.
 */
import { appendFileSync } from 'node:fs';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import { RELEASE_BRANCH, releaseContentRefusal } from '../governance/release-merge.js';

export interface ReleaseContentCheckOptions {
  argv: string[];
  runner?: Runner;
  stderr?: (text: string) => void;
  stdout?: (text: string) => void;
  env?: NodeJS.ProcessEnv;
}

function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv[i + 1];
}

const USAGE =
  'usage: cli-release-content-check --base <sha> --head <sha> --repository <owner/repo>\n' +
  '       cli-release-content-check --open-release-pr [--request-refresh] --repository <owner/repo>\n';

/**
 * release-please leaves a PR alone while its re-parsed body equals the new one
 * ("remained the same"). A line after the footer survives that re-parsing, so it
 * forces one rewrite; the rewrite replaces the body and drops the line.
 */
const REFRESH_MARKER = /\n*<!-- ai-sdlc:release-refresh [0-9a-f]+ -->/g;

export function markBodyForRefresh(body: string, headSha: string): string {
  return `${body.replace(REFRESH_MARKER, '').trimEnd()}\n<!-- ai-sdlc:release-refresh ${headSha} -->`;
}

async function gh(runner: Runner, args: string[]): Promise<string> {
  const out = await runner('gh', ['api', ...args], { allowFailure: true });
  if (out.code !== 0) {
    throw new Error(`gh api ${args[0]} failed: ${out.stderr.trim()}`);
  }
  return out.stdout.trim();
}

async function checkOpenReleasePr(
  repo: string,
  requestRefresh: boolean,
  runner: Runner,
  opts: ReleaseContentCheckOptions,
): Promise<number> {
  const out = opts.stdout ?? ((t: string) => void process.stdout.write(t));
  const err = opts.stderr ?? ((t: string) => void process.stderr.write(t));
  const owner = repo.split('/')[0];
  const prs = JSON.parse(
    await gh(runner, [`repos/${repo}/pulls?state=open&base=main&head=${owner}:${RELEASE_BRANCH}`]),
  ) as Array<{ number: number; body: string | null }>;
  if (prs.length === 0) {
    out('no open release PR; nothing to check\n');
    return 0;
  }
  const pr = prs[0];
  // The ref, not the PR object: the PR's head lags a push that release-please just made.
  const head = await gh(runner, [
    `repos/${repo}/git/ref/heads/${RELEASE_BRANCH}`,
    '--jq',
    '.object.sha',
  ]);
  const base = await gh(runner, [
    `repos/${repo}/compare/main...${head}`,
    '--jq',
    '.merge_base_commit.sha',
  ]);
  const why = await releaseContentRefusal(base, head, repo, runner);
  if (!why) {
    out(`release PR #${pr.number} head ${head} is correct\n`);
    return 0;
  }
  if (!requestRefresh) {
    err(`release content check failed for PR #${pr.number} head ${head}: ${why}\n`);
    return 1;
  }
  out(`release PR #${pr.number} head ${head} needs a refresh: ${why}\n`);
  await gh(runner, [
    `repos/${repo}/pulls/${pr.number}`,
    '--method',
    'PATCH',
    '--raw-field',
    `body=${markBodyForRefresh(pr.body ?? '', head)}`,
  ]);
  const outputs = (opts.env ?? process.env).GITHUB_OUTPUT;
  if (outputs) appendFileSync(outputs, 'refresh=true\n');
  return 0;
}

export async function runReleaseContentCheckCli(
  opts: ReleaseContentCheckOptions = { argv: process.argv.slice(2) },
): Promise<number> {
  const err = opts.stderr ?? ((t: string) => void process.stderr.write(t));
  const runner = opts.runner ?? defaultRunner;
  const base = flag(opts.argv, '--base');
  const head = flag(opts.argv, '--head');
  const repo = flag(opts.argv, '--repository');
  if (opts.argv.includes('--open-release-pr') && repo) {
    return checkOpenReleasePr(repo, opts.argv.includes('--request-refresh'), runner, opts);
  }
  if (!base || !head || !repo) {
    err(USAGE);
    return 2;
  }
  const why = await releaseContentRefusal(base, head, repo, runner);
  if (why) {
    err(`release content check failed: ${why}\n`);
    return 1;
  }
  return 0;
}
