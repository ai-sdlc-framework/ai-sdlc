// Generated from ai-sdlc-plugin/hooks/subagent-start.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * AI-SDLC SubagentStart Hook
 *
 * Reads .ai-sdlc/agent-role.yaml from the project directory and emits
 * governance context as additionalContext, which Claude Code injects into
 * the spawned subagent's session.
 *
 * Why this exists separately from session-start.js: SessionStart hooks do NOT
 * fire for subagents (verified in claude-code source: runAgent.ts:532-543
 * dispatches executeSubagentStartHooks instead of processSessionStartHooks).
 * Without this hook the developer subagent and reviewers would run with no
 * governance context at all.
 *
 * AISDLC-568: this hook ALSO writes a marker file to
 * `.ai-sdlc/subagent-sessions/<agent-id>.json` on every firing. This is the
 * structural signal `attestation/verdict-class.ts` uses to distinguish a
 * transcript leaf produced by a REAL, harness-spawned reviewer subagent
 * (this hook fires) from one a coordinator authored itself by running the
 * same Bash sequence without ever going through the `Agent`/`Task` tool
 * (this hook does NOT fire). See that module's JSDoc for the full mechanism
 * and its honest, single-machine limits.
 *
 * Fail-safe: exits silently on any error.
 *
 * AISDLC-571 CI follow-up: stdin is read via `readStdinSync()` (a bounded
 * `fs.readSync(0, ...)` retry loop), NOT a single `readFileSync('/dev/stdin')`
 * call. Node's synchronous read of a piped (non-TTY) fd 0 can throw `EAGAIN`
 * on Linux when the pipe hasn't fully buffered the writer's output yet at
 * the moment of the read — a well-known Node/libuv behavior difference from
 * macOS. This reproduced DETERMINISTICALLY in GitHub Actions (Linux
 * runners) for the AISDLC-571 integration test while never reproducing on a
 * macOS dev machine. A single `readFileSync` call treats that transient
 * `EAGAIN` as a hard failure, and the surrounding fail-safe `catch` exited
 * the whole hook (including the marker write) at that point — silently
 * skipping BOTH the marker write and governance injection on EVERY
 * Linux-hosted real `SubagentStart` firing that raced the same way, not
 * just under test. Retrying on `EAGAIN` (bounded, so a genuinely closed or
 * absent stdin still fails safe) fixes the hook itself.
 */

// AISDLC-1694: carry the task run's trace id.
try {
  require('./lib/trace-env').applyTraceEnv();
} catch {
  // never fails the hook
}

const { readFileSync, readSync, existsSync, mkdirSync, writeFileSync, readdirSync } = require('fs');
const { join } = require('path');
const { execSync } = require('child_process');
const { randomUUID } = require('crypto');
const {
  resolveGovernanceFromYaml,
  renderOperationalRules,
  renderSubagentHardRules,
} = require('./lib/governance-resolver');
const { bannerGovernance } = require('./lib/trusted-policy');
const { resolveMarkerRoot } = require('./lib/marker-root');

// ── Read stdin ───────────────────────────────────────────────────────

let stdinRaw;
try {
  stdinRaw = readStdinSync();
} catch {
  process.exit(0);
}

// ── Find project root ────────────────────────────────────────────────

const projectDir =
  process.env.CLAUDE_PROJECT_DIR ||
  (() => {
    try {
      return execSync('git rev-parse --show-toplevel', { encoding: 'utf-8' }).trim();
    } catch {
      return process.cwd();
    }
  })();

// ── Write subagent-session marker (AISDLC-568) ─────────────────────────
//
// Independent of agent-role.yaml presence: this marker is the structural
// signal for verdictClass detection and must be written on EVERY real
// SubagentStart firing, regardless of whether governance context config
// exists for this project.

writeSubagentSessionMarker(resolveMarkerRoot(projectDir), stdinRaw);

// AISDLC-1901: a subagent of a claimed task is recorded on its run.
try {
  require('./lib/run-record').recordAgentStart(JSON.parse(stdinRaw));
} catch {
  // never fails the hook
}

// ── Load agent-role.yaml ─────────────────────────────────────────────

const agentRolePath = join(projectDir, '.ai-sdlc', 'agent-role.yaml');
if (!existsSync(agentRolePath)) {
  process.exit(0);
}

let yaml;
try {
  yaml = readFileSync(agentRolePath, 'utf-8');
} catch {
  process.exit(0);
}

