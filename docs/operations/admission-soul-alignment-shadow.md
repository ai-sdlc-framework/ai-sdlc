# Soul Alignment shadow at admission

RFC-0062 Phase 1 item 2. Admission runs the three-layer Soul Alignment engine for logging only.
The label tables still decide the score and the verdict.

## Turn it on

Start the [dependency-parse sidecar](../../sidecar-depparse/README.md), then admit with state enrichment:

```bash
export AI_SDLC_DEPPARSE_URL=http://127.0.0.1:8088
pnpm --filter @ai-sdlc/dogfood admit --tracker backlog --task-id <id> --enrich-from-state
```

| Variable | Default | Purpose |
|---|---|---|
| `AI_SDLC_DEPPARSE_URL` | unset | `http:` or `https:` address of the sidecar |

## What is written

One `did_scoring_events` row in `.ai-sdlc/state.db` for each of SA-1 and SA-2, phase `2a`, weights
(0, 0), written before the command returns. `rank` in `phase_weights_json` is null, because the
dispatch board records no claim rank.

Layer 3 (LLM) is not wired at admission, so the `sa.layer3` capability reports degraded.

## When nothing is written

Admission prints one `Soul Alignment shadow skipped: <reason>` line on stderr when the variable is
unset or not an HTTP address, or when there is no DesignIntentDocument, DesignSystemBinding or state
store. Without `--enrich-from-state`, and in `--report-batch`, the shadow does not run.

A failing sidecar never changes the score or the exit code. A slow one delays the command: each
request times out after 5 seconds and is retried once.

Soul drift detection skips these `2a` rows; see
[substrate-contract.md](substrate-contract.md#where-it-runs).
