# Independence policy — `requiredTier` (RFC-0046 Phase 4)

RFC-0046 gives each reviewer an `independenceTier` (`none | attested | isolated`), a
claim about how independently the review was produced. The review verdict record
(RFC-0061) stores it per reviewer, and the record's tier is the **weakest** of them.
By default the tier never blocks anything. This runbook covers the policy file that
makes a repository **require** a minimum tier.

## The three tiers (recap)

| Tier | Meaning | Forgeable by a same-machine coordinator? |
|---|---|---|
| `none` | No independence claim (self-authored / absent). | n/a |
| `attested` | Lower-tier heuristic signal (AISDLC-568's `agentType`/marker check). | Yes — informational only, never load-bearing. |
| `isolated` | Load-bearing claim: the review ran inside an RFC-0043 sandboxed boundary, issued by a clean-room signer distinct from the coordinator. | No, by construction. |

## Configuring the policy

Create `.ai-sdlc/independence-policy.yaml` at your repo root and merge it to your base
branch:

```yaml
# .ai-sdlc/independence-policy.yaml
requiredTier: attested   # none | attested | isolated
```

- **No file, or no key: `requiredTier: none`.** Nothing changes.
- The file is read **as committed on the PR's base**. A change to it, or its deletion,
  takes effect for later pull requests only, so a change cannot lower the tier that
  judges it.
- The file holds only `requiredTier`, comments and blank lines. An unknown key or value,
  or a file that cannot be read, fails the check with `policy-invalid`.

## Enforcement: `cli-attestation verdict-check`

The verdict check reads the policy at `--base` and compares it with the lowest reviewer
tier in the record, including a record carried forward from an earlier head. A record
below the requirement returns `tier-short` and a non-zero exit.

`--required-tier <tier>` adds a floor of its own. The stricter of the policy and the flag
applies, so neither can loosen the other.

The local readers of a verdict record apply the base policy too, so a record below the
required tier is not treated as a review: resume and dispatch, `cli-pr land-prep`, the
pull request alarms, the fork merge and the reconciler.

### Branch-protection repos

The `verdict-check` job of `ai-sdlc-gate.yml` (this repository's, and the one
`ai-sdlc init` scaffolds) feeds `ai-sdlc/pr-ready`. It needs no extra flag. The
scaffolded gate runs a pinned npm version of the CLI, so it enforces the file only once
that pin is a version with this behaviour. PRs that skip the job (for example docs-only
ones) are not held to the policy.

The consumer reusable workflow also takes `required-independence-tier`, a floor on the
base policy (see [`adopter-attestation-verify-ci.md`](adopter-attestation-verify-ci.md)).
The stricter-of rule applies to the verdict check, but the workflow first requires the base
policy's `requiredTier` to be at or above that input and fails the job otherwise. A
repository with no policy file fails for any input above `none`.

### Procedural-gate repos (ship step)

A repository without branch protection runs the same command before it ships, and stops
on a non-zero exit:

```bash
node pipeline-cli/bin/cli-attestation.mjs verdict-check \
  --head "$(git rev-parse HEAD)" \
  --base "$(git rev-parse origin/main)" \
  --repository <owner/name> \
  --pull-request <number>
```

Without that call the policy file has no effect in such a repository.

## Requiring `isolated`

RFC-0061 OQ-6 decided that `isolated` is set only on records the CI clean-room path issues.
A repository that sets `requiredTier: isolated` therefore fails every locally reviewed pull
request with `tier-short`.

## How a reviewer earns a tier

A reviewer is `attested` only when its transcript leaf is classed `independent` by
`cli-attestation emit-leaf`; otherwise the record says `none`.

## How a leaf is bound to its reviewer

`emit-leaf` classes a leaf `independent` only when the harness wrote a `SubagentStart`
marker for that reviewer's run. The marker is selected by identity:

| Input | Effect |
| --- | --- |
| `--reviewer` | The marker's role must be this reviewer. A plugin prefix (`ai-sdlc:code-reviewer`) is ignored. |
| `--agent-id`, or the `<transcript>.agent-id` file that `persist-reviewer-artifacts.sh` writes | Only the marker and harness transcript of that agent run are used. |
| Neither id source | The unconsumed markers of the reviewer's role inside the 30-minute window are tried, most recent first. |

A marker is credited as `independent` in one of two ways:

1. **Nonce-verified (any search location).** The marker's own harness transcript
   contains this leaf's diff-binding nonce, the literal the coordinator embeds in the
   reviewer prompt before the reviewer runs. That proves the run reviewed this diff. The
   leaf gets that transcript's hash as `harnessTranscriptHash`, and that marker is
   consumed. The nonce shows the run was given this nonce in its prompt; it does not
   show the run did the review well.
2. **Local marker (opt-in only).** With `--allow-role-matched-independent`, a marker of
   the reviewer's role under `--repo-root` itself earns `independent` without a nonce,
   with `harnessTranscriptHash: null`, and `emit-leaf` prints a notice. Without the flag
   and without a verified nonce the leaf is `self-authored`. The pipeline's own callers
   (`next-step` review finalize and staged round) pass the nonce and do not need the flag.

Marker claims are atomic: two `emit-leaf` runs for the same leaf cannot both be credited
`independent`; the loser gets `self-authored`.

A marker under the main checkout or `--project-dir` is never credited without the nonce.
Those directories are shared by every task run from the same checkout, and role and
timing cannot tell this task's reviewer from another task's. If a leaf comes out
`self-authored` in the worktree layout, check that the reviewer prompt carried the nonce
marker and that the same nonce was passed to `emit-leaf --nonce`.

Markers are searched under `--repo-root`, under the main checkout when `--repo-root` is
a worktree, and under `--project-dir` when given. The harness writes them under the
directory the Claude Code session was started in, which in the worktree layout is the
main checkout. A session started somewhere else (for example a parent folder of the
repository) needs `--project-dir <that folder>`.

The reviewers of one task can run in parallel and their leaves can be emitted back to
back. Each leaf's `harnessTranscriptHash` is the hash of its own reviewer's harness
transcript; the session directory is found by the agent id, not by which session was
written to last. Several tasks can run from one checkout at the same time: a leaf binds
only to a run whose transcript carries its own task's nonce, and with no nonce it is
`self-authored` unless the opt-in flag is given.

## Quick reference

| Question | Answer |
| --- | --- |
| Config file | `.ai-sdlc/independence-policy.yaml`, read at the PR's base |
| Key | `requiredTier: none \| attested \| isolated` |
| Default (no file, or key omitted) | `none`, never blocks |
| Compared against | the lowest reviewer tier in the verdict record |
| Order | `none` < `attested` < `isolated`; the record's tier must be `>=` the required tier |
| Enforced by | `cli-attestation verdict-check` |

## Main-session dispatches

- A verdict the coordinator writes or relays itself counts as `none`: a coordinator
  cannot certify its own independence.
- The best a main-session run can reach is `attested`: the reviewers of the configured set
  (see [reviewer-set-flag.md](./reviewer-set-flag.md)) run as real subagents, each leaf is
  bound to its own reviewer run through the marker and nonce, and the weakest one decides.
  `attested` is a heuristic-grade signal and is not tamper-proof against a determined
  same-machine coordinator.
- `isolated` is not reachable from a main session (see below).

If a reviewer comes out `none` when you expected `attested`, check the notes under "How a
leaf is bound to its reviewer", including `--project-dir` for sessions started outside the
repo root.

## See also

- [`review-policy.md`](review-policy.md): what counts as a review.
- [RFC-0046](../../spec/rfcs/RFC-0046-attested-reviewer-independence.md): OQ-5, the opt-in policy.
- [RFC-0047](../../spec/rfcs/RFC-0047-re-derivable-isolated-anchor.md): the `isolated` anchor.
- [RFC-0061](../../spec/rfcs/RFC-0061-review-verdict-gate-outside-the-branch.md): the verdict record and check.
- `pipeline-cli/src/attestation/independence-policy.ts`: the policy reader and comparison.
