---
name: init
description: "Scaffold the .ai-sdlc configuration this release requires (review policy, reviewer set, agent role, pipeline) from one manifest. Re-run after a plugin update to add only what is new."
---

<!-- Generated from ai-sdlc-plugin/commands/init.md by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit. -->

## In Codex

- `$ARGUMENTS` below is the text given with this skill ([--non-interactive] [--force]). Set it as a shell variable in the same call as a block that reads it.
- Before a shell block, in the same call, `export AI_SDLC_PLUGIN_DIR=<plugin folder>`: the folder two levels above this SKILL.md.
- `/ai-sdlc <name>` means the skill `ai-sdlc:<name>`. `execute` is not ported yet.

Scaffold the required consumer configuration. The list of required files lives
in one manifest (`pipeline-cli/src/config-manifest/manifest.ts`); the same list
drives the `/ai-sdlc execute` Step 1 preflight, `ai-sdlc doctor` and the
SessionStart config-version notice, so what init creates is exactly what those
check (AISDLC-910).

## Behavior

1. Creates every manifest entry that does not exist yet. Entries that need your
   input (the pipeline provider) are prompted for; `--non-interactive` takes
   defaults (git remote) or fails naming the entries it could not fill.
2. Records `configVersion` in `.ai-sdlc/config-version.yaml`.
3. Re-running is a no-op for entries that exist (without `--force`). After a plugin
   update adds a required entry, re-running prompts only for that entry.

## Run

```bash
# >>> plugin-root preamble
unset PLUGIN_SCRIPTS_DIR
[ -n "${AI_SDLC_PLUGIN_DIR:-}" ] && [ -d "$AI_SDLC_PLUGIN_DIR/scripts" ] && PLUGIN_SCRIPTS_DIR="$AI_SDLC_PLUGIN_DIR/scripts"
[ -n "${PLUGIN_SCRIPTS_DIR:-}" ] || { echo "ERROR: plugin not found: export AI_SDLC_PLUGIN_DIR, the folder two levels above this SKILL.md" >&2; exit 1; }
# <<< plugin-root preamble
PIPELINE_CLI_BIN="$(bash "$PLUGIN_SCRIPTS_DIR/resolve-pipeline-cli.sh")" || exit 1
node "$PIPELINE_CLI_BIN/cli-init.mjs" $ARGUMENTS
```

Commit the created files on a branch and merge them through a reviewed PR: the
review policy is read from the base branch.
