# @ai-sdlc/orchestrator

<!-- CHANGELOG is maintained by release-please. Do NOT manually add an
     Unreleased section — release-please accumulates all changes from
     conventional-commit messages and prepends a dated section when the
     rolling release PR lands. See docs/operations/release-flow.md. -->

## [0.61.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.60.0...orchestrator-v0.61.0) (2027-01-02)


### Features

* **ci:** substrate gate checks schema, preserved locks and field classes (AISDLC-1943) ([#4562](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4562)) ([3a46799](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3a467998afad768f5af4f1b9d3faf69d3803789f))
* **dogfood:** soul drift is evaluated and filed as a decision (AISDLC-1944) ([#4556](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4556)) ([445be88](https://github.com/ai-sdlc-framework/ai-sdlc/commit/445be88d6f5688c37c459013aacc0fbbb4e09bf2))
* expected task cost is estimated from the usage ledger (AISDLC-1949) ([#4649](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4649)) ([0aafb9e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0aafb9e40fada5dbce7d66a9e80d7c1357222002))
* **orchestrator:** list dated decision records in the governance report (AISDLC-1862) ([#4652](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4652)) ([c130d4b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c130d4b845bb9247e652c5689c5676f771d27fe3))


### Bug Fixes

* **orchestrator:** soul drift ignores scoring rows that have no LLM score (AISDLC-1984) ([#4627](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4627)) ([aeec86c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/aeec86c2ffa91c1fd8924a23b85577a48421f2b6))
* **pipeline-cli:** report old plugin processes per project, wake no idle planner (AISDLC-1891) ([#4602](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4602)) ([e720525](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e7205253c252324e4f1e53aeb40ba3e332c48669))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.61.0
    * @ai-sdlc/reference bumped to 0.61.0

## [0.60.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.59.0...orchestrator-v0.60.0) (2026-12-30)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.60.0
    * @ai-sdlc/reference bumped to 0.60.0

## [0.59.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.58.0...orchestrator-v0.59.0) (2026-12-30)


### Features

* a linked decision record raises the Human Curve score (AISDLC-1867) ([#4432](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4432)) ([b9522db](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b9522dbe68c5642b19adc4b012f63a735b138319))
* add a checked Codex model table to model-routing.yaml (AISDLC-1917) ([#4452](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4452)) ([5329e01](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5329e01645db5cbd4b433535be730e9762f6de18))
* admission runs the Soul Alignment engine in shadow (AISDLC-1945) ([#4467](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4467)) ([57045ce](https://github.com/ai-sdlc-framework/ai-sdlc/commit/57045ce15fe2cd4b66a927241cda76f7dbefb5cd))
* **control-service:** the control service installs and runs on Windows (AISDLC-1849) ([#4368](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4368)) ([f1fc4c4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f1fc4c44cb2783716a0a3bf20ee2f6e379ebff06))
* declare the structured design vertex on a Design Intent Document (AISDLC-1857) ([#4383](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4383)) ([114a7d8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/114a7d8533c6c343da7b0bda228656b05c2b6d62))
* **dogfood:** triage says which scores rest on defaults (AISDLC-1866) ([#4407](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4407)) ([ee2a541](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ee2a541c33e012a50c7a62bd374b1c6938303fc3))
* one command writes a governance report with quality and cost figures (AISDLC-1860) ([#4417](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4417)) ([f35c05e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f35c05eade6d6153e9402b2d2dd72bcf86b3b423))
* **pipeline-cli:** a preflight, doctor checks and one install procedure for Codex (AISDLC-1918) ([#4493](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4493)) ([16f28e5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/16f28e5abbb04476b1e7ad4b92289149bca3da2b))
* **pipeline-cli:** the compliance posture drives the untrusted-PR gate (AISDLC-1929) ([#4463](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4463)) ([21a5657](https://github.com/ai-sdlc-framework/ai-sdlc/commit/21a56572d1716cd2acf72a2b3fadf1a73f4bd0cd))
* the signal pipeline can be run end to end from the command line (AISDLC-1858) ([#4386](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4386)) ([f9372c4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f9372c4d74b20e963418b93cd25cdd2aa6b383fc))


### Bug Fixes

* **orchestrator:** validate reports contradicting and shadowed autonomy rules (AISDLC-1946) ([#4471](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4471)) ([cf70543](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cf70543c0d24ff2e6fdcade7b70388908083d271))
* the files backend keeps its retrieval index current (AISDLC-1925) ([#4451](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4451)) ([ef58893](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ef58893db87568f4d1a8a46163f498bab8038dcd))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.59.0
    * @ai-sdlc/reference bumped to 0.59.0

## [0.58.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.57.0...orchestrator-v0.58.0) (2026-12-28)


### Features

* fix(pipeline-cli): a held draft stays a draft and a fix task leaves one task file (AISDLC-1821) ([#4283](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4283)) ([025134e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/025134e4ae1a11be313ff1174d46f1b3858d1602))
* one validator covers every settings file the app shows (AISDLC-1822) ([#4284](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4284)) ([eb05646](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eb056463192cdb4008a2adf9de46844a267f5070))
* **orchestrator:** setup sets the session loadouts (AISDLC-1783) ([#4310](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4310)) ([54cbd55](https://github.com/ai-sdlc-framework/ai-sdlc/commit/54cbd552ddcc1c90ec40b6431676149ae8fb89a7))


### Bug Fixes

* **orchestrator:** priority labels score by one shared rule that ignores case (AISDLC-1775) ([#4232](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4232)) ([0a7f667](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0a7f667898233dab6be1c7912763ff04410c68b1))
* **pipeline-cli:** git ignores the decision log lock file (AISDLC-1771) ([#4236](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4236)) ([cba1cc7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cba1cc7ab1e8b7f13db45aaf37adb74083e77a58))
* **plugin:** run the shipped cli-context and report a dead hook (AISDLC-1766) ([#4117](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4117)) ([54b1fa4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/54b1fa48664f1904426c0417a84de5787ac9e9a0))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.58.0
    * @ai-sdlc/reference bumped to 0.58.0

## [0.57.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.56.1...orchestrator-v0.57.0) (2026-12-26)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.57.0
    * @ai-sdlc/reference bumped to 0.57.0

## [0.56.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.56.0...orchestrator-v0.56.1) (2026-12-24)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.56.1
    * @ai-sdlc/reference bumped to 0.56.1

## [0.56.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.55.0...orchestrator-v0.56.0) (2026-12-23)


### Features

* **pipeline-cli:** per-repository webhook secret with a rotate command (AISDLC-1705) ([#3934](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3934)) ([85561f3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/85561f3bfbad17c049f4dca51e8b227ff4b51646))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.56.0
    * @ai-sdlc/reference bumped to 0.56.0

## [0.55.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.54.0...orchestrator-v0.55.0) (2026-12-23)


### Features

* one shared log file per component with age and size limits (AISDLC-1691) ([#3898](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3898)) ([40b27cd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/40b27cde3139b2a24eff608bedd4c2cf9cc53073))
* one trace id per task run in logs, timings and board events (AISDLC-1694) ([#3907](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3907)) ([9f7f86e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9f7f86e730ccf88d997199d66adfd16f4350a21b))


### Bug Fixes

* export OpenTelemetry gauges correctly and document SDK use (AISDLC-1692) ([#3892](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3892)) ([8e766c9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e766c9ae5e717030ff64282627154903289b199))
* **pipeline-cli:** write judgment state where the liveness alarm reads (AISDLC-1684) ([#3871](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3871)) ([e0c5a51](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e0c5a5163e4f41a11847bea31ed467691d54a50a))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.55.0
    * @ai-sdlc/reference bumped to 0.55.0

## [0.54.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.53.0...orchestrator-v0.54.0) (2026-12-22)


### Features

* **pipeline-cli:** report disk growth and bound kept worktree output (AISDLC-1646) ([#3720](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3720)) ([2db3b1e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2db3b1e2a0227d0fcd148eba7af359c58a13ca27))


### Bug Fixes

* **orchestrator:** doctor reads husky hooks instead of running them (AISDLC-1671) ([#3799](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3799)) ([58ed606](https://github.com/ai-sdlc-framework/ai-sdlc/commit/58ed6065f6f14980586eed0cfd0dea0f2a53369d))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.54.0
    * @ai-sdlc/reference bumped to 0.54.0

## [0.53.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.52.0...orchestrator-v0.53.0) (2026-12-17)


### Bug Fixes

* bootstrap smoke never loads a launchd job; doctor removes leaked jobs (AISDLC-1578) ([#3517](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3517)) ([ab30ef0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ab30ef046000c1a1b38da6778cfd0772f40f91d6))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.53.0
    * @ai-sdlc/reference bumped to 0.53.0

## [0.52.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.51.0...orchestrator-v0.52.0) (2026-12-10)


### Features

* watchdog launchd job per repository, installed by up, checked by doctor (AISDLC-1524) ([#3355](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3355)) ([4cbb8ab](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4cbb8abc8aeaed5f5786ad93ef9d211dd32fb8ac))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.52.0
    * @ai-sdlc/reference bumped to 0.52.0

## [0.51.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.50.0...orchestrator-v0.51.0) (2026-12-09)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.51.0
    * @ai-sdlc/reference bumped to 0.51.0

## [0.50.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.49.0...orchestrator-v0.50.0) (2026-12-01)


### Features

* **pipeline-cli:** merge git-ignored context.local.yaml over context.yaml (AISDLC-1497) ([#3274](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3274)) ([92e8810](https://github.com/ai-sdlc-framework/ai-sdlc/commit/92e8810366f4de8eb20b1a2fe0b4cebcd2648ffd))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.50.0
    * @ai-sdlc/reference bumped to 0.50.0

## [0.49.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.48.0...orchestrator-v0.49.0) (2026-12-01)


### Features

* **orchestrator:** check journey additionalCriteria against a WCAG table (AISDLC-1402) ([#3232](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3232)) ([a5f3a08](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a5f3a08f583391488cd39cd5a57992f9ba5beb82))
* **pipeline-cli:** record command, gate and wait timings (AISDLC-1414) ([#3141](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3141)) ([70e7420](https://github.com/ai-sdlc-framework/ai-sdlc/commit/70e74202be3c0446d7f29fdc188f487281ac6e26))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.49.0
    * @ai-sdlc/reference bumped to 0.49.0

## [0.48.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.47.0...orchestrator-v0.48.0) (2026-11-30)


### Features

* **orchestrator:** apply RFC-0018 v0.4 Ck boost and Er5 elevation rules (AISDLC-1401) ([#3182](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3182)) ([078c891](https://github.com/ai-sdlc-framework/ai-sdlc/commit/078c8913d45d5e81434db4520e5f4a9442d67e66))
* **orchestrator:** journey accessibility audits fall due per cadence (AISDLC-1403) ([#3183](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3183)) ([20d99d4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/20d99d447038b731a0e39fba8c1972e47a76ab9f))
* **spec:** validate the RFC-0018 v0.4 journey accessibility and metric shape (AISDLC-1400) ([#3179](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3179)) ([3a73b09](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3a73b09f465a59938ca887a05923f04a2cb90511))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.48.0
    * @ai-sdlc/reference bumped to 0.48.0

## [0.47.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.46.0...orchestrator-v0.47.0) (2026-11-28)


### Features

* **orchestrator:** doctor warns when autoMemoryDirectory is not set (AISDLC-1395) ([#3171](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3171)) ([584b2f8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/584b2f8cba8b325706199f48cdb791341dd18e3d))
* **pipeline-cli:** check decision facts with an evidence ledger (AISDLC-1451) ([#3155](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3155)) ([b585650](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b585650a55c1d2f24a61ee6511de7de122ce8e02))
* **pipeline-cli:** check knowledge backend local paths in scope gate and doctor (AISDLC-1433) ([#3132](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3132)) ([7adc4a0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7adc4a07e92a53bd3711c174adbc158021498a44))
* **pipeline-cli:** read the jev key from .env, run liveness on the tick (AISDLC-1442) ([#3147](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3147)) ([05c6e38](https://github.com/ai-sdlc-framework/ai-sdlc/commit/05c6e3813fbe163440f2bb8378ef82924545c6dd))


### Bug Fixes

* **ci:** arm auto-merge only for PRs from merge authors (AISDLC-1411) ([#3105](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3105)) ([345f338](https://github.com/ai-sdlc-framework/ai-sdlc/commit/345f338f0e4bd3aba60f3e1a4a56d1c1fee738b7))
* **ci:** read spec.governance.mergeAuthors in auto-enable (AISDLC-1461) ([#3140](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3140)) ([7c5f117](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7c5f117a435f10e09986c179beb97a33d642936e))
* **orchestrator:** allow-list runner child env and cap output (AISDLC-1396) ([#3174](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3174)) ([f523302](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f523302159847ef7fdee6608e79147c5170f553b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.47.0
    * @ai-sdlc/reference bumped to 0.47.0

## [0.46.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.45.0...orchestrator-v0.46.0) (2026-11-27)


### Features

* **orchestrator:** ask once whether agents may merge (AISDLC-1384) ([#3096](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3096)) ([ef248e0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ef248e00b2b50a59e056afdc2b8b1a58398f2503))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.46.0
    * @ai-sdlc/reference bumped to 0.46.0

## [0.45.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.44.0...orchestrator-v0.45.0) (2026-11-26)


### Features

* **pipeline-cli:** init scaffolds the knowledge store configuration (AISDLC-1408) ([#3009](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3009)) ([8195911](https://github.com/ai-sdlc-framework/ai-sdlc/commit/81959114d39a1548e1b6ff07899f4e8d16bc5438))
* **pipeline-cli:** run the protected knowledge checks on adopter pushes (AISDLC-1409) ([#3010](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3010)) ([949b65e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/949b65e66163000a80ede36982563846a592b798))


### Bug Fixes

* **orchestrator:** repair the runtime gitignore on every setup and init (AISDLC-1407) ([#3004](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3004)) ([b287e2b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b287e2b0a82b3e6d09b3a820b4d1c4b09c860f74))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.45.0
    * @ai-sdlc/reference bumped to 0.45.0

## [0.44.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.43.0...orchestrator-v0.44.0) (2026-11-22)


### Features

* **hooks:** leaseOnOwnBranch allows a fix task to lease push the PR head branch (AISDLC-1363) ([#2896](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2896)) ([f3bd120](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f3bd120d1e4c8e7bda072640a26a8467d067626a))
* **orchestrator:** doctor fails loudly on a missing prerequisite (AISDLC-1356) ([#2892](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2892)) ([e5b835a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e5b835a5e97aa480600d36e77401919ef806955e))
* **orchestrator:** scaffold the verdict gate and retire the old verifier (AISDLC-1353) ([#2877](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2877)) ([b9be05f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b9be05f97996cc3be96b30396750cb15ed04f626))
* **orchestrator:** scaffolded gate and DoR workflows use the repo package manager (AISDLC-1362) ([#2895](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2895)) ([90ab222](https://github.com/ai-sdlc-framework/ai-sdlc/commit/90ab2228a68a70d575b9058bab164d201c165d2b))
* **orchestrator:** setup and init share one manifest template (AISDLC-1354) ([#2884](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2884)) ([9131b88](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9131b882da1c2c4949f77a48bd815d0adb154a32))
* **orchestrator:** setup reports init output and retries failed parts (AISDLC-1355) ([#2888](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2888)) ([7cab024](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7cab024f10d17f82a82d67b6378f74905b88714b))
* **pipeline-cli:** heartbeat reports last tick result, module runs recorded CLI (AISDLC-1358) ([#2882](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2882)) ([db953ab](https://github.com/ai-sdlc-framework/ai-sdlc/commit/db953ab2f1e0d8afde1567f9e7c538b222403f76))
* **pipeline-cli:** scaffold merge settings, report a board that cannot merge (AISDLC-1351) ([#2886](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2886)) ([375142d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/375142dc080db8671cb1c47e40a2e82333db99dd))
* **plugin:** resolve plugin via project install entry, doctor flags stale (AISDLC-1327) ([#2844](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2844)) ([9887b5d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9887b5d0879727e3011792f57a0ebb72826bb08f))


### Bug Fixes

* **orchestrator:** explain first adopter PR and name missing AI_SDLC_PAT secret (AISDLC-1336) ([#2847](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2847)) ([925a6b7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/925a6b7c5cf64d5f02477888e682a7409e717c85))
* **orchestrator:** init gitignore covers artifacts/_dor and artifacts/_capabilities (AISDLC-1366) ([#2906](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2906)) ([3c906f2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3c906f26b6f87ba00c95ce80894ea466bf86f87b))
* **orchestrator:** scaffold only posted checks, show merge refusal (AISDLC-1352) ([#2871](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2871)) ([2215d20](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2215d20f16803b6a6c483d8d98cf4d376c41cadc))
* **orchestrator:** shorten scaffolded review failure status description (AISDLC-1332) ([#2845](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2845)) ([0941350](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09413500d5f293a1d9e92f980dd2eb17f815b1d0))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.44.0
    * @ai-sdlc/reference bumped to 0.44.0

## [0.43.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.42.0...orchestrator-v0.43.0) (2026-11-19)


### Features

* **orchestrator:** init warns when pnpm workflows are scaffolded without package.json (AISDLC-1284) ([#2725](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2725)) ([7e17333](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7e17333ca4ea51ee06d67ebb6231b4259a6c7175))
* **pipeline-cli:** per-repo verification commands override (AISDLC-1263) ([#2632](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2632)) ([7a67b6f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7a67b6f922caec19b6c067b71fbe30a4ac37c9f7))


### Bug Fixes

* **hooks:** write subagent markers to the task worktree (AISDLC-1260) ([#2628](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2628)) ([abdea96](https://github.com/ai-sdlc-framework/ai-sdlc/commit/abdea968e330eabae9f8a3d1fdb45e19e20cd562))
* **orchestrator:** doctor and init remove stale pre-push signer block (AISDLC-1325) ([#2817](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2817)) ([4a9cf3d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4a9cf3d657bc95fa06c938603d9967730598f7c2))
* **orchestrator:** drop removed attestation-sign script from adopter pre-push hook (AISDLC-1261) ([#2633](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2633)) ([c2bf663](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c2bf6638c947662b82ec64a526e08be9f89b6930))
* **orchestrator:** health reports invalid or missing config (AISDLC-1279) ([#2688](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2688)) ([7d36dcc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7d36dccd51834ab0e14c1b3cfde8566d940b55df))
* **orchestrator:** init and doctor cover every runtime path the framework writes (AISDLC-1331) ([#2826](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2826)) ([9a94be1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9a94be18e44d5ae2eaa3bea2aa513d31678e828c))
* **orchestrator:** init and doctor protect the target branch, not literal main (AISDLC-1283) ([#2724](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2724)) ([1242ac1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1242ac191aa11b70e6d3afc53cb5d510725e8e19))
* **orchestrator:** init next steps list real paths and skipped protection (AISDLC-1282) ([#2720](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2720)) ([803c771](https://github.com/ai-sdlc-framework/ai-sdlc/commit/803c7712a0341be094c41ceae3786777e3e93b3a))
* **orchestrator:** scaffold pipeline without deprecated spec.stages (AISDLC-1281) ([#2714](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2714)) ([12962a1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/12962a13ebf6f84ee09146ab86aa63e5084e8522))
* **pipeline-cli:** keep the tail of suite output and print it on self-test failure (AISDLC-1312) ([#2778](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2778)) ([db9624d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/db9624d72fbc4d605bff26d503b539ac369f317a))
* **spec:** make deprecated Pipeline spec.stages optional (AISDLC-1280) ([#2692](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2692)) ([5bcacd6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5bcacd62cb70435acc9984158de762bade3c989a))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.43.0
    * @ai-sdlc/reference bumped to 0.43.0

## [0.42.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.41.0...orchestrator-v0.42.0) (2026-11-09)


### Bug Fixes

* **orchestrator:** init scaffolds manifest entries; doctor --fix stays inside the repo (AISDLC-1240) ([#2572](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2572)) ([27057e2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/27057e2f1cf1ce2ad14f27a69726345fd63e7fd5))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.42.0
    * @ai-sdlc/reference bumped to 0.42.0

## [0.41.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.40.0...orchestrator-v0.41.0) (2026-11-08)


### Features

* hook-env-hygiene doctor check and parent-checkout escalations (AISDLC-1129) ([#2268](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2268)) ([5a94c66](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5a94c66ab16772dd3c9b0ff13a2139ae1e492689))
* one-command first-run setup (AISDLC-1178) ([#2412](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2412)) ([161ed6d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/161ed6ddabd9e7ec3877220b67ec2ca8ad0cdabf))
* **orchestrator:** add MCP advisor setup page and Codex config (AISDLC-1180) ([#2416](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2416)) ([167f225](https://github.com/ai-sdlc-framework/ai-sdlc/commit/167f2255b2dbe2895500508aa118814a55ce8df5))
* **orchestrator:** SA three-layer engine at admission in phase 2a shadow (AISDLC-1211) ([#2473](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2473)) ([8c6fb27](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8c6fb27366e9c9dc7c9890632a33d2f6959b6f6f))
* **pipeline-cli:** budget priority floor; delete RFC-0010 s14 quota modules (AISDLC-1209) ([#2465](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2465)) ([7795749](https://github.com/ai-sdlc-framework/ai-sdlc/commit/77957498a64fc20d7b40643208bd28d4edb5f91e))
* **reference:** capability-liveness doctor check, required capabilities and Decisions (AISDLC-644) ([#2541](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2541)) ([a612e66](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a612e66ad2cb58204b4229b00edf2d6b825ba7cc))


### Bug Fixes

* small corrections to prompt digest, diff base, worktree cap, stale comments (AISDLC-1214) ([#2475](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2475)) ([bcc7090](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bcc70901b36564439f876d862231ac040a56f11a))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/pipeline-cli bumped to 0.41.0
    * @ai-sdlc/reference bumped to 0.41.0

## [0.40.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.39.0...orchestrator-v0.40.0) (2026-11-01)


### Features

* drop attestation schemas v3/v4/v5, v6 only (AISDLC-1147) ([#2245](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2245)) ([c411aba](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c411abae92fc4d4bd18b4db2c208faa0649ba701))
* warn on signing deprecated attestation schemas v3/v4/v5 (AISDLC-585) ([#2171](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2171)) ([4d07dae](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4d07dae9365176b663b68cfa37dc4dafeb64b722))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.40.0

## [0.39.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.38.0...orchestrator-v0.39.0) (2026-10-31)


### Features

* **orchestrator:** diagnose VS Code hierarchy terminals setup (AISDLC-1118) ([#2158](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2158)) ([7853fbb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7853fbb506d49c73471b20ee8c5d894b5a8ffd66))
* **orchestrator:** external signal ingestion into the PPA (AISDLC-788) ([#2100](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2100)) ([d2f6ae1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d2f6ae1e24870b01816bac1e307dd131b24e8b56))


### Bug Fixes

* reject v5 attestations signed after the v6 cutover (AISDLC-972) ([#2181](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2181)) ([582edbb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/582edbb615e9984a32909a37d21522621b83b981))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.39.0

## [0.38.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.37.0...orchestrator-v0.38.0) (2026-10-29)


### Features

* add InternalAdopter journey reference impl (AISDLC-470) ([#2079](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2079)) ([665bcee](https://github.com/ai-sdlc-framework/ai-sdlc/commit/665bcee4ea7701f7bbd820531228c9607b4e9f9f))
* attach judgment cost sink in orchestrator execute path (AISDLC-631.1) ([#2087](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2087)) ([9aa2b65](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9aa2b65657216d7df99900ffbecc127fad9925ea))
* **orchestrator:** report openai-compatible judgment provider and shadow cap (AISDLC-631.4) ([#2109](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2109)) ([ee73531](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ee73531baa84c464abe37da863d4d5b1cfe65989))
* **orchestrator:** wire the six RFC-0006 Addendum A design modules (AISDLC-551) ([#2089](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2089)) ([c87bee2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c87bee25c1b464476dac340b70a853a7dc71049b))


### Bug Fixes

* doctor ignores committed state, CSV formula escaping (AISDLC-651.1) ([#2092](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2092)) ([91780aa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/91780aaec5cfd07d9bebe00c370c0713cfb6d68a))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.38.0

## [0.37.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.36.0...orchestrator-v0.37.0) (2026-10-27)


### Features

* show hooks-module health in status and fail up when dispatch has none (AISDLC-1061) ([#1980](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1980)) ([5965c97](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5965c972fa780201fb419ba8c1a4bf0efd12f62e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.37.0

## [0.36.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.35.0...orchestrator-v0.36.0) (2026-10-23)


### Features

* add Workflow schema, manifest entry, init scaffold and doctor check (AISDLC-992) ([#1955](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1955)) ([d35dc12](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d35dc12d787759b9ba0e430ab326cfef40c5ddb2))
* allowForcePush mode lease for any non-protected branch (AISDLC-1005) ([#1828](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1828)) ([3820bda](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3820bda7b65c19203fc41fee5e7a68331527e717))
* autonomy tracker rejects AutonomyPolicy initial level above 1 (AISDLC-990.1) ([#1818](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1818)) ([6e755e8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6e755e86b877c6ed7affcfdd1416161fa173a5c2))
* refuse a stale pipeline-cli build at hierarchy launch (AISDLC-988) ([#1781](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1781)) ([cedd846](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cedd8466eac01e79a2ec4cbb94e6ab92dea7948b))
* workflow engine behind AI_SDLC_WORKFLOW_ENGINE=1 with workflowDigest (AISDLC-993) ([#1958](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1958)) ([6e1e469](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6e1e469f128bdf4a7da0d4a6d97fa46e214f89ae))


### Bug Fixes

* cap autonomy promotion at spec max level 3 (AISDLC-990) ([#1807](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1807)) ([35a3fa8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/35a3fa88a0bec754c111f4364c47e499b8e4309b))
* one review-ledger path helper and a lint gate on hand-built paths (AISDLC-1020) ([#1879](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1879)) ([3bb16d6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3bb16d6752e8940c53545af80963b08184b7476d))
* **orchestrator:** fail Step 10.5 when the review ledger cannot be staged (AISDLC-967) ([#1848](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1848)) ([fce26ed](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fce26ed503f940a6c2aa0d9f41ec9bf5ba99a554))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.36.0

## [0.35.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.34.0...orchestrator-v0.35.0) (2026-10-17)


### Features

* **orchestrator:** add doctor seed-catalog checks 4,5,6,8,9,10 (AISDLC-582) ([#1521](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1521)) ([264f2c4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/264f2c4836800ebd6c0fff8f61408aa9b0b9efcb))
* **orchestrator:** init scaffolds required consumer config from one manifest (AISDLC-910) ([#1606](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1606)) ([6f3bffc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6f3bffc94705144e779dda6a2ddacacf313cd626))
* **orchestrator:** reenter &lt;pr|task&gt; replaces resume and requeue --note (AISDLC-882) ([#1603](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1603)) ([30b7326](https://github.com/ai-sdlc-framework/ai-sdlc/commit/30b7326991e68a876075d6b33b138b0fb173930f))
* **orchestrator:** same-head loop guard; drop stale-claim row and ci-failure-watcher (AISDLC-883) ([#1608](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1608)) ([30cf5ca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/30cf5ca5bd7eae959bdffb8e336ed2ceeb876ccb))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.35.0

## [0.34.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.33.0...orchestrator-v0.34.0) (2026-10-15)


### Features

* add wcag version evolution advisory for journeys (AISDLC-469) ([#1531](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1531)) ([8ff6d48](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8ff6d48d0035df2018bb867da07b834d1e73a492))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.34.0

## [0.33.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.32.0...orchestrator-v0.33.0) (2026-10-14)


### Features

* GitHub Actions load discipline, cli-ci sweep and queue (AISDLC-799) ([#1389](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1389)) ([b6e2241](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b6e224165ce025e5558a9b248431d06598a89798))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.33.0

## [0.32.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.31.0...orchestrator-v0.32.0) (2026-10-13)


### Features

* enforce dispatch board invariants in code (AISDLC-800) ([#1391](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1391)) ([fd6e13f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fd6e13fbbab93670f6b861150db6bbf5e329f63d))
* fold Codex ingester into cli-usage ingest and harden it (AISDLC-650.1) ([#1378](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1378)) ([8f6760b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8f6760b0ddbef93606829796b4e9c7799cc78d45))
* guarantee and verify the hierarchy launch env for executors (AISDLC-791) ([#1330](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1330)) ([4e6e7c6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4e6e7c663b364b329e3ee4de41c73e8628e33fdb))
* init detects branch-protection availability, client-side merge-gate fallback (AISDLC-748) ([#1281](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1281)) ([23b0a30](https://github.com/ai-sdlc-framework/ai-sdlc/commit/23b0a30691c19fe0006c83fc15bc55325241aabc))
* land opencode harness adapter, adapter-only (AISDLC-792) ([#1341](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1341)) ([bde0812](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bde081225a2f7d79f1d75c2c071582003d44b959))
* lease-push preflight names the failing hook condition before Step 10.5 (AISDLC-798) ([#1436](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1436)) ([4e0aa4f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4e0aa4fd0dc9e51dcaa6707b248077ff3a39bc21))
* report capability outcomes from every registered seam and the judgment runtime (AISDLC-643) ([#1315](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1315)) ([843883b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/843883b16ca972e83d42b625b329338a721255d6))
* ship verifying approve job in adopter verify-attestation template (AISDLC-748.1) ([#1354](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1354)) ([eda705d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eda705d9ba4b91a2606a710b946709ebb2d038d7))
* usage audit CLI and idle-sessions doctor check (AISDLC-765) ([#1363](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1363)) ([270ce03](https://github.com/ai-sdlc-framework/ai-sdlc/commit/270ce03829e2c304b5f234a0f0abbf29d292569b))


### Bug Fixes

* ban shell-captured tool JSON in workflows and run gate scripts on main (AISDLC-797) ([#1388](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1388)) ([124f683](https://github.com/ai-sdlc-framework/ai-sdlc/commit/124f683ebc221ddf2e5f728eeb4568a9004a8de8))
* **ci:** split fix-ci into an unprivileged agent job and a privileged push job (AISDLC-704.5) ([#1269](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1269)) ([9f98876](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9f98876ca4b249c54bc9b4651255be6ae4a7bcbb))
* correct seed prices, price cache-write tokens, release-date effectiveFrom (AISDLC-648.1) ([#1374](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1374)) ([b57ee54](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b57ee54a4a8c4fbc868285901afe84ec3e06a9fb))
* gitignore parent runtime state so Step 0.5 stops refusing fresh executes (AISDLC-811) ([#1439](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1439)) ([37c5fbd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/37c5fbd353810883f10567ba76bbd68eb9ee7bfd))
* harden kind lookups and add routing-table follow-up tests (AISDLC-699) ([#1387](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1387)) ([4e3a0ca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4e3a0caceec8f01a6e0033ee60763248fc48af56))
* retire stale .claude hook copy, realpath containment, throttle stale-base check (AISDLC-569) ([#1362](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1362)) ([447e32e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/447e32e04c488702de104e0237ed550cf2c5bf8f))
* route review ledger writes to the task worktree (AISDLC-793) ([#1331](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1331)) ([cc22e6b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cc22e6b8028cc771303feb9b354c393fe50934ca))
* surface rejected provider option reason in evaluate records and doctor (AISDLC-633.3) ([#1406](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1406)) ([f68464d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f68464ddc37d077ba4d4f8a4ca600907631a58e2))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.32.0

## [0.31.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.30.0...orchestrator-v0.31.0) (2026-10-10)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.31.0

## [0.30.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.29.0...orchestrator-v0.30.0) (2026-10-09)


### Features

* merge policy follows governance.allowMerge everywhere (AISDLC-753) ([#1258](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1258)) ([39e37d7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/39e37d762986f8b1a15ad0526dbce09cc9f3876e))


### Bug Fixes

* **ci:** parent stale-index self-heal and post-rewrite guard survives GIT_DIR and stale hook copies (AISDLC-750) ([#1253](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1253)) ([e9b6c41](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e9b6c417c65489a217c63184272cd5d1b0f46c1b))
* clear known dependency vulnerabilities reported by Scorecard (AISDLC-745) ([#1273](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1273)) ([5b7a40e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5b7a40e501c802a400b47b508ce65b204f6454c1))
* did compiler warns per unlabeled field and documents identityClass exemption (AISDLC-749) ([#1271](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1271)) ([2edbaec](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2edbaecf81eddb9a5edb0d729725a7cbd328edd7))
* harden git fetch against option injection in three sites (AISDLC-704.3) ([#1263](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1263)) ([4400224](https://github.com/ai-sdlc-framework/ai-sdlc/commit/44002247ffebd833a389b58121d6672d1c7b3d1f))
* **orchestrator:** derive review-policy banner from inspected enforcement state (AISDLC-561) ([#1294](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1294)) ([112ec2a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/112ec2aa611fe2ab2355d0d8b48811c0391371a5))
* replace polynomial ReDoS regexes in cycle-utils and review-agent (AISDLC-704.2) ([#1268](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1268)) ([39d9b0d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/39d9b0da2d6ababbfbdf57b78f24c12f760f7ac6))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.30.0

## [0.29.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.28.0...orchestrator-v0.29.0) (2026-10-06)


### Bug Fixes

* **orchestrator:** stop post-rewrite desyncing the parent checkout (AISDLC-708) ([#1233](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1233)) ([b698b0b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b698b0b62b13eb35eb175cead697a745741d309c))
* **security:** fix critical DangerousWorkflow alerts and triage code-scanning backlog (AISDLC-704) [supersedes [#1223](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1223)] ([#1232](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1232)) ([1ea76c1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1ea76c17e77f692b0320dd5f989c5c8958913a20))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.29.0

## [0.28.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.27.0...orchestrator-v0.28.0) (2026-10-05)


### Features

* fail worktree setup closed without git hooks, pin Node, add doctor check (AISDLC-693) ([#1185](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1185)) ([f2816f2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f2816f2235081eb63090074e7650276066359631))
* **orchestrator:** lease push on the agent's own branch is allowed by default (AISDLC-710) ([#1213](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1213)) ([7715d5b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7715d5b5a72285e486df1e0da8f7f8f130bee1c4))


### Bug Fixes

* **orchestrator:** use family aliases for model defaults, one central id module (AISDLC-690) ([#1212](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1212)) ([f01fd32](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f01fd3247dcd837642227eb614816a900dd0fd19))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.28.0

## [0.27.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.26.1...orchestrator-v0.27.0) (2026-10-04)


### Features

* **orchestrator:** complexity factors, failure class and injection screen judgments (AISDLC-639) ([#1136](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1136)) ([501aa7b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/501aa7b646f9463a441f8657f14856a4282e1960))
* **orchestrator:** ignore .ai-sdlc/artifacts in the adopter scaffold and doctor (AISDLC-657.3) ([#1163](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1163)) ([698036a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/698036a433374921b10094934ddbb13b5a42b1c0))
* **orchestrator:** usage reports, allotment tracking and usage config (AISDLC-651) ([#1119](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1119)) ([85c1294](https://github.com/ai-sdlc-framework/ai-sdlc/commit/85c1294493952c4de8d531e09ff0183ebef9efca))
* **reference:** evaluateJudgment runtime, catalog, JudgmentConfig and loader (AISDLC-630) ([#1118](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1118)) ([530c712](https://github.com/ai-sdlc-framework/ai-sdlc/commit/530c712f7c9be11afb4ec50f6a5f4cf4f3ac678e))
* **reference:** judgment log, cache, cost, events and doctor check (AISDLC-631) ([#1129](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1129)) ([468b54d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/468b54d7d73bb81c352d34aed8becaf30e601a27))
* **reference:** registration-time safety rules for judgment definitions (AISDLC-630.1) ([#1130](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1130)) ([10725b0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/10725b09ccf0513a1d580a625cc2d474983bb7fc))
* **reference:** usage ledger core with JSONL store and price table (AISDLC-648) ([#1100](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1100)) ([6481737](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6481737f67e87a68330302c52be3db1f72c411bd))
* RFC-0050 Part A: Codex session ingester and direct usage reporters for API runners and embeddings (AISDLC-650) ([#1107](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1107)) ([26a9c28](https://github.com/ai-sdlc-framework/ai-sdlc/commit/26a9c285b9eebb110883dc49500f0866de9598ca))


### Bug Fixes

* **hooks:** coverage gate reaps workers and caps memory; vitest workers die with parent (AISDLC-681) ([#1158](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1158)) ([ce802d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ce802d25ffe657ecbc33c75f8e497f28aa3f1280))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.27.0

## [0.26.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.26.0...orchestrator-v0.26.1) (2026-09-18)


### Bug Fixes

* reviewer attribution fails soft (unique UNKNOWN dir) instead of refusing (AISDLC-623) ([#1080](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1080)) ([8ac80d9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8ac80d9eddd8f14ab176ba30d8bcadb20e9dcd14))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.26.1

## [0.26.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.25.0...orchestrator-v0.26.0) (2026-09-17)


### Features

* add ollama env preset for GenericLLMRunner (AISDLC-622, closes [#966](https://github.com/ai-sdlc-framework/ai-sdlc/issues/966)) ([#1077](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1077)) ([3018cb9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3018cb9f9ec38673ad1a33334486027419309338))


### Bug Fixes

* **orchestrator:** use --model instead of -m for cursor-agent ([#1074](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1074)) ([cd5e98d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cd5e98d53d83cfe37d2b8c35c706f061f4e30029))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.26.0

## [0.25.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.24.2...orchestrator-v0.25.0) (2026-09-15)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.25.0

## [0.24.2](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.24.1...orchestrator-v0.24.2) (2026-09-14)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.24.2

## [0.24.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.24.0...orchestrator-v0.24.1) (2026-09-08)


### Bug Fixes

* **orchestrator:** createBranch forks from spec.branching.targetBranch (closes [#1037](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1037)) ([#1049](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1049)) ([cd63853](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cd63853aab77940cfb00bdb402645e37bd2bd1f6))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.24.1

## [0.24.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.23.0...orchestrator-v0.24.0) (2026-09-07)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.24.0

## [0.23.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.22.0...orchestrator-v0.23.0) (2026-09-07)


### Features

* rfc-0047 phase 1 — ci-only trust marker + verifier key partitioning (AISDLC-593) ([#1026](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1026)) ([cac3387](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cac33878f6fede0d55d20a2547ba7f61b5a64d51))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.23.0

## [0.22.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.21.0...orchestrator-v0.22.0) (2026-09-06)


### Bug Fixes

* doctor audits the loaded plugin install, not a stale dev checkout (AISDLC-586) ([#1015](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1015)) ([cd10662](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cd10662e1624dc25c91a2256b15fd1d0eab669df))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.22.0

## [0.21.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.20.1...orchestrator-v0.21.0) (2026-09-06)


### Features

* **orchestrator:** extend ai-sdlc doctor into a check registry (AISDLC-578) ([#1012](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1012)) ([8e2dee7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e2dee737e0faa63e1eecbc1b8d4352adf949abb))
* **orchestrator:** ship ai-sdlc doctor + explicit audit-only disclosure (AISDLC-560) ([#971](https://github.com/ai-sdlc-framework/ai-sdlc/issues/971)) ([fb0bf6a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fb0bf6a9839d76ab97659359d5246fc7ac959738))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.21.0

## [0.20.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.20.0...orchestrator-v0.20.1) (2026-09-05)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.20.1

## [0.20.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.19.0...orchestrator-v0.20.0) (2026-09-05)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.20.0

## [0.19.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.18.0...orchestrator-v0.19.0) (2026-09-05)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.19.0

## [0.18.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.17.2...orchestrator-v0.18.0) (2026-09-05)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.18.0

## [0.17.2](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.17.1...orchestrator-v0.17.2) (2026-09-05)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.17.2

## [0.17.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.17.0...orchestrator-v0.17.1) (2026-09-04)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.17.1

## [0.17.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.16.0...orchestrator-v0.17.0) (2026-09-04)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.17.0

## [0.16.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.15.0...orchestrator-v0.16.0) (2026-09-04)


### Miscellaneous

* **orchestrator:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.16.0

## [0.15.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.14.0...orchestrator-v0.15.0) (2026-09-04)


### Features

* **orchestrator:** ship check-attestation-sign.sh + fix the pre-push hook installer (AISDLC-555) ([#973](https://github.com/ai-sdlc-framework/ai-sdlc/issues/973)) ([94f2af4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/94f2af4965809a391bc28b8ade46e8c64e00be58))


### Bug Fixes

* make attestation signing reachable in adopter repos (AISDLC-554) ([#963](https://github.com/ai-sdlc-framework/ai-sdlc/issues/963)) ([2be38fb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2be38fbbc4490686e932e1a4766ba215a03bc55a))
* **orchestrator:** pre-push hook must be POSIX sh, not bash+pipefail (AISDLC-565) ([#975](https://github.com/ai-sdlc-framework/ai-sdlc/issues/975)) ([3a44ce1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3a44ce12a8f945bf1eb56ddc0012963c7492a121))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.15.0

## [0.14.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.13.0...orchestrator-v0.14.0) (2026-07-29)


### Features

* **orchestrator:** rfc-0018 phase 4 - MetricSnapshot + graduated Erho5 degradation (AISDLC-468) ([#910](https://github.com/ai-sdlc-framework/ai-sdlc/issues/910)) ([2cfe642](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2cfe642be7dab633e5944992f125c1297f518baa))


### Bug Fixes

* **orchestrator:** de-flake execute.test.ts IPC teardown race (AISDLC-542) ([#928](https://github.com/ai-sdlc-framework/ai-sdlc/issues/928)) ([d07868e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d07868e4bc46e1d601308eef4e5dbf84e2e537da))
* **orchestrator:** resolve implicit-any TS7006 in webhook-manager.ts (AISDLC-517) ([#904](https://github.com/ai-sdlc-framework/ai-sdlc/issues/904)) ([a6e3973](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a6e397330ad18f9c1f628c0cf43e3c36befbbe03))
* **security:** resolve CodeQL source-code findings — ReDoS, cmd-injection, sanitization (AISDLC-535) ([#913](https://github.com/ai-sdlc-framework/ai-sdlc/issues/913)) ([64f0165](https://github.com/ai-sdlc-framework/ai-sdlc/commit/64f016554ee1cea21cef4ca86c89af1332dd9df9))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.14.0

## [0.13.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.12.0...orchestrator-v0.13.0) (2026-06-10)


### Features

* **orchestrator:** AISDLC-465 RFC-0018 Phase 1 journeys[] schema + limits + inheritance validator ([#824](https://github.com/ai-sdlc-framework/ai-sdlc/issues/824)) ([c8f449a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c8f449a3121771c64260e865ba4dfbf414647926))
* **orchestrator:** AISDLC-489 refactor 3 §13 rules into Tessellation13Registry (467 AC[#3](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3) follow-up) ([#825](https://github.com/ai-sdlc-framework/ai-sdlc/issues/825)) ([0becfd2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0becfd234d3c85cd20ff61de92c95b1f6f0e0f4c))
* **orchestrator:** config-driven source-control adapter (AISDLC-530) ([#889](https://github.com/ai-sdlc-framework/ai-sdlc/issues/889)) ([f4b5e8b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f4b5e8bc119adea04f6bb379cdd7d9e1f75e0620))
* **orchestrator:** franc-based language gate + multi-lang opt-in (AISDLC-431) ([#756](https://github.com/ai-sdlc-framework/ai-sdlc/issues/756)) ([745a238](https://github.com/ai-sdlc-framework/ai-sdlc/commit/745a23809913173fa33a147061a4dddc37eeb11d))
* **orchestrator:** rfc-0018 phase 2 journey-scoped admission scorer (AISDLC-466) ([#802](https://github.com/ai-sdlc-framework/ai-sdlc/issues/802)) ([7e1c9a9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7e1c9a93aa3012d328ec3abda26f6017afddf0b2))
* **orchestrator:** runner-registry consultation + --runner/AI_SDLC_RUNNER_PLUGIN seam (AISDLC-529) ([#888](https://github.com/ai-sdlc-framework/ai-sdlc/issues/888)) ([30812ea](https://github.com/ai-sdlc-framework/ai-sdlc/commit/30812ead86be1c431535dec9f14b5d5695091c49))
* **orchestrator:** ship §13 rule registry + journey-state-id drift rule (AISDLC-467) ([#803](https://github.com/ai-sdlc-framework/ai-sdlc/issues/803)) ([00550fd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/00550fde29337f16773586ae1b1f58a635fda58b))
* RFC-0028 Phase 3 — structural + statistical drift composition wiring (AISDLC-454) ([#798](https://github.com/ai-sdlc-framework/ai-sdlc/issues/798)) ([744d566](https://github.com/ai-sdlc-framework/ai-sdlc/commit/744d5669e2a799afeab0ec3da8098418ecb2baaf))


### Bug Fixes

* harden 17 ReDoS-prone regexes (CodeQL js/polynomial-redos) ([#820](https://github.com/ai-sdlc-framework/ai-sdlc/issues/820)) ([070864e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/070864e01bddd88d6fa3175cd80c59792b52318e))
* **orchestrator:** actionable error for schema-invalid resource configs (AISDLC-528) ([#887](https://github.com/ai-sdlc-framework/ai-sdlc/issues/887)) ([b78b609](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b78b6092ba7addd30ebec4b4a4a80e8e3ab65947))
* **orchestrator:** guard validate-config against null/non-resource docs ([#885](https://github.com/ai-sdlc-framework/ai-sdlc/issues/885)) ([ad36793](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ad36793490a0db7790a5e44249955f8c3a41ae21))
* **orchestrator:** harden pipeline for local-only repos (AISDLC-527) ([#886](https://github.com/ai-sdlc-framework/ai-sdlc/issues/886)) ([fa025bb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fa025bb544e6a39f3b0a7d1c8f26ab89512289bc))
* **security:** harden command-injection sites (CodeQL js/shell-command-constructed-from-input) ([#812](https://github.com/ai-sdlc-framework/ai-sdlc/issues/812)) ([be944e9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/be944e92bd262172408223dbc999a9504e02e8fc))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.13.0

## [0.12.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.11.0...orchestrator-v0.12.0) (2026-05-29)


### Features

* **orchestrator:** z-score flooding detector + quarantine for signal ingestion (AISDLC-433) ([#752](https://github.com/ai-sdlc-framework/ai-sdlc/issues/752)) ([fd14423](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fd14423aa0e97767c2f2162bab2816b61b7f5603))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.12.0

## [0.11.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.10.0...orchestrator-v0.11.0) (2026-05-28)


### Features

* **adapter:** extract codeArea from task references (AISDLC-268) ([#475](https://github.com/ai-sdlc-framework/ai-sdlc/issues/475)) ([7e04f3e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7e04f3e29570985a65a8e99ffcb676211332fec1))
* add signal source adapter substrate ([#506](https://github.com/ai-sdlc-framework/ai-sdlc/issues/506)) ([f4ee355](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f4ee355bbfc8a3a9d7d69c807861d739e6abad0a))
* **attestation:** reviewer-side signed sub-attestations — partial closure of 2026-05-20 forgery hole (AISDLC-380) ([#580](https://github.com/ai-sdlc-framework/ai-sdlc/issues/580)) ([1568606](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1568606d2f4e8f7c4c5e3b15df8be11140f88f68))
* **ci:** changelog.md owned by release-please; warn on feature-branch edits (AISDLC-401) ([#637](https://github.com/ai-sdlc-framework/ai-sdlc/issues/637)) ([1779ed5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1779ed5dc2f4b31d1ae021ed0ae058527c0a3e6c))
* **ci:** flaky-test convention + nightly workflow + pre-commit short-circuit (AISDLC-371 reopen) ([#561](https://github.com/ai-sdlc-framework/ai-sdlc/issues/561)) ([21e3f2d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/21e3f2d5a9d7aed7a475b49f7a87f831b2f9eb9c))
* **orchestrator:** add compliance-posture wizard step to ai-sdlc init (AISDLC-324) ([#546](https://github.com/ai-sdlc-framework/ai-sdlc/issues/546)) ([dbeaac2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dbeaac229555dbc5ba79099f1c158bb00fd42fae))
* **orchestrator:** add JSONL vector storage + cli-embedding-gc (AISDLC-338) ([#660](https://github.com/ai-sdlc-framework/ai-sdlc/issues/660)) ([3f4d9d4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3f4d9d438bccb92f565dd0989cf7a68bfe61fbda))
* **orchestrator:** add rfc-0017 phase 3 deprecation lifecycle and drift extension (AISDLC-436) ([#736](https://github.com/ai-sdlc-framework/ai-sdlc/issues/736)) ([7f758ab](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7f758ab65fd2a58a0a0be88ab1ad98ef67cfd24a))
* **orchestrator:** add RFC-0019 phase 1 embedding adapter + registry (AISDLC-337) ([#650](https://github.com/ai-sdlc-framework/ai-sdlc/issues/650)) ([67bc6dd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/67bc6dd8f2eb136fff9bd89dfc75bbd682283073))
* **orchestrator:** cli-embedding-bump + stale-vector + deprecation lifecycle (AISDLC-339) ([#688](https://github.com/ai-sdlc-framework/ai-sdlc/issues/688)) ([a953222](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a9532224aa55f9743b5ab3763f96310750baf231))
* **orchestrator:** contentHashV5 — delta-hash with embedded signedMergeBase (AISDLC-362) ([#535](https://github.com/ai-sdlc-framework/ai-sdlc/issues/535)) ([8455935](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8455935e9a476be8e005623b35c417e7a8911e35))
* **orchestrator:** per-org calibration.yaml config for RFC-0031 (AISDLC-310) ([#543](https://github.com/ai-sdlc-framework/ai-sdlc/issues/543)) ([7cf6d80](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7cf6d807f6ed8e4cbd0baf0eb8bd001df5048cd6))
* **orchestrator:** per-soul DSB authoring + Ck calibration aggregation (AISDLC-314) ([#562](https://github.com/ai-sdlc-framework/ai-sdlc/issues/562)) ([cf8615b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cf8615b8683c47e3bd193f20e848d53d0ca9e317))
* **orchestrator:** per-stage residency enforcement + multi-posture composition (AISDLC-432) ([#760](https://github.com/ai-sdlc-framework/ai-sdlc/issues/760)) ([27e4006](https://github.com/ai-sdlc-framework/ai-sdlc/commit/27e4006bd64507025f0a4ab3f4f0b07cc75895b9))
* **orchestrator:** rfc-0009 phase 2.1 tessellation admission routing (AISDLC-313) ([#558](https://github.com/ai-sdlc-framework/ai-sdlc/issues/558)) ([1d28adc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1d28adc6df860fbb549a6624f45d2f33cc7a076b))
* **orchestrator:** rfc-0009 phase 4.1 e-rho-5 compliance clearance (AISDLC-316) ([#696](https://github.com/ai-sdlc-framework/ai-sdlc/issues/696)) ([6b5f27f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6b5f27fae95d1572fe5b55c8a4970d78b9be5623))
* **orchestrator:** rfc-0009 phase 4.2 e-tau tessellation-drift detector (AISDLC-317) ([#692](https://github.com/ai-sdlc-framework/ai-sdlc/issues/692)) ([4bd609b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4bd609b5e65b61a716fb17f4e1d6ae7f71fb2a65))
* **orchestrator:** rfc-0009 phase 4.4 oq-11 trigger checklist + oq-10 pin (AISDLC-319) ([#697](https://github.com/ai-sdlc-framework/ai-sdlc/issues/697)) ([068a0fa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/068a0fa0ff11ebd4e52c452b898cee7b49dd4c21))
* **orchestrator:** rfc-0017 phase 2 variant scorer routing (AISDLC-353) ([#682](https://github.com/ai-sdlc-framework/ai-sdlc/issues/682)) ([19401d8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/19401d8d8492c3ea3273175893baa14f4d3e500a))
* **orchestrator:** RFC-0017 phase 4 internal-adopter reference impl (AISDLC-437) ([#755](https://github.com/ai-sdlc-framework/ai-sdlc/issues/755)) ([68d3eab](https://github.com/ai-sdlc-framework/ai-sdlc/commit/68d3eab871bf50b569307970002a42d7866d5470))
* **orchestrator:** RFC-0022 Phase 1 — CompliancePosture schema + loader (AISDLC-322) ([#505](https://github.com/ai-sdlc-framework/ai-sdlc/issues/505)) ([23f5816](https://github.com/ai-sdlc-framework/ai-sdlc/commit/23f58169ee5b461a289acd33750cde76e31af026))
* **orchestrator:** RFC-0022 Phase 2 — Regime → DerivedGates composer (AISDLC-323) ([#516](https://github.com/ai-sdlc-framework/ai-sdlc/issues/516)) ([a0caca4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a0caca46c20ac3e49a6c1fbe51a99c6de5995235))
* **orchestrator:** RFC-0025 refit phase 1 — quality monitoring substrate salvage (AISDLC-302) ([#550](https://github.com/ai-sdlc-framework/ai-sdlc/issues/550)) ([aeb5de9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/aeb5de995a999d9e21474a61fc02d1422940d2c5))
* **orchestrator:** rfc-0030 env-var adapter scope + manual hardening (AISDLC-430) ([#762](https://github.com/ai-sdlc-framework/ai-sdlc/issues/762)) ([d1e26dd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d1e26ddff56bc87a6078daf4b006becc6238d205))
* **orchestrator:** rfc-0030 phase 2 — signal classification + language gate (AISDLC-344) ([#654](https://github.com/ai-sdlc-framework/ai-sdlc/issues/654)) ([0a542ab](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0a542ab191a81ded52b779b4354a8bbe5ed5b2a3))
* **orchestrator:** rfc-0030 phase 3 — clustering bm25 default + embedding option (AISDLC-345) ([#659](https://github.com/ai-sdlc-framework/ai-sdlc/issues/659)) ([cc9a46e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cc9a46e824ec86423531a783f4f8b2d90879f027))
* **orchestrator:** rfc-0030 phase 4 significance + sa + flooding (AISDLC-346) ([#667](https://github.com/ai-sdlc-framework/ai-sdlc/issues/667)) ([9fe25b1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9fe25b15804c01d6444e40795242f690102d2828))
* **orchestrator:** rfc-0030 phase 5 d1 reformulation + ppa integration (AISDLC-347) ([#671](https://github.com/ai-sdlc-framework/ai-sdlc/issues/671)) ([fd17d91](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fd17d914532e5b7a920493b48e2e7afd8724bd59))
* **orchestrator:** scaffold .github/workflows on ai-sdlc init (AISDLC-261) ([#480](https://github.com/ai-sdlc-framework/ai-sdlc/issues/480)) ([8dca58f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8dca58f74ac6a3e08a482e7391ab6586c62a1641))
* **orchestrator:** ship canonical identityClass taxonomy + substrate-contract schema (AISDLC-452) ([#750](https://github.com/ai-sdlc-framework/ai-sdlc/issues/750)) ([31313a4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/31313a48bb3f729af8a5f416136aab8eb8472f25))
* **orchestrator:** signal-ingestion schema + governance + runbook for rfc-0030 phase 6 (AISDLC-348) ([#683](https://github.com/ai-sdlc-framework/ai-sdlc/issues/683)) ([b669485](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b66948503977e0655afec5b3b1020b593821cc2c))
* **orchestrator:** wire RFC-0019 phase 4 pipeline schema + embedding load (AISDLC-340) ([#690](https://github.com/ai-sdlc-framework/ai-sdlc/issues/690)) ([cd8425f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cd8425fc0d4163d87ec21d9e67be28febe51ae58))
* rfc-0025 phase 4 suggest-only attribution + config schema (AISDLC-305) ([#676](https://github.com/ai-sdlc-framework/ai-sdlc/issues/676)) ([e8c5d75](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e8c5d75befdaad9735ec17d63e7887b1f51d4da7))
* **spec:** add triad/tessellation/parentTessellation to DID schema + init scaffolding (AISDLC-312) ([#544](https://github.com/ai-sdlc-framework/ai-sdlc/issues/544)) ([bc8feea](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bc8feeaab54d9dd0dff16bd345ae203831a5850f))
* **spec:** rfc-0017 phase 1 soul did variant schema additions (AISDLC-435) ([#726](https://github.com/ai-sdlc-framework/ai-sdlc/issues/726)) ([dbe9ffb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dbe9ffb3caad42159e9b512a02e0fbfb1994813c))


### Bug Fixes

* **orchestrator:** add generated-schemas.ts to CONTENTHASHV4_IGNORE_FILES (AISDLC-342) ([#502](https://github.com/ai-sdlc-framework/ai-sdlc/issues/502)) ([a2a32d4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a2a32d4392cb1002ed5e4363ca13bcca2e68bf27))
* **orchestrator:** init auto-yields to defaults in non-TTY contexts (AISDLC-263) ([#472](https://github.com/ai-sdlc-framework/ai-sdlc/issues/472)) ([cf8996d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cf8996d53425ca8f101355d1c01b38efa34dfb9e))
* **orchestrator:** init resolves to git root by default (AISDLC-262) ([#478](https://github.com/ai-sdlc-framework/ai-sdlc/issues/478)) ([a961602](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a96160276545e02b2712d0f02ff19e2e32c01a93))
* **orchestrator:** resolve npm bin symlinks in isMainEntry check (gh-issue-610) ([#703](https://github.com/ai-sdlc-framework/ai-sdlc/issues/703)) ([9219583](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9219583cd2172f19059767a818718dab2b12d6b7))
* **orchestrator:** wire HC_design Source 3 compliance signal from DSB (AISDLC-266) ([#477](https://github.com/ai-sdlc-framework/ai-sdlc/issues/477)) ([8854a00](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8854a0035129a51e471483f81ca74ef9561af4a5))
* **reference:** handle loader-private YAML kinds without false-positive warnings (AISDLC-265) ([#474](https://github.com/ai-sdlc-framework/ai-sdlc/issues/474)) ([e51029c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e51029c0da04ac4ef6025281579361470e2039ff))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.11.0

## [0.10.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.9.0...orchestrator-v0.10.0) (2026-05-11)


### Features

* add per-file-delta contentHashV3 to attestation predicate (AISDLC-101) ([563d9fc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/563d9fc612193adbed4c0f4bfaa56ad58b5d184a))
* add pipelineVersion to attestation predicate (AISDLC-100.6) ([6ac0ac9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6ac0ac9dc1d4416276a7ae0e5f1a8e32b00c4aae))
* **deps:** dor gate enforce mode + RFC-0011 v4 + parent task progress (AISDLC-115.9) ([270a497](https://github.com/ai-sdlc-framework/ai-sdlc/commit/270a4978283ba9f9e5c981ee9fe65d1795d29e8f))
* **orchestrator:** interactive init wizard + scaffold gate workflow (AISDLC-143) ([450cbaa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/450cbaac668091761efb73028c75ee7dbd1877ba))
* **orchestrator:** rfc-0011 phase 4 — definition-of-ready composition (AISDLC-115.5) ([6c0e997](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c0e9977f52405bb5d333b8e4e65d79f2f720715))
* **orchestrator:** tier-based agent-role tool defaults — coding/research/meta (AISDLC-79) ([adeb70d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/adeb70dff0ef45e4c57677df973f02607e343ce7))
* promote AI_SDLC_PARALLELISM to default-on (AISDLC-116) ([4d7c06d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4d7c06d9c67deda9dcdd95e5b25706f526645bea))
* rfc-0011 phase 1 schema + needs-clarification status (AISDLC-115.1) ([300682b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/300682bca895ee9a61da67840c567a36e06a87da))
* **spec:** attestation harness context + Codex finalization via MCP task_complete (AISDLC-202.3) ([#414](https://github.com/ai-sdlc-framework/ai-sdlc/issues/414)) ([c994a1b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c994a1bb476ddb9cee35de6c20b6d3bb01250f91))
* **spec:** make pipeline.yaml canonical; deprecate pipeline-backlog.yaml (AISDLC-245.5) ([#444](https://github.com/ai-sdlc-framework/ai-sdlc/issues/444)) ([281d139](https://github.com/ai-sdlc-framework/ai-sdlc/commit/281d1397400778f7dd90ff78ad24197303b6643f))
* verifier Phase 3 — require contentHashV3, bump schema to v3 (AISDLC-103) ([4602edf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4602edf92cc24d12fa90167b52ff31a95247eaf8))


### Bug Fixes

* add rebase-tolerant contentHash to attestation predicate (AISDLC-94) ([feb5259](https://github.com/ai-sdlc-framework/ai-sdlc/commit/feb52591f66de353193c9d7c9111ce4b3f9e7137))
* address reviewer feedback for AISDLC-94 dual-hash ([957e1f3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/957e1f344d9d2b5691fd3ca98d39bc82bd581376))
* **attestation:** exclude shared churn files from contentHashV4 (AISDLC-258) ([#441](https://github.com/ai-sdlc-framework/ai-sdlc/issues/441)) ([4290056](https://github.com/ai-sdlc-framework/ai-sdlc/commit/42900565251afda282ce1cda36700d89a5796d79))
* **deps:** harden classifier — docs extension safelist + auth regex (AISDLC-145) ([fcc287f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fcc287fa534daeb03cf43d8e691d51922cf8c9cb))
* **orchestrator:** add contentHashV4 base-independent hash + envelope self-exclusion (AISDLC-193.1) ([#335](https://github.com/ai-sdlc-framework/ai-sdlc/issues/335)) ([39c4301](https://github.com/ai-sdlc-framework/ai-sdlc/commit/39c43010d537f15bb5c3421ccbd7b4e0fb13a7b1))
* **orchestrator:** admit confidence honors enrichment-success above 0.5 default (AISDLC-172) ([907662c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/907662ce6dc604d90a8b9290ca4b339bfe175c73))
* **orchestrator:** convention detector — React naming, multi-test-dir, path aliases (AISDLC-80) ([554dbb8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/554dbb8b29847cadde0f92cb9e77775692d5deaa))
* **orchestrator:** harden orchestrator/-side test fixtures against GIT_DIR env bleed (AISDLC-257) ([#438](https://github.com/ai-sdlc-framework/ai-sdlc/issues/438)) ([b6db688](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b6db6884ab39e140c35979955fab4aa22e826b4e))
* **orchestrator:** init UX papercuts (AISDLC-78) ([7085274](https://github.com/ai-sdlc-framework/ai-sdlc/commit/70852740800a0565be90c815af876ad94afaefec))
* **orchestrator:** isolate init-workspace test from host git origin (AISDLC-134) ([0563124](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0563124af37e8f5bb773d6720b1bf8590696a5d8))
* **orchestrator:** re-apply / harden AISDLC-189 init-workspace test fix (AISDLC-159) ([ea89d5b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea89d5bfd08fa8129a327f95e3d7a85c255cce19))
* **orchestrator:** unset GIT_* env in init-workspace test + direct .git/ writes ([f4f1e28](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f4f1e289a147d8dad6455c15bb69c81bf3e283f4))
* **orchestrator:** unshadow CLI --version listener and cover with integration tests (AISDLC-78) ([07b5680](https://github.com/ai-sdlc-framework/ai-sdlc/commit/07b56803eb5baa2db3f9182f019f391c6f3a6996))
* **orchestrator:** verifier accepts codex reviewer variants + enforces cross-harness independence (AISDLC-252) ([#418](https://github.com/ai-sdlc-framework/ai-sdlc/issues/418)) ([2c3b109](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2c3b109729f15e7f2ceebbd796ebbe62ff3f00f9))
* **orchestrator:** wire designAuthority diagnostic into HC_design (AISDLC-171) ([3efab87](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3efab871dccd3250b5c1a3c7f7f3906eb94e1def))
* pin detectGitRemote cwd via git -C to avoid host git origin bleed (AISDLC-104) ([937a5fa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/937a5fa6130766557b130b9016becbd86ed13c42))
* validate changedFileDeltas element shape (review feedback) ([9556af5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9556af5eaf1611f510b2c6780aabc4b155b86e52))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.10.0

## [0.9.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.8.0...orchestrator-v0.9.0) (2026-04-30)


### Features

* add action governance — blockedActions in agent-role.yaml ([#45](https://github.com/ai-sdlc-framework/ai-sdlc/issues/45)) ([eb53342](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eb5334229bfd3f66464c4986efb0c432d1756a3e))
* add automated dogfood pipeline — admission, routing, and PR review workflows ([4583ab6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4583ab65285163ab16e42f140cdd74e87dbfdb9a))
* add CI boundary to review agent prompts (AISDLC-8.1) ([975c0cd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/975c0cdf000cf8a00e0968348b673aa80ec04be6))
* add Claude Code plugin and SDK runner for native governance integration ([804f068](https://github.com/ai-sdlc-framework/ai-sdlc/commit/804f06801e388fb356cde716291abc4e3386f050))
* add DiffAnalyzer for deterministic structural pre-review (AISDLC-8.2) ([ae0dde5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ae0dde5cb7d227998dd73fcb290da968c05a4fb3))
* add meta-review pass and feedback flywheel (AISDLC-8.5) ([c9ba69d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c9ba69da6fa811fecedfafd33c736b6b6b94af93))
* add pipeline visibility and lint/format to agent context ([8f07b3e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8f07b3ef4bc72c1a3bc48a1ba77e6ab9643420ea))
* add pipeline-level cycle detection ([#41](https://github.com/ai-sdlc-framework/ai-sdlc/issues/41)) ([#42](https://github.com/ai-sdlc-framework/ai-sdlc/issues/42)) ([c730803](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c7308031e4b6f340c1cc195ae876565d0afe6d7d))
* add Slack integration — pipeline visibility and emoji-to-issue trigger ([ec53b7c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ec53b7c7cd9adf834e17c28fb7e45271d1bd6e9a))
* add structured reasoning with confidence scores to review agents (AISDLC-8.3) ([1ed0ec0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1ed0ec0a41a476652380191022d9b5500058cec8))
* add trust-based source weighting to PPA admission scoring ([c04ca18](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c04ca1836ce35db8f15f363f1efb5262317eefb0))
* add typecheck command to agent prompt to prevent pre-commit failures ([3497c71](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3497c7191bb2c7a5b34e973a68de3fc2986644ae))
* human-readable agent log output instead of raw NDJSON ([685452f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/685452f8559232d187df0a6a0095f017ef4f0fb8))
* implement RFC-0006 Design System Governance Pipeline ([e6dfd4c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e6dfd4c3f9efdf4b6ddb219f02131c206dfdcb67))
* **orchestrator:** add backlog template vars + multi-pipeline support ([fd69674](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fd6967475fab54a8af51cfcf95919416cc6a0568))
* **orchestrator:** add BacklogAdapter for admission scoring ([8435d5b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8435d5b27a46551f88065a8004b2b03201517ebe))
* **orchestrator:** cryptographic review attestations for skip-duplicate-CI (AISDLC-74) ([a120071](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a120071720d91545c51b6c91b05a3ffb223d2cf5))
* **orchestrator:** escalate review agent to large-context model + pre-push coverage gate ([a55e17c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a55e17cb52f592ec8eb008c11e6e2942ce02fc2a))
* **orchestrator:** implement rfc-0008 ppa triad integration end-to-end ([522950d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/522950d70b566145feb9718ed88495f09b3e9b9a))
* **orchestrator:** loadMaintainers reader for .ai-sdlc/maintainers.yaml ([1887b7a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1887b7a0957d8b3f0d77a6cdda9aeabe88dab7f6))
* **orchestrator:** non-fatal config warnings instead of throw-on-first-failure ([c99b6a5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c99b6a5e0812af57cd9efbec75b905de75824e18))
* **orchestrator:** priorityInputOverrides on AdmissionCompositeOptions ([93ab906](https://github.com/ai-sdlc-framework/ai-sdlc/commit/93ab90665a7256ef77cdff51a0b21a48274b51be))
* **orchestrator:** recalibrate ppa scoring for backlog tasks via backlog-context ([02e8105](https://github.com/ai-sdlc-framework/ai-sdlc/commit/02e8105ae76152a81e1d9eaa7a24fc3fc37a6ffa))
* **orchestrator:** rfc-0010 phase 1 foundations ([9197a0d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9197a0da89916d9a595289cf493a4918b6f1451d))
* **orchestrator:** rfc-0010 phase 2 worktree pool manager ([554034a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/554034a1da4c24c8d4da2b8e8c710262d51fddaf))
* **orchestrator:** rfc-0010 phase 2.5 model routing + classifier ([12b9750](https://github.com/ai-sdlc-framework/ai-sdlc/commit/12b97508db1874b847d4fb40e210cfbef62f3c1a))
* **orchestrator:** rfc-0010 phase 2.7 harness adapter framework ([847a965](https://github.com/ai-sdlc-framework/ai-sdlc/commit/847a96541f45924f89070c8a106ff83e329d8d12))
* **orchestrator:** rfc-0010 phase 2.8 subscription-aware scheduling ([ea26d40](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea26d40de0f82c06abb70a4c2b920336ee62e6af))
* **orchestrator:** rfc-0010 phase 3 worker pool + merge gate + requeue ([6fe1b75](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6fe1b750cbbad1b4b254f03dd51f96dd84558430))
* **orchestrator:** rfc-0010 phase 4 artifacts + observability ([93a41f1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/93a41f178961047d87aca7f6701ff4e43f301dae))
* **orchestrator:** rfc-0010 phase 6 database isolation ([d44597f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d44597f4aa29330eb7f8c3bd5a1f6a57e89f4d4c))
* **orchestrator:** tier-based agent-role tool defaults — coding/research/meta (AISDLC-79) ([22ffe01](https://github.com/ai-sdlc-framework/ai-sdlc/commit/22ffe011964a65e3c71da49bbb8cad5904b3481c))
* **orchestrator:** wire ClaudeCodeAdapter into security triage ([ddaadf7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ddaadf7743254d1f3afb9cd7d7cb50ac425b271c))
* replace 21 hand-tuned rules with principles + exemplar bank (AISDLC-8.4) ([b02a755](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b02a755e960c98f0b55d2252c0d699e82e9a4e19))
* stream agent progress via Claude Code stream-json output ([4c5c5b4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4c5c5b4ead16d2238af4809ec1ea1e1ef954767b))
* workflow pattern detection Phase 1 — telemetry collection ([#50](https://github.com/ai-sdlc-framework/ai-sdlc/issues/50)) ([454548e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/454548ebe86b7588dff523e68d128b3c0b283a79))
* workflow pattern detection Phase 1 — telemetry collection ([#50](https://github.com/ai-sdlc-framework/ai-sdlc/issues/50)) ([68f36be](https://github.com/ai-sdlc-framework/ai-sdlc/commit/68f36be6e66dd354b483ed2d851993823d544b7b))
* workflow pattern detection Phases 2-4 — detection, proposals, artifacts ([e33a303](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e33a303e8f9158076c04361d0d09cd5a6f59c2e9))
* workflow pattern detection Phases 2-4 — detection, proposals, artifacts ([e6ffd6a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e6ffd6aa93cbd9ca27fdb9b2eead4e6f12ed54ac))


### Bug Fixes

* Add missing validation for empty issueBody in SecurityTriageRunner ([#33](https://github.com/ai-sdlc-framework/ai-sdlc/issues/33)) ([#34](https://github.com/ai-sdlc-framework/ai-sdlc/issues/34)) ([9f81e66](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9f81e66dde0950f13272064cb36695cd7c2d8387))
* add real-time observability to Claude Code runner ([bcb2f08](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bcb2f0825f52914fa7b07acd286bbdd97f50dd87))
* address review findings — add schema, audit logging, requireHumanApproval ([e11a79d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e11a79dcacd8ff0f19934e09e18c6e169879a52f))
* Agent should address review findings before human review ([#35](https://github.com/ai-sdlc-framework/ai-sdlc/issues/35)) ([#36](https://github.com/ai-sdlc-framework/ai-sdlc/issues/36)) ([34c7606](https://github.com/ai-sdlc-framework/ai-sdlc/commit/34c7606db4dacdc21875f876f332f8d61bfc4c2a))
* allow review dismissals with documented reason ([c38fa35](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c38fa358d89c6d9d297f68bbb7f4f99fbd008569))
* detect agent commits by diffing against merge-base with main ([5a27dc6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5a27dc66d51c87587f02da1eaa60e46f5fa962b4))
* detect agent-committed changes instead of reporting 'no files modified' ([7b6309d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7b6309d30a0a1a172951ba83cbc542311dc86143))
* only use openshell prefix when provider is explicitly openshell ([e2ea832](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e2ea8324c8de7fb49c16e64bcc21e6d85a4df5e1))
* **orchestrator:** address local review findings for RFC-0008 ([3da537b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3da537b7aa1dd2a8c184414fc65368a3b23c94fe))
* **orchestrator:** convention detector — React naming, multi-test-dir, path aliases (AISDLC-80) ([fdeefe4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fdeefe405f758b703c5bb5ec609c4fea4db2c009))
* **orchestrator:** deflake withmergegate timeout test ([57aa161](https://github.com/ai-sdlc-framework/ai-sdlc/commit/57aa161de32b1631f94b08109667afb3cdce6dd9))
* **orchestrator:** disable git core.quotepath so unicode filenames stage cleanly ([ea27178](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea27178afc6e266cc566b76848c20199790ce0cd))
* **orchestrator:** include staged diff in detectChangedFiles ([b255d7a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b255d7a7c1836eb311c1967549898743097f15a4))
* **orchestrator:** init UX papercuts (AISDLC-78) ([a4303bf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a4303bf7cbf3150f7bff0aa34d2c917088c18c3d))
* **orchestrator:** only stage agent-touched files (drop git add -a) ([0eef249](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0eef249d2bec18253ac4f73562c2771f37975aaf))
* **orchestrator:** pass dispatcher pipeline through; rebase before push ([26c2061](https://github.com/ai-sdlc-framework/ai-sdlc/commit/26c2061ea3f49a7e776cb237613485adb384b4fc))
* **orchestrator:** pin scheduling tests to peak hour to deflake CI ([8e07d24](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e07d2484d5297ce1667d0381f490d2d0f6c7666))
* **orchestrator:** restore HEAD, surface guardrail detail, detect cross-repo writes ([34cdbb2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/34cdbb27a14eb89ebbbaa57533a79e726386c495))
* **orchestrator:** schema-validate attestation predicate + sanitize GITHUB_OUTPUT (AISDLC-74) ([09ccaf3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09ccaf3c66709ae93af06a59d3cfbe617a7281e4))
* **orchestrator:** strip GIT_DIR from all execSync('git ...') sites (AISDLC-72) ([09e7780](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09e7780e121ad26e18ace9f6fb0463ed318a7c64))
* **orchestrator:** unshadow CLI --version listener and cover with integration tests (AISDLC-78) ([db8c4b2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/db8c4b2afa3384d83663997ae02760a6dd12c2da))
* plugin install fixes, quality gate false positives, gitignore deduplication ([cf84f09](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cf84f09cf93aabd8e22acc5e0262a4ed22d4e4e0))
* prevent duplicate .gitignore entries from ensureRuntimeGitignore ([a1ff0fe](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a1ff0fe49681ea1200059e5eefc40e555915361c))
* resolve issue [#29](https://github.com/ai-sdlc-framework/ai-sdlc/issues/29) ([8b74a6d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b74a6dbe9eee88c85fea40269e79c34ceded39c))
* resolve issue [#37](https://github.com/ai-sdlc-framework/ai-sdlc/issues/37) ([a8b0707](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a8b0707fa96b565a049fd8f123535a6eb885a3ca))
* resolve issue [#46](https://github.com/ai-sdlc-framework/ai-sdlc/issues/46) ([6bd9f39](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6bd9f39c84423f688e39f87467c5aea4810e446c))
* stop tracking orchestrator/.gitignore — generated at runtime ([909759b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/909759bd3cd7051f0bb2bdcb6696bc2277ec282b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.9.0

## [0.8.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.7.0...orchestrator-v0.8.0) (2026-04-30)


### Features

* add action governance — blockedActions in agent-role.yaml ([#45](https://github.com/ai-sdlc-framework/ai-sdlc/issues/45)) ([eb53342](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eb5334229bfd3f66464c4986efb0c432d1756a3e))
* add automated dogfood pipeline — admission, routing, and PR review workflows ([4583ab6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4583ab65285163ab16e42f140cdd74e87dbfdb9a))
* add CI boundary to review agent prompts (AISDLC-8.1) ([975c0cd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/975c0cdf000cf8a00e0968348b673aa80ec04be6))
* add Claude Code plugin and SDK runner for native governance integration ([804f068](https://github.com/ai-sdlc-framework/ai-sdlc/commit/804f06801e388fb356cde716291abc4e3386f050))
* add DiffAnalyzer for deterministic structural pre-review (AISDLC-8.2) ([ae0dde5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ae0dde5cb7d227998dd73fcb290da968c05a4fb3))
* add meta-review pass and feedback flywheel (AISDLC-8.5) ([c9ba69d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c9ba69da6fa811fecedfafd33c736b6b6b94af93))
* add pipeline visibility and lint/format to agent context ([8f07b3e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8f07b3ef4bc72c1a3bc48a1ba77e6ab9643420ea))
* add pipeline-level cycle detection ([#41](https://github.com/ai-sdlc-framework/ai-sdlc/issues/41)) ([#42](https://github.com/ai-sdlc-framework/ai-sdlc/issues/42)) ([c730803](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c7308031e4b6f340c1cc195ae876565d0afe6d7d))
* add Slack integration — pipeline visibility and emoji-to-issue trigger ([ec53b7c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ec53b7c7cd9adf834e17c28fb7e45271d1bd6e9a))
* add structured reasoning with confidence scores to review agents (AISDLC-8.3) ([1ed0ec0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1ed0ec0a41a476652380191022d9b5500058cec8))
* add trust-based source weighting to PPA admission scoring ([c04ca18](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c04ca1836ce35db8f15f363f1efb5262317eefb0))
* add typecheck command to agent prompt to prevent pre-commit failures ([3497c71](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3497c7191bb2c7a5b34e973a68de3fc2986644ae))
* human-readable agent log output instead of raw NDJSON ([685452f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/685452f8559232d187df0a6a0095f017ef4f0fb8))
* implement RFC-0006 Design System Governance Pipeline ([e6dfd4c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e6dfd4c3f9efdf4b6ddb219f02131c206dfdcb67))
* **orchestrator:** add backlog template vars + multi-pipeline support ([fd69674](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fd6967475fab54a8af51cfcf95919416cc6a0568))
* **orchestrator:** add BacklogAdapter for admission scoring ([8435d5b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8435d5b27a46551f88065a8004b2b03201517ebe))
* **orchestrator:** cryptographic review attestations for skip-duplicate-CI (AISDLC-74) ([a120071](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a120071720d91545c51b6c91b05a3ffb223d2cf5))
* **orchestrator:** escalate review agent to large-context model + pre-push coverage gate ([a55e17c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a55e17cb52f592ec8eb008c11e6e2942ce02fc2a))
* **orchestrator:** implement rfc-0008 ppa triad integration end-to-end ([522950d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/522950d70b566145feb9718ed88495f09b3e9b9a))
* **orchestrator:** loadMaintainers reader for .ai-sdlc/maintainers.yaml ([1887b7a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1887b7a0957d8b3f0d77a6cdda9aeabe88dab7f6))
* **orchestrator:** non-fatal config warnings instead of throw-on-first-failure ([c99b6a5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c99b6a5e0812af57cd9efbec75b905de75824e18))
* **orchestrator:** priorityInputOverrides on AdmissionCompositeOptions ([93ab906](https://github.com/ai-sdlc-framework/ai-sdlc/commit/93ab90665a7256ef77cdff51a0b21a48274b51be))
* **orchestrator:** recalibrate ppa scoring for backlog tasks via backlog-context ([02e8105](https://github.com/ai-sdlc-framework/ai-sdlc/commit/02e8105ae76152a81e1d9eaa7a24fc3fc37a6ffa))
* **orchestrator:** rfc-0010 phase 1 foundations ([9197a0d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9197a0da89916d9a595289cf493a4918b6f1451d))
* **orchestrator:** rfc-0010 phase 2 worktree pool manager ([554034a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/554034a1da4c24c8d4da2b8e8c710262d51fddaf))
* **orchestrator:** rfc-0010 phase 2.5 model routing + classifier ([12b9750](https://github.com/ai-sdlc-framework/ai-sdlc/commit/12b97508db1874b847d4fb40e210cfbef62f3c1a))
* **orchestrator:** rfc-0010 phase 2.7 harness adapter framework ([847a965](https://github.com/ai-sdlc-framework/ai-sdlc/commit/847a96541f45924f89070c8a106ff83e329d8d12))
* **orchestrator:** rfc-0010 phase 2.8 subscription-aware scheduling ([ea26d40](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea26d40de0f82c06abb70a4c2b920336ee62e6af))
* **orchestrator:** rfc-0010 phase 3 worker pool + merge gate + requeue ([6fe1b75](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6fe1b750cbbad1b4b254f03dd51f96dd84558430))
* **orchestrator:** rfc-0010 phase 4 artifacts + observability ([93a41f1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/93a41f178961047d87aca7f6701ff4e43f301dae))
* **orchestrator:** rfc-0010 phase 6 database isolation ([d44597f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d44597f4aa29330eb7f8c3bd5a1f6a57e89f4d4c))
* **orchestrator:** tier-based agent-role tool defaults — coding/research/meta (AISDLC-79) ([22ffe01](https://github.com/ai-sdlc-framework/ai-sdlc/commit/22ffe011964a65e3c71da49bbb8cad5904b3481c))
* **orchestrator:** wire ClaudeCodeAdapter into security triage ([ddaadf7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ddaadf7743254d1f3afb9cd7d7cb50ac425b271c))
* replace 21 hand-tuned rules with principles + exemplar bank (AISDLC-8.4) ([b02a755](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b02a755e960c98f0b55d2252c0d699e82e9a4e19))
* stream agent progress via Claude Code stream-json output ([4c5c5b4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4c5c5b4ead16d2238af4809ec1ea1e1ef954767b))
* workflow pattern detection Phase 1 — telemetry collection ([#50](https://github.com/ai-sdlc-framework/ai-sdlc/issues/50)) ([454548e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/454548ebe86b7588dff523e68d128b3c0b283a79))
* workflow pattern detection Phase 1 — telemetry collection ([#50](https://github.com/ai-sdlc-framework/ai-sdlc/issues/50)) ([68f36be](https://github.com/ai-sdlc-framework/ai-sdlc/commit/68f36be6e66dd354b483ed2d851993823d544b7b))
* workflow pattern detection Phases 2-4 — detection, proposals, artifacts ([e33a303](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e33a303e8f9158076c04361d0d09cd5a6f59c2e9))
* workflow pattern detection Phases 2-4 — detection, proposals, artifacts ([e6ffd6a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e6ffd6aa93cbd9ca27fdb9b2eead4e6f12ed54ac))


### Bug Fixes

* Add missing validation for empty issueBody in SecurityTriageRunner ([#33](https://github.com/ai-sdlc-framework/ai-sdlc/issues/33)) ([#34](https://github.com/ai-sdlc-framework/ai-sdlc/issues/34)) ([9f81e66](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9f81e66dde0950f13272064cb36695cd7c2d8387))
* add real-time observability to Claude Code runner ([bcb2f08](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bcb2f0825f52914fa7b07acd286bbdd97f50dd87))
* address review findings — add schema, audit logging, requireHumanApproval ([e11a79d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e11a79dcacd8ff0f19934e09e18c6e169879a52f))
* Agent should address review findings before human review ([#35](https://github.com/ai-sdlc-framework/ai-sdlc/issues/35)) ([#36](https://github.com/ai-sdlc-framework/ai-sdlc/issues/36)) ([34c7606](https://github.com/ai-sdlc-framework/ai-sdlc/commit/34c7606db4dacdc21875f876f332f8d61bfc4c2a))
* allow review dismissals with documented reason ([c38fa35](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c38fa358d89c6d9d297f68bbb7f4f99fbd008569))
* detect agent commits by diffing against merge-base with main ([5a27dc6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5a27dc66d51c87587f02da1eaa60e46f5fa962b4))
* detect agent-committed changes instead of reporting 'no files modified' ([7b6309d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7b6309d30a0a1a172951ba83cbc542311dc86143))
* only use openshell prefix when provider is explicitly openshell ([e2ea832](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e2ea8324c8de7fb49c16e64bcc21e6d85a4df5e1))
* **orchestrator:** address local review findings for RFC-0008 ([3da537b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3da537b7aa1dd2a8c184414fc65368a3b23c94fe))
* **orchestrator:** convention detector — React naming, multi-test-dir, path aliases (AISDLC-80) ([fdeefe4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fdeefe405f758b703c5bb5ec609c4fea4db2c009))
* **orchestrator:** deflake withmergegate timeout test ([57aa161](https://github.com/ai-sdlc-framework/ai-sdlc/commit/57aa161de32b1631f94b08109667afb3cdce6dd9))
* **orchestrator:** disable git core.quotepath so unicode filenames stage cleanly ([ea27178](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea27178afc6e266cc566b76848c20199790ce0cd))
* **orchestrator:** include staged diff in detectChangedFiles ([b255d7a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b255d7a7c1836eb311c1967549898743097f15a4))
* **orchestrator:** init UX papercuts (AISDLC-78) ([a4303bf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a4303bf7cbf3150f7bff0aa34d2c917088c18c3d))
* **orchestrator:** only stage agent-touched files (drop git add -a) ([0eef249](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0eef249d2bec18253ac4f73562c2771f37975aaf))
* **orchestrator:** pass dispatcher pipeline through; rebase before push ([26c2061](https://github.com/ai-sdlc-framework/ai-sdlc/commit/26c2061ea3f49a7e776cb237613485adb384b4fc))
* **orchestrator:** pin scheduling tests to peak hour to deflake CI ([8e07d24](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e07d2484d5297ce1667d0381f490d2d0f6c7666))
* **orchestrator:** restore HEAD, surface guardrail detail, detect cross-repo writes ([34cdbb2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/34cdbb27a14eb89ebbbaa57533a79e726386c495))
* **orchestrator:** schema-validate attestation predicate + sanitize GITHUB_OUTPUT (AISDLC-74) ([09ccaf3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09ccaf3c66709ae93af06a59d3cfbe617a7281e4))
* **orchestrator:** strip GIT_DIR from all execSync('git ...') sites (AISDLC-72) ([09e7780](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09e7780e121ad26e18ace9f6fb0463ed318a7c64))
* **orchestrator:** unshadow CLI --version listener and cover with integration tests (AISDLC-78) ([db8c4b2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/db8c4b2afa3384d83663997ae02760a6dd12c2da))
* plugin install fixes, quality gate false positives, gitignore deduplication ([cf84f09](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cf84f09cf93aabd8e22acc5e0262a4ed22d4e4e0))
* prevent duplicate .gitignore entries from ensureRuntimeGitignore ([a1ff0fe](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a1ff0fe49681ea1200059e5eefc40e555915361c))
* resolve issue [#29](https://github.com/ai-sdlc-framework/ai-sdlc/issues/29) ([8b74a6d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b74a6dbe9eee88c85fea40269e79c34ceded39c))
* resolve issue [#37](https://github.com/ai-sdlc-framework/ai-sdlc/issues/37) ([a8b0707](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a8b0707fa96b565a049fd8f123535a6eb885a3ca))
* resolve issue [#46](https://github.com/ai-sdlc-framework/ai-sdlc/issues/46) ([6bd9f39](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6bd9f39c84423f688e39f87467c5aea4810e446c))
* stop tracking orchestrator/.gitignore — generated at runtime ([909759b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/909759bd3cd7051f0bb2bdcb6696bc2277ec282b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.8.0

## [0.7.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.6.0...orchestrator-v0.7.0) (2026-04-29)


### Features

* add CI boundary to review agent prompts (AISDLC-8.1) ([975c0cd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/975c0cdf000cf8a00e0968348b673aa80ec04be6))
* add Claude Code plugin and SDK runner for native governance integration ([804f068](https://github.com/ai-sdlc-framework/ai-sdlc/commit/804f06801e388fb356cde716291abc4e3386f050))
* add DiffAnalyzer for deterministic structural pre-review (AISDLC-8.2) ([ae0dde5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ae0dde5cb7d227998dd73fcb290da968c05a4fb3))
* add meta-review pass and feedback flywheel (AISDLC-8.5) ([c9ba69d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c9ba69da6fa811fecedfafd33c736b6b6b94af93))
* add structured reasoning with confidence scores to review agents (AISDLC-8.3) ([1ed0ec0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1ed0ec0a41a476652380191022d9b5500058cec8))
* implement RFC-0006 Design System Governance Pipeline ([e6dfd4c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e6dfd4c3f9efdf4b6ddb219f02131c206dfdcb67))
* **orchestrator:** add backlog template vars + multi-pipeline support ([fd69674](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fd6967475fab54a8af51cfcf95919416cc6a0568))
* **orchestrator:** add BacklogAdapter for admission scoring ([8435d5b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8435d5b27a46551f88065a8004b2b03201517ebe))
* **orchestrator:** cryptographic review attestations for skip-duplicate-CI (AISDLC-74) ([a120071](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a120071720d91545c51b6c91b05a3ffb223d2cf5))
* **orchestrator:** escalate review agent to large-context model + pre-push coverage gate ([a55e17c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a55e17cb52f592ec8eb008c11e6e2942ce02fc2a))
* **orchestrator:** implement rfc-0008 ppa triad integration end-to-end ([522950d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/522950d70b566145feb9718ed88495f09b3e9b9a))
* **orchestrator:** loadMaintainers reader for .ai-sdlc/maintainers.yaml ([1887b7a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1887b7a0957d8b3f0d77a6cdda9aeabe88dab7f6))
* **orchestrator:** non-fatal config warnings instead of throw-on-first-failure ([c99b6a5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c99b6a5e0812af57cd9efbec75b905de75824e18))
* **orchestrator:** priorityInputOverrides on AdmissionCompositeOptions ([93ab906](https://github.com/ai-sdlc-framework/ai-sdlc/commit/93ab90665a7256ef77cdff51a0b21a48274b51be))
* **orchestrator:** recalibrate ppa scoring for backlog tasks via backlog-context ([02e8105](https://github.com/ai-sdlc-framework/ai-sdlc/commit/02e8105ae76152a81e1d9eaa7a24fc3fc37a6ffa))
* **orchestrator:** rfc-0010 phase 1 foundations ([9197a0d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9197a0da89916d9a595289cf493a4918b6f1451d))
* **orchestrator:** rfc-0010 phase 2 worktree pool manager ([554034a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/554034a1da4c24c8d4da2b8e8c710262d51fddaf))
* **orchestrator:** rfc-0010 phase 2.5 model routing + classifier ([12b9750](https://github.com/ai-sdlc-framework/ai-sdlc/commit/12b97508db1874b847d4fb40e210cfbef62f3c1a))
* **orchestrator:** rfc-0010 phase 2.7 harness adapter framework ([847a965](https://github.com/ai-sdlc-framework/ai-sdlc/commit/847a96541f45924f89070c8a106ff83e329d8d12))
* **orchestrator:** rfc-0010 phase 2.8 subscription-aware scheduling ([ea26d40](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea26d40de0f82c06abb70a4c2b920336ee62e6af))
* **orchestrator:** rfc-0010 phase 3 worker pool + merge gate + requeue ([6fe1b75](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6fe1b750cbbad1b4b254f03dd51f96dd84558430))
* **orchestrator:** rfc-0010 phase 4 artifacts + observability ([93a41f1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/93a41f178961047d87aca7f6701ff4e43f301dae))
* **orchestrator:** rfc-0010 phase 6 database isolation ([d44597f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d44597f4aa29330eb7f8c3bd5a1f6a57e89f4d4c))
* **orchestrator:** tier-based agent-role tool defaults — coding/research/meta (AISDLC-79) ([22ffe01](https://github.com/ai-sdlc-framework/ai-sdlc/commit/22ffe011964a65e3c71da49bbb8cad5904b3481c))
* **orchestrator:** wire ClaudeCodeAdapter into security triage ([ddaadf7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ddaadf7743254d1f3afb9cd7d7cb50ac425b271c))
* replace 21 hand-tuned rules with principles + exemplar bank (AISDLC-8.4) ([b02a755](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b02a755e960c98f0b55d2252c0d699e82e9a4e19))
* workflow pattern detection Phase 1 — telemetry collection ([#50](https://github.com/ai-sdlc-framework/ai-sdlc/issues/50)) ([454548e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/454548ebe86b7588dff523e68d128b3c0b283a79))
* workflow pattern detection Phases 2-4 — detection, proposals, artifacts ([e33a303](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e33a303e8f9158076c04361d0d09cd5a6f59c2e9))


### Bug Fixes

* **ci:** review bot no longer 422s on lines outside diff hunks ([b62111f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b62111fc8aa9bda891dfe2538b35b0d669f9dcae))
* **dogfood:** unblock pr 69 ci — return after exit, mock claudecodeadapter ([42c0360](https://github.com/ai-sdlc-framework/ai-sdlc/commit/42c0360759fab3f8bdd86d4867eb300d2135a8c6))
* **orchestrator:** address local review findings for RFC-0008 ([3da537b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3da537b7aa1dd2a8c184414fc65368a3b23c94fe))
* **orchestrator:** convention detector — React naming, multi-test-dir, path aliases (AISDLC-80) ([fdeefe4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fdeefe405f758b703c5bb5ec609c4fea4db2c009))
* **orchestrator:** deflake withmergegate timeout test ([57aa161](https://github.com/ai-sdlc-framework/ai-sdlc/commit/57aa161de32b1631f94b08109667afb3cdce6dd9))
* **orchestrator:** disable git core.quotepath so unicode filenames stage cleanly ([ea27178](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea27178afc6e266cc566b76848c20199790ce0cd))
* **orchestrator:** include staged diff in detectChangedFiles ([b255d7a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b255d7a7c1836eb311c1967549898743097f15a4))
* **orchestrator:** init UX papercuts (AISDLC-78) ([a4303bf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a4303bf7cbf3150f7bff0aa34d2c917088c18c3d))
* **orchestrator:** only stage agent-touched files (drop git add -a) ([0eef249](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0eef249d2bec18253ac4f73562c2771f37975aaf))
* **orchestrator:** pass dispatcher pipeline through; rebase before push ([26c2061](https://github.com/ai-sdlc-framework/ai-sdlc/commit/26c2061ea3f49a7e776cb237613485adb384b4fc))
* **orchestrator:** pin scheduling tests to peak hour to deflake CI ([8e07d24](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e07d2484d5297ce1667d0381f490d2d0f6c7666))
* **orchestrator:** restore HEAD, surface guardrail detail, detect cross-repo writes ([34cdbb2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/34cdbb27a14eb89ebbbaa57533a79e726386c495))
* **orchestrator:** schema-validate attestation predicate + sanitize GITHUB_OUTPUT (AISDLC-74) ([09ccaf3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09ccaf3c66709ae93af06a59d3cfbe617a7281e4))
* **orchestrator:** strip GIT_DIR from all execSync('git ...') sites (AISDLC-72) ([09e7780](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09e7780e121ad26e18ace9f6fb0463ed318a7c64))
* **orchestrator:** unshadow CLI --version listener and cover with integration tests (AISDLC-78) ([db8c4b2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/db8c4b2afa3384d83663997ae02760a6dd12c2da))
* plugin install fixes, quality gate false positives, gitignore deduplication ([cf84f09](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cf84f09cf93aabd8e22acc5e0262a4ed22d4e4e0))
* stop tracking orchestrator/.gitignore — generated at runtime ([909759b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/909759bd3cd7051f0bb2bdcb6696bc2277ec282b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.7.0

## [0.6.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.5.0...orchestrator-v0.6.0) (2026-03-31)


### Features

* add action governance — blockedActions in agent-role.yaml ([#45](https://github.com/ai-sdlc-framework/ai-sdlc/issues/45)) ([eb53342](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eb5334229bfd3f66464c4986efb0c432d1756a3e))
* add automated dogfood pipeline — admission, routing, and PR review workflows ([4583ab6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4583ab65285163ab16e42f140cdd74e87dbfdb9a))
* add pipeline visibility and lint/format to agent context ([8f07b3e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8f07b3ef4bc72c1a3bc48a1ba77e6ab9643420ea))
* add pipeline-level cycle detection ([#41](https://github.com/ai-sdlc-framework/ai-sdlc/issues/41)) ([#42](https://github.com/ai-sdlc-framework/ai-sdlc/issues/42)) ([c730803](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c7308031e4b6f340c1cc195ae876565d0afe6d7d))
* add Slack integration — pipeline visibility and emoji-to-issue trigger ([ec53b7c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ec53b7c7cd9adf834e17c28fb7e45271d1bd6e9a))
* add trust-based source weighting to PPA admission scoring ([c04ca18](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c04ca1836ce35db8f15f363f1efb5262317eefb0))
* add typecheck command to agent prompt to prevent pre-commit failures ([3497c71](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3497c7191bb2c7a5b34e973a68de3fc2986644ae))
* human-readable agent log output instead of raw NDJSON ([685452f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/685452f8559232d187df0a6a0095f017ef4f0fb8))
* stream agent progress via Claude Code stream-json output ([4c5c5b4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4c5c5b4ead16d2238af4809ec1ea1e1ef954767b))
* workflow pattern detection Phase 1 — telemetry collection ([#50](https://github.com/ai-sdlc-framework/ai-sdlc/issues/50)) ([68f36be](https://github.com/ai-sdlc-framework/ai-sdlc/commit/68f36be6e66dd354b483ed2d851993823d544b7b))
* workflow pattern detection Phases 2-4 — detection, proposals, artifacts ([e6ffd6a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e6ffd6aa93cbd9ca27fdb9b2eead4e6f12ed54ac))


### Bug Fixes

* Add missing validation for empty issueBody in SecurityTriageRunner ([#33](https://github.com/ai-sdlc-framework/ai-sdlc/issues/33)) ([#34](https://github.com/ai-sdlc-framework/ai-sdlc/issues/34)) ([9f81e66](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9f81e66dde0950f13272064cb36695cd7c2d8387))
* add real-time observability to Claude Code runner ([bcb2f08](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bcb2f0825f52914fa7b07acd286bbdd97f50dd87))
* address review findings — add schema, audit logging, requireHumanApproval ([e11a79d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e11a79dcacd8ff0f19934e09e18c6e169879a52f))
* Agent should address review findings before human review ([#35](https://github.com/ai-sdlc-framework/ai-sdlc/issues/35)) ([#36](https://github.com/ai-sdlc-framework/ai-sdlc/issues/36)) ([34c7606](https://github.com/ai-sdlc-framework/ai-sdlc/commit/34c7606db4dacdc21875f876f332f8d61bfc4c2a))
* allow review dismissals with documented reason ([c38fa35](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c38fa358d89c6d9d297f68bbb7f4f99fbd008569))
* detect agent commits by diffing against merge-base with main ([5a27dc6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5a27dc66d51c87587f02da1eaa60e46f5fa962b4))
* detect agent-committed changes instead of reporting 'no files modified' ([7b6309d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7b6309d30a0a1a172951ba83cbc542311dc86143))
* only use openshell prefix when provider is explicitly openshell ([e2ea832](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e2ea8324c8de7fb49c16e64bcc21e6d85a4df5e1))
* prevent duplicate .gitignore entries from ensureRuntimeGitignore ([a1ff0fe](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a1ff0fe49681ea1200059e5eefc40e555915361c))
* resolve issue [#29](https://github.com/ai-sdlc-framework/ai-sdlc/issues/29) ([8b74a6d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b74a6dbe9eee88c85fea40269e79c34ceded39c))
* resolve issue [#37](https://github.com/ai-sdlc-framework/ai-sdlc/issues/37) ([a8b0707](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a8b0707fa96b565a049fd8f123535a6eb885a3ca))
* resolve issue [#46](https://github.com/ai-sdlc-framework/ai-sdlc/issues/46) ([6bd9f39](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6bd9f39c84423f688e39f87467c5aea4810e446c))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.6.0

## [0.5.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.4.0...orchestrator-v0.5.0) (2026-03-24)


### Features

* add composite IssueTracker adapter for multi-backend routing ([0cf6a12](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0cf6a12cdb21a0592ff448156ea452c8c3ce3e55))
* add NVIDIA OpenShell sandbox integration ([cac7ab2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cac7ab2000f7a04722a16f21b7ac0bdcfd119a95))
* add security triage pipeline and backlog-drift hooks ([8859bf5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8859bf57a3096ffab98786a6f0d5ddbdf4b4ccfd))
* add test coverage reporting with Codecov ([f31137a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f31137a52f3c6ec317c68eef50403e05b2b1c19e))
* address PPA architectural concerns for RFC readiness ([db00094](https://github.com/ai-sdlc-framework/ai-sdlc/commit/db00094b74ed825dc88ddcee885961f01d9a7e17))
* complete OpenShell integration gaps ([905219a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/905219a77e15ab0c7c0398abb6a3adaf2fa75fe6))
* integrate Product Priority Algorithm (PPA) across all SDKs (AISDLC-7) ([bc4a32d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bc4a32df4de65eb9c853b33e85aac56690092ecf))
* support multiple AdapterBinding resources per repo ([5a0b39e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5a0b39e56dfb4f24be3c1b726b36201cb6cdad42))
* support string issue IDs and config-driven tracker resolution ([56f3c95](https://github.com/ai-sdlc-framework/ai-sdlc/commit/56f3c95326da253a914f54613a3240147911b25c))
* wire OpenShell sandbox into runner and execution pipeline ([84df6fb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/84df6fb9e136147d33ddd3bb842225b4580c337d))


### Bug Fixes

* Add formatIssueRef and issueIdToNumber unit tests (#AISDLC-4) ([#24](https://github.com/ai-sdlc-framework/ai-sdlc/issues/24)) ([5f5f0cb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5f5f0cb3135ac2977780bb099a6ee106e9e316e9))
* backlog adapter, runner lint/format, and gitignore dedup ([#25](https://github.com/ai-sdlc-framework/ai-sdlc/issues/25)) ([ae44805](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ae4480566181b3f715a7365bccff13968fc883ea))
* prevent duplicate .gitignore entries from ai-sdlc init ([957e89f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/957e89feb5a83b99f26cafaa0009b49738849b44))
* resolve TypeScript build errors in test files ([c3cb763](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c3cb763c0c8635ccc243ceb04aadffc9c2ba57a0))
* use config dir path for triage config loading ([eaa3a7f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eaa3a7fdca49ad2959243b0ce52ddf1309a15944))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.5.0

## [0.4.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.3.0...orchestrator-v0.4.0) (2026-03-08)


### Features

* add Backlog.md IssueTracker adapter ([3b1e11c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3b1e11cb4022680fa8cd9e1e24719e57b607bffe))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.4.0

## [0.3.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.2.0...orchestrator-v0.3.0) (2026-03-08)


### Features

* auto-detect coding agents, workspace support, and MCP setup during init ([7d224db](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7d224db1c07035763863298173133ff87354d847))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.3.0

## [0.2.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/orchestrator-v0.1.2...orchestrator-v0.2.0) (2026-03-06)


### Features

* implement RFC-0004 cost governance (phases 1-3) ([34e0e03](https://github.com/ai-sdlc-framework/ai-sdlc/commit/34e0e03a8d01b9a964f71b1096654183c8f6d75f))


### Bug Fixes

* address feedback issues [#3](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3), [#4](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4), [#8](https://github.com/ai-sdlc-framework/ai-sdlc/issues/8), [#9](https://github.com/ai-sdlc-framework/ai-sdlc/issues/9), [#10](https://github.com/ai-sdlc-framework/ai-sdlc/issues/10) ([0efc9dd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0efc9dd78eb1ab1ebfe93507b74650ca6b687926))
* **orchestrator:** use createRequire for better-sqlite3 in ESM context ([d67464a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d67464adf454f4c96c460f96979612ca3fa72609))
* resolve all lint and format errors across codebase ([27526fa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/27526faef49fec6fabca3cfdbb11994721866e90))
* resolve workspace:* leak and invalid init templates ([68404b7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/68404b7e92687b558e0e842a3642ddc52613698b))
* sync Go SDK schemas with canonical spec and add publishConfig to packages ([78283b3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/78283b35b2c6986f30e35f92a5ddf01c8e3b3462))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.2.0

## 0.1.2

### Patch Changes

- e37c98a: Fix validation error messages, add validate command, wire gate check runs, and load config into MCP advisor
- Updated dependencies [e37c98a]
  - @ai-sdlc/reference@0.1.2
