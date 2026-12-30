---
name: setup
description: "First-run setup after installing the plugin. Asks once whether agents may merge, then one idempotent command runs init, registers the MCP advisor and runs doctor, and reports what it did, skipped and could not do."
---

<!-- Generated from ai-sdlc-plugin/commands/setup.md by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit. -->

## In Codex

- `$ARGUMENTS` below is the text given with this skill ([--agent-merge yes|no]). Set it as a shell variable in the same call as a block that reads it.
- Before a shell block, in the same call, `export AI_SDLC_PLUGIN_DIR=<plugin folder>`: the folder two levels above this SKILL.md.
- `/ai-sdlc <name>` means the skill `ai-sdlc:<name>`. `execute` is not ported yet.

Run `ai-sdlc setup --agent-merge <yes|no>` and surface its report verbatim. All
logic lives in `orchestrator/src/cli/commands/setup.ts`. Re-running changes
nothing that is already present. No signing key is generated: RFC-0061 removed
the keyring.

## Usage

```
/ai-sdlc setup
/ai-sdlc setup --agent-merge yes
```

## The one question (AISDLC-1384, DEC-0424, DEC-0425)

If `$ARGUMENTS` already holds `--agent-merge yes` or `--agent-merge no`, use it
and do not ask. If `.ai-sdlc/agent-role.yaml` already exists, do not ask either:
setup never changes an existing merge block, and the report prints its current
values. Otherwise ask exactly once, with your question tool or in a plain message where there is none, before running setup,
with the header `Agent merge` and exactly this question text, on one line:

> Let agents merge pull requests that pass every gate (green checks, clean merge state, review verdict)?

The question evidence gate (AISDLC-1452) passes this one fixed question without
an evidence ledger only on that exact header and text; any other wording is
refused.

Options: `yes` and `no`. Pass the answer as `AGENT_MERGE=yes` or `AGENT_MERGE=no`.
When there is no answer (a non-interactive run, or the question is dismissed),
leave `AGENT_MERGE` empty: init then writes `allowMerge: never`.

- **yes**: init writes `allowMerge: onGreenClean`, your `gh` login as the only
  `mergeAuthors` entry and `land-eligible-prs` in `operational`; branch
  protection requires 0 approving reviews, because the verdict gate
  `ai-sdlc/pr-ready` is the review control. If the `gh` login cannot be read,
  init writes `never` and prints why.
- **no**: init writes `allowMerge: never` with empty lists; branch protection
  requires 1 approving review (you cannot approve your own pull requests).

The report's "Merge settings" section prints both values with the reason. A
team may raise the review count.

## Session loadouts (AISDLC-1783)

The `loadout` step applies the [suggested set](../../docs/operations/cli-hierarchy.md#suggested-set)
to `operator-dispatch` and `executor` sessions through `cli-hierarchy loadout`:
no MCP server beyond the `ai-sdlc` one, no other plugin, no claude.ai account
connectors. A role that already has an entry is left as it is, and the planner is
never written. When the command is missing or fails, the step is `skipped` with
the reason and setup continues.

Undo it for one role (`cli-hierarchy loadout` lists the names):

```bash
cli-hierarchy loadout set executor --plugin <name>=on --mcp <name>=on --connectors on
```

A role switched fully back on has no entry, so a later `setup` applies the
suggested set to it again.

## Codex

Setup does not install or trust anything in Codex. For Codex, follow the one
procedure in
[Codex install](../../docs/operations/codex-execution-path.md#install).

## Implementation contract

```bash
set -e

AGENT_MERGE="${AGENT_MERGE:-}"
ARGS=(setup)
if [ -n "$AGENT_MERGE" ]; then ARGS+=(--agent-merge "$AGENT_MERGE"); fi

if [ -x "${AI_SDLC_PLUGIN_DIR}/node_modules/.bin/ai-sdlc" ]; then
  "${AI_SDLC_PLUGIN_DIR}/node_modules/.bin/ai-sdlc" "${ARGS[@]}"
  exit $?
fi
if [ -f "${AI_SDLC_PLUGIN_DIR}/node_modules/@ai-sdlc/orchestrator/dist/cli/index.js" ]; then
  node "${AI_SDLC_PLUGIN_DIR}/node_modules/@ai-sdlc/orchestrator/dist/cli/index.js" "${ARGS[@]}"
  exit $?
fi
if [ -f "$(pwd)/orchestrator/dist/cli/index.js" ]; then
  node "$(pwd)/orchestrator/dist/cli/index.js" "${ARGS[@]}"
  exit $?
fi
if command -v npx >/dev/null 2>&1; then
  npx --no-install ai-sdlc "${ARGS[@]}" && exit 0
fi

echo "ai-sdlc setup: could not locate the orchestrator CLI. Run \`ai-sdlc-plugin/scripts/install-runtime-deps.sh\` and retry." >&2
exit 1
```

The global `npm install -g @ai-sdlc/orchestrator` is not required: the plugin's
vendored orchestrator is used first.
