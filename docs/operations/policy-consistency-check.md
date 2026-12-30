# Bounded policy consistency check

RFC-0062 OQ-6 (DEC-0390). `ai-sdlc validate` catches contradicting and shadowed autonomy rules after schema validation (logic in `orchestrator/src/policy-consistency.ts`). It adds no dependency: no SAT or SMT solver. `ai-sdlc health` reports the same findings. Pipeline runs do not run this check, so a finding does not stop a run: run `ai-sdlc validate` to catch it.

## Checks

Each `AutonomyPolicy` level is checked pairwise: every glob in `permissions.read` and `permissions.write` against every glob in `guardrails.blockedPaths`. `*` stays inside one path segment and `**` crosses segments.

| Finding | Meaning | Example (allow / block) |
|---|---|---|
| contradiction | Both globs match the same paths | `src/**` / `src/**` |
| shadowed | Every allowed path is also blocked, so the allow has no effect | `src/a.ts` / `src/**` |

A broad allow with a narrower block (`**` allowed, `.ai-sdlc/**` blocked) is a normal exception and passes.

## Compliance artefact

A finding makes `ai-sdlc validate` exit 1 and writes `compliance/policy-consistency/<config file name>.json` beside the config directory. Each finding holds its kind, the two rule ids (allow, then block) and a witness path. A valid config writes nothing; the command does not delete an artefact from an earlier run.
