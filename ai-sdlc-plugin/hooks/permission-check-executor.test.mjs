/**
 * Executor-role tests for the permission-check hook (AISDLC-1549).
 * Run with: node --test ai-sdlc-plugin/hooks/permission-check-executor.test.mjs
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync, symlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeRemoval, decideExecutorPrompt } from './lib/executor-permission.js';

const hookScript = join(dirname(fileURLToPath(import.meta.url)), 'permission-check.js');
let project;
let worktree;

before(() => {
  // Outside the OS temp dir, so the temp-subdirectory allowance cannot cover the fixture.
  project = join('/var/tmp', `perm-exec-${process.pid}`);
  worktree = join(project, '.worktrees', 'aisdlc-1');
  mkdirSync(join(project, '.ai-sdlc'), { recursive: true });
  mkdirSync(worktree, { recursive: true });
  writeFileSync(
    join(project, '.ai-sdlc', 'agent-role.yaml'),
    "role: coding-agent\nblockedActions:\n  - 'gh pr merge*'\n  - 'git merge*'\n",
  );
});
after(() => rmSync(project, { recursive: true, force: true }));

function run(payload, role = 'executor', extraEnv = {}) {
  // `null` means no role at all.
  const env = { ...process.env, CLAUDE_PROJECT_DIR: project };
  delete env.AI_SDLC_HIERARCHY_ROLE;
  delete env.AI_SDLC_ACTIVE_TASK_ID;
  delete env.AI_SDLC_EXECUTOR_TASK;
  if (role !== null) env.AI_SDLC_HIERARCHY_ROLE = role;
  env.AI_SDLC_ACTIVE_TASK_ID = 'AISDLC-1';
  for (const [k, v] of Object.entries(extraEnv)) {
    if (v === null) delete env[k];
    else env[k] = v;
  }
  const out = execFileSync('node', [hookScript], {
    input: JSON.stringify(payload),
    encoding: 'utf-8',
    env,
    timeout: 5000,
  }).trim();
  return out ? JSON.parse(out).hookSpecificOutput : null;
}
const bash = (command, cwd = worktree) => ({ tool_name: 'Bash', tool_input: { command }, cwd });
const REWRITE =
  /rm targets must be explicit paths inside .* or a temp subdirectory, and a cd before rm must be joined with &&\. Rewrite the command\./;

describe('executor rm rules', () => {
  it('allows the 1539.7 shape', () => {
    const r = run(bash('mkdir -p /tmp/q && cd /tmp/q && rm -rf *'));
    assert.equal(r.permissionDecision, 'allow');
    assert.equal(r.decision.behavior, 'allow');
  });
  it('denies a chain carrying a non-rm command or a redirect', () => {
    assert.equal(run(bash('rm -rf /tmp/q/a && make build')).permissionDecision, 'deny');
    assert.equal(
      run(bash('mkdir -p /tmp/q && cd /tmp/q && rm -rf * && echo done')).permissionDecision,
      'deny',
    );
    const cmd = `cat > /tmp/x.sh <<'EOF'\nrm -rf /\nEOF\nmkdir -p /tmp/q && cd /tmp/q && rm -rf *`;
    assert.equal(run(bash(cmd)).permissionDecision, 'deny');
    assert.equal(
      run(bash('mkdir -p /tmp/q/a > /etc/x && rm -rf /tmp/q/a')).permissionDecision,
      'deny',
    );
  });
  it('denies brace expansion, dot-dot and globs followed by more path', () => {
    for (const c of [
      'cd /tmp/q && rm -rf {a,../../Users/u}',
      'rm -rf /tmp/q/../x',
      'rm -rf /tmp/q/*/../../../*',
      'rm -rf /tmp/q/*/x',
    ]) {
      const r = run(bash(c));
      assert.equal(r.permissionDecision, 'deny', c);
      assert.match(r.permissionDecisionReason, REWRITE);
    }
  });
  it('allows explicit paths inside the worktree', () => {
    assert.equal(run(bash(`rm -rf ${worktree}/dist ./build`)).permissionDecision, 'allow');
  });
  it('denies rm -rf * in the worktree parent', () => {
    const r = run(bash('rm -rf *', join(project, '.worktrees')));
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, REWRITE);
  });
  it('denies a cd not joined with &&', () => {
    const r = run(bash('cd /tmp; rm -rf *'));
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, REWRITE);
  });
  it('denies the temp root glob', () => {
    const r = run(bash('rm -rf /tmp/*'));
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, REWRITE);
  });
  it('denies rm -rf ~', () => {
    const r = run(bash('rm -rf ~'));
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, REWRITE);
  });
  it('denies an unresolvable target', () => {
    const r = run(bash('rm -rf "$X"'));
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, REWRITE);
  });
  it('denies a hidden rm (xargs, bash -c) and the worktree root itself', () => {
    assert.equal(run(bash('ls | xargs rm -rf')).permissionDecision, 'deny');
    assert.equal(run(bash(`bash -c "rm -rf /tmp/q/a"`)).permissionDecision, 'deny');
    assert.equal(run(bash(`rm -rf ${worktree}`)).permissionDecision, 'deny');
  });
});

