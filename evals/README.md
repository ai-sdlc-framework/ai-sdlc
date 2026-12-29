# Agent evals (RFC-0055)

A case is a directory `cases/<case-id>/`:

- `task.md`: the backlog task as dispatched (frozen copy).
- `case.yaml`: validated against `spec/schemas/eval-case.v1.schema.json`.
- `fixtures/` (optional).

```yaml
id: example-case # equals the directory name
origin: { taskId: AISDLC-937 }
baseSha: 8e134abd6
paths: [ai-sdlc-plugin/agents/developer.md]
tags: [mined] # golden | mined | incident | quarantined
budgetUsd: 4
expect:
  filesWithin: [pipeline-cli/src/hierarchy/]
  maxFiles: 6
  firstPassApproved: true
```

## Commands

`node pipeline-cli/bin/cli-evals.mjs <command>`

| Command | Effect |
|---|---|
| `validate` | Load every case; an invalid one is refused with the field name. |
| `grade --run <id> --record <file>` | Grade a finished run record into `results/<run-id>/<case-id>.json`. |
| `summarize --run <id> [--baseline <id>]` | Write `results/<run-id>/summary.json` with the delta against the baseline. |
| `select --subset-for <paths>` | Print the cases whose `paths` match. |

The run record type is `RunRecord` in `pipeline-cli/src/evals/graders.ts`.

`summarize` tags a case `quarantined` in its `case.yaml` when it failed two consecutive runs with no
change to an agent-shaping path between them. A quarantined case is left out of the totals and the
delta until the tag is removed.
