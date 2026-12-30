/**
 * Tests for the AI-SDLC plugin subagent-start hook.
 *
 * Run with: node --test ai-sdlc-plugin/hooks/subagent-start.test.mjs
 * Uses Node.js built-in test runner (no Vitest needed).
 */

import './__test-helpers/isolate-run-record.mjs';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const hookScript = join(__dirname, 'subagent-start.js');

let tempDirWithConfig;
let tempDirEmpty;

before(() => {
  tempDirWithConfig = join(tmpdir(), `subagent-start-config-${Date.now()}`);
  const aiSdlcDir = join(tempDirWithConfig, '.ai-sdlc');
  mkdirSync(aiSdlcDir, { recursive: true });
  writeFileSync(
    join(aiSdlcDir, 'agent-role.yaml'),
    `role: coding-agent
goal: Fix bugs and implement small features
blockedPaths:
  - '.github/workflows/**'
  - '.ai-sdlc/**'
blockedActions:
  - 'gh pr merge*'
  - 'git push --force*'
  - 'gh pr close*'
`,
  );

  tempDirEmpty = join(tmpdir(), `subagent-start-empty-${Date.now()}`);
  mkdirSync(tempDirEmpty, { recursive: true });
});

after(() => {
  rmSync(tempDirWithConfig, { recursive: true, force: true });
  rmSync(tempDirEmpty, { recursive: true, force: true });
});

function runHook(projectDir, inputOverride) {
  const input =
    inputOverride ??
    JSON.stringify({
      hook_event_name: 'SubagentStart',
      agent_id: 'test-subagent-456',
    });
  try {
    const output = execFileSync('node', [hookScript], {
      input,
      encoding: 'utf-8',
      env: {
        ...process.env,
        CLAUDE_PROJECT_DIR: projectDir,
        AI_SDLC_DISPATCH_BOARD_DIR: join(projectDir, '.ai-sdlc', 'dispatch'),
      },
      timeout: 5000,
    });
    return { output: output.trim(), exitCode: 0 };
  } catch (err) {
    return { output: err.stdout?.trim() || '', exitCode: err.status };
  }
}