describe('executor other prompts', () => {
  it('denies any other request with the generic message and logs it', () => {
    const r = run({
      tool_name: 'WebFetch',
      tool_input: { url: 'https://example.com' },
      cwd: worktree,
    });
    assert.equal(r.permissionDecision, 'deny');
    assert.match(
      r.permissionDecisionReason,
      /^Executor prompt auto-denied \(no human watches executor panes\): WebFetch .*Use a command that runs without a prompt, or report the step in the verdict notes\.$/,
    );
    const log = join(project, '.ai-sdlc', 'dispatch', 'audit', 'executor-permission.jsonl');
    assert.ok(existsSync(log));
    const last = JSON.parse(readFileSync(log, 'utf-8').trim().split('\n').pop());
    assert.equal(last.decision, 'deny');
    assert.equal(last.tool, 'WebFetch');
    assert.equal(last.worktree, worktree);
  });
  it('denies AskUserQuestion pointing to the verdict notes', () => {
    const r = run({ tool_name: 'AskUserQuestion', tool_input: { questions: [] }, cwd: worktree });
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, /verdict notes/);
  });
  it('keeps the existing gh pr merge deny', () => {
    const r = run(bash('gh pr merge 9 --squash'));
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, /Blocked by AI-SDLC governance/);
  });
  it('answers a payload with no command and no agent-role file', () => {
    const r = run({ tool_name: 'Edit', tool_input: { file_path: '/x' }, cwd: worktree });
    assert.equal(r.permissionDecision, 'deny');
  });
});

describe('non-executor roles are unchanged', () => {
  for (const role of [null, '', 'planner', 'operator-dispatch']) {
    it(`gives no decision for rm and other tools (role ${role})`, () => {
      assert.equal(run(bash('rm -rf /tmp/*'), role), null);
      assert.equal(run({ tool_name: 'WebFetch', tool_input: {} }, role), null);
    });
    it(`still denies gh pr merge (role ${role})`, () => {
      assert.equal(run(bash('gh pr merge 1'), role).permissionDecision, 'deny');
    });
  }
});

