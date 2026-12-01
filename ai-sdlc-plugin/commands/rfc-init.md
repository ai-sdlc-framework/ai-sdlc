---
name: rfc-init
description: Scaffold a new adopter RFC from the framework template (RFC-0036 Phase 2 / AISDLC-327).
argument-hint: <slug> [--title <title>] [--author <name>] [--rfc-dir <path>] [--force]
allowed-tools:
  - Read
  - Bash
model: haiku
rung: 3
bounds: "tightly scoped template prompt over structured inputs; fixed output; no free prose; no retries beyond the caller cap"
---

Scaffold a new adopter RFC from the canonical `framework-rfc.md`
template. Writes to `<adopter-repo>/rfcs/<slug>.md` by default; honours
`.ai-sdlc/adopter-authoring.yaml`'s `rfc-scaffold.rfcDir` override per
RFC-0036 OQ-4, and respects an explicit `--rfc-dir` flag override.

<!-- prompt-rules:begin ids=knowledge-context,dependency-limit -->
- **Knowledge context:** give a filed task, decision or RFC draft a `## Context` section citing knowledge entry ids found with `cli-context query`; `cli-file` and `cli-decisions add --file` warn on none, never refuse.
- **Dependency limits go to the operator:** when a rate limit, API quota or other limit of a dependency (GitHub, Actions, npm, the Claude Code harness) blocks or slows work, escalate it with `cli-decisions escalate` or `add --scope dependency-limit:<dependency>`, giving the error, when it hit, the call volume and the options; never ship a throttle, sleep, spacing, cap or degraded mode against it without an operator decision record; a reviewer flags one as critical.
<!-- prompt-rules:end -->

## Per RFC-0036 OQ-5 + OQ-12 (resolved 2026-05-16)

- **One template — `framework-rfc.md`.** Variants (architecture /
  product-decision / retrospective) are a future Decision in the
  Catalog if adopter demand justifies the split. Cognitive load <
  flexibility for v1.
- **Dual surface.** This slash command and the underlying `ai-sdlc rfc
  init` CLI ship together — both shell out to the same
  `pipeline-cli/bin/cli-rfc.mjs init` entry point, so there is one
  source of truth for slug validation, path resolution, and template
  rendering.

## Phase scope (Phase 2 of RFC-0036)

- ✓ `init <slug>` CLI + slash command
- ✓ Single `framework-rfc.md` template
- ✓ Default path `<adopter-repo>/rfcs/<slug>.md` + `adopter-authoring.yaml` override
- ✓ Tutorial walkthrough (`docs/tutorials/11-authoring-adopter-rfc.md`)
- ✗ Decision Catalog cross-linking (Phase 9 / AISDLC-334 — already shipped via `cli-rfc index`)
- ✗ RFC variants (deferred — future Decision in the catalog)

## Usage

```bash
node "$PIPELINE_CLI_BIN/cli-rfc.mjs" init <slug> [--title <title>] [--author <name>] [--rfc-dir <path>] [--force] [--template <path>] [--format <text|json>]
```

`$ARGUMENTS` is the slug + any flags. Slug rules: lowercase
alphanumeric + hyphens, no leading/trailing hyphens, no path
separators, max 80 chars.

```bash
ARGS="${ARGUMENTS:-}"
if [[ -z "$ARGS" ]]; then
  echo "Usage: /ai-sdlc rfc-init <slug> [--title <title>] [--author <name>] [--rfc-dir <path>] [--force]"
  exit 1
fi

# Pass the operator's args straight through. The CLI handles slug
# validation, conflict detection, and template materialisation.
# >>> plugin-root preamble
unset PLUGIN_SCRIPTS_DIR
for _c in "${CLAUDE_PLUGIN_DIR:-}" "${CLAUDE_PLUGIN_ROOT}" "$(pwd)/ai-sdlc-plugin" "$(node -e 'const f=require("fs"),p=require("path"),r=(d)=>{try{return f.realpathSync(d)}catch(e){return d}};try{const g=JSON.parse(f.readFileSync(p.join(require("os").homedir(),".claude/plugins/installed_plugins.json"))).plugins,s=[];for(const k in g)if(k.startsWith("ai-sdlc@"))s.push(...g[k]);const o=[];for(let d=process.cwd(),u;u!==d;d=p.dirname(d)){u=d;for(const e of s)if(e.scope!="user"&&e.scope!="managed"&&e.projectPath&&r(e.projectPath)==d)o.push(e)}for(const e of s)if(e.scope=="user")o.push(e);console.log(o.find((e)=>f.existsSync(e.installPath)).installPath)}catch(e){}' 2>/dev/null)"; do
  [ -n "$_c" ] && [ -d "$_c" ] && PLUGIN_SCRIPTS_DIR="$_c/scripts" && break
done
[ -n "${PLUGIN_SCRIPTS_DIR:-}" ] || { echo "ERROR: plugin not found: set CLAUDE_PLUGIN_DIR or CLAUDE_PLUGIN_ROOT, or install it (see ~/.claude/plugins/installed_plugins.json)" >&2; exit 1; }
# <<< plugin-root preamble
if [ -z "${PIPELINE_CLI_BIN:-}" ]; then
  PIPELINE_CLI_BIN=$(bash "$PLUGIN_SCRIPTS_DIR/resolve-pipeline-cli.sh") || exit 1
fi
node "$PIPELINE_CLI_BIN/cli-rfc.mjs" init $ARGS
```

## Output

- **Success (text mode):** absolute destination path + resolved
  `rfcDir`, `rfcDirSource`, `template`, `slug`, `title`, `createdAt`,
  and a three-step "next steps" reminder.
- **Success (`--format json`):** structured envelope with `ok: true`,
  the resolved fields above, plus `created: true`.
- **Failure:** non-zero exit + a single stderr line explaining the
  blocker (invalid slug, existing destination without `--force`,
  missing template). The CLI does NOT partial-write — the file is
  either fully materialised or untouched.

## Notes

- The template ships with `@ai-sdlc/pipeline-cli` at
  `pipeline-cli/templates/framework-rfc.md`. The CLI resolves it
  relative to its own bundle, so the slash command works in any
  install that includes the pipeline-cli runtime dependency.
- Per-org config: `.ai-sdlc/adopter-authoring.yaml`'s `rfc-scaffold.rfcDir`
  key. Default `rfcs/`; multi-repo adopters override (e.g.
  `../company-rfcs/`).
- The scaffold is **opt-in** and **non-prescriptive** (RFC-0036 §7.3) —
  nothing in the framework forces strategic adopter work through this
  template. The lightweight shape is intentional; the adopter team
  evolves it as their process matures.
- For cross-referencing existing adopter RFCs against the
  RFC-0035 Decision Catalog, see the sibling `cli-rfc index` command
  (Phase 9 / AISDLC-334).