describe('ai-sdlc-plugin subagent-start hook', () => {
  it('emits additionalContext with subagent governance when agent-role.yaml exists', () => {
    const result = runHook(tempDirWithConfig);
    assert.ok(result.output, 'should produce output');
    const parsed = JSON.parse(result.output);
    assert.equal(
      parsed.hookSpecificOutput?.hookEventName,
      'SubagentStart',
      'should include hookSpecificOutput.hookEventName: SubagentStart',
    );
    const ctx = parsed.hookSpecificOutput?.additionalContext;
    assert.ok(ctx, 'should have additionalContext');
    assert.ok(ctx.includes('AI-SDLC Governance (subagent context)'), 'subagent header');
    assert.ok(ctx.includes('forbids agent merges'), 'merge hard rule');
    assert.ok(ctx.includes('Never force-push'), 'force-push hard rule');
    assert.ok(ctx.includes('Never close PRs or issues'), 'close hard rule');
  });

  it('lists blocked paths from agent-role.yaml', () => {
    const result = runHook(tempDirWithConfig);
    const parsed = JSON.parse(result.output);
    const ctx = parsed.hookSpecificOutput?.additionalContext;
    assert.ok(ctx.includes('.github/workflows/**'), 'workflows blocked path');
    assert.ok(ctx.includes('.ai-sdlc/**'), 'ai-sdlc blocked path');
  });

  it('mentions permittedExternalPaths cross-repo allowlist', () => {
    const result = runHook(tempDirWithConfig);
    const parsed = JSON.parse(result.output);
    const ctx = parsed.hookSpecificOutput?.additionalContext;
    assert.ok(ctx.includes('permittedExternalPaths'), 'documents external-paths allowlist');
    assert.ok(ctx.includes('AI_SDLC_ACTIVE_TASK_ID'), 'documents env var name');
  });

  it('exits silently when no agent-role.yaml exists', () => {
    const result = runHook(tempDirEmpty);
    assert.equal(result.output, '', 'should produce no output');
    assert.equal(result.exitCode, 0, 'should exit code 0');
  });

  it('does NOT include the main-session pre-commit checklist (subagent-tightened prompt)', () => {
    const result = runHook(tempDirWithConfig);
    const parsed = JSON.parse(result.output);
    const ctx = parsed.hookSpecificOutput?.additionalContext;
    assert.ok(
      !ctx.includes('Pre-Commit Checklist'),
      'subagent should not get the lifecycle checklist',
    );
  });

  // RFC-0048 Phase 1 / AISDLC-601: hard rules render from resolved governance.
  describe('RFC-0048 governance rendering', () => {
    let tempDirGovOnGreenClean;
    let tempDirGovPreset;
    let tempDirGovMalformed;

    before(() => {
      tempDirGovOnGreenClean = join(tmpdir(), `subagent-start-gov-ogc-${Date.now()}`);
      mkdirSync(join(tempDirGovOnGreenClean, '.ai-sdlc'), { recursive: true });
      writeFileSync(
        join(tempDirGovOnGreenClean, '.ai-sdlc', 'agent-role.yaml'),
        `apiVersion: ai-sdlc.io/v1alpha1\nkind: AgentRole\nspec:\n  role: coding-agent\n  governance:\n    allowMerge: onGreenClean\n`,
      );

      tempDirGovPreset = join(tmpdir(), `subagent-start-gov-preset-${Date.now()}`);
      mkdirSync(join(tempDirGovPreset, '.ai-sdlc'), { recursive: true });
      writeFileSync(
        join(tempDirGovPreset, '.ai-sdlc', 'agent-role.yaml'),
        `apiVersion: ai-sdlc.io/v1alpha1\nkind: AgentRole\nspec:\n  role: coding-agent\n  governance:\n    preset: operator-trusted\n    allowMerge: never\n`,
      );

      tempDirGovMalformed = join(tmpdir(), `subagent-start-gov-malformed-${Date.now()}`);
      mkdirSync(join(tempDirGovMalformed, '.ai-sdlc'), { recursive: true });
      writeFileSync(
        join(tempDirGovMalformed, '.ai-sdlc', 'agent-role.yaml'),
        `apiVersion: ai-sdlc.io/v1alpha1\nkind: AgentRole\nspec:\n  role: coding-agent\n  governance:\n    allowMerge: always\n    preset: yolo-mode\n`,
      );
    });

    after(() => {
      rmSync(tempDirGovOnGreenClean, { recursive: true, force: true });
      rmSync(tempDirGovPreset, { recursive: true, force: true });
      rmSync(tempDirGovMalformed, { recursive: true, force: true });
    });

    it('strict-by-default (no governance section) matches historical exact bullet text', () => {
      const result = runHook(tempDirWithConfig);
      const ctx = JSON.parse(result.output).hookSpecificOutput?.additionalContext ?? '';
      assert.ok(ctx.includes("this repository's configuration forbids agent merges"));
      assert.ok(!/only humans merge/i.test(ctx));
      assert.ok(ctx.includes('**Never force-push** (`git push --force`/`-f`)'));
      assert.ok(ctx.includes('**Never close PRs or issues** (`gh pr close`, `gh issue close`)'));
      assert.ok(ctx.includes('**Never delete branches** (`git branch -D`/`-d`)'));
      assert.ok(
        ctx.includes(
          '**Never run destructive git** (`git reset --hard`, `git checkout -- .`, `git restore .`)',
        ),
      );
    });

    it('softens only the merge bullet via allowMerge: onGreenClean, leaves the other 4 strict', () => {
      const result = runHook(tempDirGovOnGreenClean);
      const ctx = JSON.parse(result.output).hookSpecificOutput?.additionalContext ?? '';
      assert.ok(ctx.includes('mergeStateStatus == CLEAN'));
      assert.ok(ctx.includes('cli-merge-if-eligible.mjs <pr> --source-kind backlog [--arm]'));
      assert.ok(!/only humans merge/i.test(ctx));
      assert.ok(!ctx.includes('forbids agent merges'));
      assert.ok(ctx.includes('Never force-push'));
      assert.ok(ctx.includes('Never close PRs or issues'));
      assert.ok(ctx.includes('Never delete branches'));
      assert.ok(ctx.includes('Never run destructive git'));
    });

    it('explicit granular allowMerge: never overrides the operator-trusted preset', () => {
      const result = runHook(tempDirGovPreset);
      const ctx = JSON.parse(result.output).hookSpecificOutput?.additionalContext ?? '';
      assert.ok(ctx.includes('forbids agent merges'));
      assert.ok(ctx.includes('governance.allowMerge: never'));
      assert.ok(!ctx.includes('mergeStateStatus == CLEAN'));
    });

    it('fails closed to strict on malformed allowMerge value and unknown preset name', () => {
      const result = runHook(tempDirGovMalformed);
      const ctx = JSON.parse(result.output).hookSpecificOutput?.additionalContext ?? '';
      assert.ok(ctx.includes('forbids agent merges'));
      assert.ok(!ctx.includes('mergeStateStatus == CLEAN'));
    });
  });
});