describe('lib parsing edges', () => {
  const env = {
    cwd: '/w/t',
    worktree: '/w/t',
    tempDirs: ['/tmp'],
    scratch: '/scratch/s',
    home: '/home/u',
  };
  it('returns null when no removal is present', () => {
    assert.equal(analyzeRemoval('ls -la && echo hi', env), null);
  });
  it('handles quotes, escapes, operators and scratchpad', () => {
    assert.equal(analyzeRemoval('rm -rf \'/scratch/s/a b\' "/scratch/s/c"', env).ok, true);
    assert.equal(analyzeRemoval('rm -rf /scratch/s/a\\ b && true || false | ls &', env).ok, true);
    assert.equal(analyzeRemoval('cd /tmp/q && rm -- -weird', env).ok, true);
    assert.equal(analyzeRemoval('cd', env), null);
    assert.equal(analyzeRemoval('cd && rm -rf *', env).ok, false);
    assert.equal(analyzeRemoval('cd "$D" && rm -rf x', env).ok, false);
    assert.equal(analyzeRemoval('cd a b && rm -rf x', env).ok, false);
    assert.equal(analyzeRemoval('pushd /tmp/q && rm x', env).ok, false);
    assert.equal(analyzeRemoval('rm', env).ok, false);
    assert.equal(analyzeRemoval('rm -rf', env).ok, false);
    assert.equal(analyzeRemoval('rm -rf ~x', env).ok, false);
    assert.equal(analyzeRemoval('rm -rf $(pwd)', env).ok, false);
    assert.equal(analyzeRemoval('(rm -rf /tmp/q/a)', env).ok, false);
    assert.equal(analyzeRemoval('FOO=1 rm -rf ./a\nrm -rf ./b', env).ok, true);
    assert.equal(analyzeRemoval('rm -rf /tmp/q/a*', env).ok, true);
    assert.equal(analyzeRemoval('rm -rf a*', { ...env, cwd: null }).ok, false);
    assert.equal(analyzeRemoval('cd /tmp/q && rm ./f', { ...env, cwd: null }).ok, true);
  });
  it('summarizes long and non-command inputs', () => {
    const d = decideExecutorPrompt(
      { tool_name: 'Bash', tool_input: { command: 'x'.repeat(300) } },
      env,
    );
    assert.ok(d.summary.length <= 120);
    assert.equal(decideExecutorPrompt({}, env).decision, 'deny');
    assert.match(
      decideExecutorPrompt({ tool_name: 'Edit', tool_input: { file_path: '/a' } }, env).summary,
      /\/a/,
    );
  });
});

describe('executor rm hardening (round 3)', () => {
  const env = {
    cwd: '/w/t',
    worktree: '/w/t',
    tempDirs: ['/tmp'],
    scratch: null,
    home: '/home/u',
  };
  it('denies brace expansion in a cd or pushd argument', () => {
    assert.equal(analyzeRemoval('cd {/home/u,} && rm -rf *', env).ok, false);
    assert.equal(analyzeRemoval('pushd {/home/u,} && rm -rf *', env).ok, false);
    assert.equal(analyzeRemoval('cd /tmp/q/.. && rm -rf *', env).ok, false);
    assert.equal(analyzeRemoval('cd /tmp/q* && rm -rf *', env).ok, false);
  });
  it('denies cd - and a CDPATH-relative cd (shell does not follow the payload cwd)', () => {
    assert.equal(analyzeRemoval('cd - && rm -rf *', env).ok, false);
    assert.equal(analyzeRemoval('CDPATH=/home cd u && rm -rf *', env).ok, false);
    assert.equal(analyzeRemoval('cd u && rm -rf *', env).ok, false);
    assert.equal(analyzeRemoval('cd /tmp/q && rm -rf *', env).ok, true);
  });
  it('denies a hidden rm behind a # comment and an rm operand with a newline', () => {
    assert.equal(analyzeRemoval("rm -rf /tmp/q/a #'\n/bin/rm -rf ~ #'", env).ok, false);
    assert.equal(analyzeRemoval('rm -rf /tmp/q/a # note', env).ok, false);
    assert.equal(analyzeRemoval("rm -rf '/tmp/q/a\n/home/u'", env).ok, false);
    assert.equal(analyzeRemoval('/bin/rm -rf ~', env).ok, false);
    assert.equal(analyzeRemoval('echo hi && /bin/rm -rf /tmp/q/a', env).ok, false);
    assert.equal(analyzeRemoval('rm -rf /tmp/q/a#b', env).ok, true);
  });
  it('denies an rm after || or ; once a cd ran', () => {
    assert.equal(analyzeRemoval('cd /tmp/q && true || rm -rf *', env).ok, false);
    assert.equal(analyzeRemoval('cd /tmp/q && mkdir x; rm -rf *', env).ok, false);
    assert.equal(analyzeRemoval('cd /tmp/q && mkdir x && rm -rf *', env).ok, true);
  });
  it('judges symlinks by where they lead', () => {
    mkdirSync(join(project, 'outside', 'victim'), { recursive: true });
    symlinkSync(join(project, 'outside'), join(worktree, 'link'));
    const r = run(bash(`rm -rf ${worktree}/link/victim`));
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, REWRITE);
    assert.equal(run(bash(`cd ${worktree}/link && rm -rf victim`)).permissionDecision, 'deny');
    assert.equal(run(bash(`rm -rf ${worktree}/plain`)).permissionDecision, 'allow');
  });
  it('lets the task env win over a worktree-looking payload cwd', () => {
    const other = join(project, '.worktrees', 'other');
    mkdirSync(other, { recursive: true });
    const cmd = `rm -rf ${other}/x`;
    // No task env: the payload cwd does not name a worktree, so the sibling's path is not confined.
    const noEnv = run(bash(cmd, other), 'executor', { AI_SDLC_ACTIVE_TASK_ID: null });
    assert.equal(noEnv.permissionDecision, 'deny');
    assert.match(noEnv.permissionDecisionReason, REWRITE);
    const r = run(bash(cmd, other), 'executor', { AI_SDLC_ACTIVE_TASK_ID: 'AISDLC-1' });
    assert.equal(r.permissionDecision, 'deny');
    const r2 = run(bash(cmd, other), 'executor', { AI_SDLC_EXECUTOR_TASK: 'AISDLC-1' });
    assert.equal(r2.permissionDecision, 'deny');
  });
});

