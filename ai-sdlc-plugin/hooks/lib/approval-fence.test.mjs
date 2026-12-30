import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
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
  'approved.json': '{"state":"approved","environment_ids":[1]}',
  'rejected.json': '{"state":"rejected","environment_ids":[1]}',
  'comment-gql.json': '{"query":"query { viewer { login } }"}',
};
const readFile = (p) => files[p] ?? null;
const d = (c) => evaluateApprovalCommand(c, { readFile }).decision;
const REVIEWS = 'repos/o/r/pulls/7/reviews';
const DEPLOY = 'repos/o/r/actions/runs/9/pending_deployments';
const GRAPHQL_FORMS = [
  '/graphql',
  'https://api.github.com/graphql',
  'graphql/',
  "'graphql?x=1'",
  'https://ghe.example.com/api/graphql',
];
const APPROVE_MUTATION = 'mutation{addPullRequestReview(input:{event:APPROVE}){clientMutationId}}';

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
      ...GRAPHQL_FORMS.flatMap((e) => [
        `gh api ${e} -f query='${APPROVE_MUTATION}'`,
        `gh api ${e} --input approve.graphql`,
      ]),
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

  it('denies a body taken from a file, a variable or a pipe', () => {
    const url = `https://api.github.com/${REVIEWS}`;
    for (const c of [
      `curl -X POST ${url} -d @approve.json`,
      `curl -X POST -H "Authorization: Bearer $(gh auth token)" ${url} -d @approve.json`,
      `curl --json @approve.json ${url}`,
      `curl -sd@approve.json ${url}`,
      `curl --data-binary=@missing.json ${url}`,
      `curl ${url} -d "$BODY"`,
      `curl ${url} -d "$BODY" # event=COMMENT`,
      `cat approve.json | curl ${url} -d @-`,
      `curl -T approve.json ${url}`,
      `curl -K conf.txt -X POST ${url}`,
      `wget --post-file=approve.json ${url}`,
      `http POST ${url} event=APPROVE`,
      `http ${url} < approve.json`,
      `curl https://api.github.com/${DEPLOY} -d @approved.json`,
      `curl https://api.github.com/${DEPLOY} -d "$BODY"`,
      'curl https://api.github.com/graphql -d @missing.json',
      'curl https://api.github.com/graphql -d "$BODY"',
      `curl https://api.github.com/graphql -d '{"query":"$Q"}'`,
      `Q='mutation{addPullRequestReview(input:{event:APPROVE}){clientMutationId}}'; gh api graphql -f query="$Q"`,
      'gh api graphql -f query="$(cat approve.graphql)"',
      'gh api graphql -f query="`cat approve.graphql`"',
      'gh api graphql -f query="mutation { $BODY }"',
      'gh api graphql --input "$F"',
      'cat x.json | gh api graphql --input -',
    ]) {
      assert.equal(d(c), 'deny', c);
    }
  });

  it('denies an approval nested in another shell construct', () => {
    for (const c of [
      'out="$(gh pr review 7 --approve)"',
      'echo "$(gh pr review 7 --approve)"',
      'echo "result: `gh pr review 7 --approve`"',
      'echo "$(echo "$(gh pr review 7 --approve)")"',
      'echo "$(gh pr review 7 --body "ok" --approve)"',
      'timeout 60 bash -c "gh pr review 7 --approve"',
      'nohup sh -c "gh pr review 7 -a" &',
      'eval "gh pr review 7 --approve"',
      'eval gh pr review 7 --approve',
      'timeout 5 eval "gh pr review 7 --approve"',
      'cat <<EOF\n$(gh pr review 7 --approve)\nEOF',
    ]) {
      assert.equal(d(c), 'deny', c);
    }
  });

  it('allows harmless bodies and nested text that runs nothing', () => {
    const url = `https://api.github.com/${REVIEWS}`;
    for (const c of [
      `curl ${url}`,
      `curl -s -H "Authorization: Bearer $(gh auth token)" ${url}`,
      `curl ${url} -d @comment.json`,
      `curl --json '{"event":"REQUEST_CHANGES","body":"no"}' ${url}`,
      `curl ${url} -d @- <<'EOF'\n{"event":"COMMENT"}\nEOF`,
      `http POST ${url} event=COMMENT body=hi`,
      `curl https://api.github.com/${DEPLOY} -d @rejected.json`,
      'curl https://api.github.com/graphql -d @comment-gql.json',
      'gh api graphql -f query="query { repository(owner: \\"$O\\") { id } }"',
      `gh api graphql -f query='mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){clientMutationId}}' -f id="$ID"`,
      'gh api graphql -f query="mutation { resolveReviewThread(input:{threadId:\\"$ID\\"}) { clientMutationId } }"',
      `git commit -m "$(cat <<'EOF'\nfix: don't run (gh pr review --approve)\nEOF\n)"`,
      "echo '$(gh pr review 7 --approve)'",
      'echo "\\$(gh pr review 7 --approve)"',
    ]) {
      assert.equal(d(c), 'none', c);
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
      "gh api /graphql -f query='query { viewer { login } }'",
      'echo "gh pr review 7 --approve"',
      "cat <<'EOF'\ngh pr review 7 --approve\nEOF",
      'gh pr view 7 --json reviews',
      'git commit -m "docs: gh pr review --approve is refused"',
    ]) {
      assert.equal(d(c), 'none', c);
    }
  });

  it('denies the forms the review rounds found', () => {
    for (const c of [
      'gh pr review ${PR} --approve',
      'gh pr review ${PR:-7} -a',
      'gh pr review $(gh pr view --json number -q .number) --approve',
      'gh pr review 7 2>&1 --approve',
      'gh pr review 7',
      '$GH pr review 7 --approve',
      '{ gh pr review 7 -a; }',
      '(gh pr review 7 -a)',
      'gh pr review 7 \\\n  --approve',
      'xargs -I{} gh pr review {} --approve',
      'echo 7 | xargs -I{} gh pr review {} --approve',
      'gh api repos/{owner}/{repo}/pulls/7/reviews -f event=APPROVE',
      'gh api repos/o/r/pulls/${PR}/reviews -f event=APPROVE',
      `curl https://api.github.com/repos/o/r/pulls/\${PR}/reviews -d @approve.json`,
      "gh api repos/{owner}/{repo}/actions/runs/9/pending_deployments -f state=approved -F 'environment_ids[]=1'",
      "bash <<'EOF'\ngh pr review 7 --approve\nEOF",
      'bash <<EOF\ngh pr review 7 --approve\nEOF',
      "echo 'gh pr review 7 --approve' | bash",
      "cat <<'EOF' | sh\ngh pr review 7 --approve\nEOF",
      'bash <<< "gh pr review 7 --approve"',
      '/usr/bin/env gh pr review 7 --approve',
      'stdbuf -oL gh pr review 7 --approve',
      'gh pr -R o/r review 7 --approve',
      'gh api "$URL" --input approve.json',
      'gh api "$URL" --input approved.json',
      'gh api "$URL" --input comment.json',
      'gh api -X POST "repos/o/r/pulls/7/$X" -f event=COMMENT',
      `gh api ${REVIEWS} -f body=x`,
      `curl -X POST "$URL" -H "Authorization: Bearer $GH_TOKEN" -d '{"event":"APPROVE"}'`,
      'gh api graphql "$ARGS" -f a=b',
      `gh api graphql -f query='mutation($e:PullRequestReviewEvent!){addPullRequestReview(input:{event:$e}){clientMutationId}}' -f e=COMMENT`,
      'curl https://api.github.com/graphql -d "{$BODY}"',
      "gh pr review 7 --approve 'unbalanced",
      `bash -c 'gh api "$BASE/reviews" -f event=APPROVE'`,
    ]) {
      assert.equal(d(c), 'deny', c);
    }
  });

  it('does not stop at an earlier word that is only named like a client', () => {
    for (const c of [
      'GH_CONFIG_DIR=~/.config/gh gh pr review 7 --approve',
      'mise exec gh -- gh pr review 7 --approve',
      `GH_CONFIG_DIR=~/.config/gh gh api ${REVIEWS} -f event=APPROVE`,
      `GH_CONFIG_DIR=~/.config/gh gh api ${DEPLOY} -f state=approved`,
      'CACHE=/tmp/http gh pr review 7 --approve',
      'X=/usr/bin/curl gh pr review 7 --approve',
      'mise exec http -- gh pr review 7 --approve',
      `env -C /opt/curl gh api ${REVIEWS} -f event=APPROVE`,
    ]) {
      assert.equal(d(c), 'deny', c);
    }
  });

  it('reads a grouped short flag of gh api and fails closed on an unknown one', () => {
    for (const c of [
      `gh api ${REVIEWS} -if event=APPROVE`,
      `gh api ${REVIEWS} -iF event=APPROVE`,
      `gh api ${REVIEWS} -iXPOST --input approve.json`,
      `gh api ${DEPLOY} -iF 'environment_ids[]=1' -if state=approved`,
      `gh api ${REVIEWS} -Zf event=APPROVE`,
      `gh api ${REVIEWS} -vX POST`,
      `gh api ${DEPLOY} -zz`,
    ]) {
      assert.equal(d(c), 'deny', c);
    }
    for (const c of [
      `gh api -i ${REVIEWS}`,
      `gh api ${REVIEWS} -iq '.[].state'`,
      `gh api ${REVIEWS} -if event=COMMENT -f body=hi`,
      'GH_CONFIG_DIR=~/.config/gh gh pr review 7 --comment -b x',
      'gh api repos/o/r/issues -if title=x',
    ]) {
      assert.equal(d(c), 'none', c);
    }
  });

  it('allows ordinary commands that only sit near the approval surface', () => {
    for (const c of [
      'gh pr list --search "review" -a bob',
      'ls .ai-sdlc/reviews | xargs wc -l',
      'gh pr list --search review -a bob',
      'gh pr view 7 --json reviews && ls -a',
      'gh pr review ${PR} --comment -b "x"',
      'gh pr review 7 -c -b x && ls -a',
      'gh api repos/{owner}/{repo}/issues/7/comments -f body=hi',
      'gh api "repos/$REPO/issues/${N}/labels" -f "labels[]=x"',
      'gh api -X PATCH repos/$OWNER/$REPO -f description=x',
      'gh api repos/{owner}/{repo}/pulls/${PR}/reviews -f event=COMMENT -f body=hi',
      'gh api repos/{owner}/{repo}/pulls/${PR}/reviews',
      'curl -X POST "$SLACK_WEBHOOK" -d "$PAYLOAD"',
      'grep -rn "gh pr review --approve" docs',
      "cat > notes.md <<'EOF'\ngh pr review 7 --approve\nEOF",
      'gh pr create --draft --title t --body "gh pr review --approve is refused"',
      "bash scripts/x.sh && echo 'unbalanced",
    ]) {
      assert.equal(d(c), 'none', c);
    }
  });

  it('reads a device name of stdin as the heredoc, never as a file of the hook', () => {
    const body = JSON.stringify({ query: APPROVE_MUTATION });
    const heredoc = (c, text) => `${c} <<'EOF'\n${text}\nEOF`;
    // A reader that opens a device gets the drained stdin of the hook: an empty text.
    const drained = (c) => evaluateApprovalCommand(c, { readFile: () => '' }).decision;
    for (const file of [
      '/dev/stdin',
      '/dev/fd/0',
      '/proc/self/fd/0',
      '//dev/./stdin',
      '/dev/fd/3',
      '/proc/self/fd/3',
    ]) {
      for (const c of [
        `gh api graphql --input ${file}`,
        `gh api graphql -F query=@${file}`,
        `curl https://api.github.com/graphql -d @${file}`,
      ]) {
        assert.equal(drained(heredoc(c, body)), 'deny', c);
        assert.equal(drained(c), 'deny', c);
      }
    }
    const read = heredoc('gh api graphql --input /dev/stdin', files['comment-gql.json']);
    assert.equal(drained(read), 'none');
    assert.equal(drained('gh api graphql --input empty.json'), 'deny');
    assert.equal(drained(`gh api graphql -f query=''`), 'deny');
  });

  it('denies a stdin approval through the real hook process', () => {
    const dir = mkdtempSync(join(tmpdir(), 'approval-fence-'));
    try {
      symlinkSync('/dev/stdin', join(dir, 'link.json'));
      // A shell pipe: node's own `input` is a socket, which a device name cannot reopen.
      const hook = join(here, '..', 'enforce-blocked-actions.js');
      const run = (command) =>
        spawnSync(
          'sh',
          [
            '-c',
            'printf %s "$1" | node "$0"',
            hook,
            JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir }),
          ],
          {
            env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
            encoding: 'utf-8',
          },
        ).stdout;
      const review = JSON.stringify({ query: APPROVE_MUTATION });
      const deployment = JSON.stringify({
        query: 'mutation{approveDeployments(input:{workflowRunId:"x"}){clientMutationId}}',
      });
      for (const body of [review, deployment]) {
        for (const c of [
          'gh api graphql --input /dev/stdin',
          'gh api graphql --input /dev/fd/0',
          'gh api graphql -F query=@/dev/stdin',
          'curl https://api.github.com/graphql -d @/dev/stdin',
          'gh api graphql --input link.json',
        ]) {
          assert.match(run(`${c} <<'EOF'\n${body}\nEOF`), /"deny"/, c);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads redirects, heredoc openers, more interpreters and gh alias', () => {
    const approve = 'gh pr review 1 --approve';
    const api = 'gh api repos/o/r/pulls/1/reviews';
    for (const c of [
      `${api} &>/dev/null -f event=APPROVE`,
      `${api} &>>log -f event=APPROVE`,
      `${api} >| out -f event=APPROVE`,
      `echo "<<X"\n${approve}\nX`,
      `echo '<<X'\n${approve}\nX`,
      `# <<X\n${approve}\nX`,
      `true; # <<X\n${approve}\nX`,
      `echo "$(date) <<X"\n${approve}\nX`,
      `cat <<A <<B\na\nA\nb\nB\n${approve}`,
      `tmux new-session -d '${approve}'`,
      `tmux send-keys -t s '${approve}' Enter`,
      `fish -c '${approve}'`,
      "gh alias set ok 'pr review --approve'",
      "gh alias set --clobber ok 'pr review --approve'",
      "gh alias set ok - <<'EOF'\npr review --approve\nEOF",
      "echo 'ok: pr review --approve' | gh alias import -",
    ]) {
      assert.equal(d(c), 'deny', c);
    }
    for (const c of [
      'gh pr review 1 --comment',
      `${api} &>/dev/null`,
      `${api} >| out`,
      `${api} 2>&1 | head`,
      `cat <<'EOF'\n${approve}\nEOF`,
      `echo "a # b" # c\ncat <<'EOF'\n${approve}\nEOF`,
      `x="$(cat <<'EOF'\n${approve}\nEOF\n)"`,
      `echo \`cat <<'EOF'\n${approve}\nEOF\n\``,
      `(cat) <<'EOF'\n${approve}\nEOF`,
      'tmux -L s new-session -d "pnpm test"',
      'tmux -L s send-keys -t s ls Enter',
      "gh alias set co 'pr checkout'",
      'gh alias list',
    ]) {
      assert.equal(d(c), 'none', c);
    }
  });

  it('names the allowed form in the reason', () => {
    const { reason } = evaluateApprovalCommand('gh pr review 7 --approve');
    assert.match(reason, /--request-changes/);
    assert.match(reason, /in a file/);
  });

  it('is registered for MCP review tools in both manifests', () => {
    for (const manifest of ['plugin.json', '.claude-plugin/plugin.json']) {
      const { hooks } = JSON.parse(readFileSync(join(here, '..', '..', manifest), 'utf-8'));
      const entries = hooks.PreToolUse.filter((e) =>
        e.hooks.some((h) => h.command.includes('enforce-blocked-actions')),
      );
      for (const tool of [
        'mcp__github__pull_request_review_write',
        'mcp__github__create_pull_request_review',
      ]) {
        assert.ok(
          entries.some((e) => new RegExp(`^(?:${e.matcher})$`).test(tool)),
          `${manifest}: ${tool}`,
        );
      }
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

describe('a body file is read only when the call is the whole command', () => {
  const send = `gh api ${REVIEWS} --input comment.json`;
  const post = `curl https://api.github.com/${REVIEWS} -d @comment.json`;

  it('allows the call on its own, with or without an assignment', () => {
    for (const c of [send, `GH_HOST=github.com ${send}`, post]) assert.equal(d(c), 'none', c);
  });

  it('denies it beside anything that can change the directory or the file', () => {
    for (const c of [
      `cd sub && ${send}`,
      `cp x comment.json; ${send}`,
      `${send} | tee comment.json`,
      `${send} > comment.json`,
      `${send} -H "X: $(cp x comment.json)"`,
      `env -C sub ${send}`,
      `cd sub && ${post}`,
      `curl -o comment.json https://example.com/x ${post.slice(5)}`,
      `gh api ${REVIEWS} --input ~/comment.json`,
    ]) {
      assert.equal(d(c), 'deny', c);
    }
  });
});
