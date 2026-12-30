---
name: doctor
description: "Audit this project's ai-sdlc configuration health — plugin/pin versions, manifest agreement, attestation governance, and more. Read-only by default; --fix applies the safe/mechanical subset."
---

<!-- Generated from ai-sdlc-plugin/commands/doctor.md by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit. -->

## In Codex

- `$ARGUMENTS` below is the text given with this skill. Set it as a shell variable in the same call as a block that reads it.
- Before a shell block, in the same call, `export AI_SDLC_PLUGIN_DIR=<plugin folder>`: the folder two levels above this SKILL.md.
- `/ai-sdlc <name>` means the skill `ai-sdlc:<name>`. `execute` is not ported yet.

Run `ai-sdlc doctor` — the config-health audit described in
[`docs/operations/doctor.md`](../../docs/operations/doctor.md) — and surface
its output verbatim. This is a thin wrapper: all logic lives in the
`orchestrator` package's `doctor` command (`orchestrator/src/cli/commands/doctor.ts`
+ `doctor-checks.ts`).

## Usage

```
/ai-sdlc doctor
/ai-sdlc doctor --fix
/ai-sdlc doctor --strict
```

Pass any trailing arguments straight through to the `ai-sdlc doctor` CLI
(`--fix`, `--strict`, `-f json` / `-f minimal`).

## Implementation contract

Resolve the `ai-sdlc` CLI binary in this order and run the first one found,
forwarding `$ARGUMENTS`:

```bash
set -e

# 1. Plugin's own vendored install (marketplace/npm install topology).
if [ -x "${AI_SDLC_PLUGIN_DIR}/node_modules/.bin/ai-sdlc" ]; then
  "${AI_SDLC_PLUGIN_DIR}/node_modules/.bin/ai-sdlc" doctor $ARGUMENTS
  exit $?
fi
if [ -f "${AI_SDLC_PLUGIN_DIR}/node_modules/@ai-sdlc/orchestrator/dist/cli/index.js" ]; then
  node "${AI_SDLC_PLUGIN_DIR}/node_modules/@ai-sdlc/orchestrator/dist/cli/index.js" doctor $ARGUMENTS
  exit $?
fi

# 2. Dogfood monorepo (this repo checked out directly).
if [ -f "$(pwd)/orchestrator/dist/cli/index.js" ]; then
  node "$(pwd)/orchestrator/dist/cli/index.js" doctor $ARGUMENTS
  exit $?
fi

# 3. Last resort — npx without triggering an install prompt.
if command -v npx >/dev/null 2>&1; then
  npx --no-install ai-sdlc doctor $ARGUMENTS && exit 0
fi

echo "ai-sdlc doctor: could not locate the orchestrator CLI. Run \`ai-sdlc-plugin/scripts/install-runtime-deps.sh\` (or, in the dogfood monorepo, \`pnpm --filter @ai-sdlc/orchestrator build\`) and retry." >&2
exit 1
```

## Resolved pipeline-cli build (AISDLC-716)

Before running the audit, report which pipeline-cli build this session resolves
and its version, so a stale plugin cache shadowing the repo's own build is
visible. The resolver prefers the repository's own `pipeline-cli` build over the
plugin cache and warns on stderr (with the rebuild command
`pnpm --filter @ai-sdlc/pipeline-cli build`) when that build is stale or missing:

```bash
# >>> plugin-root preamble
unset PLUGIN_SCRIPTS_DIR
[ -n "${AI_SDLC_PLUGIN_DIR:-}" ] && [ -d "$AI_SDLC_PLUGIN_DIR/scripts" ] && PLUGIN_SCRIPTS_DIR="$AI_SDLC_PLUGIN_DIR/scripts"
[ -n "${PLUGIN_SCRIPTS_DIR:-}" ] || { echo "ERROR: plugin not found: export AI_SDLC_PLUGIN_DIR, the folder two levels above this SKILL.md" >&2; exit 1; }
# <<< plugin-root preamble
if RESOLVED_BIN="$(bash "$PLUGIN_SCRIPTS_DIR/resolve-pipeline-cli.sh")"; then
  RESOLVED_VERSION="$(node -p "require('$RESOLVED_BIN/../package.json').version" 2>/dev/null || echo unknown)"
  echo "pipeline-cli build: $RESOLVED_BIN (version $RESOLVED_VERSION)"
else
  echo "pipeline-cli build: NOT RESOLVED (see resolver output above)"
fi
```

Include that `pipeline-cli build:` line in the doctor output.

## Runtime dependency pins (AISDLC-1271)

Also print each runtime dependency as installed version against its `plugin.json`
pin (local files only; exit status 1 means at least one exact pin differs):

```bash
# >>> plugin-root preamble
unset PLUGIN_SCRIPTS_DIR
[ -n "${AI_SDLC_PLUGIN_DIR:-}" ] && [ -d "$AI_SDLC_PLUGIN_DIR/scripts" ] && PLUGIN_SCRIPTS_DIR="$AI_SDLC_PLUGIN_DIR/scripts"
[ -n "${PLUGIN_SCRIPTS_DIR:-}" ] || { echo "ERROR: plugin not found: export AI_SDLC_PLUGIN_DIR, the folder two levels above this SKILL.md" >&2; exit 1; }
# <<< plugin-root preamble
node "$PLUGIN_SCRIPTS_DIR/../hooks/check-plugin-version.js" --deps || echo "runtime dependencies differ from the plugin pins"
```

Include those lines in the doctor output.

## When to run this

- After `/ai-sdlc init` (`ai-sdlc-plugin/commands/init.md`), to confirm the scaffold landed cleanly.
- Periodically, to catch config drift (plugin/pin staleness, manifest
  disagreement, attestation misconfiguration) before it causes a silent
  failure — see the AISDLC-578 motivation in `docs/operations/doctor.md`.
- Before filing a bug report against ai-sdlc itself — most "it's not
  working" reports trace back to a `doctor`-detectable misconfiguration.

## Required configuration

The `config-manifest` check lists every missing entry of the required-config
manifest with the same wording as the `/ai-sdlc execute` Step 1 preflight, and
`--fix` scaffolds the entries that need no operator input (review-policy,
agent-role). Without `.ai-sdlc/review-config.yaml` the built-in default reviewer
selection applies; the `review-config` check says which is in effect. The keyring and pipeline need `/ai-sdlc init`.

## Output

In a VS Code terminal the `vscode-hierarchy-terminals` check diagnoses the hierarchy terminals extension (missing, stale after reinstall, nested windows); steps are under "VS Code users" in `docs/operations/cli-hierarchy.md`.

See `docs/operations/doctor.md` for the full check catalog, the `--fix`
contract, and the exit-code rules. In short: pass/warn/fail per check with
a one-line remediation; exits non-zero on any `fail` (0 on warn-only,
unless `--strict`).