describe('executor rm hardening (AISDLC-1549 round 8)', () => {
  const env = () => ({ cwd: worktree, worktree, tempDirs: ['/tmp'], scratch: null, home: '/h' });
  it('denies an rm-bearing command with a partly quoted heredoc delimiter', () => {
    const quoted = `rm -rf /tmp/q/a <<"E"OF\nx\nE\nrm -rf ~\nOF`;
    assert.deepEqual(analyzeRemoval(quoted, env()), { ok: false });
    const escaped = `rm -rf /tmp/q/a <<E\\OF\nx\nE\nrm -rf ~\nEOF`;
    assert.deepEqual(analyzeRemoval(escaped, env()), { ok: false });
  });
  it('denies obfuscated rm words alongside a <<E\\OF heredoc delimiter', () => {
    for (const word of ['r\\m', "r''m", '"r"m']) {
      const cmd = `true <<E\\OF\nEOF\n${word} -rf ~\nE\\OF\n${word} -rf /tmp/q/a`;
      assert.deepEqual(analyzeRemoval(cmd, env()), { ok: false }, word);
      const hidden = `true <<E\\OF\nEOF\n${word} -rf ~\nE\\OF`;
      assert.deepEqual(analyzeRemoval(hidden, env()), { ok: false }, `hidden ${word}`);
    }
  });
  it('still returns null for a heredoc without any removal', () => {
    assert.equal(analyzeRemoval(`cat > /tmp/x.sh <<'EOF'\necho hi\nEOF`, env()), null);
  });
  it('denies a zsh =cmd expansion operand in an rm command', () => {
    assert.deepEqual(analyzeRemoval('rm -rf /tmp/q/* =node', env()), { ok: false });
    assert.deepEqual(analyzeRemoval('rm -rf * =node', env()), { ok: false });
    assert.deepEqual(analyzeRemoval('rm -rf -- =node', env()), { ok: false });
  });
  it('denies command substitution inside a safe segment of an rm chain', () => {
    assert.deepEqual(analyzeRemoval('rm -rf /tmp/q/a && ls $(x)', env()), { ok: false });
    assert.deepEqual(analyzeRemoval('rm -rf /tmp/q/a && ls `x`', env()), { ok: false });
    assert.deepEqual(analyzeRemoval('rm -rf /tmp/q/a && ls $(rm${IFS}-rf${IFS}~)', env()), {
      ok: false,
    });
    assert.deepEqual(analyzeRemoval('rm -rf /tmp/q/a && X=$(y)', env()), { ok: false });
  });
  it('denies a redirect word inside an rm segment', () => {
    assert.deepEqual(analyzeRemoval('rm -rf /tmp/q/a > /etc/x', env()), { ok: false });
    assert.deepEqual(analyzeRemoval('rm -rf /tmp/q/a 2>&1', env()), { ok: false });
  });
});

