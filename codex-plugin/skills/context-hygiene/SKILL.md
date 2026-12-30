---
name: context-hygiene
description: "Audit the knowledge store for contradictions and stale entries; raise at most 3 contradictions per run as Decision Catalog items and report stale entries as questions. Monthly cadence."
---

<!-- Generated from ai-sdlc-plugin/commands/context-hygiene.md by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit. -->

## In Codex

- Before a shell block, in the same call, `export AI_SDLC_PLUGIN_DIR=<plugin folder>`: the folder two levels above this SKILL.md.
- `/ai-sdlc <name>` means the skill `ai-sdlc:<name>`. `execute` is not ported yet.

Hygiene pass for the context engine (RFC-0053). Adapted from the knowledge-hygiene mechanics of the data-room kit. Run it monthly (`--monthly` runs the full audit) or on demand.

## Resolve the CLI first

Shell variables do not survive between Bash calls. Run this block once; every later command starts with `. .ai-sdlc/dispatch/cli-env.sh`.

```bash
# >>> plugin-root preamble
unset PLUGIN_SCRIPTS_DIR
[ -n "${AI_SDLC_PLUGIN_DIR:-}" ] && [ -d "$AI_SDLC_PLUGIN_DIR/scripts" ] && PLUGIN_SCRIPTS_DIR="$AI_SDLC_PLUGIN_DIR/scripts"
[ -n "${PLUGIN_SCRIPTS_DIR:-}" ] || { echo "ERROR: plugin not found: export AI_SDLC_PLUGIN_DIR, the folder two levels above this SKILL.md" >&2; exit 1; }
# <<< plugin-root preamble
bash "$PLUGIN_SCRIPTS_DIR/write-cli-env.sh" || exit 1
```

## Rules (hard)

1. **Never change authority.** Promotion is the verifier's or a human's job; hygiene does not promote, demote or relabel.
2. **Never delete an entry.** Hygiene only reads entries and reports. Corrections go through `/ai-sdlc context-capture` as a superseding entry.
3. **Stale means a question, not a fact.** Freshness = 0.5^(age / half-life). An entry with freshness below 0.3 is reported under "Questions to re-verify", phrased as a question using its `reverify:` note, never as a statement of fact.
4. **Contradictions become Decision Catalog items.** Detect pairs of entries joined by a `contradicts` relation or stating incompatible values for the same subject. Raise each with:
   ```bash
   . .ai-sdlc/dispatch/cli-env.sh || exit 1
   node "$PIPELINE_CLI_BIN/cli-decisions.mjs" add \
     --summary "Knowledge contradiction: <subject>" \
     --body "<entry A id and value> conflicts with <entry B id and value>. Sources: <citations>." \
     --scope workspace \
     --source emergent-finding \
     --option "keep-a:Keep <entry A id>" \
     --option "keep-b:Keep <entry B id>" \
     --option "neither:Supersede both with a corrected entry" \
     --recommended <keep-a|keep-b|neither> \
     --reason "<why that option>"
   ```
5. **At most 3 contradictions are raised per run.** Rank by effective confidence (confidence x freshness), raise the top 3, and list the remainder in the report as "deferred to next run".
6. Running code outranks every written entry: when one side of a contradiction can be checked against the tree, say so in the body.

## Steps

1. Load all entries through the configured knowledge store: `. .ai-sdlc/dispatch/cli-env.sh && node "$PIPELINE_CLI_BIN/cli-context.mjs" list --json --scope all` (skip nothing for scope; never read the knowledge roots on disk, which are stale on a remote backend; do not copy protected content into any tracked file or decision body, cite entry ids only for protected entries). `cli-context get <id> --json` reads one entry.
2. Compute freshness per entry; collect stale entries (below 0.3).
3. Detect contradictions; raise up to 3 per rule 4 and 5.
4. Print the report: contradictions raised (with DEC ids), deferred contradictions, questions to re-verify, and entry counts by band.
5. Run the vocabulary report: `. .ai-sdlc/dispatch/cli-env.sh && node "$PIPELINE_CLI_BIN/cli-context.mjs" vocab report --since <date one month back>`. It lists new types (origin, score, band), automatically created types later merged, renamed or removed, and merge candidates (type pairs whose distinctness is below the upper band). Include it in the report. **No band moves by itself**: the report changes nothing, and only the operator moves the bands in `ontology.yaml`.
