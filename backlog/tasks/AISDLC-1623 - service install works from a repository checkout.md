---
id: AISDLC-1623
title: 'fix(hierarchy): cli-hierarchy service install works from a repository checkout and registers the current project'
status: In Progress
assignee: []
created_date: '2026-12-14'
labels:
  - hierarchy
  - control-service
  - desktop-app
  - fix
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/control-service-job.ts
  - pipeline-cli/src/hierarchy/control-registry.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - control-service/package.json
  - desktop-app/README.md
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the desktop app needs the local control service, and its "service not running" message tells the user to run `cli-hierarchy service install`. From a checkout of this repository that command always fails: `resolveControlServiceMain` (`control-service-job.ts:43`) resolves `@ai-sdlc/control-service` with `createRequire` from pipeline-cli. pipeline-cli has no dependency on that package, and the package is `private: true` and not on npm, so the result is `MODULE_NOT_FOUND`, confirmed 2026-12-14 with `require.resolve` from `pipeline-cli/`. Even after a successful install, the app lists nothing until a project is in the registry, and today only `cli-hierarchy up` registers one. The operator wants to hand the desktop app to another person (2026-12-14). 2. Deleted: no dependency from pipeline-cli on control-service (control-service already imports pipeline-cli's registry module, so that would be a cycle); no npm publishing here (that is AISDLC-1574); no Linux or Windows job (non-darwin keeps printing the schedule line). 3. Simplified: when package resolution fails, look for the monorepo sibling: walk up from pipeline-cli's own directory to the first directory containing `control-service/package.json` whose `name` is `@ai-sdlc/control-service`, and use its `dist/main.js`. Registration reuses `registerProject`. 4. Accelerated: none. 5. Automated: none.

**Change:**
- `resolveControlServiceMain`: package resolution first (the npm path, once the package is published), then the checkout sibling. When the sibling exists but `dist/main.js` does not, the install error says to build it (`pnpm --filter @ai-sdlc/control-service build`) and writes nothing.
- `service install`, when run inside a git work tree whose root has a `.ai-sdlc/` directory, also registers that root with `registerProject` and logs `registered <root>` or `<root> already registered`. Outside such a tree it registers nothing and says how to add a project later (the desktop app's add-project entry, AISDLC-1616).
- `desktop-app/README.md`: replace the "for a user without a repository checkout" caveat with the working steps from a checkout (clone, `pnpm install && pnpm build`, `cli-hierarchy service install` from inside the project, start the app).

## Acceptance Criteria

- [ ] #1 Tests: package resolvable -> its `main.js`; not resolvable but sibling present -> the sibling's `dist/main.js`; sibling with a different package name -> not used; neither -> the existing "not installed" error, with nothing written.
- [ ] #2 Test: sibling present but unbuilt -> the error names the build command, and no plist or registry file is written.
- [ ] #3 Tests: install inside an ai-sdlc project registers its root once (a second install reports "already registered"); install outside one registers nothing.
- [ ] #4 On this machine, from the checkout: `node pipeline-cli/bin/cli-hierarchy.mjs service install` loads the launchd job, and `service status` reports `job: installed` and `service: answering`. The PR body pastes both outputs. Stop the manually started service first; the PR body notes that it was replaced.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "control service install checkout desktop app"` returned no entries on 2026-12-14.
- **Evidence 2026-12-14 (main c3ffcb984):** `node -e 'require.resolve("@ai-sdlc/control-service")'` in `pipeline-cli/` gives MODULE_NOT_FOUND. `service status` reports `job: not installed`, `service: answering` (the service on this machine was started by hand with `--project`). Registry: `registerProject` in `control-registry.ts:63`, called only from `registerWithService` (`control-service-job.ts:176`, from `up.ts:727`). This is planner ask 14 ("service-install dogfood gap").
- **Related:** AISDLC-1574 (npm publish, operator pre-condition), AISDLC-1616 (add-project button), and the desktop install and update RFC being drafted.