const blockedPaths = parseListField(yaml, 'blockedPaths');
// Render from the SAME trusted source the PreToolUse hook enforces (see
// lib/trusted-policy.js): a worktree copy cannot make the banner claim a grant.
let hookInput = {};
try {
  hookInput = JSON.parse(stdinRaw) || {};
} catch {
  // keep {}
}
const bannerGov = bannerGovernance(
  yaml,
  resolveGovernanceFromYaml(yaml),
  projectDir,
  (typeof hookInput.cwd === 'string' && hookInput.cwd) || process.cwd(),
  process.env.AI_SDLC_HIERARCHY_ROLE,
);
const resolvedGovernance = bannerGov.resolved;
const operationalRules = renderOperationalRules(
  bannerGov.operational,
  process.env.AI_SDLC_HIERARCHY_ROLE,
);

// ── Build subagent governance context ────────────────────────────────
//
// Subagents get a TIGHTER prompt than the main session — they don't drive
// the lifecycle (no pre-commit checklist, no PR creation), they just do their
// stage. The hard rules are the same.

// AISDLC-651.2: compact form, one line per rule or list; the prose lives in
// docs/operations/agent-governance-reference.md. Re-read on every subagent turn.
let context = `## AI-SDLC Governance (subagent context)
Subagent: the orchestrating command gates your output; stay on your assigned task.

### Hard rules — NEVER violate
${renderSubagentHardRules(resolvedGovernance)}${operationalRules ? `\n- ${operationalRules}` : ''}`;

if (blockedPaths.length > 0) {
  context += `\nBlocked paths (PreToolUse hook, no edits): ${blockedPaths.map((p) => `\`${p}\``).join(', ')}`;
}

context += `\nCross-repo writes: the \`permittedExternalPaths\` of the task in \`AI_SDLC_ACTIVE_TASK_ID\` allowlists sibling repos; other writes outside your cwd are denied.`;

// ── Output ───────────────────────────────────────────────────────────

const result = {
  hookSpecificOutput: {
    hookEventName: 'SubagentStart',
    additionalContext: context,
  },
};

process.stdout.write(JSON.stringify(result, null, 2) + '\n');
process.exit(0);

// ── Helpers ──────────────────────────────────────────────────────────

/**
 * Reads all of fd 0 (stdin) synchronously, retrying on `EAGAIN` instead of
 * treating it as a terminal failure. See the module-level AISDLC-571 CI
 * follow-up comment above for why this is necessary on Linux.
 *
 * Bounded to ~2s total (200 retries x 10ms) so a genuinely absent/closed
 * stdin still surfaces an error to the caller's fail-safe `catch` rather
 * than hanging the hook indefinitely.
 */
function readStdinSync() {
  const chunks = [];
  const buf = Buffer.alloc(65536);
  const MAX_EAGAIN_RETRIES = 200;
  let eagainRetries = 0;

  for (;;) {
    let bytesRead;
    try {
      bytesRead = readSync(0, buf, 0, buf.length, null);
    } catch (err) {
      if (err && err.code === 'EAGAIN') {
        eagainRetries += 1;
        if (eagainRetries > MAX_EAGAIN_RETRIES) {
          throw err;
        }
        sleepSync(10);
        continue;
      }
      // EOF is thrown as an error on some platforms when the fd is
      // already exhausted; treat it the same as a 0-byte read.
      if (err && err.code === 'EOF') {
        break;
      }
      throw err;
    }
    if (bytesRead === 0) {
      break;
    }
    chunks.push(Buffer.from(buf.subarray(0, bytesRead)));
  }

  return Buffer.concat(chunks).toString('utf-8');
}

/** Blocks the event loop for `ms` milliseconds via a shared-memory wait. */
function sleepSync(ms) {
  const sharedBuffer = new SharedArrayBuffer(4);
  const view = new Int32Array(sharedBuffer);
  Atomics.wait(view, 0, 0, ms);
}

