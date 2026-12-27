# Where to Put Your Project's Conventions

The developer and reviewer agents that AI-SDLC dispatches should follow the
conventions of your project. AI-SDLC adds no context file of its own for this.
You write the conventions in the files Claude Code already reads, and the
dispatched Claude agents get them: a subagent loads the same
[instruction files and project rules](https://code.claude.com/docs/en/sub-agents#what-loads-at-startup)
as the session that started it. [Codex reviewers](#codex-reviewers) are
different.

| What you want to say | Where it goes |
|---|---|
| Conventions every agent follows | `CLAUDE.md` (or `AGENTS.md`, see below) |
| Guidance for reviewers only | `.ai-sdlc/review-policy.md` |
| Rules for certain files | `.claude/rules/*.md` with `paths:` |
| A long specification | A file of its own, imported or named from `CLAUDE.md` |

## Shared conventions: `CLAUDE.md`

Put coding standards, architecture rules and workflow rules in `CLAUDE.md` at the
root of the repository, and commit it.

Claude Code also reads [`AGENTS.md`](https://code.claude.com/docs/en/memory#agents-md).
By default it reads `AGENTS.md` when there is no `CLAUDE.md`,
`.claude/CLAUDE.md` or `CLAUDE.local.md` in the working directory or above it.
When one of those exists, `AGENTS.md` is read only if `CLAUDE.md` imports it
(or if a user changes the
[setting for which files load](https://code.claude.com/docs/en/memory#choose-which-instruction-files-load)).
Reading `AGENTS.md` directly needs a recent Claude Code version; the linked page
gives it.

**If your project had only `AGENTS.md`, add an import line.** `ai-sdlc init`
creates `CLAUDE.md`, and from then on Claude Code no longer reads `AGENTS.md` on
its own. Add this line to the new `CLAUDE.md`
([share one file with other tools](https://code.claude.com/docs/en/memory#share-one-file-with-other-coding-tools)):

```text
@AGENTS.md
```

This line serves the Claude agents only. A [Codex reviewer](#codex-reviewers)
receives the line itself, not the text of `AGENTS.md`. If you have no
instructions that are only for Claude, make `CLAUDE.md` a symlink to `AGENTS.md`
instead (the same documentation section describes it). Both then receive the
text.

## Reviewer guidance and file rules

**Reviewer guidance** goes in `.ai-sdlc/review-policy.md`. AI-SDLC adds its text
to the review prompts, and the developer agent does not receive it. See
[review policy](../operations/review-policy.md).

**Rules for certain files** go in `.claude/rules/`, with a `paths:` list in the
frontmatter. Claude Code loads such a
[path-specific rule](https://code.claude.com/docs/en/memory#path-specific-rules)
only when an agent works with a matching file:

```markdown
---
paths:
  - 'src/api/**/*.ts'
---

# API rules

- Every endpoint validates its input.
```

## Longer specifications

Do not paste a long specification into `CLAUDE.md`. Choose by who needs it:

- **Every agent needs it:** import it with `@path`, for example
  `@docs/data-model.md`. An
  [import](https://code.claude.com/docs/en/memory#import-additional-files) is
  loaded together with the file that imports it, so it helps you organize the
  text but **does not reduce the context** it takes.
- **An agent needs it only for some work:** name the path in backticks and say
  when to read it, for example: "Before you change billing code, read
  `docs/billing-spec.md`." Claude Code does not import a path in backticks, so
  the file costs nothing until an agent opens it.

## Size

`CLAUDE.md` is loaded into every session, so keep it short. Claude Code's current
guidance is to
[target under 200 lines per file](https://code.claude.com/docs/en/memory#write-effective-instructions).
It also
[warns in `/status`](https://code.claude.com/docs/en/memory#my-claude-md-is-too-large)
when a file is too large, but nobody sees that warning in an unattended run.

A test of your own fails in CI instead. This one uses the test runner built into
Node.js. Save it as `check-claude-md-size.test.mjs` at the root of the repository,
pick your own budget, and run it in CI with
`node --test check-claude-md-size.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const BUDGET = 9000; // characters

test('CLAUDE.md stays within its size budget', () => {
  const { length } = readFileSync(new URL('./CLAUDE.md', import.meta.url), 'utf8');
  assert.ok(length <= BUDGET, `CLAUDE.md is ${length} characters (budget ${BUDGET})`);
});
```

The test counts only that file. Add the files you import if you want them in the
budget.

## Codex reviewers

Most pull requests are reviewed by Claude agents only. A Codex reviewer
(`code-reviewer-codex` or `test-reviewer-codex`) runs in `/ai-sdlc:execute` when
both of these are true:

1. **The change gets the three-reviewer set** (code, test and security). That is
   the case when it touches a
   [trust-chain path](../operations/reviewer-set-flag.md), such as `CLAUDE.md`,
   `.ai-sdlc/` or `.github/`, or when your project sets `reviewerSet: three`.
   Otherwise the Claude `correctness-reviewer` reviews code and tests.
2. **The reviewer harness is `codex`.** The `AI_SDLC_REVIEWER_HARNESS`
   environment variable decides when it is set. If not, the `harness:` key in
   `.ai-sdlc/model-routing.yaml` decides, and without that key the harness is
   `codex`.

A Codex reviewer does not load your files the way a Claude agent does. AI-SDLC
writes them into the prompt it sends to Codex
([what a Codex reviewer receives](../operations/cross-harness-review.md#what-a-codex-reviewer-receives-aisdlc-1786)):

- The `CLAUDE.md` at the root of the repository, or the root `AGENTS.md` when
  there is no `CLAUDE.md`.
- `.ai-sdlc/review-policy.md`, when it exists.

Both are read from the base branch of the review, so a change to them applies
once it is merged. AI-SDLC turns off Codex's own loading of `AGENTS.md` for
these reviews.

Nothing else is sent. **Imports are not expanded:** an `@path` line arrives as
that line, not as the file it names. Nested `CLAUDE.md` files and
`.claude/rules/` are not sent either. So write a rule that a Codex reviewer must
enforce as text in the root `CLAUDE.md` or in `.ai-sdlc/review-policy.md`. If a
file cannot be read, the review summary says `Conventions not read: ...`.

To run code and test review on Claude agents in every case, set
`AI_SDLC_REVIEWER_HARNESS=claude`, or `harness: claude` in
`.ai-sdlc/model-routing.yaml`. The security reviewer is always a Claude agent.
