# Governance report

One command writes a summary of quality and cost for a period (RFC-0033). It only
reads its sources and calls no model.

```bash
ai-sdlc governance-report --period weekly
ai-sdlc governance-report --period 2026-Q1 --sections quality,cost
ai-sdlc governance-report compare <a.json> <b.json>
```

## Periods

`weekly` (ISO week), `sprint` (14 days), `quarterly`, `annual` or `YYYY-QN`.
Without `--end` the last complete period is used. `--end YYYY-MM-DD` picks the
period holding that day; for a sprint it is the last day.

## Output

JSON and markdown go to `$ARTIFACTS_DIR/_governance/`. Quarterly and annual runs
also write a copy to `.ai-sdlc/governance-reports/`: commit it through a pull
request. The copy on `main` is the reference. `compare` recomputes the content
hash of both files and exits 1 when they differ or either was edited.

The schema is `spec/schemas/governance-report.v1.schema.json`. The project name
defaults to the repository folder name (`--project` sets it).

## Sources

| Source             | Read from                                      |
| ------------------ | ---------------------------------------------- |
| `dor-calibration`  | `$ARTIFACTS_DIR/_dor/calibration.jsonl`        |
| `review-ledger`    | `.ai-sdlc/reviews/*.jsonl`                     |
| `review-overrides` | `$ARTIFACTS_DIR/_reviews/overrides.jsonl`      |
| `usage-ledger`     | the usage directory, `ledger-*.jsonl`          |
| `usage-snapshots`  | the usage directory, snapshots and limit events |

Each row shows `present`, `empty` or `missing`, the record count and the newest
record before the period end. A figure that cannot be computed reads `no data`.

## Figures with no recorded source yet

- No command writes review overrides, so `reviewerOverrideRate` reads `no data`
  unless the file exists. Each line is `{"ts": "<ISO time>", "taskId": "<id>"}`.
- `postShipDefectsAttributed`, `meanERCostEffortAtAdmission` and
  `tierRecommendation` always read `no data`.
- `subscriptionUtilization` and `spilloverSpend` need a recorded used-percent
  point (`cli-usage snapshot`). Both cover the whole subscription, in usage units
  over the longest configured window.