describe('ai-sdlc-plugin subagent-start hook — AISDLC-568 marker writing', () => {
  it('writes a marker file keyed by agent_id from the stdin payload', () => {
    const projectDir = join(tmpdir(), `subagent-start-marker-${Date.now()}`);
    mkdirSync(projectDir, { recursive: true });
    try {
      const input = JSON.stringify({
        hook_event_name: 'SubagentStart',
        agent_id: 'marker-agent-1',
      });
      runHook(projectDir, input);

      const markerDir = join(projectDir, '.ai-sdlc', 'subagent-sessions');
      assert.ok(existsSync(markerDir), 'marker directory should be created');
      const files = readdirSync(markerDir);
      assert.equal(files.length, 1, 'exactly one marker file should be written');
      assert.equal(files[0], 'marker-agent-1.json');

      const marker = JSON.parse(readFileSync(join(markerDir, files[0]), 'utf-8'));
      assert.equal(marker.agentId, 'marker-agent-1');
      assert.ok(
        typeof marker.firedAt === 'string' && !Number.isNaN(new Date(marker.firedAt).getTime()),
      );
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it('writes a marker even when agent-role.yaml is absent (no early exit)', () => {
    const projectDir = join(tmpdir(), `subagent-start-marker-noconfig-${Date.now()}`);
    mkdirSync(projectDir, { recursive: true });
    try {
      runHook(projectDir);
      const markerDir = join(projectDir, '.ai-sdlc', 'subagent-sessions');
      assert.ok(existsSync(markerDir), 'marker directory should still be created');
      assert.equal(readdirSync(markerDir).length, 1);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it('falls back to a random marker name when stdin has no agent_id', () => {
    const projectDir = join(tmpdir(), `subagent-start-marker-noid-${Date.now()}`);
    mkdirSync(projectDir, { recursive: true });
    try {
      runHook(projectDir, JSON.stringify({ hook_event_name: 'SubagentStart' }));
      const markerDir = join(projectDir, '.ai-sdlc', 'subagent-sessions');
      assert.ok(existsSync(markerDir));
      const files = readdirSync(markerDir);
      assert.equal(files.length, 1);
      const marker = JSON.parse(readFileSync(join(markerDir, files[0]), 'utf-8'));
      assert.ok(typeof marker.agentId === 'string' && marker.agentId.length > 0);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it('does not crash when stdin is not JSON', () => {
    const projectDir = join(tmpdir(), `subagent-start-marker-badjson-${Date.now()}`);
    mkdirSync(projectDir, { recursive: true });
    try {
      const result = runHook(projectDir, 'not json at all');
      assert.equal(result.exitCode, 0, 'hook should still exit 0');
      const markerDir = join(projectDir, '.ai-sdlc', 'subagent-sessions');
      assert.ok(existsSync(markerDir), 'marker should still be written from a random id');
      assert.equal(readdirSync(markerDir).length, 1);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });
});

describe('ai-sdlc-plugin subagent-start hook — AISDLC-572 agent_type capture', () => {
  it('captures agent_type from the stdin payload into the marker', () => {
    const projectDir = join(tmpdir(), `subagent-start-agenttype-${Date.now()}`);
    mkdirSync(projectDir, { recursive: true });
    try {
      const input = JSON.stringify({
        hook_event_name: 'SubagentStart',
        agent_id: 'reviewer-agent-1',
        agent_type: 'code-reviewer',
      });
      runHook(projectDir, input);

      const markerDir = join(projectDir, '.ai-sdlc', 'subagent-sessions');
      const files = readdirSync(markerDir);
      assert.equal(files.length, 1);
      const marker = JSON.parse(readFileSync(join(markerDir, files[0]), 'utf-8'));
      assert.equal(marker.agentId, 'reviewer-agent-1');
      assert.equal(marker.agentType, 'code-reviewer');
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it('records agentType: null when agent_type is absent from the payload', () => {
    const projectDir = join(tmpdir(), `subagent-start-agenttype-absent-${Date.now()}`);
    mkdirSync(projectDir, { recursive: true });
    try {
      const input = JSON.stringify({
        hook_event_name: 'SubagentStart',
        agent_id: 'no-type-agent',
      });
      runHook(projectDir, input);

      const markerDir = join(projectDir, '.ai-sdlc', 'subagent-sessions');
      const files = readdirSync(markerDir);
      assert.equal(files.length, 1);
      const marker = JSON.parse(readFileSync(join(markerDir, files[0]), 'utf-8'));
      assert.strictEqual(marker.agentType, null);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it('records agentType: null when stdin is not JSON', () => {
    const projectDir = join(tmpdir(), `subagent-start-agenttype-badjson-${Date.now()}`);
    mkdirSync(projectDir, { recursive: true });
    try {
      runHook(projectDir, 'not json at all');
      const markerDir = join(projectDir, '.ai-sdlc', 'subagent-sessions');
      const files = readdirSync(markerDir);
      assert.equal(files.length, 1);
      const marker = JSON.parse(readFileSync(join(markerDir, files[0]), 'utf-8'));
      assert.strictEqual(marker.agentType, null);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it('does not overwrite an existing reviewer-typed marker with a role-less one for the same agent_id', () => {
    const projectDir = join(tmpdir(), `subagent-start-agenttype-noclobber-${Date.now()}`);
    mkdirSync(projectDir, { recursive: true });
    try {
      runHook(
        projectDir,
        JSON.stringify({
          hook_event_name: 'SubagentStart',
          agent_id: 'stable-agent',
          agent_type: 'security-reviewer',
        }),
      );
      // Re-fire for the same agent_id, this time with no agent_type at all
      // (simulating a duplicate/retried event missing the field).
      runHook(
        projectDir,
        JSON.stringify({
          hook_event_name: 'SubagentStart',
          agent_id: 'stable-agent',
        }),
      );

      const markerDir = join(projectDir, '.ai-sdlc', 'subagent-sessions');
      const files = readdirSync(markerDir);
      assert.equal(files.length, 1);
      const marker = JSON.parse(readFileSync(join(markerDir, files[0]), 'utf-8'));
      assert.equal(
        marker.agentType,
        'security-reviewer',
        'the reviewer-typed marker must not be clobbered by a role-less re-fire',
      );
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });
});

describe('ai-sdlc-plugin subagent-start hook — compact form (AISDLC-651.2)', () => {
  it('renders blocked paths as one line, with no blocked-actions line (AISDLC-1014)', () => {
    const ctx = JSON.parse(runHook(tempDirWithConfig).output).hookSpecificOutput.additionalContext;
    const lines = ctx.split('\n');
    assert.equal(lines.filter((l) => l.startsWith('Blocked paths')).length, 1);
    assert.equal(lines.filter((l) => l.startsWith('Blocked Bash actions')).length, 0);
    assert.equal(lines.filter((l) => l.startsWith('Cross-repo writes')).length, 1);
    // Only the hard-rule list renders bullets; the other lists are inline.
    const bullets = lines.filter((l) => l.startsWith('- '));
    assert.ok(
      bullets.length <= 5,
      `expected at most the 5 hard-rule bullets, got ${bullets.length}`,
    );
  });

  it('keeps the injected block small', () => {
    const ctx = JSON.parse(runHook(tempDirWithConfig).output).hookSpecificOutput.additionalContext;
    assert.ok(ctx.length < 2200, `subagent governance block grew to ${ctx.length} chars`);
  });
});

describe('ai-sdlc-plugin subagent-start hook — AISDLC-995 fresh-context fields', () => {
  it('records parentSessionId and a strictly increasing spawnSeq per spawn', () => {
    const projectDir = join(tmpdir(), `subagent-start-seq-${Date.now()}`);
    mkdirSync(projectDir, { recursive: true });
    try {
      for (const id of ['r1', 'r2', 'r3']) {
        runHook(
          projectDir,
          JSON.stringify({ agent_id: id, agent_type: 'code-reviewer', session_id: 'sess-9' }),
        );
      }
      const dir = join(projectDir, '.ai-sdlc', 'subagent-sessions');
      const seqs = ['r1', 'r2', 'r3'].map((id) => {
        const m = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf-8'));
        assert.equal(m.parentSessionId, 'sess-9');
        return m.spawnSeq;
      });
      assert.ok(seqs[0] < seqs[1] && seqs[1] < seqs[2], `not increasing: ${seqs}`);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it('AISDLC-1044: spawn leaves a clean checkout clean (markers under ignored state dir)', () => {
    const projectDir = join(tmpdir(), `subagent-start-clean-${Date.now()}`);
    mkdirSync(projectDir, { recursive: true });
    try {
      const git = (...args) => execFileSync('git', args, { cwd: projectDir, encoding: 'utf-8' });
      git('init', '-q');
      writeFileSync(
        join(projectDir, '.gitignore'),
        readFileSync(join(__dirname, '..', '..', '.gitignore')),
      );
      git('add', '.gitignore');
      git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
      for (const id of ['c1', 'c2']) {
        runHook(projectDir, JSON.stringify({ agent_id: id, agent_type: 'code-reviewer' }));
      }
      assert.equal(git('status', '--porcelain').trim(), '');
      assert.ok(existsSync(join(projectDir, '.ai-sdlc', 'state', 'subagent-spawn-seq', '.seq-2')));
      assert.equal(existsSync(join(projectDir, '.ai-sdlc', 'subagent-spawn-seq')), false);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });
});

describe('ai-sdlc-plugin subagent-start hook — AISDLC-1260 marker location', () => {
  function runWith(projectDir, env) {
    execFileSync('node', [hookScript], {
      input: JSON.stringify({ hook_event_name: 'SubagentStart', agent_id: 'wt-agent-1' }),
      encoding: 'utf-8',
      env: { ...process.env, AI_SDLC_ACTIVE_TASK_ID: '', CLAUDE_PROJECT_DIR: projectDir, ...env },
      cwd: projectDir,
      timeout: 5000,
    });
  }

  it('AC-1: writes the marker under the worktree named by AI_SDLC_ACTIVE_TASK_ID', () => {
    const projectDir = join(tmpdir(), `subagent-start-wt-${Date.now()}`);
    const wt = join(projectDir, '.worktrees', 'aisdlc-9');
    mkdirSync(wt, { recursive: true });
    try {
      runWith(projectDir, { AI_SDLC_ACTIVE_TASK_ID: 'AISDLC-9' });
      assert.ok(existsSync(join(wt, '.ai-sdlc', 'subagent-sessions', 'wt-agent-1.json')));
      assert.ok(!existsSync(join(projectDir, '.ai-sdlc', 'subagent-sessions')));
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it('AC-1: writes the marker under the worktree named by the .active-task sentinel', () => {
    const projectDir = join(tmpdir(), `subagent-start-sent-${Date.now()}`);
    const wt = join(projectDir, '.worktrees', 'aisdlc-7');
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(projectDir, '.worktrees', '.active-task'), 'aisdlc-7\n');
    try {
      runWith(projectDir, {});
      assert.ok(existsSync(join(wt, '.ai-sdlc', 'subagent-sessions', 'wt-agent-1.json')));
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it('AC-2: with no active task, no UNKNOWN transcript and the marker uses the ignored project path', () => {
    const projectDir = join(tmpdir(), `subagent-start-none-${Date.now()}`);
    mkdirSync(projectDir, { recursive: true });
    try {
      runWith(projectDir, { AI_SDLC_ACTIVE_TASK_ID: 'no-such-worktree' });
      assert.ok(existsSync(join(projectDir, '.ai-sdlc', 'subagent-sessions', 'wt-agent-1.json')));
      assert.ok(!existsSync(join(projectDir, '.ai-sdlc', 'transcripts')));
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });
});
