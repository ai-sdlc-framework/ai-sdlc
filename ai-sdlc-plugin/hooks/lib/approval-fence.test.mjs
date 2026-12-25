import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { evaluateApprovalCommand, evaluateApprovalTool } = require('./approval-fence.js');
const here = dirname(fileURLToPath(import.meta.url));

const files = {
  'approve.json': '{"event":"APPROVE"}',
  'comment.json': '{"event":"COMMENT","body":"x"}',
  'approve.graphql':
    'mutation { addPullRequestReview(input:{event: APPROVE}) { clientMutationId } }',
  'repo.graphql': 'query { viewer { login } }',
};
const readFile = (p) => files[p] ?? null;
const d = (c) => evaluateApprovalCommand(c, { readFile }).decision;
const REVIEWS = 'repos/o/r/pulls/7/reviews';
const DEPLOY = 'repos/o/r/actions/runs/9/pending_deployments';

describe('approval-fence', () => {
  it('denies every form of an approving review', () => {
    for (const c of [
      'gh pr review 7 --approve',
      'gh pr review --approve',
      'gh pr review 7 -a',
      'gh pr review 7 -ab "looks good"',
      'gh pr review 7 --approve=true',
      'gh -R o/r pr review 7 --approve',
      'cd /tmp && GH_TOKEN=x gh pr review 7 --approve',
      'bash -c "gh pr review 7 --approve"',
      'echo 7 | xargs gh pr review --approve',
      'if true; then gh pr review 7 -a; fi',
      'x=$(gh pr review 7 --approve)',
      `gh api ${REVIEWS} -f event=APPROVE`,
      `gh api -X POST /${REVIEWS} --field event=APPROVE`,
      `gh api --method=POST ${REVIEWS} -fevent=approve`,
      `gh api ${REVIEWS}/55/events -f event=APPROVE`,
      `gh api "$URL" -f event=APPROVE`,
      `gh api ${REVIEWS} -f event="$EVENT"`,
      `gh api ${REVIEWS} --input approve.json`,
      `gh api ${REVIEWS} --input missing.json`,
      `gh api ${REVIEWS} --input - <<'EOF'\n{"event":"APPROVE"}\nEOF`,
      `curl -X POST https://api.github.com/${REVIEWS} -d '{"event":"APPROVE"}'`,
      `gh api graphql -f query='mutation{addPullRequestReview(input:{pullRequestId:"x",event:APPROVE}){clientMutationId}}'`,
      `gh api graphql -f query='mutation{submitPullRequestReview(input:{pullRequestReviewId:"x",event:APPROVE}){clientMutationId}}'`,
      `gh api graphql -f query='mutation($e:PullRequestReviewEvent!){addPullRequestReview(input:{event:$e}){clientMutationId}}' -f e=APPROVE`,
      `gh api graphql -f query='mutation($e:PullRequestReviewEvent!){addPullRequestReview(input:{event:$e}){clientMutationId}}' -f e="$E"`,
      'gh api graphql -F query=@approve.graphql',
      'gh api graphql -F query=@missing.graphql',
      `curl https://api.github.com/graphql -d '{"query":"mutation{addPullRequestReview(input:{event:APPROVE}){clientMutationId}}"}'`,
    ]) {
      assert.equal(d(c), 'deny', c);
    }
  });

  it('denies every form of a deployment approval', () => {
    for (const c of [
      `gh api ${DEPLOY} -f state=approved -F 'environment_ids[]=1' -f comment=ok`,
      `gh api -X POST ${DEPLOY} --input missing.json`,
      `gh api ${DEPLOY} --input - <<'EOF'\n{"state":"approved","environment_ids":[1]}\nEOF`,
      'gh api repos/o/r/actions/runs/9/deployment_protection_rule -f environment_name=p -f state=approved',
      `gh api graphql -f query='mutation{approveDeployments(input:{workflowRunId:"x"}){clientMutationId}}'`,
      `curl -X POST https://api.github.com/${DEPLOY} -d '{"state":"approved"}'`,
    ]) {
      assert.equal(d(c), 'deny', c);
    }
  });

  it('allows a comment, a request for changes, reads and plain text', () => {
    for (const c of [
      'gh pr review 7 --comment -b "please look"',
      'gh pr review 7 -c -b "do not use --approve here"',
      'gh pr review 7 --request-changes --body "no -a"',
      'gh pr review 7 -r -bapprove',
      `gh api ${REVIEWS}`,
      `gh api ${REVIEWS} --jq '.[] | select(.state=="APPROVED")'`,
      `gh api ${REVIEWS} -f event=COMMENT -f body=hi`,
      `gh api ${REVIEWS} -f event=REQUEST_CHANGES -f body=no`,
      `gh api ${REVIEWS} --input comment.json`,
      `gh api ${DEPLOY}`,
      `gh api ${DEPLOY} -f state=rejected -F 'environment_ids[]=1'`,
      `gh api graphql -f query='mutation{addPullRequestReview(input:{event:COMMENT}){clientMutationId}}'`,
      'gh api graphql -F query=@repo.graphql',
      'echo "gh pr review 7 --approve"',
      "cat <<'EOF'\ngh pr review 7 --approve\nEOF",
      'gh pr view 7 --json reviews',
      'git commit -m "docs: gh pr review --approve is refused"',
    ]) {
      assert.equal(d(c), 'none', c);
    }
  });

  it('covers an MCP review tool', () => {
    const tool = 'mcp__github__create_pull_request_review';
    assert.equal(evaluateApprovalTool(tool, { event: 'APPROVE' }).decision, 'deny');
    assert.equal(evaluateApprovalTool(tool, { event: 'COMMENT' }).decision, 'none');
    assert.equal(evaluateApprovalTool('Bash', { event: 'APPROVE' }).decision, 'none');
  });

  it('is wired into the PreToolUse hook', () => {
    const dir = mkdtempSync(join(tmpdir(), 'approval-fence-'));
    try {
      const run = (tool_name, tool_input) =>
        spawnSync('node', [join(here, '..', 'enforce-blocked-actions.js')], {
          input: JSON.stringify({ tool_name, tool_input, cwd: dir }),
          env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
          encoding: 'utf-8',
        }).stdout;
      assert.match(run('Bash', { command: 'gh pr review 7 --approve' }), /"deny"/);
      assert.match(run('mcp__github__pull_request_review_write', { event: 'APPROVE' }), /"deny"/);
      assert.doesNotMatch(run('Bash', { command: 'gh pr review 7 -c -b x' }), /"deny"/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
