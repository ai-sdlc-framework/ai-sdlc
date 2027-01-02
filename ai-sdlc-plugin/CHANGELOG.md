# Changelog

<!-- CHANGELOG is maintained by release-please. Do NOT manually add an
     Unreleased section — release-please accumulates all changes from
     conventional-commit messages and prepends a dated section when the
     rolling release PR lands. See docs/operations/release-flow.md. -->

## [0.61.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.60.0...ai-sdlc-plugin-v0.61.0) (2027-01-02)


### Features

* next-step instructions fit any CLI and a run keeps the CLI it started with (AISDLC-1919) ([#4531](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4531)) ([ad43f4c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ad43f4c382284a10843a6d98cf0ce878d53c7f81))
* **pipeline-cli:** a driver runs one task in Codex, one sandboxed process per agent (AISDLC-1920) ([#4533](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4533)) ([c20db1f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c20db1f346da4d5a22b0c0088cba614db6a1c33d))
* **pipeline-cli:** nine checks prove a Codex review, stored as a trial that does not count (AISDLC-1921) ([#4546](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4546)) ([a87e1c4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a87e1c4e265712ce8446d3367dace355d33bfb15))
* **pipeline-cli:** only a notice that needs action wakes the planner (AISDLC-1969) ([#4520](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4520)) ([c6cc74e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c6cc74ec42d2bba231624ea2e4200f4d7fb80582))
* **plugin:** refuse extension writes through the control service to every session (AISDLC-1911) ([#4530](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4530)) ([e17a9c2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e17a9c2f8d18d609d0c65d98f7f7012857592b30))


### Bug Fixes

* **pipeline-cli:** a compaction rebuilds the session load ledger before the retrieval (AISDLC-1926) ([#4538](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4538)) ([b519bb1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b519bb1b01c104197d0fa42a67957e771be68d22))
* **plugin:** close the redaction and key guard gaps (AISDLC-1980) ([#4636](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4636)) ([3a7ab80](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3a7ab80591a352458d0e75723064cedcc04e3e8b))
* **plugin:** secrets never reach a session through tool output (AISDLC-1975) ([#4525](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4525)) ([9f1cb75](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9f1cb759930b30510acd5f2c5728366a76b3738e))

## [0.60.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.59.0...ai-sdlc-plugin-v0.60.0) (2026-12-30)


### Miscellaneous

* **ai-sdlc-plugin:** Synchronize node-packages versions

## [0.59.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.58.0...ai-sdlc-plugin-v0.59.0) (2026-12-30)


### Features

* add a checked Codex model table to model-routing.yaml (AISDLC-1917) ([#4452](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4452)) ([5329e01](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5329e01645db5cbd4b433535be730e9762f6de18))
* code writes one permanent record per agent run (AISDLC-1901) ([#4453](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4453)) ([38e342f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/38e342f55b198f452391fcc2dd2f8a334aa17a3c))
* **dogfood:** triage says which scores rest on defaults (AISDLC-1866) ([#4407](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4407)) ([ee2a541](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ee2a541c33e012a50c7a62bd374b1c6938303fc3))
* fix(hooks): a planner reenter request works from any dispatch working directory (AISDLC-1827) ([#4342](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4342)) ([772d41f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/772d41fdd57f94725f64013d221bbf811946311d))
* guards read Claude Code and Codex tool calls through one adapter (AISDLC-1916) ([#4458](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4458)) ([26d2724](https://github.com/ai-sdlc-framework/ai-sdlc/commit/26d2724e970cb8413026c4154de2bc84922d6526))
* **pipeline-cli:** a preflight, doctor checks and one install procedure for Codex (AISDLC-1918) ([#4493](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4493)) ([16f28e5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/16f28e5abbb04476b1e7ad4b92289149bca3da2b))
* **pipeline-cli:** no full local test run starts by itself here (AISDLC-1830) ([#4313](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4313)) ([fe150d7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fe150d7c9044e39ae94edc903c2a52ead5b94e6d))
* **plugin:** one generator writes the Codex plugin from the Claude Code plugin (AISDLC-1915) ([#4484](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4484)) ([93e97d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/93e97d20361afa80b98ef94426eacdfa009822c7))
* record proposed tasks and list them until filed or dropped (AISDLC-1774) ([#4426](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4426)) ([a76663f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a76663fc75dc5ec23ee2e331f87169a85a1122a6))
* reviewers look at screenshots of the desktop app before a change to it lands (AISDLC-1855) ([#4423](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4423)) ([451decd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/451decde744988636a3fd8065985af086aec97f9))
* send back once a planner reply with an unrecorded recommendation (AISDLC-1798) ([#4441](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4441)) ([c2055ca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c2055caf003bc5e6de74b3419a2f4a91e141d427))


### Bug Fixes

* a planner message dispatch cannot read is not filed as an escalation (AISDLC-1831) ([#4361](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4361)) ([fefba7b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fefba7bb63f8abb3f6bc3374cda80c8770b052e1))
* **plugin:** refuse an unreadable Codex call in every untrusted run (AISDLC-1965) ([#4476](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4476)) ([2a091c5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2a091c51617e64b875b0d4d6b8ee0bdc840b8832))

## [0.58.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.57.0...ai-sdlc-plugin-v0.58.0) (2026-12-28)


### Features

* **orchestrator:** setup sets the session loadouts (AISDLC-1783) ([#4310](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4310)) ([54cbd55](https://github.com/ai-sdlc-framework/ai-sdlc/commit/54cbd552ddcc1c90ec40b6431676149ae8fb89a7))
* **pipeline-cli:** a fork PR a maintainer approved merges when its checks are green (AISDLC-1758) ([#4094](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4094)) ([f4f671a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f4f671a8bcc4da434ba96bbd9d8f22abc26eeb73))
* rebuild and restart the control service and desktop app when main changes (AISDLC-1768) ([#4150](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4150)) ([afaedcb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/afaedcb45fde2960da4b383295dc93c19f7e74b6))
* record the counter-argument of a recommendation and show it on the Decisions screen (AISDLC-1767) ([#4151](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4151)) ([7293664](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7293664eff21e7873d79d9a3ad0af4c7cee334e6))
* the facts of a decision draft are generated from commands (AISDLC-1752) ([#4215](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4215)) ([0c52863](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0c52863f993c7363c26c436626752e1f3fbf5a84))
* wait for main when a check is red outside the task change (AISDLC-1751) ([#4114](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4114)) ([8c61139](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8c61139fb1fb56cc3022d670a4d097235d814dd1))


### Bug Fixes

* **pipeline-cli:** a planner-ordered round can resolve a rebase conflict (AISDLC-1788) ([#4188](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4188)) ([3430a67](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3430a67a59508ae59a8eca2868fac985eb8f3466))
* **pipeline-cli:** keep evidence ledgers valid when quoted code moves (AISDLC-1784) ([#4192](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4192)) ([70a855d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/70a855d82bf4a601f3ad8791513fd79c0d60646a))
* **pipeline-cli:** the caller check recognises a registered session on Windows (AISDLC-1807) ([#4229](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4229)) ([0b84f33](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0b84f33b46a27456e696697c9db88dc9d653a042))
* **plugin:** refuse a second pull request before it opens (AISDLC-1799) ([#4207](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4207)) ([779d671](https://github.com/ai-sdlc-framework/ai-sdlc/commit/779d671214c40d991e2bc35a3f2a921c8df4a308))
* **plugin:** run the shipped cli-context and report a dead hook (AISDLC-1766) ([#4117](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4117)) ([54b1fa4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/54b1fa48664f1904426c0417a84de5787ac9e9a0))
* **plugin:** the approval guard reads redirects, heredocs and gh alias (AISDLC-1789) ([#4186](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4186)) ([55c968a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/55c968a60215a9e06a87ee9cab2af630fbc44550))
* the Codex reviewers receive the project conventions (AISDLC-1786) ([#4206](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4206)) ([e8474ed](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e8474ed073c0b0fe05008b1b7fec3ce9a0ff6bbb))
* the staged review trial completes its runs and reports a stall (AISDLC-1787) ([#4197](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4197)) ([db52724](https://github.com/ai-sdlc-framework/ai-sdlc/commit/db52724b74dd2ccb6961c8c5091446ba1bf45a40))

## [0.57.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.56.1...ai-sdlc-plugin-v0.57.0) (2026-12-26)


### Features

* every new decision has real options and a recommended one (AISDLC-1765) ([#4111](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4111)) ([c72b1b2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c72b1b21eb8f4dd382ec3c40d60462733badaaa1))
* **pipeline-cli:** check decision links, option effects and undo cost in ledgers (AISDLC-1744) ([#4108](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4108)) ([d85c64f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d85c64fc3a14514d131e8ed7310c700b60e634f1))


### Bug Fixes

* **pipeline-cli:** a pinned executor is started once (AISDLC-1730) ([#4037](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4037)) ([20fd754](https://github.com/ai-sdlc-framework/ai-sdlc/commit/20fd75447c0ff74171463ab1c25f342d955573a2))
* **pipeline-cli:** dispatch takes a planner brief only after it is confirmed (AISDLC-1724) ([#4018](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4018)) ([e6baf00](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e6baf00c63a1f3951cbade3bd2e1a023f7a1ce9b))
* **pipeline-cli:** generated commits name no fixed model (AISDLC-1732) ([#4069](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4069)) ([6be46b1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6be46b132e9e30e81c3c3bda38f5d07786586e06))
* **pipeline-cli:** store decision notices until the planner has read them (AISDLC-1753) ([#4059](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4059)) ([47ee640](https://github.com/ai-sdlc-framework/ai-sdlc/commit/47ee640a66a432312beeeb77f54df148ed9fbc2b))
* **plugin:** a hierarchy session keeps the model it was started with (AISDLC-1741) ([#4077](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4077)) ([854f791](https://github.com/ai-sdlc-framework/ai-sdlc/commit/854f7917efe00d850a6f33181fa0658e8cd274db))
* **plugin:** a receipt that arrives before the send is recorded counts (AISDLC-1728) ([#4017](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4017)) ([89820b5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/89820b53e2bfb15a8745fc2dc601629d24862311))

## [0.56.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.56.0...ai-sdlc-plugin-v0.56.1) (2026-12-24)


### Bug Fixes

* an executor records its RESUME HERE text through handoff write (AISDLC-1718) ([#3968](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3968)) ([034f55b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/034f55b252be8a60d0ee5814a026c95733e7120f))
* **pipeline-cli:** run the CLI of the restarted session's plugin version (AISDLC-1709) ([#3954](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3954)) ([c668218](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c668218c06025293974170a319422307ba128f1e))
* **plugin:** command blocks get CLI variables without an earlier shell (AISDLC-1714) ([#3960](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3960)) ([c477ce2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c477ce2595d81644f0369b28bd27e9aedbc3c7a4))
* the watchdog sends the planner one message per report (AISDLC-1711) ([#3959](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3959)) ([2f730c4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f730c4426dba1373225d003ccae6ca310cb0578))

## [0.56.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.55.0...ai-sdlc-plugin-v0.56.0) (2026-12-23)


### Bug Fixes

* **plugin:** session rotation clears when the plugin store is full (AISDLC-1704) ([#3929](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3929)) ([dd82aaf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dd82aafc8b26c62454de253a316bdd7bb1e436cf))

## [0.55.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.54.0...ai-sdlc-plugin-v0.55.0) (2026-12-23)


### Features

* one trace id per task run in logs, timings and board events (AISDLC-1694) ([#3907](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3907)) ([9f7f86e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9f7f86e730ccf88d997199d66adfd16f4350a21b))


### Bug Fixes

* a finished or waiting executor goes idle without an alert (AISDLC-1689) ([#3895](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3895)) ([f332674](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f33267450199b361de4690755f40f9380a5af1a3))
* **hooks:** name the allowed memory folder when refusing a memory write (AISDLC-1676) ([#3830](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3830)) ([41a393f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/41a393ff7db8336467c335641391035db5e4e4cb))
* **hooks:** tell the planner at once about a dirty parent checkout (AISDLC-1678) ([#3861](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3861)) ([6acd694](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6acd694fcf71b9ee7648f4e1fe94026f0fcab301))
* **plugin:** fold notices while one is undelivered (AISDLC-1682) ([#3877](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3877)) ([c9f8ef1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c9f8ef1724ea1d0fc97379aab3475a5a03cda83d))

## [0.54.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.53.0...ai-sdlc-plugin-v0.54.0) (2026-12-22)


### Features

* **pipeline-cli:** report disk growth and bound kept worktree output (AISDLC-1646) ([#3720](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3720)) ([2db3b1e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2db3b1e2a0227d0fcd148eba7af359c58a13ca27))
* **pipeline-cli:** store the decision draft and show it on the Decisions screen (AISDLC-1664) ([#3774](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3774)) ([491e817](https://github.com/ai-sdlc-framework/ai-sdlc/commit/491e817245a125f41ab06e18792f701a4403b2b6))


### Bug Fixes

* **pipeline-cli:** fold repeat unclassified escalations into the open one (AISDLC-1655) ([#3736](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3736)) ([6f7ea23](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6f7ea236233a1bd3dc8b4a07deb3b74065957451))

## [0.53.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.52.0...ai-sdlc-plugin-v0.53.0) (2026-12-17)


### Features

* **control-service:** in-app session terminal and a Detach button (AISDLC-1566) ([#3655](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3655)) ([e726e10](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e726e103ee74f60fcd8fd8b4a3fdb1a53c56a32e))
* **control-service:** write actions behind an executor hook rule (AISDLC-1565) ([#3587](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3587)) ([65eb0b8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/65eb0b8d4dcd857c7c65ed81153df7f0e8134fc9))
* **pipeline-cli:** answer executor permission prompts by hook, never wait (AISDLC-1549) ([#3425](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3425)) ([458f0a1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/458f0a14e11a7e33a76af4d9626a4315909cf3ba))
* **pipeline-cli:** cli-context create --propose for unknown terms (AISDLC-1539.5) ([#3426](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3426)) ([1da50c3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1da50c3e4b52a069f452bc107e78158992822041))
* **pipeline-cli:** context-hygiene vocabulary report (AISDLC-1539.6) ([#3427](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3427)) ([4cd810d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4cd810d3b875e06553c41f55db1c5e5e5c614e2f))
* **pipeline-cli:** planner orientation is one budgeted cli-hierarchy orient call (AISDLC-1546) ([#3433](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3433)) ([1c82970](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1c82970fae0921d78b6a42d71c1cd79c9ae0c812))


### Bug Fixes

* **hooks:** planner rotation uses one handoff path, the latest reply and one prompt (AISDLC-1575) ([#3522](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3522)) ([f6199e7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f6199e7dbe479b190f809422ebcc0d24070c2de0))
* **hooks:** refuse tmux kill-server and kill-session without a private socket (AISDLC-1611) ([#3610](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3610)) ([1db17ae](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1db17aeeba30b5856559f46a27883528349da921))
* **hooks:** scope the SessionStart frame rules to the hierarchy role (AISDLC-1544) ([#3430](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3430)) ([61c9551](https://github.com/ai-sdlc-framework/ai-sdlc/commit/61c955117621d731c83dbee1fc5af25d3775c3e9))
* **pipeline-cli:** bound status --json and drain stdout on exit (AISDLC-1550) ([#3440](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3440)) ([e3a6b9a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e3a6b9a0f7e698ebbe9368f575d6229b7810656a))
* **pipeline-cli:** one self-closing tick-failure record and a per-step tick log (AISDLC-1577) ([#3498](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3498)) ([298f247](https://github.com/ai-sdlc-framework/ai-sdlc/commit/298f2476b37976d425120bbb4a328d35b2c55c73))
* **pipeline-cli:** split an oversized reviewer prompt into parts (AISDLC-1589) ([#3529](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3529)) ([d50bb14](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d50bb147f4af8ece31584429f8a1a60839606d15))
* resolve a conflicted task PR in one push that carries its verdict (AISDLC-1595) ([#3554](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3554)) ([3bb7b36](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3bb7b365ff5e8b94a8c42b73ba17eb1fb5e10d6a))

## [0.52.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.51.0...ai-sdlc-plugin-v0.52.0) (2026-12-10)


### Features

* breach episode wakes the dispatch model, with digest section and status line (AISDLC-1533) ([#3410](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3410)) ([27a800c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/27a800c19bcb8e5ad113cabd6406961d747eae96))
* **pipeline-cli:** flow KPI mitigations, two dispatch actions and planner requests (AISDLC-1534) ([#3413](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3413)) ([203dbb8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/203dbb88d8effa527936614c5c35ea58760dcf9a))
* **pipeline-cli:** land envelope PRs and dependabot lockfile follow-ups (AISDLC-1548) ([#3417](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3417)) ([20aff15](https://github.com/ai-sdlc-framework/ai-sdlc/commit/20aff151a12946b4888b0006b965483853d7c032))
* push watchdog gaps to the planner with a confirmed delivery (AISDLC-1525) ([#3406](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3406)) ([921f25b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/921f25baf9a4c9e4e3294f2adb23b963977c2d74))


### Bug Fixes

* down finished dynamic executors with a stale pane, never re-task them (AISDLC-1543) ([#3401](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3401)) ([09787f8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09787f8c349a8167552dbbb9733538006d5ee39a))
* **hooks:** show the hooks build each dispatch host loaded (AISDLC-1541) ([#3404](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3404)) ([7d6feee](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7d6feee6a97ba5d00a519f36e0d2cb2f27db9bd1))

## [0.51.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.50.0...ai-sdlc-plugin-v0.51.0) (2026-12-09)


### Features

* An executor escalation checks whether its requested action is already done, and routes actions the planner can take to the planner instead of the operator (AISDLC-1509) ([#3348](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3348)) ([6655e26](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6655e265c1d39235c25cbbd7869daa61fc20bae1))
* count ids in status and hide finished briefs (AISDLC-1537) ([#3371](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3371)) ([777d040](https://github.com/ai-sdlc-framework/ai-sdlc/commit/777d0405bddba0048a23b70c3c01ea07ec781673))
* **hooks:** planner resolves class (a)/(b) RFC Open Questions by rubric (AISDLC-1506) ([#3323](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3323)) ([4a96fb5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4a96fb51199560cdb001b1471a515cfa24bfeebc))
* trim the default handoff read view (AISDLC-1535) ([#3372](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3372)) ([5b6e66e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5b6e66ea583c421deeb01079d1366a7fb743d874))


### Bug Fixes

* **hooks:** pin dispatch module board-dir and work-dir to the project (AISDLC-1514) ([#3327](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3327)) ([c189a6b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c189a6bc3b75022468072d51b1f1e29fdd2eb3da))
* **hooks:** report a rejected or signalled reenter run truthfully (AISDLC-1507) ([#3344](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3344)) ([f709204](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f709204cbfc4dc3db0eb64053588b789873a74fb))
* **hooks:** scope plugin-store keys per project and re-check queued control lines (AISDLC-1517) ([#3328](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3328)) ([1e0677f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1e0677f3ac9bb65e1b3f537db927920bb3295391))
* **pipeline-cli:** drop finished claims and wait for the reconcile lock (AISDLC-1518) ([#3329](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3329)) ([143ee4c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/143ee4ca487142c16741de35ae082308c3b50f27))
* **pipeline-cli:** worktree sweep keeps unsaved work and logs every removal (AISDLC-1519) ([#3330](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3330)) ([19edc53](https://github.com/ai-sdlc-framework/ai-sdlc/commit/19edc5312cf6ca8fb97b7b25ff55785cc1d17504))
* **plugin:** reply exactly once to every reenter request the dispatch host receives (AISDLC-1498) ([#3281](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3281)) ([5425d5c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5425d5c003ddd6213ce8c4ad1253fe8a46a65af2))
* point the planner at its handoff and hold the reload byte budget (AISDLC-1536) ([#3370](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3370)) ([06cf914](https://github.com/ai-sdlc-framework/ai-sdlc/commit/06cf9146c7fb1e72de173eead78e3b685bbba150))

## [0.50.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.49.0...ai-sdlc-plugin-v0.50.0) (2026-12-01)


### Features

* **hooks:** enforce context profile maxInjectionsPerNTurns cap (AISDLC-1493) ([#3272](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3272)) ([80deb27](https://github.com/ai-sdlc-framework/ai-sdlc/commit/80deb279db4b04da05bc1d2256264c1d859eaf04))
* **hooks:** fire decisionPoint on task, decision and RFC filing (AISDLC-1492) ([#3273](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3273)) ([77f4b09](https://github.com/ai-sdlc-framework/ai-sdlc/commit/77f4b095208f3fc42489ce9d419dcce7fea6b8be))
* **pipeline-cli:** record an outcome row for every knowledge query (AISDLC-1494) ([#3275](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3275)) ([a74bb61](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a74bb61c029b4bbd1d2778d6c48198bffde8ce60))
* **pipeline-cli:** warn when a filing cites no knowledge entry (AISDLC-1495) ([#3277](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3277)) ([3a8b11d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3a8b11d252dfcf211b02d6ab32d1770fe75a4bf2))

## [0.49.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.48.0...ai-sdlc-plugin-v0.49.0) (2026-12-01)


### Features

* **pipeline-cli:** deliver the digest of questions settled without the operator (AISDLC-1446) ([#3234](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3234)) ([9ae75b3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9ae75b3d7df4c6f1aa526b5f06db2ddaf3e5fc1c))
* **pipeline-cli:** record the recommended option of a question (AISDLC-1447) ([#3233](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3233)) ([1adbad1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1adbad135dca67bcf98acab8d1655ee311757aa3))
* **plugin:** run a planner reenter request from the dispatch host (AISDLC-1488) ([#3240](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3240)) ([99bf8b4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/99bf8b4be0888c08dc42100c00d8aac26a4d5385))
* **reference:** run operator-question.auto-answer in shadow with labels (AISDLC-1445) ([#3248](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3248)) ([dcdcc03](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dcdcc03816ad28068537598c1b1706ea8e1cbf22))


### Bug Fixes

* **plugin:** make README recovery command work in the operator's shell (AISDLC-1393) ([#3257](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3257)) ([fb8b28b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fb8b28b0fb0c6d61375c57e895a650083d11c5eb))
* **plugin:** name a rejected tick run instead of exit code 1 (AISDLC-1479) ([#3242](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3242)) ([a626cf8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a626cf85991319d0ac4147e31acca971cfc8fcd8))

## [0.48.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.47.0...ai-sdlc-plugin-v0.48.0) (2026-11-30)


### Features

* **pipeline-cli:** cli-context create, list and get through the KnowledgeStore (AISDLC-1470) ([#3202](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3202)) ([7688032](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7688032ba0744376e46ab24e86d6a2110866ce78))


### Bug Fixes

* **plugin:** gate rotation on code-run handoff write; flag stale handoffs (AISDLC-1466) ([#3181](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3181)) ([81fd05c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/81fd05cb0ee9a6b553bd8643c6a46ae404653c82))

## [0.47.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.46.0...ai-sdlc-plugin-v0.47.0) (2026-11-28)


### Features

* **hooks:** run a background knowledge sync at session start (AISDLC-1460) ([#3139](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3139)) ([e614097](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e614097fa1e2854f3392e1909426b6cbee79a2f3))
* **pipeline-cli:** check decision facts with an evidence ledger (AISDLC-1451) ([#3155](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3155)) ([b585650](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b585650a55c1d2f24a61ee6511de7de122ce8e02))
* **pipeline-cli:** gate questions, decisions and RFC resolutions on evidence (AISDLC-1452) ([#3162](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3162)) ([f1b7beb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f1b7bebee21fe24b99a9944b35d4198b3a346277))
* **plugin:** decision rubric verifies every unchecked claim first (AISDLC-1431) ([#3145](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3145)) ([0ef677c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0ef677cac9029c72d58bd2d73d62799ee5aff24a))
* **plugin:** gate operator questions at AskUserQuestion (AISDLC-1443) ([#3149](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3149)) ([d70fbaf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d70fbafa2b4ae0221ec3e9caabdd1b2433ee9645))


### Bug Fixes

* **pipeline-cli:** dependency preflight reads origin/main for a just-merged dependency (AISDLC-1450) ([#3128](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3128)) ([fea2759](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fea2759cc769bf9de70704fdb069f9c602f39c0c))
* **pipeline-cli:** never clear or restart a session before its handoff is proven (AISDLC-1448) ([#3150](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3150)) ([e6f8f3b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e6f8f3b601510afac1c939c0a98ad6b43b3421ee))
* **pipeline-cli:** refuse unattributed decision answers (AISDLC-1405) ([#3104](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3104)) ([d350f4d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d350f4de46b9075c76b0ae6fee090c5345333d96))
* **pipeline-cli:** send a conflicted routed PR back to an executor (AISDLC-1454) ([#3135](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3135)) ([a17b44e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a17b44ee85c87e398a8c6b7622cdb0c3b6ec3452))
* **pipeline-cli:** send reaches a relaunched session or fails loudly (AISDLC-1392) ([#2964](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2964)) ([90eff7b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/90eff7b9604ed9721fa113883e07a9e678833444))
* **pipeline-cli:** stop pane and raw-socket delivery, add receipts (AISDLC-1464) ([#3161](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3161)) ([916e065](https://github.com/ai-sdlc-framework/ai-sdlc/commit/916e06571f84004555c9135fa765d657c3fc00f5))
* **plugin:** resolve-pipeline-cli.sh never exits non-zero silently (AISDLC-1389) ([#3167](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3167)) ([e6fcb24](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e6fcb2402742072e0e2ac6cbaa07cd7de0a1329a))
* **plugin:** start the MCP server through a launcher that waits for runtime deps (AISDLC-1398) ([#3173](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3173)) ([09d9775](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09d97754431eea8f93d33e334af957fc60f7dc0f))

## [0.46.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.45.0...ai-sdlc-plugin-v0.46.0) (2026-11-27)


### Features

* **orchestrator:** ask once whether agents may merge (AISDLC-1384) ([#3096](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3096)) ([ef248e0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ef248e00b2b50a59e056afdc2b8b1a58398f2503))
* **plugin:** escalate dependency limits to the operator (AISDLC-1438) ([#3074](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3074)) ([62b7906](https://github.com/ai-sdlc-framework/ai-sdlc/commit/62b7906b3d2ec0256e48d522cd3a26d1e81f401e))


### Bug Fixes

* **plugin:** take the install lock with noclobber, not mkdir (AISDLC-1423) ([#3049](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3049)) ([661781d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/661781db027298aa6838c4e8cefe8523474e70c5))

## [0.45.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.44.0...ai-sdlc-plugin-v0.45.0) (2026-11-26)


### Features

* **pipeline-cli:** add knowledge.backend registration seam (AISDLC-1421) ([#3021](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3021)) ([535c025](https://github.com/ai-sdlc-framework/ai-sdlc/commit/535c025072afebde4b79457ac78a150b67faf8b7))
* **pipeline-cli:** poll on the slow interval while the webhook is healthy (AISDLC-1379) ([#2955](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2955)) ([9a907c6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9a907c6e9149c0bd7347affd09ba0b6f8de81ab6))


### Bug Fixes

* **pipeline-cli:** stop six false planner escalations (AISDLC-1382) ([#3001](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3001)) ([117bfcc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/117bfcc3dbd02c5d5dbacd5e0d57fddac0dedda0))

## [0.44.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.43.0...ai-sdlc-plugin-v0.44.0) (2026-11-22)


### Features

* **hooks:** leaseOnOwnBranch allows a fix task to lease push the PR head branch (AISDLC-1363) ([#2896](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2896)) ([f3bd120](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f3bd120d1e4c8e7bda072640a26a8467d067626a))
* **orchestrator:** doctor fails loudly on a missing prerequisite (AISDLC-1356) ([#2892](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2892)) ([e5b835a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e5b835a5e97aa480600d36e77401919ef806955e))
* **pipeline-cli:** heartbeat reports last tick result, module runs recorded CLI (AISDLC-1358) ([#2882](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2882)) ([db953ab](https://github.com/ai-sdlc-framework/ai-sdlc/commit/db953ab2f1e0d8afde1567f9e7c538b222403f76))
* **pipeline-cli:** planner steps down the strength order when fable is unavailable (AISDLC-1364) ([#2900](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2900)) ([687e0d5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/687e0d596953d4fa0cd233eea78b9c843079b772))
* **pipeline-cli:** up and status name every missing piece, STALLED only when late (AISDLC-1357) ([#2891](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2891)) ([456e8d3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/456e8d3f79962bf869a68293dfcdbfcc548ba922))
* **plugin:** resolve plugin via project install entry, doctor flags stale (AISDLC-1327) ([#2844](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2844)) ([9887b5d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9887b5d0879727e3011792f57a0ebb72826bb08f))


### Bug Fixes

* **pipeline-cli:** name the installed CLI, not a path inside this repo (AISDLC-1359) ([#2894](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2894)) ([14959aa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/14959aa7ce36cb5b0b435b002a64af7dda9a39a1))
* **pipeline-cli:** re-run a reviewer alone when its transcript lacks the nonce marker (AISDLC-1335) ([#2849](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2849)) ([4919c82](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4919c820a86fa289575e66517d19c7a44c095871))
* **pipeline-cli:** spawn agents by registered names, state real review count (AISDLC-1369) ([#2911](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2911)) ([ea5d901](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea5d9015d27de3a3a21b8b8c2fdb258029fa8e57))
* **pipeline-cli:** standalone first push is plain and a new PR marks the stale summary (AISDLC-1365) ([#2903](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2903)) ([86295bb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/86295bbb26160c220342a0da25fe92340581f3ca))
* **plugin:** a reviewer harness failure is never counted as a verdict (AISDLC-1333) ([#2846](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2846)) ([aad0772](https://github.com/ai-sdlc-framework/ai-sdlc/commit/aad0772b15f57338acc0f0160889b20b7e1dde80))
* **plugin:** command preambles never fall back to a missing plugin folder (AISDLC-1326) ([#2842](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2842)) ([57c92d4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/57c92d4a2075e1a59ceeb6e31b705a3a3bf8c149))
* **plugin:** one-line execute blocks, MCP cache recovery banner, macOS shell note (AISDLC-1370) ([#2917](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2917)) ([9fe938a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9fe938a224996d91803f73215cdc63a84e9bf918))
* **plugin:** read the plugin root through text Claude Code substitutes (AISDLC-1367) ([#2908](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2908)) ([4a34c74](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4a34c74687116a1583c7f55f5a74b7774a4a8bcb))
* **plugin:** reviewers write only to the task and worktree named in their prompt (AISDLC-1334) ([#2850](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2850)) ([b689f33](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b689f33e1a7bb14cdb739c8bfbeea629bb03af0f))

## [0.43.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.42.0...ai-sdlc-plugin-v0.43.0) (2026-11-19)


### Features

* **hooks:** protect build and agent files, ignore untrusted allowlist (AISDLC-1276) ([#2677](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2677)) ([1ffab4a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1ffab4a1a4cb4fcfa0d5e106af86e88cc8ead478))


### Bug Fixes

* **hooks:** write subagent markers to the task worktree (AISDLC-1260) ([#2628](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2628)) ([abdea96](https://github.com/ai-sdlc-framework/ai-sdlc/commit/abdea968e330eabae9f8a3d1fdb45e19e20cd562))
* **orchestrator:** drop removed attestation-sign script from adopter pre-push hook (AISDLC-1261) ([#2633](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2633)) ([c2bf663](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c2bf6638c947662b82ec64a526e08be9f89b6930))
* **plugin:** check runtime dependency versions against plugin pins (AISDLC-1271) ([#2662](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2662)) ([5a0bbae](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5a0bbae30966ce905d9e1050ea7057572f5df3e6))

## [0.42.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.41.0...ai-sdlc-plugin-v0.42.0) (2026-11-09)


### Miscellaneous

* **ai-sdlc-plugin:** Synchronize node-packages versions

## [0.41.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.40.0...ai-sdlc-plugin-v0.41.0) (2026-11-08)


### Features

* context profiles schema, role defaults and change path (AISDLC-781) ([#2276](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2276)) ([a0dbd7e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a0dbd7e67f2e189df4de7cd842c8502d60ff4a46))
* data-room read-only root, write denial and protected partition (AISDLC-787) ([#2261](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2261)) ([251e591](https://github.com/ai-sdlc-framework/ai-sdlc/commit/251e5912ce677e52b542a8c2ba883d5224869add))
* emit the fixed prefix at SessionStart; shrink planner.md and CLAUDE.md (AISDLC-1152) ([#2293](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2293)) ([bdef1c2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bdef1c2f0011a32dad110d48d334d6baeaeef667))
* hook-env-hygiene doctor check and parent-checkout escalations (AISDLC-1129) ([#2268](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2268)) ([5a94c66](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5a94c66ab16772dd3c9b0ff13a2139ae1e492689))
* **hooks:** deny release source kind for executor sessions (AISDLC-717) ([#2509](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2509)) ([88f502a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/88f502aac7c523ae1348a81797efaa78598aaa47))
* **hooks:** executor module publishes executor state to the board (AISDLC-1216) ([#2483](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2483)) ([c328a7e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c328a7e4c75bdde6ded1488cf32149d502ac5e8c))
* one-command first-run setup (AISDLC-1178) ([#2412](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2412)) ([161ed6d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/161ed6ddabd9e7ec3877220b67ec2ca8ad0cdabf))
* **pipeline-cli:** --file writes decision events through cli-file from the parent (AISDLC-1161) ([#2303](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2303)) ([70870d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/70870d2b460e4228831364826763e1307629f66e))
* **pipeline-cli:** cut over to the verdict check, drop v6 gate (AISDLC-1172) ([#2399](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2399)) ([ed94201](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ed942013c1fe1bb81418681d6b44e20541c74427))
* **pipeline-cli:** harden attestation leaf binding, nonce required for independent (AISDLC-701) ([#2542](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2542)) ([27f129b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/27f129b1d545e956db1902dde7795b012cae583f))
* **pipeline-cli:** next-step runs verification itself, delete test waiver (AISDLC-1086) ([#2256](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2256)) ([c70e9fb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c70e9fba7fec32bffd88ce46640d1144b5b54823))
* **pipeline-cli:** rotate at configured thresholds and carry pending asks (AISDLC-1163) ([#2307](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2307)) ([9d6beea](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9d6beea678460b0a26dbeca73f4de4f31f6add82))
* **pipeline-cli:** route planner reports to the planner (AISDLC-1190) ([#2414](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2414)) ([da25d1d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/da25d1d2649d52db7e333885b847f6d0ee775aca))
* **pipeline-cli:** tick sweeps closed, no-PR and stale worktrees (AISDLC-1108) ([#2272](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2272)) ([dee9b4f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dee9b4fc6724c7f1bb86b803afd3301c40897e24))
* **pipeline-cli:** usage ingest is single-instance and spaced out (AISDLC-1191) ([#2411](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2411)) ([2cd45a9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2cd45a9fe59343df9e58b46da5a11242634db55f))
* **pipeline-cli:** verdict record for untrusted PRs via clean-room artifact (AISDLC-1171) ([#2341](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2341)) ([d552650](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d552650b4d6fa5e243efc3bf87f07f8d915708c3))
* **pipeline-cli:** verdict record, atomic verdict ref push and OQ-8 fence (AISDLC-1168) ([#2333](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2333)) ([f7f4ac0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f7f4ac01e9379ed56a44a93ba7dbe103406ac81c))
* planner rotation runs the handoff routine as a model turn before the clear (AISDLC-1159) ([#2302](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2302)) ([73ff66a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/73ff66af5fa7873f19dfe13f4e3a54dded0364f4))
* **plugin:** wire RFC-0053 surfacing hooks (AISDLC-779) ([#2255](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2255)) ([b373bd1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b373bd16698c8b6cea8f8ac172db8cb4f3b15a63))


### Bug Fixes

* consume rotate wakes in executor module, skip unclaimable spawns (AISDLC-1121) ([#2266](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2266)) ([c6a9d8e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c6a9d8e53f65dfecafebe9e168636c7eababe9de))
* hook signer binds the workflow digest and ship classifies push failures by cause (AISDLC-1164) ([#2314](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2314)) ([b5567d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b5567d2ac6f5aea48f200c8d9edc1d5630f66ec1))
* **hooks:** hierarchy module registers without a process global (AISDLC-1205) ([#2442](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2442)) ([0704bcb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0704bcbbb66f590a205f7d8d6b6f65e731ecf059))
* **hooks:** trusted pipeline push and protect .git hooks/config for untrusted runs (AISDLC-731) ([#2521](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2521)) ([2fa3bfb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2fa3bfb2fa264f8d53033664f8458e9c190cfc75))
* make cli-hierarchy down safe inside the hierarchy (AISDLC-1106) ([#2252](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2252)) ([259b5b1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/259b5b1b8ae85489908f2ddc97d88e236a7dc624))
* narrow backlog-drift gate to errors, add creates: deliverables (AISDLC-1148) ([#2249](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2249)) ([abfb485](https://github.com/ai-sdlc-framework/ai-sdlc/commit/abfb48524588982753abdee2879a9a744a2571ea))
* **pipeline-cli:** cli-file removes its own local filing branch after push (AISDLC-1221) ([#2479](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2479)) ([582ca2e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/582ca2e803c690c24ae50c529abe76fc2e5716b6))
* **pipeline-cli:** developer round owns its budget, no restart from zero (AISDLC-1219) ([#2489](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2489)) ([a6bbc55](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a6bbc55d46056fdd741905996c5dedd167c9056e))
* **pipeline-cli:** grace done-phase idle reap, idempotent complete (AISDLC-1230) ([#2529](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2529)) ([2d8959f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2d8959f2d01e9c79bac61dfa218ee2032716ddf5))
* **pipeline-cli:** idle-with-claim reap spares live background agents (AISDLC-1225) ([#2510](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2510)) ([d6d2a3b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d6d2a3b960e6be9967146f43b6909c7cd08934b1))
* **pipeline-cli:** reap and wake read pipeline progress (AISDLC-1226) ([#2512](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2512)) ([ea9c4a0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea9c4a008bd06b51dcd82b8e2cd139d1237baf68))
* **pipeline-cli:** resumed developer round commits only; Step 11 stays sole pusher (AISDLC-1227) ([#2543](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2543)) ([20f7f87](https://github.com/ai-sdlc-framework/ai-sdlc/commit/20f7f87346a82775c615d6b3a7cdd3c6ea684cdc))
* re-entered review round always ends with a verdict ref (AISDLC-1196) ([#2427](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2427)) ([da9bd76](https://github.com/ai-sdlc-framework/ai-sdlc/commit/da9bd769c208776afffd5ae755b6ea014e3d02b1))
* resolve hierarchy handoff board path to an absolute project dir (AISDLC-1181) ([#2359](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2359)) ([6c5990a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c5990afaf884d9814add516eda1f775a9b5cddc))

## [0.40.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.34.0...ai-sdlc-plugin-v0.40.0) (2026-11-01)


### Features

* drop attestation schemas v3/v4/v5, v6 only (AISDLC-1147) ([#2245](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2245)) ([c411aba](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c411abae92fc4d4bd18b4db2c208faa0649ba701))
* **pipeline-cli:** transcript recall digest embedded in handoff (AISDLC-1132) ([#2204](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2204)) ([86f27d6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/86f27d6494a044a1eb861d6e2dc80027f6935bd1))
* release PR bumps plugin runtime pins; delete pin-sync job (AISDLC-1142) ([#2244](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2244)) ([75401e5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/75401e5fec606c631356b353c607a82608ae70d0))


### Bug Fixes

* **plugin:** resync standing-rules block after DEC-0167 fixture removal (AISDLC-1145) ([#2237](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2237)) ([e874ba3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e874ba380f9a5e0ca4552bc6e9daf18ed9abbadc))

## [0.34.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.33.0...ai-sdlc-plugin-v0.34.0) (2026-10-31)


### Features

* hierarchy loop canary drives claim, develop, verdict, clear and re-claim (AISDLC-1102) ([#2174](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2174)) ([5410dbf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5410dbf5dc8bb2a0f9d65f95230d53e9c19f295b))
* lock test files for bug-labelled tasks unless named (AISDLC-939) ([#2077](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2077)) ([7292d2e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7292d2e93dd4577e95ab35503f2c7d5c3439d0ca))
* **orchestrator:** diagnose VS Code hierarchy terminals setup (AISDLC-1118) ([#2158](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2158)) ([7853fbb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7853fbb506d49c73471b20ee8c5d894b5a8ffd66))
* **plugin:** add context-capture and context-hygiene commands (AISDLC-777) ([#2129](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2129)) ([12f2f80](https://github.com/ai-sdlc-framework/ai-sdlc/commit/12f2f80750a862d486c917bf628ded60dbdc4a72))
* pre-push runs the CI patch-coverage gate over touched packages (AISDLC-1119) ([#2168](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2168)) ([6a2b18c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6a2b18c18154429225ab9951e3cd0654ebf85216))
* restart any roster session or --all, drop down confirm, opt-in resource gate (AISDLC-1104) ([#2169](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2169)) ([5e44868](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5e4486855254dcbf340197a3e3bb802a0d669d41))


### Bug Fixes

* **ci:** lock installer, verify [@ai-sdlc](https://github.com/ai-sdlc) closure, self-heal partial tree (AISDLC-1084) ([#2025](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2025)) ([31bd856](https://github.com/ai-sdlc-framework/ai-sdlc/commit/31bd856e5dc8e10684592eea6bf8dec3a92b1881))
* executor busy predicate reads the board, not turn state (AISDLC-1124) ([#2184](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2184)) ([a64b974](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a64b974517e45a039270c4a87dab879ae89a0907))
* **hooks:** strip GIT_DIR from the pre-push chain and vitest workers (AISDLC-1126) ([#2191](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2191)) ([8b80942](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b80942001f3060aa3a10e1f77a78827874c8198))
* **orchestrator:** exclude decision log from patch-id (AISDLC-737) ([#2024](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2024)) ([52ba889](https://github.com/ai-sdlc-framework/ai-sdlc/commit/52ba889677518e6a91ce19cfad8d1fb4fe4c8ed4))
* **orchestrator:** read hierarchy sender from cross-session from-name (AISDLC-1090) ([#2063](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2063)) ([5f4c723](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5f4c723224eb8e5f33801ea9af3bc5ad51c8810f))
* reject v5 attestations signed after the v6 cutover (AISDLC-972) ([#2181](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2181)) ([582edbb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/582edbb615e9984a32909a37d21522621b83b981))

## [0.33.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.32.0...ai-sdlc-plugin-v0.33.0) (2026-10-29)


### Features

* add cli-hierarchy brief-status and use it in planner (AISDLC-668.4) ([#2122](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2122)) ([0f80300](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0f80300db1a15360d9ea6ad187c44f7ea784eff3))
* **ci:** add PostToolUse format-on-write hook (AISDLC-938) ([#2058](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2058)) ([b9f7f56](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b9f7f5600f17058a563af6c265041cc151374cb4))
* dispatch clears an executor from the verdict file (AISDLC-1107) ([#2085](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2085)) ([583c164](https://github.com/ai-sdlc-framework/ai-sdlc/commit/583c16426e2952c06e78c4e27bf8db986cb31606))
* dispatch tick markers, turns-per-tick scorecard and budget Decision (AISDLC-667.1) ([#2095](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2095)) ([c6a3802](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c6a380240266637d97c94389544e448a42bbd70d))
* **orchestrator:** lease-push accepts planner filing branches (AISDLC-830) ([#2026](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2026)) ([d73cf91](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d73cf9175bde828df587f4ef64246c63a7570967))
* **orchestrator:** send wrapper accepts a reply to a received message's from address (AISDLC-1080) ([#2034](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2034)) ([8388b8f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8388b8fb812dc992b17c65deadc7079f44880776))
* **orchestrator:** up defaults to zero executors, status lists dynamic ones (AISDLC-1075) ([#2027](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2027)) ([5a83872](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5a838726f68bd43b3c3ecd805e098e3c9d37ceea))
* planner lists only design-routed decisions (AISDLC-668.2) ([#2118](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2118)) ([b4e7861](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b4e7861a2441ce42122917115fb29e8d3a263aeb))
* ship rfc-oq-walkthrough skill in the plugin with skills test (AISDLC-944) ([#2088](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2088)) ([f58a840](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f58a84029fa1a2a03c7436eadbe3992702779445))
* ttl-cache session-start registry version check (AISDLC-581) ([#2105](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2105)) ([a3e61fc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a3e61fcca20bc7b272edf0a9d202ee70ddd1eb26))
* wake idle executors on every tick with eligible work (AISDLC-1089) ([#2051](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2051)) ([a179312](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a17931261b667c39c45afedec26aac13ea734d2b))
* wire cli-dispatch record-agent into the executor path (AISDLC-564.1) ([#2090](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2090)) ([ffc0c8e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ffc0c8e4ec9bbfcfe3ed3a0ab20dab8275db6af9))


### Bug Fixes

* clear executors after verdict, submit pane messages (AISDLC-1099) ([#2052](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2052)) ([a83eb22](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a83eb22d54bad9a9c43217507d235b0b8a9b4dda))
* harden consumer-CI agent-def resolution (AISDLC-584) ([#2094](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2094)) ([de44bf3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/de44bf36f86067e2dd619bd02c4eb4605d67fd53))
* harden follow-up gate against fence, heading and marker bypasses (AISDLC-661) ([#2096](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2096)) ([85d511f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/85d511ff101d734fc2dd9e040d4050671bfd90e9))
* **orchestrator:** register hierarchy tick as clock.every(ms, fn) and log swallowed failures (AISDLC-1082) ([#2019](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2019)) ([8cf9459](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8cf9459c0cf664bc3496f45adbd21f77afed727c))
* pre-sign rebase stages its own attestation deletion (AISDLC-1098) ([#2083](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2083)) ([e4c2e9e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e4c2e9e7144c31a50cfb79a59c699ed2b8dae71c))
* read context.tokens from session.measure so auto-clear fires (AISDLC-1100) ([#2055](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2055)) ([fea782c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fea782c80621f1f56c6c8a1d702fa60db12ace8b))
* task_edit/task_complete resolve bare-number ids like task view (AISDLC-614) ([#2084](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2084)) ([6f6d84d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6f6d84d8df9e8c976ade733b4e5d9e7749725488))

## [0.32.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.31.2...ai-sdlc-plugin-v0.32.0) (2026-10-27)


### Features

* **orchestrator:** fixed-prefix tiering, path-bound rules and control linter (AISDLC-782) ([#1988](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1988)) ([45aba26](https://github.com/ai-sdlc-framework/ai-sdlc/commit/45aba2643c32e4e9adec40cd3174c0ec78eba00a))
* show hooks-module health in status and fail up when dispatch has none (AISDLC-1061) ([#1980](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1980)) ([5965c97](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5965c972fa780201fb419ba8c1a4bf0efd12f62e))


### Bug Fixes

* **ci:** register the dispatch tick first and log every registration step (AISDLC-1064) ([#1985](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1985)) ([f46c2e2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f46c2e2df059e62f61c61da1aabff8381d90e085))
* **orchestrator:** register every hierarchy hook from register() (AISDLC-1081) ([#2014](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2014)) ([62f2757](https://github.com/ai-sdlc-framework/ai-sdlc/commit/62f2757a94f0c29f4929bd130d4f08a5bbe7184c))
* refuse executor-start --wait without a module and guard idle repeats (AISDLC-1065) ([#1991](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1991)) ([89d5c53](https://github.com/ai-sdlc-framework/ai-sdlc/commit/89d5c53933e3f9556cc9df6329989f201efec50b))
* spawn gh without a shell in check_issue and check_pr_status (AISDLC-1063) ([#1982](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1982)) ([717d7ec](https://github.com/ai-sdlc-framework/ai-sdlc/commit/717d7ecf068b714f65955e50fcf5cb4f9a0b5070))

## [0.31.2](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.31.1...ai-sdlc-plugin-v0.31.2) (2026-10-23)


### Bug Fixes

* **ci:** read the host version object in the hooks module guard (AISDLC-1062) ([#1976](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1976)) ([bbd85f4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bbd85f4a7362caf9ca41772114eb9387be19b002))

## [0.31.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.31.0...ai-sdlc-plugin-v0.31.1) (2026-10-23)


### Bug Fixes

* **ci:** release pin-sync job opens a PR instead of pushing to protected main (AISDLC-1059) ([#1971](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1971)) ([7460883](https://github.com/ai-sdlc-framework/ai-sdlc/commit/74608832241959f7a9b147a4935ec6e5035bc9dc))
* register each hierarchy hook event once so the plugin validator loads the module (AISDLC-1058) ([#1967](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1967)) ([ce5a2d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ce5a2d25aef6f1e38f326622131016087f06e128))

## [0.31.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.30.0...ai-sdlc-plugin-v0.31.0) (2026-10-23)


### Features

* a --until rule gates the claim and an unchecked executor start is refused (AISDLC-1025) ([#1883](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1883)) ([b0d06fd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b0d06fdb979489814335219471117236c4a44972))
* a waived test suite on pipeline code is a critical finding and a gate failure (AISDLC-1022) ([#1878](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1878)) ([73735ae](https://github.com/ai-sdlc-framework/ai-sdlc/commit/73735aeacc6ed4773ee425c2ed5704519bec87d4))
* add RFC-0058 phase 0 hierarchy spike mod behind env guard (AISDLC-1033) ([#1913](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1913)) ([1ace881](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1ace881442102c49e6166af5235923328351a5e2))
* add rung frontmatter gated by model pins (AISDLC-884) ([#1647](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1647)) ([2f4acef](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f4acef900a011213029b78c7a5813503d51aded))
* allowForcePush mode lease for any non-protected branch (AISDLC-1005) ([#1828](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1828)) ([3820bda](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3820bda7b65c19203fc41fee5e7a68331527e717))
* clear writes a start token that executor-start consumes (AISDLC-1028) ([#1893](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1893)) ([dc1ec86](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dc1ec865d539618e21e290dd6ade704856da431c))
* delete the command-text matcher from the blocked-actions hook (AISDLC-1014) ([#1845](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1845)) ([6ff154d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6ff154d77ceb9101da027cd9d36cf69364dc7e67))
* delete the hierarchy keystroke layer, clear becomes a rotate request (AISDLC-1037) ([#1964](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1964)) ([3f1c1cf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3f1c1cfd907372ed8b430b2abd3a707d396985b6))
* drop earlier attestation chore commits before re-signing (AISDLC-999) ([#1817](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1817)) ([bcf6fb3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bcf6fb3ec09eedce8bc7833d1af4ad83c5d44f79))
* enforce fresh reviewer context and one worktree per task (AISDLC-995) ([#1914](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1914)) ([de0ddf1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/de0ddf10063317d3cf4f89dd1f879d536d055bf6))
* hierarchy hooks module executor role, executor-start loses --wait and token (AISDLC-1034) ([#1947](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1947)) ([074da29](https://github.com/ai-sdlc-framework/ai-sdlc/commit/074da29810dc0955f294fde040d345683c8318c4))
* hierarchy mod planner role and roster send wrapper (AISDLC-1036) ([#1959](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1959)) ([5a6c1b4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5a6c1b4edcd82012895a0fd14853fb58d6e5e0b9))
* model-less dispatch host, delete idle-backoff and dispatch clear (AISDLC-1035) ([#1957](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1957)) ([0946dca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0946dcac09086bc253073aa74dca6858797b0d83))
* model-routing.yaml is the single source for role to model; fill the cells; pins gate asserts frontmatter equals the table (AISDLC-982) ([#1804](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1804)) ([5c28f1c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5c28f1c4001d1c9b55ad427b2968529e6e20dd01))
* **orchestrator:** auto-clear at threshold, log every exit (AISDLC-1007) ([#1843](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1843)) ([50777a2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/50777a2b7113cd7965d5744530b65be4c311f8ff))
* **orchestrator:** handoff note ledger of outward actions and exact-text gate (AISDLC-1049) ([#1943](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1943)) ([b4590e6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b4590e6e06b7548fb61f5257ec0cbb221b24fe03))
* **orchestrator:** hold is a board state set by cli-hierarchy, never stops reporting (AISDLC-899) ([#1660](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1660)) ([b8284f7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b8284f7651b8b3efecbfb03422135940a0ee591f))
* **orchestrator:** persist last assistant message on Stop (AISDLC-914) ([#1646](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1646)) ([e01adb7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e01adb7b317afac5b025561189737b0313e3fb77))
* pipeline hotfix lane pins the executor to the last canary-green build (AISDLC-1024) ([#1902](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1902)) ([6ddfacf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6ddfacf3d84ddae9a3660e35d9f2a75d3baaf74d))
* refuse a stale pipeline-cli build at hierarchy launch (AISDLC-988) ([#1781](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1781)) ([cedd846](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cedd8466eac01e79a2ec4cbb94e6ab92dea7948b))
* run CI sweep every 15 minutes and keep busy tick board-only (AISDLC-960) ([#1809](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1809)) ([cf7502a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cf7502a3b6b01c5a573c27b4b227c9b1739a1cf2))
* SessionStart caches the branch-protection probe behind the review-policy banner for 24 hours (AISDLC-961) ([#1754](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1754)) ([f4d5ac7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f4d5ac7097fadded6531f6bd7d9e727382b71e48))
* **spec:** render standing decision rules into prompts (AISDLC-873) ([#1765](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1765)) ([196cd9f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/196cd9f667a463c965f88b3b427a2a03a375125f))
* workflow engine behind AI_SDLC_WORKFLOW_ENGINE=1 with workflowDigest (AISDLC-993) ([#1958](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1958)) ([6e1e469](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6e1e469f128bdf4a7da0d4a6d97fa46e214f89ae))


### Bug Fixes

* a verified executor start stays verified until the next clear (AISDLC-1032) ([#1904](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1904)) ([7b5e143](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7b5e143ec1d9aeeec57343e7e6b26185bd0831ad))
* build pipeline-cli where staleness is detected instead of falling back (AISDLC-1001) ([#1811](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1811)) ([ef286b8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ef286b83ff11f0a190ef5a727951433b063cd62e))
* **deps:** migrate to zod 4, ZodError.errors to .issues (AISDLC-1038) ([#1916](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1916)) ([5487fa5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5487fa5509659688225a26ad69db85615bc01b72))
* guard against pushing a task branch from the parent checkout (AISDLC-1019) ([#1870](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1870)) ([96f085a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/96f085a8ebcabdfaa8284293a24711aee0c58a35))
* hand reviewers a bootstrapPrompt naming the prompt file (AISDLC-1031) ([#1901](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1901)) ([e50702e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e50702e6f140a6a95017799e2a80d04eb57bd1f3))
* hierarchy spike matches inner envelope text and namespaced ping (AISDLC-1050) ([#1944](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1944)) ([0a4b417](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0a4b417b330847b85427465410da3a60a38cc1af))
* **hooks:** keep subagent spawn-seq markers under ignored state dir (AISDLC-1044) ([#1936](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1936)) ([d37949c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d37949cba58f2410408f57b69cdbdc23512864c8))
* **orchestrator:** save the final reply to LAST_MESSAGE.md, stamped final or interim (AISDLC-1048) ([#1942](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1942)) ([1630ca4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1630ca4212e4159fee4402cc01f4e0b82deedcb7))
* playbook runs rebase-push on push-non-fast-forward (AISDLC-918) ([#1783](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1783)) ([0946321](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09463218a9b7bd94b7e822559ad7297d222fa731))
* render Follow-up from structured followups, check at finalize (AISDLC-997) ([#1801](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1801)) ([b935436](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b935436d49895f1d8a2428694798e853c7ae784f))
* return string consumed and strip escaped wrapper in hierarchy spike (AISDLC-1051) ([#1946](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1946)) ([29f5776](https://github.com/ai-sdlc-framework/ai-sdlc/commit/29f5776dd3da4d8e3f5ca7d7cf10fb9840634037))
* sign with the post-rebase patch-id (AISDLC-998) ([#1802](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1802)) ([d5b7d5e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d5b7d5eb2c74d35f7e7b8915a8753a9bd6106d0f))

## [0.30.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.29.0...ai-sdlc-plugin-v0.30.0) (2026-10-17)


### Features

* add memory dream command to consolidate agent memory (AISDLC-729) ([#1522](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1522)) ([f7c7cb3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f7c7cb317e1fdf4914501eb2f2383d693b2f27cc))
* **docs:** an executor never parks on a question (AISDLC-948) ([#1694](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1694)) ([ec7319c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ec7319cf7a3a348b8f0764eed17b79b7a46e774b))
* Failed executor work is re-claimable by the normal loop: resume finds a completed task file and a push-only refusal falls through to a full resume (AISDLC-946) ([#1699](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1699)) ([91ffb7f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/91ffb7f9bb77d1937a8db9f3518f80ea516cc1ac))
* incremental review works in every case [needs-human-attention] (AISDLC-725) ([#1346](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1346)) ([0080319](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0080319f4c5b94cadf908710fe433f40643378da))
* **orchestrator:** clear on context threshold only, not per tick or idle wait (AISDLC-815) ([#1696](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1696)) ([efb32d7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/efb32d707fa56eb53ae40100b00388d81c29eab8))
* **orchestrator:** dispatch tick lands eligible own-author PRs (AISDLC-894) ([#1612](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1612)) ([ec657c0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ec657c0bd5cf6ef33a6f52333c6b4e146ac7b829))
* **orchestrator:** init scaffolds required consumer config from one manifest (AISDLC-910) ([#1606](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1606)) ([6f3bffc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6f3bffc94705144e779dda6a2ddacacf313cd626))
* **orchestrator:** reenter &lt;pr|task&gt; replaces resume and requeue --note (AISDLC-882) ([#1603](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1603)) ([30b7326](https://github.com/ai-sdlc-framework/ai-sdlc/commit/30b7326991e68a876075d6b33b138b0fb173930f))
* **orchestrator:** same-head loop guard; drop stale-claim row and ci-failure-watcher (AISDLC-883) ([#1608](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1608)) ([30cf5ca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/30cf5ca5bd7eae959bdffb8e336ed2ceeb876ccb))


### Bug Fixes

* cli-file task accepts a task file written outside the parent tree (AISDLC-931) ([#1668](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1668)) ([d8da92e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d8da92e0c1579f5e31dda998b8b4713caea2e471))
* **docs:** handoff write keeps one notes block and archives older prose (AISDLC-933) ([#1725](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1725)) ([1d72025](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1d72025c3e6461e4b4740a8f728d8222ef5f6c80))
* **orchestrator:** close three dispatch board gaps from the 2026-10-14 hand-off (AISDLC-868) ([#1598](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1598)) ([dc67ee9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dc67ee94a8580d63b01f01a273566074047eaaf2))
* **orchestrator:** decision events skip the parent; ff cleans identical copies (AISDLC-874) ([#1710](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1710)) ([857308c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/857308c6bd0bc77ccedee3f1075e72fa8ac3fac1))
* **orchestrator:** dispatch keeps planner rulings and drains its inbox first (AISDLC-903) ([#1609](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1609)) ([8e134ab](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e134abd64ca39a1fdc8e7d3aedda54f33f2a136))
* **orchestrator:** handoff read shows state block plus newest prose (AISDLC-889) ([#1679](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1679)) ([af0c9ed](https://github.com/ai-sdlc-framework/ai-sdlc/commit/af0c9ed28aa64453cfd79818d6439643a4c014e0))
* **orchestrator:** name the cwd cause on a lease-push refusal (AISDLC-905) ([#1650](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1650)) ([ff2015a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ff2015a19ad728ab2556392150ac5117b115b361))

## [0.29.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.28.0...ai-sdlc-plugin-v0.29.0) (2026-10-15)


### Features

* dispatch tick PR and board state machine (AISDLC-823) ([#1520](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1520)) ([bfa4b3f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bfa4b3f9bfd25e512e687354b8f8aa6b500b2c64))
* **orchestrator:** accept DEC-0202 test waiver in developer return (AISDLC-864) ([#1582](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1582)) ([5357ab3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5357ab3f85d2b972c62df76b8f18a87b3c098c1f))
* **orchestrator:** coded PR reconciler, scheduler and landing records (AISDLC-829) ([#1546](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1546)) ([47f899e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/47f899ee322394fe862e08f686850db3057e530e))


### Bug Fixes

* **ci:** keep approval across a rebase-only force-push (AISDLC-872) ([#1545](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1545)) ([2f98e94](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f98e94c6b3ad203c8842ac45a9a62ee61740833))
* planner auto-clear waits for an idle pane and logs failures (AISDLC-886) ([#1572](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1572)) ([cc5096b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cc5096b483180e5259c963b0f60ce9732881e614))

## [0.28.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.27.0...ai-sdlc-plugin-v0.28.0) (2026-10-14)


### Features

* GitHub Actions load discipline, cli-ci sweep and queue (AISDLC-799) ([#1389](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1389)) ([b6e2241](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b6e224165ce025e5558a9b248431d06598a89798))
* governance rules enforced in prose move to hooks and CI checks (AISDLC-764) ([#1368](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1368)) ([217cdb2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/217cdb25d1ca475d6135646ff2f878041e5944b9))
* lease push resolves the task worktree from git -C or the active task id (AISDLC-861) ([#1506](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1506)) ([d9ff632](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d9ff6320110a6c44b8ac45c65d26f0e2b4d28d4a))
* reviewerSet staged, staged Step 7 pipeline, stage leaves, staged ledger role [needs-human-attention] (AISDLC-676) ([#1360](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1360)) ([c42ea82](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c42ea82748dc006ddd1a4ca2106bfe8fd12553d5))


### Bug Fixes

* **ci:** wire plugin suite into CI and main-health, fix stale test (AISDLC-549) ([#1407](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1407)) ([d03eda7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d03eda7c071a394fbeb0a0b2da614b23d7bf2046))

## [0.27.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.26.0...ai-sdlc-plugin-v0.27.0) (2026-10-13)


### Features

* anchor artifacts dir at the project root for routing (AISDLC-654.2) ([#1375](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1375)) ([456b0ae](https://github.com/ai-sdlc-framework/ai-sdlc/commit/456b0aef828359af61b85484baf200877a8d3fb4))
* Claude Code context-meter mod for the planner session (AISDLC-743) ([#1274](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1274)) ([aa64fa8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/aa64fa805dfe42a0d5a19d750596761dc7029da6))
* cli-file validates and files planner records (AISDLC-801) ([#1435](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1435)) ([9c3f280](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9c3f280994a2dce696dddfdd65fab8dc18688aba))
* continuous handoff files and automatic context clearing (AISDLC-766) ([#1292](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1292)) ([2843e58](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2843e585858c9cb021fdec57cbec6e24efa0be55))
* developer run turn budget with warning, stop notice and parked return (AISDLC-651.3) ([#1365](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1365)) ([853ed1a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/853ed1aa4f2967a9ec34d155abc519983176bdc0))
* dispatch tick reaps stalled executors and relaunches them (AISDLC-826) ([#1450](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1450)) ([9ec8d8a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9ec8d8ad5dde4354575ee553bfcc92adbcc341e9))
* **docs:** cut the fixed prompt prefix, one source for never-rules (AISDLC-651.2) ([#1345](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1345)) ([4f020de](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4f020def477425e3aece77e76a7ed614279132fe))
* enforce dispatch board invariants in code (AISDLC-800) ([#1391](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1391)) ([fd6e13f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fd6e13fbbab93670f6b861150db6bbf5e329f63d))
* execute command body becomes a next-step state machine (AISDLC-762) ([#1303](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1303)) ([0f75632](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0f7563231acaff05c6c5e0016f2ff4b277eb03f4))
* governance rule admission test and refusal-message audit (AISDLC-711) ([#1350](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1350)) ([9c4350c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9c4350cb5d7c21402662fb61da0e01b35329221c))
* guarantee and verify the hierarchy launch env for executors (AISDLC-791) ([#1330](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1330)) ([4e6e7c6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4e6e7c663b364b329e3ee4de41c73e8628e33fdb))
* hierarchy sessions default to bypassPermissions, planner included (AISDLC-752) ([#1259](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1259)) ([31117a4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/31117a4f189c43e6557b1dcb6eeab6a8c7255181))
* large tool output notice, explore-first rule, tool names in ledger (AISDLC-651.5) ([#1366](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1366)) ([935d0b0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/935d0b0f4fdcf08deca301406e03ff78cff4ace8))
* lease-push preflight names the failing hook condition before Step 10.5 (AISDLC-798) ([#1436](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1436)) ([4e0aa4f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4e0aa4fd0dc9e51dcaa6707b248077ff3a39bc21))
* **orchestrator:** context usage status line, one-time warning and handoff reload (AISDLC-728) ([#1395](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1395)) ([ffc5d3c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ffc5d3ca00bdad43dff8f79cd4b3ed756fe2335a))
* per-role context budgets, Stop-hook notice, turns since clear (AISDLC-651.4) ([#1348](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1348)) ([99f8495](https://github.com/ai-sdlc-framework/ai-sdlc/commit/99f8495d8f84a44c9726c51c47ec1c1eb2e04a44))
* PR gate audit and shrink-only gate registry (AISDLC-805) ([#1392](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1392)) ([ff8b56a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ff8b56aae1148a70a0b0d801e09052e65355b111))
* push-only resume mode for tasks with an approved verdict (AISDLC-821) ([#1429](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1429)) ([da05b62](https://github.com/ai-sdlc-framework/ai-sdlc/commit/da05b6294359272d633c8452c8039ca09decbfcb))
* requeue past the retry cap when the failed task has an open PR (AISDLC-847) ([#1478](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1478)) ([c596d6a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c596d6a1587f32a4f4da3fe0c3bd97b6161d5929))
* require a five-step review paragraph on fix and rule tasks in DoR (AISDLC-804) ([#1394](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1394)) ([090ade3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/090ade364ef506daf1fe8cbd52c20f019e16f43d))
* restart or re-register a single hierarchy session (AISDLC-713) ([#1379](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1379)) ([b47581d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b47581dce808551b816e267b57544b0ada0e5c70))
* **spec:** review planner and synthesizer agents with grounded findings (AISDLC-674) ([#1181](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1181)) ([34e6d40](https://github.com/ai-sdlc-framework/ai-sdlc/commit/34e6d40f3c424e831da314250705a7268bb9bbf9))
* two reviewers by default for PRs touching no trust-chain path (AISDLC-722) ([#1347](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1347)) ([8a09acd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8a09acd63a9d22f22dbb927ecd8a6850023e34d2))
* vscode extension opens one terminal per hierarchy agent (AISDLC-755) ([#1398](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1398)) ([72fd350](https://github.com/ai-sdlc-framework/ai-sdlc/commit/72fd35028ea16810e6fae7bae5ec6e68e00370a7))
* warn when verdicts are written but no attestation signer is reachable (AISDLC-556) ([#1371](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1371)) ([a5a548c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a5a548c5c296a6c41ead9999e88e1be43929f7fd))


### Bug Fixes

* accept exact ai-sdlc/&lt;task-id&gt; branch in lease-push guard (AISDLC-794) ([#1332](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1332)) ([bf8d543](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bf8d543039739ab6d3b608bc3f7872da2882833c))
* check-sender derives the pid from the harness uds socket ref (AISDLC-827) ([#1449](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1449)) ([6038f6c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6038f6c2c09365f74bec8891e06fa7e1db1c73da))
* **ci:** squash leaves chores alone while envelope binds to HEAD (AISDLC-820) ([#1426](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1426)) ([2ee69f5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2ee69f501ff8284243a789869311f5b327604785))
* embed review nonce in prompts and keep committed envelopes in sign hook (AISDLC-739) ([#1316](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1316)) ([8aa6db3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8aa6db30055badbdd4a9962f2751d6666eed918d))
* **orchestrator:** one file per decision event so concurrent PRs merge cleanly (AISDLC-719) ([#1243](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1243)) ([7042011](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7042011e63f2ed69c6092a571fe372b5e85393d5))
* resolve review diff base from trusted workDir with qualified refs (AISDLC-638.1) ([#1361](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1361)) ([f6ecdd1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f6ecdd11cff92e9d1f729a50a9fab6cc42f89b25))
* resume finds a task file already in backlog/completed (AISDLC-849) ([#1481](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1481)) ([32fe9a7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/32fe9a7a97be55c887055cc09aec099ad56fad59))
* retire stale .claude hook copy, realpath containment, throttle stale-base check (AISDLC-569) ([#1362](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1362)) ([447e32e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/447e32e04c488702de104e0237ed550cf2c5bf8f))
* shared merge matcher, command-position merge ban, scratch-dir writes [needs-human-attention] (AISDLC-605) ([#1275](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1275)) ([306d1fb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/306d1fbb8493f05176689649cb1310e319efc27e))

## [0.26.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.25.0...ai-sdlc-plugin-v0.26.0) (2026-10-10)


### Features

* **orchestrator:** up regenerates VS Code tasks with a CLI path (AISDLC-754) ([#1309](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1309)) ([51d6978](https://github.com/ai-sdlc-framework/ai-sdlc/commit/51d697809515c5b96f192faf297c7806753c590f))


### Bug Fixes

* **orchestrator:** bind main-rooted hierarchy executor lease push to its claimed task (AISDLC-756) ([#1305](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1305)) ([912e41a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/912e41a519415641727c061eaec684359e292445))

## [0.25.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.24.0...ai-sdlc-plugin-v0.25.0) (2026-10-09)


### Features

* /ai-sdlc hierarchy plugin command wraps cli-hierarchy (AISDLC-751) ([#1256](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1256)) ([c4ad39a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c4ad39a109ffc490073a0520eadb24a0063d9a64))
* add mark-ready-after-codeql to dispatch operational authority (AISDLC-736) ([#1264](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1264)) ([afed0d8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/afed0d87c6556e16d18e0b83bfcaa5a650c63113))
* clock discipline lint rule, test convention and reviewer check (AISDLC-769) ([#1288](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1288)) ([6c9ccd8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c9ccd832bee37c179f6e638e3b29b53a9da0034))
* context discipline in the hierarchy command bodies: dispatch self-clears after every tick, planner clears at 150k (AISDLC-741) ([#1246](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1246)) ([347d48a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/347d48a50d988d8575099e7d94a1416312e02a13))
* executor idle path blocks on claim and self-clears (AISDLC-759) ([#1287](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1287)) ([92e1d1b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/92e1d1bf2c1bf449f7d90dd100ec3434883e349b))
* merge policy follows governance.allowMerge everywhere (AISDLC-753) ([#1258](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1258)) ([39e37d7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/39e37d762986f8b1a15ad0526dbce09cc9f3876e))
* **orchestrator:** dispatch idle hibernation and self-clear on every wake path (AISDLC-760) ([#1290](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1290)) ([3cafb1d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3cafb1db115593d131a18a84e486e8a9f6c66848))
* **orchestrator:** resume a done task with feedback, wake idle executors (AISDLC-738) ([#1295](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1295)) ([23643ec](https://github.com/ai-sdlc-framework/ai-sdlc/commit/23643ec973e35d4d36bd666994229b9ba097018b))


### Bug Fixes

* **ci:** key governance boundary on fork vs same-repo head (AISDLC-740) ([#1267](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1267)) ([3a48a6d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3a48a6d9b0fc55d15d0deb3b266b16e08363ed63))
* **ci:** parent stale-index self-heal and post-rewrite guard survives GIT_DIR and stale hook copies (AISDLC-750) ([#1253](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1253)) ([e9b6c41](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e9b6c417c65489a217c63184272cd5d1b0f46c1b))
* clear known dependency vulnerabilities reported by Scorecard (AISDLC-745) ([#1273](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1273)) ([5b7a40e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5b7a40e501c802a400b47b508ce65b204f6454c1))
* **orchestrator:** derive review-policy banner from inspected enforcement state (AISDLC-561) ([#1294](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1294)) ([112ec2a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/112ec2aa611fe2ab2355d0d8b48811c0391371a5))
* **orchestrator:** untrusted-run marker survives child agents, all outside paths (AISDLC-730) ([#1235](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1235)) ([cc00c7e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cc00c7ea5a314428b15bed6916c20b7d8e4fe0f0))

## [0.24.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.23.0...ai-sdlc-plugin-v0.24.0) (2026-10-06)


### Features

* **ci:** mark untrusted workflow jobs and lint INTERNAL_RUN placement (AISDLC-720.1) ([#1229](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1229)) ([fe6c699](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fe6c699dbd65860b7d00d2c4bcba445dfce68e01))


### Bug Fixes

* **orchestrator:** idempotent leaf re-emit, signer task env fallback, bounded verify (AISDLC-734) ([#1226](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1226)) ([7839425](https://github.com/ai-sdlc-framework/ai-sdlc/commit/783942530119bb73f02f9dcf6c25f814877af849))
* **orchestrator:** stop post-rewrite desyncing the parent checkout (AISDLC-708) ([#1233](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1233)) ([b698b0b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b698b0b62b13eb35eb175cead697a745741d309c))
* **orchestrator:** write prettier-formatted envelope JSON (AISDLC-732) ([#1219](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1219)) ([912a91c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/912a91c2165860913d6b5037365bce325531482e))
* resolve repo's own pipeline-cli build before plugin cache (AISDLC-716) ([#1230](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1230)) ([80759c1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/80759c112f4fe7403900249eeff90fcc3070343c))

## [0.23.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.22.0...ai-sdlc-plugin-v0.23.0) (2026-10-05)


### Features

* **ci:** delete the pre-push readiness gate and the local backlog-drift checks (AISDLC-712) [supersedes [#1210](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1210)] ([#1214](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1214)) ([42bf8e0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/42bf8e09d4f781ad2bbe5e15253f45205c951757))
* **docs:** operator delegation policy, derived governance tag, 10-hour timebox (AISDLC-703) ([#1215](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1215)) ([4bcce07](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4bcce079e464355bdac1e545e5a059169b35abaa))
* fail worktree setup closed without git hooks, pin Node, add doctor check (AISDLC-693) ([#1185](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1185)) ([f2816f2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f2816f2235081eb63090074e7650276066359631))
* **governance:** internal agents may edit .ai-sdlc config; untrusted runs stay blocked (AISDLC-720) ([#1211](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1211)) ([e07e1c0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e07e1c0e205a33aceec727af1bd82a841aa05040))
* **orchestrator:** enforce the executor authority matrix with a PreToolUse rule (AISDLC-684) ([#1203](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1203)) ([c80be62](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c80be62b961ea911d2d8fd5f0e39dcb4064bcebb))
* **orchestrator:** lease push on the agent's own branch is allowed by default (AISDLC-710) ([#1213](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1213)) ([7715d5b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7715d5b5a72285e486df1e0da8f7f8f130bee1c4))
* **orchestrator:** operator-dispatch loop, executor context clear, requeue (AISDLC-667) ([#1191](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1191)) ([12348c8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/12348c89ce625b43e1ff678f41bdf1b5e078d744))
* **orchestrator:** project-scoped session names and peer-binding guards (AISDLC-709) ([#1217](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1217)) ([64680f7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/64680f7482b79c7dffc7becab8f347a8ba2a81a9))
* **orchestrator:** release source kind for cli-merge-if-eligible (AISDLC-702) ([#1196](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1196)) ([79afae6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/79afae6b40bf4d2a930f56e3be3b8bae674e0bc9))


### Bug Fixes

* **orchestrator:** use family aliases for model defaults, one central id module (AISDLC-690) ([#1212](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1212)) ([f01fd32](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f01fd3247dcd837642227eb614816a900dd0fd19))

## [0.22.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.21.1...ai-sdlc-plugin-v0.22.0) (2026-10-04)


### Features

* **orchestrator:** claude code transcript ingester and cli-usage ingest (AISDLC-649) ([#1109](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1109)) ([0048523](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0048523839b30b32f2d2527244ea42f8b5f971fc))
* **orchestrator:** model routing table, resolveModel and deterministic exploration (AISDLC-654) ([#1114](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1114)) ([b0f50e0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b0f50e0767b7edfdd586f65cb01ef838b395b2fd))
* **orchestrator:** review executor probes with contained, redacted evidence (AISDLC-675) ([#1178](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1178)) ([699f3fe](https://github.com/ai-sdlc-framework/ai-sdlc/commit/699f3fef42c42a5e80dd054a6a2f12b134019f22))
* **orchestrator:** RFC-0051 executor loop skill, claim-bound complete, next-subid (AISDLC-666) ([#1170](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1170)) ([8a4fbce](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8a4fbce3b16c41ac3c52a00fd718c9b7edda3fe1))
* RFC-0049 section 9.5: follow-ups in a completed task must cite a filed task, say none, or be explicitly declined (AISDLC-645) ([#1103](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1103)) ([1b02908](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1b029089a3ca1827486a236461fff4a6142005d9))
* RFC-0051: cli-hierarchy brief generates a dispatch brief with waves and sequence groups from task metadata (AISDLC-668) ([#1120](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1120)) ([a3e2748](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a3e27485789b57c038aaf7abc42042aa8522556b))
* **spec:** scope force-push to own branch via leaseOnOwnBranch (AISDLC-663) ([#1113](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1113)) ([bf63baf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bf63baf71a41c1bb8561c3a6f462e921f3080ccc))


### Bug Fixes

* bind attestation leaves to their own reviewer run (AISDLC-697) ([#1182](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1182)) ([86745fe](https://github.com/ai-sdlc-framework/ai-sdlc/commit/86745fe7ed9fc052b66552e28cd6c85aed7947df))
* **hooks:** coverage gate reaps workers and caps memory; vitest workers die with parent (AISDLC-681) ([#1158](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1158)) ([ce802d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ce802d25ffe657ecbc33c75f8e497f28aa3f1280))
* **hooks:** single-flight, scoped, group-killed deferred coverage check (AISDLC-685) ([#1166](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1166)) ([d60fca6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d60fca668ba482b598d639ba3e682f006a34d011))
* **spec:** accept only the explicit refs/heads destination in the lease guard (AISDLC-663.2) ([#1121](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1121)) ([c479b92](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c479b921daf46dc334baa417de59679d8cba8e00))
* **spec:** harden cli-merge-if-eligible before the allowMerge grant (AISDLC-663.5) ([#1134](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1134)) ([ea6b7da](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea6b7da08bf7c58acb459a43c076be048a20b288))

## [0.21.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.21.0...ai-sdlc-plugin-v0.21.1) (2026-09-18)


### Bug Fixes

* doctor runtime-deps-stale false positive on range pins (npm view --json) (AISDLC-624) ([#1079](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1079)) ([014b95d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/014b95dbe05bfca6c1cfafbd73d4f65ee6283402))
* refuse unattributable reviewer transcripts (AISDLC-562) ([#970](https://github.com/ai-sdlc-framework/ai-sdlc/issues/970)) ([137ea02](https://github.com/ai-sdlc-framework/ai-sdlc/commit/137ea02bc7a897f60f3f70d844ce94c2e4b0dbd5))
* reviewer attribution fails soft (unique UNKNOWN dir) instead of refusing (AISDLC-623) ([#1080](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1080)) ([8ac80d9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8ac80d9eddd8f14ab176ba30d8bcadb20e9dcd14))

## [0.21.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.20.2...ai-sdlc-plugin-v0.21.0) (2026-09-15)


### Features

* add opt-in merged correctness reviewer, keep security separate (AISDLC-617) ([#1069](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1069)) ([7d3522a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7d3522adb203baf0b4fff8d68d75d7b2f68470ce))
* persist reviewer findings to an append-only ledger (AISDLC-616) ([#1066](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1066)) ([ad809b7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ad809b7042bcb3072d6960f1d341ed1fee7513e9))


### Bug Fixes

* bring check-attestation-sign.sh patch-id exclusions into lockstep (AISDLC-618) ([#1073](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1073)) ([0735fbd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0735fbd9f70e7a28554fb62bbf85f445faafdd19))

## [0.20.2](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.20.1...ai-sdlc-plugin-v0.20.2) (2026-09-14)


### Bug Fixes

* block bare git stash/pop in dev subagents (AISDLC-611) ([#1062](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1062)) ([0e365e2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0e365e28e866d0dfe59e9585867d64719febfe03))
* close runtime-dep pin-bump convergence gaps for adopters (AISDLC-608) ([#1058](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1058)) ([a739cec](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a739ceceb3d68522404816bb21372cbb32da43b4))
* lockstep attestation patch-id exclusions across emit-leaf/sign-v6/verifier (AISDLC-610) ([#1063](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1063)) ([5bd2a60](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5bd2a60ca02c562a01cde7b2b9978390817e769a))
* make Step 0.5 parent-sync/prune task-id-prefix-agnostic (AISDLC-609) ([#1061](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1061)) ([7bef389](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7bef389c7dd54d3f2555d03465c4a533f002553d))

## [0.20.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.20.0...ai-sdlc-plugin-v0.20.1) (2026-09-08)


### Bug Fixes

* **ai-sdlc-plugin:** republish to deliver pipeline-cli &gt;=0.24.1 consumer-repo merge fix (AISDLC-607) ([#1055](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1055)) ([fad5765](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fad57659f31f313ccca91b67a3824b6501c9af09))

## [0.20.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.19.0...ai-sdlc-plugin-v0.20.0) (2026-09-07)


### Features

* per-repo configurable governance — source of truth + hook render (AISDLC-601) ([#1043](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1043)) ([f9e407e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f9e407eee452837863b52fd5aa05822ea82e0e2d))
* render governance policy into execute hard-rules + fix gh-pr-merge drift (AISDLC-602) ([#1047](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1047)) ([9f6fc75](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9f6fc756fb50e4b68bd0fb4140c3ca2b4ab0e531))

## [0.19.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.18.0...ai-sdlc-plugin-v0.19.0) (2026-09-07)


### Features

* /ai-sdlc execute — sign v6 attestation in-process on consumer repos (AISDLC-598) ([#1034](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1034)) ([0779808](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0779808614efbd6b3da5dbe38d78d36f42d0db36))
* coordinator persists reviewer transcripts/verdicts under .ai-sdlc/ (AISDLC-599) ([#1038](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1038)) ([66638dd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/66638dd993fdf871633263a224d34404b21dce73))


### Bug Fixes

* float plugin runtime-dep pins forward past caret-0.x trap (AISDLC-600) ([#1033](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1033)) ([a2ffbe6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a2ffbe657f55081d230c248a21e0d56ac7440887))

## [0.18.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.17.0...ai-sdlc-plugin-v0.18.0) (2026-09-06)


### Features

* **orchestrator:** extend ai-sdlc doctor into a check registry (AISDLC-578) ([#1012](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1012)) ([8e2dee7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e2dee737e0faa63e1eecbc1b8d4352adf949abb))


### Bug Fixes

* **plugin:** converge stale runtime deps to pinned version (AISDLC-580) ([#1009](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1009)) ([32991b3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/32991b3c672f17437e235b076a0126cdb5ce1a0f))
* resolve reviewer agent-defs from installed plugin, not repo-only path (AISDLC-583) ([#1013](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1013)) ([715e956](https://github.com/ai-sdlc-framework/ai-sdlc/commit/715e9562a658bdcf685a27541bbebd488f560271))

## [0.17.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.16.1...ai-sdlc-plugin-v0.17.0) (2026-09-05)


### Features

* plugin-less `cli-attestation verify` subcommand (AISDLC-575) ([#1001](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1001)) ([a5fe3ee](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a5fe3ee110e307e8c73c83f9488097a4229db659))

## [0.16.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.16.0...ai-sdlc-plugin-v0.16.1) (2026-09-05)


### Bug Fixes

* bump plugin runtimeDependencies pins to ^0.19.0 + sync mechanism (AISDLC-574) ([#999](https://github.com/ai-sdlc-framework/ai-sdlc/issues/999)) ([38b3ae5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/38b3ae5d95325efe878a4f24c2334dd2b8a1b71d))

## [0.16.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.15.2...ai-sdlc-plugin-v0.16.0) (2026-09-05)


### Features

* wire nonce injection into reviewer dispatch (AISDLC-573) ([#996](https://github.com/ai-sdlc-framework/ai-sdlc/issues/996)) ([575cb69](https://github.com/ai-sdlc-framework/ai-sdlc/commit/575cb69b28435358a63211c43e8b4f8ccce4520e))

## [0.15.2](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.15.1...ai-sdlc-plugin-v0.15.2) (2026-09-05)


### Bug Fixes

* bind verdictClass independent to reviewer role, not just timing (AISDLC-572) ([#990](https://github.com/ai-sdlc-framework/ai-sdlc/issues/990)) ([708abc6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/708abc6cdc8ac6c18e9906a5232990805cef1cb8))

## [0.15.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.15.0...ai-sdlc-plugin-v0.15.1) (2026-09-04)


### Bug Fixes

* register SubagentStart hook in canonical marketplace manifest (AISDLC-571) ([#988](https://github.com/ai-sdlc-framework/ai-sdlc/issues/988)) ([bf37c2b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bf37c2b437d789094733e19527ddbcd52f96fc73))

## [0.15.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.14.0...ai-sdlc-plugin-v0.15.0) (2026-09-04)


### Features

* add verdictClass trust class to v6 attestation leaves (AISDLC-568) ([#986](https://github.com/ai-sdlc-framework/ai-sdlc/issues/986)) ([338df4e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/338df4e362cf61c985d8afb16aff7d6e14fce3ee))

## [0.14.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.13.0...ai-sdlc-plugin-v0.14.0) (2026-09-04)


### Features

* configurable .github/workflows blocking + worktree isolation (AISDLC-567) ([#982](https://github.com/ai-sdlc-framework/ai-sdlc/issues/982)) ([880538f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/880538f615e923c5e7ad005a42bf3a6e2bab1e05))
* ship a consumer-runnable v6 attestation verifier (AISDLC-566) ([#981](https://github.com/ai-sdlc-framework/ai-sdlc/issues/981)) ([fe19066](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fe19066e41ad05dbb87a1e5aacf038451bb9289d))

## [0.13.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.12.0...ai-sdlc-plugin-v0.13.0) (2026-09-04)


### Features

* **orchestrator:** ship check-attestation-sign.sh + fix the pre-push hook installer (AISDLC-555) ([#973](https://github.com/ai-sdlc-framework/ai-sdlc/issues/973)) ([94f2af4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/94f2af4965809a391bc28b8ade46e8c64e00be58))
* worktree-aware backlog task ID allocator (AISDLC-559) ([#965](https://github.com/ai-sdlc-framework/ai-sdlc/issues/965)) ([4d6e2ee](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4d6e2ee9117e1d5a61daf851c59a53c8d00aa228))


### Bug Fixes

* make attestation signing reachable in adopter repos (AISDLC-554) ([#963](https://github.com/ai-sdlc-framework/ai-sdlc/issues/963)) ([2be38fb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2be38fbbc4490686e932e1a4766ba215a03bc55a))
* make pipeline-cli self-heal reachable + loud dependency gates (AISDLC-557) ([#962](https://github.com/ai-sdlc-framework/ai-sdlc/issues/962)) ([91f4e8b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/91f4e8b569b2e1b2930a74731bb1db71a43c6a30))

## [0.12.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.11.0...ai-sdlc-plugin-v0.12.0) (2026-07-29)


### Features

* ship decision-rubric plugin skill + wire into decision policy ([#953](https://github.com/ai-sdlc-framework/ai-sdlc/issues/953)) ([4e88e69](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4e88e69b37b1decf80554617915b9dbb0e73b8b7))

## [0.11.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.10.0...ai-sdlc-plugin-v0.11.0) (2026-06-10)


### Features

* AISDLC-464 remaining gaps — execute.md lib sourcing, schema tightening, drift guard ([#805](https://github.com/ai-sdlc-framework/ai-sdlc/issues/805)) ([7bb2191](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7bb2191b7a62f89fd7f123a9cd25cb30c6161f63))
* AISDLC-480 surface dispatched-session decisions to Decision Catalog (async escape hatch) ([#830](https://github.com/ai-sdlc-framework/ai-sdlc/issues/830)) ([80cd5a7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/80cd5a7efb5a336be15aa310a5b2ae8075dc6c55))
* AISDLC-481 dispatch-session heartbeat reaper + cancel back-channel (v1 cancel-only) ([#827](https://github.com/ai-sdlc-framework/ai-sdlc/issues/827)) ([9adc050](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9adc0502d748770591e0af956027c8ff9c188e1f))
* AISDLC-483 default code/test review to Codex harness (cost control) ([#826](https://github.com/ai-sdlc-framework/ai-sdlc/issues/826)) ([6ff5c39](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6ff5c392d9e0c639e60d67b790be56b167841d2e))
* **orchestrator:** AISDLC-449 reverify cached blockers before extending passive heartbeat ([#804](https://github.com/ai-sdlc-framework/ai-sdlc/issues/804)) ([93c3671](https://github.com/ai-sdlc-framework/ai-sdlc/commit/93c3671fcd6701106538875d02d973f5e55af981))
* rfc-0043 phase 4 — hardened reviewer matrix + prompt-injection hardening (AISDLC-500) ([#846](https://github.com/ai-sdlc-framework/ai-sdlc/issues/846)) ([886d640](https://github.com/ai-sdlc-framework/ai-sdlc/commit/886d640c9a27b4a1e1d04217f742787c36164b65))


### Bug Fixes

* AISDLC-482 guard rm -rf on possibly-empty path vars (autonomous-run safety) ([#823](https://github.com/ai-sdlc-framework/ai-sdlc/issues/823)) ([afb54d9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/afb54d94fc6c86a66c7b1f7e1ef7e48abfafba4e))
* AISDLC-485 execute-parallel spawned sessions don't hang on permission prompts (DEC-0009 opt-in) ([#822](https://github.com/ai-sdlc-framework/ai-sdlc/issues/822)) ([ddaa78d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ddaa78df1467023b82abaadd8d147c358db5035e))
* AISDLC-486 dev subagent updates inbound refs on rename (avoid Backlog Drift stall) ([#829](https://github.com/ai-sdlc-framework/ai-sdlc/issues/829)) ([ae8c7a1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ae8c7a13dd57aec838ebcf844a52a765c7f689a5))
* **plugin:** rename /ai-sdlc:review command to review-pr (AISDLC-474) ([#789](https://github.com/ai-sdlc-framework/ai-sdlc/issues/789)) ([a09b87d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a09b87d6c5a7abe7e65f1ef9826cdb9b30058472))
* robustness follow-ups to execute-parallel wrapper (AISDLC-464) ([#773](https://github.com/ai-sdlc-framework/ai-sdlc/issues/773)) ([3938e5c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3938e5cd33265dfbec329735bf27ed415d99cccf))

## [0.10.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.9.2...ai-sdlc-plugin-v0.10.0) (2026-05-28)


### Features

* add /ai-sdlc execute-parallel tmux wrapper (AISDLC-462) ([#764](https://github.com/ai-sdlc-framework/ai-sdlc/issues/764)) ([dda8c5c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dda8c5c5edee0d29775c870f6226534ddc7582b7))
* ai-sdlc rfc init scaffold + framework-rfc template (AISDLC-327) ([#751](https://github.com/ai-sdlc-framework/ai-sdlc/issues/751)) ([0221d88](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0221d883b98b764cfa4d981fe64f8182c6e49a8b))
* **attestation:** reviewer-side signed sub-attestations — partial closure of 2026-05-20 forgery hole (AISDLC-380) ([#580](https://github.com/ai-sdlc-framework/ai-sdlc/issues/580)) ([1568606](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1568606d2f4e8f7c4c5e3b15df8be11140f88f68))
* **ci:** changelog.md owned by release-please; warn on feature-branch edits (AISDLC-401) ([#637](https://github.com/ai-sdlc-framework/ai-sdlc/issues/637)) ([1779ed5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1779ed5dc2f4b31d1ae021ed0ae058527c0a3e6c))
* **ci:** content-address envelope filenames via git patch-id (AISDLC-398) ([#632](https://github.com/ai-sdlc-framework/ai-sdlc/issues/632)) ([b15e312](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b15e31238e25aad0c411dd863421458ae99ad5fe))
* **ci:** flaky-test convention + nightly workflow + pre-commit short-circuit (AISDLC-371 reopen) ([#561](https://github.com/ai-sdlc-framework/ai-sdlc/issues/561)) ([21e3f2d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/21e3f2d5a9d7aed7a475b49f7a87f831b2f9eb9c))
* **ci:** sign MCP server npm tarball SHA in DSSE attestation (AISDLC-439) ([#738](https://github.com/ai-sdlc-framework/ai-sdlc/issues/738)) ([e327127](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e3271274f7d4c727d9b37ca9d92c67c1a29fdc85))
* **deps:** frontier dispatch-readiness rubric (AISDLC-451) ([#746](https://github.com/ai-sdlc-framework/ai-sdlc/issues/746)) ([af36f9f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/af36f9fdfec8ebcd4a22f4ef44dd3a5276975d28))
* **dispatch:** RFC-0041 Phase 1.5 — iteration mechanism (Conductor-triggered, Worker-driven session resumption) [needs-human-attention] (AISDLC-377.2) ([#586](https://github.com/ai-sdlc-framework/ai-sdlc/issues/586)) ([8dfcfa0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8dfcfa03a6de7e6d6158c4780f233aba2296c2f7))
* **docs:** agentic scope-creep prevention guardrails (AISDLC-308) ([#630](https://github.com/ai-sdlc-framework/ai-sdlc/issues/630)) ([705fef8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/705fef8da784a890c5885547be81e262e7ea4c5b))
* **docs:** prohibit subagent inline OQ resolution + add reviewer check (AISDLC-298) ([#540](https://github.com/ai-sdlc-framework/ai-sdlc/issues/540)) ([fb55bad](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fb55badb5c7fbf6cb2f38918baf30addb45df685))
* emit transcript leaves after reviewer runs (AISDLC-383.8) ([#602](https://github.com/ai-sdlc-framework/ai-sdlc/issues/602)) ([87fc52b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/87fc52b2b8f31270eba9a96aaff5e56640a27aca))
* **execute:** accept GH issue numbers (Option A: inline TaskSpec + sourceKind) (AISDLC-393, closes [#612](https://github.com/ai-sdlc-framework/ai-sdlc/issues/612)) ([#620](https://github.com/ai-sdlc-framework/ai-sdlc/issues/620)) ([ca72663](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ca726635122417a890c29a5be2a72852164f7e8d))
* **orchestrator:** add compliance-posture wizard step to ai-sdlc init (AISDLC-324) ([#546](https://github.com/ai-sdlc-framework/ai-sdlc/issues/546)) ([dbeaac2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dbeaac229555dbc5ba79099f1c158bb00fd42fae))
* **orchestrator:** ci-triggered PR conflict-resolver agent (AISDLC-460) ([#761](https://github.com/ai-sdlc-framework/ai-sdlc/issues/761)) ([f84c3e1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f84c3e186c8b9feb824fa64b1e4edd6925d8b711))
* **orchestrator:** contentHashV5 — delta-hash with embedded signedMergeBase (AISDLC-362) ([#535](https://github.com/ai-sdlc-framework/ai-sdlc/issues/535)) ([8455935](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8455935e9a476be8e005623b35c417e7a8911e35))
* **orchestrator:** default spawner = claude + ANTHROPIC_API_KEY warning (AISDLC-352) ([#532](https://github.com/ai-sdlc-framework/ai-sdlc/issues/532)) ([7863ca2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7863ca2e41a3aaeb2ec8ebabf9bf6e7eeee40daf))
* **orchestrator:** flip v6 attestation default-ON (AISDLC-409) ([#641](https://github.com/ai-sdlc-framework/ai-sdlc/issues/641)) ([1640698](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1640698a36634ba31f0521ac449dbcae3943e3d0))
* **orchestrator:** Pattern X — dev pushes, Conductor reconciles (AISDLC-396) ([#621](https://github.com/ai-sdlc-framework/ai-sdlc/issues/621)) ([dae8a58](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dae8a588739c81c6a645f26a2c903da692c70609))
* **orchestrator:** prune stale parent debris when task ID in completed (AISDLC-446) ([#735](https://github.com/ai-sdlc-framework/ai-sdlc/issues/735)) ([9a7f4b5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9a7f4b5c7476088abab3e6e4c8b18a3bfe66bbd6))
* **orchestrator:** reconcile sub-tick + reviewer-pass cache (AISDLC-418) ([#662](https://github.com/ai-sdlc-framework/ai-sdlc/issues/662)) ([8bbb777](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8bbb77796b30fd40b9f2686c8964df384cf0c958))
* **orchestrator:** rfc-0016 phase 5 — per-class bias + 3-state token + pr-comment (AISDLC-283) ([#522](https://github.com/ai-sdlc-framework/ai-sdlc/issues/522)) ([c76c443](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c76c44303e248b671fef2b344f61aa9e9d71b9d8))
* **orchestrator:** rfc-0036 phase 4 — cli-import-spec spec-kit bridge (AISDLC-329) ([#668](https://github.com/ai-sdlc-framework/ai-sdlc/issues/668)) ([f935954](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f935954c817d1bd41125ede01e58267436affc1b))
* Phase 1 transcript capture in reviewer subagents (AISDLC-383.1) ([#593](https://github.com/ai-sdlc-framework/ai-sdlc/issues/593)) ([bc55b5c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bc55b5c5c2c5dd72f7840005f1171748a51390c4))
* **pipeline-cli:** RFC-0035 Phase 1 — Decision resource schema + cli-decisions {list, show, add} (AISDLC-285) ([#504](https://github.com/ai-sdlc-framework/ai-sdlc/issues/504)) ([019cdfe](https://github.com/ai-sdlc-framework/ai-sdlc/commit/019cdfe265a3301580c003c06a792d6e1ef89c03))
* **spec:** add dispatch board protocol + in-session-agent worker (AISDLC-377.1) ([#576](https://github.com/ai-sdlc-framework/ai-sdlc/issues/576)) ([0685b95](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0685b9512661fb6c9fe29b41dc6f70216b7a345c))
* v6 envelope schema + signer (RFC-0042 phase 2) (AISDLC-383.3) ([#598](https://github.com/ai-sdlc-framework/ai-sdlc/issues/598)) ([666858d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/666858d89a7f7149dde5d1ab63296fe3568d7be2))


### Bug Fixes

* **attestation:** exclude transcript-leaves/ from patch-id (AISDLC-422) ([#680](https://github.com/ai-sdlc-framework/ai-sdlc/issues/680)) ([a42309e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a42309e8503996518785f38b3d76affd36d7f15a))
* **ci:** prevent stale-envelope accumulation across queue rebases (AISDLC-274) ([#490](https://github.com/ai-sdlc-framework/ai-sdlc/issues/490)) ([e78b0a0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e78b0a029972c3ade9f5adce1d8624675e7ea7e1))
* emit hookEventName in session-start + subagent-start hooks (AISDLC-382) ([#585](https://github.com/ai-sdlc-framework/ai-sdlc/issues/585)) ([bb94edd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bb94edde0fe11c0943c3c8c82ec8d7ec67076d7e))
* heal plugin install via session-start hook + parse runtimeDependencies (AISDLC-441) ([#719](https://github.com/ai-sdlc-framework/ai-sdlc/issues/719)) ([790e38b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/790e38bf9d7fb288f3ed5f968cb1e3780d6646d2))
* make /ai-sdlc execute portable to adopter projects (AISDLC-272) ([#482](https://github.com/ai-sdlc-framework/ai-sdlc/issues/482)) ([98b5a51](https://github.com/ai-sdlc-framework/ai-sdlc/commit/98b5a51b0a386daf7128f251797a354b71df345d))
* **orchestrator:** add OpenPullRequestExists filter to close deadlock (AISDLC-361) ([#534](https://github.com/ai-sdlc-framework/ai-sdlc/issues/534)) ([09d78be](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09d78be549eb5cab6d2ba7289183d0bdf100a4ee))
* **orchestrator:** address PR [#576](https://github.com/ai-sdlc-framework/ai-sdlc/issues/576) unaddressed majors + file AISDLC-380 governance task (AISDLC-377.1) ([#577](https://github.com/ai-sdlc-framework/ai-sdlc/issues/577)) ([87aab49](https://github.com/ai-sdlc-framework/ai-sdlc/commit/87aab494b340e43c38d0dfc64e3d5d0943cd1ba0))
* **orchestrator:** auto-rearm after force-push + branch-slug helper (AISDLC-356) ([#533](https://github.com/ai-sdlc-framework/ai-sdlc/issues/533)) ([6a36c62](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6a36c62deb4c233bda989bea952b8fbf42188670))
* **orchestrator:** init auto-yields to defaults in non-TTY contexts (AISDLC-263) ([#472](https://github.com/ai-sdlc-framework/ai-sdlc/issues/472)) ([cf8996d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cf8996d53425ca8f101355d1c01b38efa34dfb9e))
* **orchestrator:** pipeline error propagation + PR auto-promote + gh PATH detection (AISDLC-354) ([#531](https://github.com/ai-sdlc-framework/ai-sdlc/issues/531)) ([b365b2b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b365b2bcbd701e14e39f5b0b6fb1777d6b9cdd56))
* **orchestrator:** resume-from-draft stale verdict + verdict shape + degenerate retry (AISDLC-355) ([#527](https://github.com/ai-sdlc-framework/ai-sdlc/issues/527)) ([117f4b9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/117f4b9f33b23b3df4c4ffdea6aa32c43a6416fb))
* **plugin:** skill-body env gates match AISDLC-411 default-ON polarity ([#645](https://github.com/ai-sdlc-framework/ai-sdlc/issues/645)) ([f125a5c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f125a5c861148b9152584efb810697b1982fb6da))
* remove AISDLC-215 docs-only auto-approve synthesis (AISDLC-387) ([#603](https://github.com/ai-sdlc-framework/ai-sdlc/issues/603)) ([af70882](https://github.com/ai-sdlc-framework/ai-sdlc/commit/af708826e4f4139485450f2acb566b55f876814b))

## [0.9.2](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.9.1...ai-sdlc-plugin-v0.9.2) (2026-05-12)


### Bug Fixes

* **plugin:** kill Stop-hook infinite loop in deferred-coverage-check ([#456](https://github.com/ai-sdlc-framework/ai-sdlc/issues/456)) ([e9cc422](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e9cc422fe971bbc305c6c8dfe789dbc5c7a7978f))

## [0.9.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.9.0...ai-sdlc-plugin-v0.9.1) (2026-05-11)


### Bug Fixes

* **plugin:** re-add pipeline-cli runtime dep + ship check-orchestrator-state.sh ([#453](https://github.com/ai-sdlc-framework/ai-sdlc/issues/453)) ([be4ef47](https://github.com/ai-sdlc-framework/ai-sdlc/commit/be4ef477002c069c3aa72ce29d1436be10b43183))

## [0.9.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.8.1...ai-sdlc-plugin-v0.9.0) (2026-05-11)


### Features

* add per-file-delta contentHashV3 to attestation predicate (AISDLC-101) ([563d9fc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/563d9fc612193adbed4c0f4bfaa56ad58b5d184a))
* add pipelineVersion to attestation predicate (AISDLC-100.6) ([6ac0ac9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6ac0ac9dc1d4416276a7ae0e5f1a8e32b00c4aae))
* add Stage B LLM-evaluator + composite Stage A+B refinement reviewer (AISDLC-115.3) ([27a596f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/27a596f1c8cfdb1f1b12495d4cb1454cd4c6142f))
* add Step 0.5 to auto-sync untracked parent task files (AISDLC-217) ([#370](https://github.com/ai-sdlc-framework/ai-sdlc/issues/370)) ([473856c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/473856ce66b2d469b2096d67bf5c56701f1209e5))
* **ci:** add RFC docs-drift gate (AISDLC-69.3) ([57e9c69](https://github.com/ai-sdlc-framework/ai-sdlc/commit/57e9c697067f174791004327ec768237b9516f44))
* **ci:** ci-side attestor signs attestations after reviewer approval (AISDLC-87) ([83b69cf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/83b69cf113440e776ed018300c03c503a69e871f))
* **ci:** cost-savers — skip CI reviewers on valid attestation + budget circuit breaker (AISDLC-147) ([136dae8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/136dae894f927f32303d0fe84e7c636894eb7407))
* **ci:** open PR as draft, sign envelope before ready (1 CI run per PR) (AISDLC-218) ([#376](https://github.com/ai-sdlc-framework/ai-sdlc/issues/376)) ([23d7e54](https://github.com/ai-sdlc-framework/ai-sdlc/commit/23d7e54e1add058855bce398d4fc65b4ad1d2802))
* **ci:** pre-push hook auto-signs attestation when verdicts exist (AISDLC-133) ([2b5dfd6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2b5dfd6894a752c378c24e251e41fa89d94f4d3e))
* Codex harness adapter + Step 2 slug fallback (AISDLC-202.2) ([#402](https://github.com/ai-sdlc-framework/ai-sdlc/issues/402)) ([767f5f3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/767f5f329c4df331fd196d7483b91652a1625683))
* **deps:** cli-deps dependency graph + dispatch frontier integration (AISDLC-117) ([dd5230f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dd5230f74f5a6d164eb31a50fc8f42523db50465))
* **deps:** incremental review — skip/delta when contenthash unchanged (AISDLC-142) ([2f85444](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f85444a129602d5552c35a007331daa515dab02))
* **deps:** rfc-0014 phase 5 — soak corpus aggregator + hybrid promotion runbook (AISDLC-167.5) ([61189d8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/61189d896538919f21752a4392409a744d691f90))
* **deps:** rfc-0015 phase 3 — pre-dispatch filter chain (AISDLC-169.3) ([1aecbcf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1aecbcf95048dfcd54631b50c83229c31b9a18b4))
* **deps:** wire conditional review classifier into Step 7 (AISDLC-141) ([69ba3d7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/69ba3d7a2d65f9704f3d92e4473c487388cc9763))
* execute-orchestrator subagent for first-class parallel runs (AISDLC-82) ([206b3ca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/206b3cae781a002cb72ebe6ae70f1f3889c53270))
* **mcp-advisor:** add Codex reviewer subagents for cross-harness review (AISDLC-247) ([#412](https://github.com/ai-sdlc-framework/ai-sdlc/issues/412)) ([b245a34](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b245a3406b89309e1738d369b3ff3601761c677b))
* **mcp-advisor:** add Pattern-C-aware task_create tool (AISDLC-234) ([#411](https://github.com/ai-sdlc-framework/ai-sdlc/issues/411)) ([d200323](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d20032392346756c80a9617efde39436b3928728))
* migrate dogfood watch CLI to executePipeline() from pipeline-cli (AISDLC-100.5) ([361cbb1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/361cbb1fdc099c26723c507d36991a2124fe2d93))
* nag on stale plugin version at session start (AISDLC-89) ([6278d0c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6278d0c9f7b990ad5db6c853a4082a799a7c1466))
* **orchestrator:** add DispatchabilityFilter for dispatchable:false frontmatter (AISDLC-243) ([#413](https://github.com/ai-sdlc-framework/ai-sdlc/issues/413)) ([8b93759](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b9375993336ec4e1c5d2f83c0e33d64619cb3b8))
* **orchestrator:** dor bypass + 3-round escalation (AISDLC-115.7) ([9af3ed3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9af3ed355082ed57df0ade0d1461f00834255fef))
* **orchestrator:** dor metrics + slack digest (AISDLC-115.6) ([421255b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/421255bb74af8f8a90140a3c558b605e17127ea7))
* **orchestrator:** inline spawner consumer bridge for /ai-sdlc orchestrator-tick (AISDLC-225) ([#390](https://github.com/ai-sdlc-framework/ai-sdlc/issues/390)) ([c5e5e3a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c5e5e3a1958a586379331af674737a64cdbc41c5))
* **orchestrator:** resume from interrupted runs (AISDLC-242) ([#415](https://github.com/ai-sdlc-framework/ai-sdlc/issues/415)) ([b063657](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b063657f62c9082d5af795caba18a1e10ebde301))
* **orchestrator:** rfc-0011 phase 4 — definition-of-ready composition (AISDLC-115.5) ([6c0e997](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c0e9977f52405bb5d333b8e4e65d79f2f720715))
* **orchestrator:** self-heal parent repo state at Step 0 (AISDLC-137) ([eed5f39](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eed5f3977ff64f00a996ef251871c4af882c7cd2))
* **orchestrator:** step 3 auto-cleans stale branches in autonomous mode (AISDLC-224) ([#377](https://github.com/ai-sdlc-framework/ai-sdlc/issues/377)) ([35892f5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/35892f5275eb97af622f6529d549d762a45c5826))
* **pipeline-cli:** make publishable as @ai-sdlc/pipeline-cli npm package (AISDLC-245.1) ([#442](https://github.com/ai-sdlc-framework/ai-sdlc/issues/442)) ([a2f527a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a2f527a9752e315577d4d17142047ca8f422c3dd))
* **plugin:** slash commands resolve paths via CLAUDE_PLUGIN_DIR (AISDLC-245.4) ([#443](https://github.com/ai-sdlc-framework/ai-sdlc/issues/443)) ([990ee52](https://github.com/ai-sdlc-framework/ai-sdlc/commit/990ee5279949dc0f9d93da4274edcb114e75e9ab))
* pre-push hook auto-closes backlog tasks; retire backlog-task-complete.yml (AISDLC-220) ([#372](https://github.com/ai-sdlc-framework/ai-sdlc/issues/372)) ([5d344fb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5d344fba7ce876691a6e380a64c7c6fe5e7f29ee))
* pre-sign rebase + conditional re-review at Step 10.5 (AISDLC-102) ([ff3d904](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ff3d90479f79b2019709d0ccaa70306e2cdbd1af))
* prevent CI-skip magic tokens from disabling workflows (AISDLC-88) ([1550d4b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1550d4b694871d76dc63345e860d5dfebd08be6a))
* rebase-resolver subagent + /ai-sdlc rebase command (AISDLC-105) ([0122951](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0122951bf5cd073a371cea5cb8ea6c40a4d48621))
* respect Pattern C — route MCP backlog writes to active worktree (AISDLC-216) ([#365](https://github.com/ai-sdlc-framework/ai-sdlc/issues/365)) ([c60ffbe](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c60ffbe58039dd0357abaf75aa9b47e43d5dae23))
* **spec:** attestation harness context + Codex finalization via MCP task_complete (AISDLC-202.3) ([#414](https://github.com/ai-sdlc-framework/ai-sdlc/issues/414)) ([c994a1b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c994a1bb476ddb9cee35de6c20b6d3bb01250f91))
* **spec:** developer subagent — rebase onto main before push (AISDLC-168) ([164f88c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/164f88c6e66f095c6c1b7e3bbe5126f8de50acac))
* **spec:** make pipeline.yaml canonical; deprecate pipeline-backlog.yaml (AISDLC-245.5) ([#444](https://github.com/ai-sdlc-framework/ai-sdlc/issues/444)) ([281d139](https://github.com/ai-sdlc-framework/ai-sdlc/commit/281d1397400778f7dd90ff78ad24197303b6643f))
* **spec:** strengthen developer subagent prompt — push + PR are required, not optional (AISDLC-164) ([b7f2ef3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b7f2ef325386c29519379b75659a3864fb4ef7f6))
* verifier Phase 3 — require contentHashV3, bump schema to v3 (AISDLC-103) ([4602edf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4602edf92cc24d12fa90167b52ff31a95247eaf8))
* wrap pipeline-cli step functions as MCP tools (AISDLC-100.3) ([cf0b330](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cf0b330e6d52147018bbd1bd50dabe2d975d1be3))


### Bug Fixes

* add publishConfig.access=public to mcp-server (lost from main somehow) ([9559375](https://github.com/ai-sdlc-framework/ai-sdlc/commit/95593759dbea1ef3eb356bef27e8ba049b6f641b))
* add rebase-tolerant contentHash to attestation predicate (AISDLC-94) ([feb5259](https://github.com/ai-sdlc-framework/ai-sdlc/commit/feb52591f66de353193c9d7c9111ce4b3f9e7137))
* address reviewer feedback for AISDLC-105 ([1246cca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1246ccab6c13522f108c390a076f87d2ee21c3a1))
* address reviewer feedback for AISDLC-88 ([9090700](https://github.com/ai-sdlc-framework/ai-sdlc/commit/909070056ef6b7fc359eea12f497e5445aa71a68))
* address reviewer feedback for AISDLC-94 dual-hash ([957e1f3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/957e1f344d9d2b5691fd3ca98d39bc82bd581376))
* address reviewer feedback for orchestrator fix (AISDLC-90) ([fb6fd08](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fb6fd08fb4b88c05c831a027a18d9236e39c9fec))
* address round-3 reviewer feedback for AISDLC-88 ([b00b106](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b00b106bff8d0443e1fe853635ebb92536361cce))
* also remove agent-Stop hook from .claude-plugin/plugin.json (review feedback) ([ada3f15](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ada3f15ec860bebf0e31bde815060f5f033b63bb))
* build pipeline-cli before bundling MCP server ([d379a68](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d379a68a3e2ebfde90ce5adb4ec72fa0ac1e62fe))
* **ci:** slash command body's slug + preflight bugs that block dispatch on long-titled tasks ([#332](https://github.com/ai-sdlc-framework/ai-sdlc/issues/332)) ([491aef9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/491aef92124ad9a4af80b9bd3e16d8395072c0c1))
* **deps:** incremental-review marker requires trusted author (AISDLC-142 round 2 — CRITICAL) ([eedc0df](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eedc0df5ef42d546b87fe72135e715efdf72c765))
* execute-orchestrator tool declarations (AISDLC-90) ([b580ecb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b580ecb9f84b6ab0e545a507a270ef7b84c29b4c))
* **orchestrator:** enforce dev subagent JSON contract with one retry on parse failure (AISDLC-176) ([28bc0ea](https://github.com/ai-sdlc-framework/ai-sdlc/commit/28bc0eae3dd9ecd3f7fc967d4e57e64cfbd92825))
* **orchestrator:** preserve unknown frontmatter fields in backlog task editor (AISDLC-73) ([a1a840e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a1a840eb7035959386778c7bed598bc301a2a279))
* **orchestrator:** track in-flight dispatches to prevent concurrent re-dispatch (AISDLC-179) ([df274e1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/df274e18a06a6969fa5d3c116fa2a13cc1a286a3))
* **orchestrator:** worktree mutex serializes git ops to prevent .git/config.lock races (AISDLC-241) ([#409](https://github.com/ai-sdlc-framework/ai-sdlc/issues/409)) ([1d0184b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1d0184b8aef246b68feba52e7b7b1178c60ef786))
* per-worktree active-task sentinel for parallel /ai-sdlc execute (AISDLC-81) ([443e8e7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/443e8e7926c02c6ad333ad3f1d804bbd687ff741))
* resolve MCP project root via env-var + cwd-fallback (AISDLC-99) ([fa3244e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fa3244ec2d5cb8b28693d0814b7303b80f408935))
* sweep squash-merged worktrees via --state all query (AISDLC-204) ([#349](https://github.com/ai-sdlc-framework/ai-sdlc/issues/349)) ([714606c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/714606c6334c53a38b0b48356e3da056cd154e4e))


### Reverts

* move /ai-sdlc execute pipeline back inline (AISDLC-98) ([6a15473](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6a1547336e74ea81d98f3fad0f12faff33f19be6))

## [0.8.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.8.0...ai-sdlc-plugin-v0.8.1) (2026-04-30)


### Bug Fixes

* address reviewer feedback for orchestrator fix (AISDLC-90) ([529d22c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/529d22c5e4162d1a95b8e1af9d2c1ee975aa0667))
* execute-orchestrator tool declarations (AISDLC-90) ([c27f769](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c27f7690cdf3c9511859b08c19e81a215df5155b))

## [0.8.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/ai-sdlc-plugin-v0.7.1...ai-sdlc-plugin-v0.8.0) (2026-04-29)


### Features

* add Claude Code plugin and SDK runner for native governance integration ([804f068](https://github.com/ai-sdlc-framework/ai-sdlc/commit/804f06801e388fb356cde716291abc4e3386f050))
* **ci:** ci-side attestor signs attestations after reviewer approval (AISDLC-87) ([bcc811d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bcc811d10981e01275066ec235f5ff146b1b8927))
* execute-orchestrator subagent for first-class parallel runs (AISDLC-82) ([e48a7cd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e48a7cd9ca33905a891377fa48931b7003ba3c46))
* harden plugin hooks for coverage, turbo, and .env ([a688dc5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a688dc55c268244a37b066f577022d8159a0eb71))
* **orchestrator:** /ai-sdlc execute slash command for backlog tasks ([f0ddaa1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f0ddaa1794034b7519b52040e2ff3ad86c927930))
* **orchestrator:** cryptographic review attestations for skip-duplicate-CI (AISDLC-74) ([a120071](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a120071720d91545c51b6c91b05a3ffb223d2cf5))
* **orchestrator:** rfc-0010 phase 2.5 model routing + classifier ([12b9750](https://github.com/ai-sdlc-framework/ai-sdlc/commit/12b97508db1874b847d4fb40e210cfbef62f3c1a))
* **orchestrator:** rfc-0010 phase 2.7 harness adapter framework ([847a965](https://github.com/ai-sdlc-framework/ai-sdlc/commit/847a96541f45924f89070c8a106ff83e329d8d12))
* **orchestrator:** subagentStart governance + write/edit blocked-path enforcement ([7fbe49b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7fbe49b09f86fe1397fbf3a3c59c65700c9052f3))
* rewrite fix-pr skill to chain cli-fix-ci + cli-fix-review ([e03241c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e03241c4863de661cf23cc0af4f08fe443867db7))
* rewrite review skill to invoke cli-review ([71a6cf0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/71a6cf00a0d12a920e63baf197e1044dcb87a550))
* rewrite triage skill to use RFC-0008 admission composite ([28d26a8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/28d26a899160b85a3ec6d294c58d85e27e7a5f21))
* triage skill renders provenance + quality flags ([324de6b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/324de6b496a22c608099148c75b9a777b389276e))


### Bug Fixes

* bundle ai-sdlc-plugin mcp-server + commit dist/bin.js (AISDLC-75) ([2251558](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2251558c555edb2d1bf66671bdc683bd6f01cfad))
* coverage hook skips gracefully when @vitest/coverage-v8 not installed ([ee5f86f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ee5f86fa4c4f5d915332a664dbfbcb233caf7c03))
* coverage hook uses test:coverage script instead of passing --coverage flag ([4c35ebd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4c35ebdb32806292d862d392c225d0f0da9fb2ed))
* **orchestrator:** active-task sentinel file (env vars don't propagate mid-session) ([1fafb58](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1fafb58d1a3900c7d3cb6ecb3b9464f631bb16b5))
* **orchestrator:** preserve unknown frontmatter fields in backlog task editor (AISDLC-73) ([6744997](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6744997a8f56c2651c88d279333c765749bc7c8d))
* **orchestrator:** schema-validate attestation predicate + sanitize GITHUB_OUTPUT (AISDLC-74) ([09ccaf3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09ccaf3c66709ae93af06a59d3cfbe617a7281e4))
* per-worktree active-task sentinel for parallel /ai-sdlc execute (AISDLC-81) ([8c6bb4f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8c6bb4f86515a2353d2a7c52e3e60315190f26fb))
* plugin install fixes, quality gate false positives, gitignore deduplication ([cf84f09](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cf84f09cf93aabd8e22acc5e0262a4ed22d4e4e0))
