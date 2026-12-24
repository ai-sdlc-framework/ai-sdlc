---
name: context-capture
description: Capture facts from a conversation, document or finding as inferred knowledge entries with a confidence band and a re-verify note; a correction supersedes the earlier entry.
argument-hint: '<source: path | url | "text"> [--scope internal|protected]'
allowed-tools: Bash, Read
model: sonnet
rung: 4
---

Capture knowledge into the context engine (RFC-0053). Adapted from the capture-knowledge mechanics of the data-room kit. Capture writes entries, never documents.

Every read and write goes through `cli-context`, which uses the configured knowledge store, so a non-files backend sees every entry (AISDLC-1470). Never write or edit an entry file directly and never grep a knowledge root.

## Resolve the CLI first

Shell variables do not survive between Bash calls. Run this block once; every later command starts with `. .ai-sdlc/dispatch/cli-env.sh`.

```bash
# >>> plugin-root preamble
unset PLUGIN_SCRIPTS_DIR
for _c in "${CLAUDE_PLUGIN_DIR:-}" "${CLAUDE_PLUGIN_ROOT}" "$(pwd)/ai-sdlc-plugin" "$(node -e 'const f=require("fs"),p=require("path"),r=(d)=>{try{return f.realpathSync(d)}catch(e){return d}};try{const g=JSON.parse(f.readFileSync(p.join(require("os").homedir(),".claude/plugins/installed_plugins.json"))).plugins,s=[];for(const k in g)if(k.startsWith("ai-sdlc@"))s.push(...g[k]);const o=[];for(let d=process.cwd(),u;u!==d;d=p.dirname(d)){u=d;for(const e of s)if(e.scope!="user"&&e.scope!="managed"&&e.projectPath&&r(e.projectPath)==d)o.push(e)}for(const e of s)if(e.scope=="user")o.push(e);console.log(o.find((e)=>f.existsSync(e.installPath)).installPath)}catch(e){}' 2>/dev/null)"; do
  [ -n "$_c" ] && [ -d "$_c" ] && PLUGIN_SCRIPTS_DIR="$_c/scripts" && break
done
[ -n "${PLUGIN_SCRIPTS_DIR:-}" ] || { echo "ERROR: plugin not found: set CLAUDE_PLUGIN_DIR or CLAUDE_PLUGIN_ROOT, or install it (see ~/.claude/plugins/installed_plugins.json)" >&2; exit 1; }
# <<< plugin-root preamble
bash "$PLUGIN_SCRIPTS_DIR/write-cli-env.sh" || exit 1
```

## Rules (hard)

1. **Authority is always `inferred`.** Never write `specialist` or `canonical`; promotion belongs to the promotion verifier (code) or a human.
2. **Every entry carries a `reverify:` note** saying how a later reader can re-check it (a file path, a test id, a decision id, or a command to re-run).
3. **Every entry carries a confidence band** and a numeric `confidence` inside it:
   | Band | Range | Meaning |
   |---|---|---|
   | candidate | below 0.7 | weak signal, surfaced as a question |
   | working | 0.7 to 0.85 | agent inference, usable |
   Confidence is capped at 0.85 for agent-written entries.
4. **Every entry carries a source citation and an observed date**, and a decay class (volatile 30 days, seasonal 180 days, durable 2 years, evergreen).
5. **Supersede, never delete.** When the user or the source corrects an earlier entry, run `. .ai-sdlc/dispatch/cli-env.sh && node "$PIPELINE_CLI_BIN/cli-context.mjs" supersede <old-id> <new-id> --value "<corrected value>"`. It creates the new entry from the old one and marks the old one superseded in one store write; the old entry is kept.
6. **Scope routes the root.** `scope: protected` entries go to the protected root (the store routes them by the `scope` field) and never into a tracked file or a PR body.
7. **Re-observation** of an existing fact moves confidence 30 percent toward the new value and never changes authority.

## Steps

1. Read the source named in `$ARGUMENTS`.
2. Search for an existing entry on the same fact before writing: `. .ai-sdlc/dispatch/cli-env.sh && node "$PIPELINE_CLI_BIN/cli-context.mjs" query "<fact>"` for a text search, `cli-context list --json --scope all [--trunk <t>] [--type <t>] [--status active]` to list candidates, and `cli-context get <id> --json` to read one.
3. For each new fact, create the entry through the store with the full schema (id, trunk, type, value, confidence, band, `authority: inferred`, scope, source, observed, decay, relations, `reverify:`):
   ```bash
   . .ai-sdlc/dispatch/cli-env.sh || exit 1
   node "$PIPELINE_CLI_BIN/cli-context.mjs" create <<'JSON'
   {"fields": {"id": "<id>", "trunk": "<trunk>", "type": "fact", "value": "<value>", "confidence": 0.7, "band": "working", "authority": "inferred", "scope": "internal", "source": "<citation>", "observed": "<YYYY-MM-DD>", "decay": "durable", "relations": [], "reverify": "<how to re-check>"}, "body": "<optional markdown>"}
   JSON
   ```
   It prints the WriteResult as JSON (`contentHash` is filled from `value`). `applied` is done; `proposed` is queued for someone with authority, so report it as pending; `rejected` or `conflict` exits non-zero with a `reason`: fix the entry and retry, never fall back to writing a file.
   When no type, relation or trunk fits the fact, propose one instead of bending an existing type or marking the kind in the entry id (never write `decision-foo` as an id to signal a type). Add `--propose --definition "<what it means>" --example "<one example>"` to the create command. The reply prints each proposal with its band and outcome: `created` writes the entry; `pending` (a human decides) or `dropped` leaves it unwritten, so report that and why.
4. For each correction, follow rule 5 and report the superseded id.
5. Print a table: id, band, confidence, supersedes, reverify.

## Important

- Running code outranks every written entry; when the source conflicts with the code, record the code's behavior and cite it.
- Never write under a data-room root; capture writes entries only.