function parseListField(yaml, field) {
  const lines = yaml.split('\n');
  const items = [];
  let inSection = false;

  for (const line of lines) {
    if (new RegExp(`^\\s*${field}:\\s*$`).test(line)) {
      inSection = true;
      continue;
    }
    if (inSection) {
      if (/^[a-zA-Z]/.test(line)) break;
      if (/^\s*$/.test(line)) continue;
      const match = line.match(/^\s+-\s+['"]?(.+?)['"]?\s*$/);
      if (match) items.push(match[1]);
    }
  }

  return items;
}

/**
 * AISDLC-568: write a marker file recording that a real SubagentStart hook
 * firing occurred. `pipeline-cli/src/attestation/verdict-class.ts` reads
 * these markers to classify a reviewer's transcript leaf as 'independent'
 * (a genuine subagent was spawned around the time the transcript was
 * written) vs. 'self-authored' (no such marker — the coordinator likely ran
 * the transcript-capture Bash steps itself).
 *
 * Best-effort / fail-safe: any error here is swallowed. A missing marker
 * only ever makes the resulting leaf look MORE self-authored, never less —
 * consistent with the "never over-claim independent" contract.
 *
 * `agentId` is read from the hook's stdin JSON payload (`agent_id`) when
 * present; otherwise a random UUID is used as the marker file name only
 * (the identifier itself is not load-bearing — the FILE'S EXISTENCE + its
 * write TIMING, which only the harness can produce, is the signal).
 *
 * AISDLC-572: `agentType` is read from the payload's `agent_type` field
 * (the plugin's own agent names — `code-reviewer`, `security-reviewer`,
 * `developer`, …) and recorded alongside `agentId`/`firedAt`. This is the
 * REVIEWER-ROLE signal `verdict-class.ts` now gates on BEFORE its timing
 * check — see that module's docblock. `agentType` is `null` when absent or
 * not a string, matching the existing fail-safe posture for `agentId`.
 *
 * Single-writer expectation: this hook is the ONLY writer of files under
 * `.ai-sdlc/subagent-sessions/`, keyed by `agent_id` (or a random fallback
 * when absent). To avoid a role-less re-fire clobbering an already-written
 * reviewer-typed marker for the same key (e.g. a duplicate/retried
 * SubagentStart event for the same `agent_id`), an existing marker whose
 * `agentType` is already reviewer-eligible-looking (non-null) is not
 * overwritten with one that has no `agentType`.
 */
function nextSpawnSeq(sessionsDir) {
  const dir = join(sessionsDir, '..', 'state', 'subagent-spawn-seq'); // AISDLC-1044: .ai-sdlc/state/ is gitignored
  mkdirSync(dir, { recursive: true });
  // Claim the next free `.seq-<n>` file with exclusive create; atomic across
  // parallel reviewer spawns. Kept outside subagent-sessions/ so marker readers never see it.
  let n = 0;
  for (const f of readdirSync(dir)) {
    const m = /^\.seq-(\d+)$/.exec(f);
    if (m) n = Math.max(n, Number(m[1]));
  }
  for (;;) {
    n += 1;
    try {
      writeFileSync(join(dir, `.seq-${n}`), '', { flag: 'wx' });
      return n;
    } catch (e) {
      if (!e || e.code !== 'EEXIST') throw e;
    }
  }
}

function writeSubagentSessionMarker(projectDir, stdinRaw) {
  try {
    let agentId;
    let agentType = null;
    try {
      const payload = JSON.parse(stdinRaw);
      if (payload && typeof payload.agent_id === 'string' && payload.agent_id) {
        agentId = payload.agent_id;
      }
      if (payload && typeof payload.agent_type === 'string' && payload.agent_type) {
        agentType = payload.agent_type;
      }
    } catch {
      // stdin wasn't JSON, or had no agent_id/agent_type — fall through.
    }
    if (!agentId) {
      agentId = randomUUID();
    }

    const dir = join(projectDir, '.ai-sdlc', 'subagent-sessions');
    mkdirSync(dir, { recursive: true });

    const safeName = agentId.replace(/[^a-zA-Z0-9._-]/g, '_');
    const markerPath = join(dir, `${safeName}.json`);

    // Don't clobber an existing marker that already has an agentType with
    // one that has none — see the single-writer note above.
    if (agentType === null && existsSync(markerPath)) {
      try {
        const existing = JSON.parse(readFileSync(markerPath, 'utf-8'));
        if (existing && typeof existing.agentType === 'string' && existing.agentType) {
          return;
        }
      } catch {
        // Existing marker unreadable/malformed — fall through and overwrite.
      }
    }

    // AISDLC-995: fresh-context evidence. `parentSessionId` is the spawning
    // session; `spawnSeq` is unique and monotonic per project (atomic claim).
    let parentSessionId = null;
    try {
      const payload = JSON.parse(stdinRaw);
      if (payload && typeof payload.session_id === 'string' && payload.session_id) {
        parentSessionId = payload.session_id;
      }
    } catch {
      // not JSON
    }
    writeFileSync(
      markerPath,
      JSON.stringify({
        agentId,
        agentType,
        firedAt: new Date().toISOString(),
        parentSessionId,
        spawnSeq: nextSpawnSeq(dir),
      }) + '\n',
      { encoding: 'utf-8' },
    );
  } catch {
    // Fail-safe: never let marker-writing errors break the SubagentStart hook.
  }
}