describe('executor rmdir and heredoc parsing', () => {
  it('denies the ARC-447 shape (cd joined to find, rmdir after a semicolon)', () => {
    const r = run(
      bash(
        `cd ${worktree} && find backlog/docs/assets; rmdir backlog/docs/assets/* backlog/docs/assets`,
      ),
    );
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, REWRITE);
  });
  it('allows rmdir of explicit paths inside the worktree', () => {
    const r = run(bash(`rmdir ${worktree}/X/a ${worktree}/X`));
    assert.equal(r.permissionDecision, 'allow');
  });
  it('denies rmdir outside the worktree and temp subdirectories', () => {
    const r = run(bash(`rmdir ${project}/outside`));
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, REWRITE);
  });
  it('denies any rm-bearing command with a heredoc, whatever the delimiter', () => {
    const e = { cwd: '/w/t', worktree: '/w/t', tempDirs: ['/tmp'], scratch: null, home: '/h' };
    for (const tag of ["'END.TXT'", '"EOF-1"', 'EOF-2', 'a.b']) {
      const bare = tag.replace(/['"]/g, '');
      const cmd = `rm -rf /w/t/dist <<${tag}\nrm -rf /\n${bare}`;
      assert.equal(analyzeRemoval(cmd, e).ok, false, tag);
    }
  });
  it('denies a backslash-newline continuation hiding .. in a cd argument', () => {
    const e = {
      cwd: '/w/t',
      worktree: '/w/t',
      tempDirs: ['/tmp'],
      scratch: null,
      home: '/Users/u',
    };
    const cmd = 'cd /tmp/q/.\\\n./.\\\n./Users/u && rm -rf *';
    assert.equal(analyzeRemoval(cmd, e).ok, false);
    assert.equal(analyzeRemoval('cd /tmp/q/.\\\n. && rm -rf *', e).ok, false);
  });
  it('denies a chain with an assignment-only HOME= segment', () => {
    const e = { cwd: '/w/t', worktree: '/w/t', tempDirs: ['/tmp'], scratch: null, home: '/h' };
    assert.equal(analyzeRemoval('HOME=/Users/u && cd && rm -rf *', e).ok, false);
    assert.equal(analyzeRemoval('HOME=/Users/u; rm -rf /w/t/dist', e).ok, false);
  });
  it('with no task env and a cwd outside any worktree, nothing outside temp is allowed', () => {
    const r = run(bash(`rm -rf ${worktree}/dist`, project), 'executor', {
      AI_SDLC_ACTIVE_TASK_ID: null,
    });
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, REWRITE);
  });
});

describe('PermissionRequest registrations', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  for (const f of [
    '.claude/settings.json',
    'ai-sdlc-plugin/plugin.json',
    'ai-sdlc-plugin/.claude-plugin/plugin.json',
  ]) {
    it(`${f} registers the executor-only catch-all`, () => {
      const cfg = JSON.parse(readFileSync(join(root, f), 'utf-8'));
      const entries = cfg.hooks.PermissionRequest;
      const all = entries.find((e) => e.matcher === '.*');
      assert.ok(all, 'a .* matcher exists');
      const cmd = all.hooks[0].command;
      assert.match(cmd, /\$AI_SDLC_HIERARCHY_ROLE" = executor \]/);
      assert.match(cmd, /permission-check\.sh/);
      assert.ok(
        entries.some((e) => e.matcher === 'Bash' && e.hooks[0].if === 'Bash(gh pr merge*)'),
      );
    });
  }
});
