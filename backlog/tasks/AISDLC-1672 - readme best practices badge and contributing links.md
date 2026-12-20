---
id: AISDLC-1672
title: 'docs: add the OpenSSF Best Practices badge to the README and fix the issue links in CONTRIBUTING and the PR template'
status: To Do
assignee: []
created_date: '2026-12-20'
labels:
  - docs
priority: medium
dependencies: []
references:
  - README.md
  - CONTRIBUTING.md
  - .github/PULL_REQUEST_TEMPLATE.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the repository is registered for the OpenSSF Best Practices badge (project 18409, DEC-0509), and the badge form asks for contribution instructions that work. `CONTRIBUTING.md` line 29 and `.github/PULL_REQUEST_TEMPLATE.md` line 12 send readers to file issues in the `ai-sdlc/ai-sdlc` repository path, which does not exist (HTTP 404); this repository is `ai-sdlc-framework/ai-sdlc`. `CONTRIBUTING.md` line 396 sends questions to GitHub Discussions, which are turned off for this repository (`has_discussions: false`). 2. Deleted: the Discussions pointer. 3. Simplified: point every link at `https://github.com/ai-sdlc-framework/ai-sdlc/issues/new`. 4. Accelerated: none. 5. Automated: none.

Add the badge to the README badge row (after the existing badges on lines 7 to 12):
`[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/18409/badge)](https://www.bestpractices.dev/projects/18409)`

## Context

- Knowledge store: `cli-context query "openssf best practices badge readme contributing links"` returned no entries on 2026-12-20.
- Operator ruling 2026-12-20: finish the badge work autonomously, including the README badge and the CONTRIBUTING link fix.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 `README.md` shows the OpenSSF Best Practices badge linking to `https://www.bestpractices.dev/projects/18409`.
- [ ] #2 `CONTRIBUTING.md` and `.github/PULL_REQUEST_TEMPLATE.md` contain no link to `github.com/ai-sdlc/ai-sdlc`; their issue links point to `https://github.com/ai-sdlc-framework/ai-sdlc/issues/new`.
- [ ] #3 `CONTRIBUTING.md` no longer mentions GitHub Discussions; questions go to a GitHub issue.
- [ ] #4 `pnpm format:check` passes.
<!-- AC:END -->
