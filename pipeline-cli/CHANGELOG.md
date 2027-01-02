# Changelog

## [0.61.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.60.0...pipeline-cli-v0.61.0) (2027-01-02)


### Features

* an Extensions screen lists and shows what sessions load (AISDLC-1910) ([#4609](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4609)) ([b170d83](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b170d83b443c61feccce9f66db4b170603cf75f2))
* **ci:** substrate gate checks schema, preserved locks and field classes (AISDLC-1943) ([#4562](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4562)) ([3a46799](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3a467998afad768f5af4f1b9d3faf69d3803789f))
* **control-service:** read calls for runs and their transcripts (AISDLC-1905) ([#4607](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4607)) ([33b7a40](https://github.com/ai-sdlc-framework/ai-sdlc/commit/33b7a409fe79bd7c71d2949144818ccee0721359))
* **desktop-app:** a running attempt shows its last activity and what it waits for (AISDLC-1906) ([#4628](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4628)) ([afe60cb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/afe60cba82bb3dc05f321e6f61e5563635d606ec))
* **desktop-app:** a Runs view shows the history and logs of each task run (AISDLC-1695.1) ([#4613](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4613)) ([5011746](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5011746f49b704e55d99da70a10a4b706c017b1c))
* expected task cost is estimated from the usage ledger (AISDLC-1949) ([#4649](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4649)) ([0aafb9e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0aafb9e40fada5dbce7d66a9e80d7c1357222002))
* next-step instructions fit any CLI and a run keeps the CLI it started with (AISDLC-1919) ([#4531](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4531)) ([ad43f4c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ad43f4c382284a10843a6d98cf0ce878d53c7f81))
* **orchestrator:** list dated decision records in the governance report (AISDLC-1862) ([#4652](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4652)) ([c130d4b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c130d4b845bb9247e652c5689c5676f771d27fe3))
* **pipeline-cli:** a driver runs one task in Codex, one sandboxed process per agent (AISDLC-1920) ([#4533](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4533)) ([c20db1f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c20db1f346da4d5a22b0c0088cba614db6a1c33d))
* **pipeline-cli:** a running hierarchy updates to a new plugin release between tasks (AISDLC-1996) ([#4605](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4605)) ([459f683](https://github.com/ai-sdlc-framework/ai-sdlc/commit/459f68339451f49c313c762601cc2b127bdcecc3))
* **pipeline-cli:** cli-hierarchy up updates the plugin before it starts sessions (AISDLC-1995) ([#4600](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4600)) ([ff74ac1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ff74ac1d8956ec263a0c17ea1f36f3709b0d30e4))
* **pipeline-cli:** cli-usage replay can run a reviewer in Codex (AISDLC-1922) ([#4532](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4532)) ([a67ff66](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a67ff66504f9054bc8b9794bc7537500fd153351))
* **pipeline-cli:** nine checks prove a Codex review, stored as a trial that does not count (AISDLC-1921) ([#4546](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4546)) ([a87e1c4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a87e1c4e265712ce8446d3367dace355d33bfb15))
* **pipeline-cli:** one extra executor slot for a PR repair near the budget line (AISDLC-1997) ([#4606](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4606)) ([f4616b2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f4616b274e531aa1e253f4d0eaa0b7142c9521db))
* **pipeline-cli:** only a notice that needs action wakes the planner (AISDLC-1969) ([#4520](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4520)) ([c6cc74e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c6cc74ec42d2bba231624ea2e4200f4d7fb80582))
* **pipeline-cli:** the claim order uses effective priority by default (AISDLC-1947) ([#4565](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4565)) ([d5a7ae9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d5a7ae9ee4d85bb40fc5727fcdfc3d68fc186280))
* **pipeline-cli:** tokens per run and per agent type from the run record (AISDLC-1907) ([#4658](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4658)) ([a89b94a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a89b94a21b26115e133566f8ebe88a9f71f9445f))


### Bug Fixes

* a rebase conflict at the ship step starts its conflict round without the planner (AISDLC-1998) ([#4622](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4622)) ([5ae6f62](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5ae6f620546eeb1f7fe5a8950f81d040c802f685))
* **ci:** run the sandbox self-test on the PR that adds a test it cannot pass (AISDLC-1988) ([#4598](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4598)) ([35523ec](https://github.com/ai-sdlc-framework/ai-sdlc/commit/35523ecdefa222d00eb2bbfa6a2aa90d3456f94d))
* **ci:** the release PR is refreshed when its files miss a merged change (AISDLC-1963) ([#4603](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4603)) ([66443b0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/66443b0d18e86a358d79dd93bc8bd131cd0a8115))
* cli-file writes the brief to the board of the main checkout (AISDLC-1994) ([#4647](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4647)) ([44b176a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/44b176a896182a6502c22eafa0c8ad03d015c267))
* close the decisions sync ceiling escalation when the sync resumes (AISDLC-1893) ([#4657](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4657)) ([0aa4881](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0aa4881037d076973a16f1f102e203062faa1369))
* enqueue a brief by hand when its prerequisites are on the board (AISDLC-1890) ([#4653](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4653)) ([5e81687](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5e816873c8d4ca6e8c1e4458da4d289084d9726b))
* memory dream apply keeps live changes to files that are not notes (AISDLC-1977) ([#4528](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4528)) ([865041d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/865041d4c9d51c35e8f28f0474cf7130d435e309))
* **pipeline-cli:** a compaction rebuilds the session load ledger before the retrieval (AISDLC-1926) ([#4538](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4538)) ([b519bb1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b519bb1b01c104197d0fa42a67957e771be68d22))
* **pipeline-cli:** a duplicate gate run alarm waits when the run list cannot be read (AISDLC-1892) ([#4654](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4654)) ([395bff1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/395bff1b0b293b2bbf126008f9e1e84babbc7d82))
* **pipeline-cli:** accept every message the operator sends as approval evidence (AISDLC-1993) ([#4582](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4582)) ([c0c4f21](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c0c4f2193debad4a70290f9e166604d0b0ece7d9))
* **pipeline-cli:** check CodeQL and reviews before the reconciler flips a draft (AISDLC-1937) ([#4552](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4552)) ([d26d4b5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d26d4b51c0fa0a8d30501d4804bfd612b9873ffc))
* **pipeline-cli:** close Codex driver gaps in stop reason and rollback (AISDLC-1999) ([#4665](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4665)) ([038b61f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/038b61f8d8002bdb3accdbfec7998e120e430e17))
* **pipeline-cli:** harden the Codex review proof (AISDLC-1983) ([#4651](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4651)) ([ed0b853](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ed0b853263032a0c73c1127eaa3b59c1d0feee9a))
* **pipeline-cli:** independence policy parses CRLF and local readers apply it (AISDLC-1933.1) ([#4634](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4634)) ([5919366](https://github.com/ai-sdlc-framework/ai-sdlc/commit/591936668b6f6e65af6d388e9ba8803f094548d4))
* **pipeline-cli:** no rotation alarm while an executor waits on its reviewers (AISDLC-2002) ([#4650](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4650)) ([f369b76](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f369b7627db4b0214ce2519227e46c302484fe21))
* **pipeline-cli:** report old plugin processes per project, wake no idle planner (AISDLC-1891) ([#4602](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4602)) ([e720525](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e7205253c252324e4f1e53aeb40ba3e332c48669))
* **pipeline-cli:** spend report reads the usage ledger (AISDLC-1936) ([#4553](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4553)) ([2869cfc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2869cfc32a230cb01787a9c79071fc3dbbc7a09d))
* **pipeline-cli:** test dependent packages in a task worktree (AISDLC-2004) ([#4664](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4664)) ([dd8fb93](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dd8fb9305de5133cad290f09a3c8c8e56028072d))
* **pipeline-cli:** the Codex developer has no MCP server, and the driver ends cleanly (AISDLC-1981) ([#4616](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4616)) ([b1a42b1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b1a42b1844ac2847598c40fdb738885ba17e2c3b))
* **pipeline-cli:** the queue reads task dependencies live (AISDLC-1982) ([#4637](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4637)) ([a1ec7e2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a1ec7e2e043e16041bd387f05b941cbbbf630df0))
* **pipeline-cli:** the staged review can cover the hunks of a deleted file (AISDLC-1987) ([#4601](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4601)) ([c51b55e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c51b55e99d566bd55cb49af3c731180e31e1ae18))
* **pipeline-cli:** the staged review connects the dependency lookup its trace probes need (AISDLC-1973) ([#4527](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4527)) ([1f6713d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1f6713d7e005ea8794654be1ce66bc03cd059cc9))
* **pipeline-cli:** the staged review verdict sees its probe evidence (AISDLC-1972) ([#4524](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4524)) ([fe655b9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fe655b9c03ce35ac494fce886f88acbeb3004919))
* **pipeline-cli:** the verdict check enforces the repository independence policy (AISDLC-1933) ([#4544](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4544)) ([3ce0ca9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3ce0ca9edcfb896a01322108d9256e279a7247d6))
* **pipeline-cli:** time to land covers its window and shows repair waits (AISDLC-1989) ([#4639](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4639)) ([8bb96de](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8bb96de6355608126640419e86cef2db7d115b48))
* reprioritize changes the claim order and names the new place (AISDLC-1992) ([#4643](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4643)) ([3c92d8a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3c92d8a1fc16877e12400a0db8920fb8b183b3ea))
* the staged review groups hunk probes so large changes keep their evidence (AISDLC-1986) ([#4599](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4599)) ([3abb381](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3abb3818e4d0e4e7097c00448c2a57b74e57cc93))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.61.0

## [0.60.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.59.0...pipeline-cli-v0.60.0) (2026-12-30)


### Features

* **pipeline-cli:** the extension list says which copy of a name a session uses (AISDLC-1909) ([#4501](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4501)) ([be50a2a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/be50a2a2db727b35b550730655b4dd4dc510a38e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.60.0

## [0.59.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.58.0...pipeline-cli-v0.59.0) (2026-12-30)


### Features

* a project can declare an added reviewer and check the file (AISDLC-1863) ([#4399](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4399)) ([26fd5c9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/26fd5c91d69bf501ab936e47186ab06f5346eaa5))
* add a checked Codex model table to model-routing.yaml (AISDLC-1917) ([#4452](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4452)) ([5329e01](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5329e01645db5cbd4b433535be730e9762f6de18))
* answer a late pull request alarm without a ledger (AISDLC-1840) ([#4360](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4360)) ([623cab2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/623cab29e166129c6430b402aa96e12077cb4d61))
* **ci:** every release carries a prebuilt control service (AISDLC-1848) ([#4349](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4349)) ([e7f29a5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e7f29a55ff54f17624cdf3c9db3a3c773cb7782d))
* code writes one permanent record per agent run (AISDLC-1901) ([#4453](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4453)) ([38e342f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/38e342f55b198f452391fcc2dd2f8a334aa17a3c))
* **control-service:** the control service installs and runs on Windows (AISDLC-1849) ([#4368](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4368)) ([f1fc4c4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f1fc4c44cb2783716a0a3bf20ee2f6e379ebff06))
* **control-service:** the control service starts at login on Linux (AISDLC-1850) ([#4409](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4409)) ([8e5762d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e5762d88e7446ee418aaa9aa1e89d346cc38128))
* eval case format, deterministic graders and run comparison (AISDLC-1868) ([#4410](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4410)) ([f570c1a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f570c1a1c5dd8d63910f7f99a3a569ad83aeeb5b))
* one command writes a governance report with quality and cost figures (AISDLC-1860) ([#4417](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4417)) ([f35c05e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f35c05eade6d6153e9402b2d2dd72bcf86b3b423))
* **pipeline-cli:** a preflight, doctor checks and one install procedure for Codex (AISDLC-1918) ([#4493](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4493)) ([16f28e5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/16f28e5abbb04476b1e7ad4b92289149bca3da2b))
* **pipeline-cli:** cli-file files several tasks in one pull request (AISDLC-1800) ([#4320](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4320)) ([60fa324](https://github.com/ai-sdlc-framework/ai-sdlc/commit/60fa3245205beb382b060e31c06fbf1e502eb4a5))
* **pipeline-cli:** cli-runs lists runs and reads a redacted transcript page by page (AISDLC-1903) ([#4486](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4486)) ([36f8d23](https://github.com/ai-sdlc-framework/ai-sdlc/commit/36f8d23883e46df6a597270748704bd8114f927b))
* **pipeline-cli:** no full local test run starts by itself here (AISDLC-1830) ([#4313](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4313)) ([fe150d7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fe150d7c9044e39ae94edc903c2a52ead5b94e6d))
* **pipeline-cli:** one command lists every extension a session of a project can load (AISDLC-1908) ([#4480](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4480)) ([81e89e6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/81e89e66e5860b02d53b9cabc63b90ad598c154a))
* **pipeline-cli:** one local test run serves both the verification and the push (AISDLC-1845) ([#4362](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4362)) ([d4f1f44](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d4f1f44e98128c9ab458f1d78a635cf985b5e47a))
* **pipeline-cli:** plan list returns progress and next step (AISDLC-1842) ([#4346](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4346)) ([e1446b9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e1446b9355ba3232855d889531e69e40a6eaa414))
* **pipeline-cli:** planner orientation says when the session has no hierarchy role (AISDLC-1773) ([#4412](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4412)) ([0c865f5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0c865f5abbce9b3f92e81e17152b0b137e8577c1))
* **pipeline-cli:** show the time to land per stage, target one hour (AISDLC-1847) ([#4354](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4354)) ([3585db0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3585db06fbe8cf268b538939d1ec4c2f8ca3f5b9))
* **pipeline-cli:** the compliance posture drives the untrusted-PR gate (AISDLC-1929) ([#4463](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4463)) ([21a5657](https://github.com/ai-sdlc-framework/ai-sdlc/commit/21a56572d1716cd2acf72a2b3fadf1a73f4bd0cd))
* **plugin:** one generator writes the Codex plugin from the Claude Code plugin (AISDLC-1915) ([#4484](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4484)) ([93e97d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/93e97d20361afa80b98ef94426eacdfa009822c7))
* read decisions from the catalog and delete the copied entries (AISDLC-1884) ([#4428](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4428)) ([7cac686](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7cac68667a96aa44e02aee567b3933c7c5b22258))
* record proposed tasks and list them until filed or dropped (AISDLC-1774) ([#4426](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4426)) ([a76663f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a76663fc75dc5ec23ee2e331f87169a85a1122a6))
* reviewers look at screenshots of the desktop app before a change to it lands (AISDLC-1855) ([#4423](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4423)) ([451decd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/451decde744988636a3fd8065985af086aec97f9))
* send back once a planner reply with an unrecorded recommendation (AISDLC-1798) ([#4441](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4441)) ([c2055ca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c2055caf003bc5e6de74b3419a2f4a91e141d427))


### Bug Fixes

* a cancelled gate run with the higher id is not read as a failure (AISDLC-1851) ([#4350](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4350)) ([1d14724](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1d14724009060fc3ac858a7d1cdc5c2821b1f039))
* a planner message dispatch cannot read is not filed as an escalation (AISDLC-1831) ([#4361](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4361)) ([fefba7b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fefba7bb63f8abb3f6bc3374cda80c8770b052e1))
* an interrupted pull request resumes before new work starts (AISDLC-1846) ([#4353](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4353)) ([f3b7aec](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f3b7aece56fc9c70182225c9ce58980d0dd9de60))
* **pipeline-cli:** a cut-off command output is not read as a complete CI log (AISDLC-1964) ([#4475](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4475)) ([2f52488](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f52488987c85ff541bd60f1c9339f47f0dc2381))
* **pipeline-cli:** a failed Linux service upgrade keeps the earlier service unit (AISDLC-1896) ([#4433](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4433)) ([335faf9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/335faf972047daa346c21c94b60c4d6b67a3a20e))
* **pipeline-cli:** a replaced gate run does not stop the arming of a green PR (AISDLC-1968) ([#4496](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4496)) ([c526d1b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c526d1b89d11da9936e1289ce066ab3888f2afcc))
* **pipeline-cli:** a timed-out tmux read does not report a live session as gone (AISDLC-1838.1) ([#4385](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4385)) ([c2f2387](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c2f2387fa0e896df09a29cb261b9b2d490fe196f))
* **pipeline-cli:** a verify command cut off by its timeout is not recorded as passed (AISDLC-1830.1) ([#4424](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4424)) ([d16a2cc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d16a2cc17af29f47b66922ec4e88601f355489bc))
* **pipeline-cli:** a watchdog run stays under five seconds with a bounded log (AISDLC-1931) ([#4465](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4465)) ([11c8f53](https://github.com/ai-sdlc-framework/ai-sdlc/commit/11c8f53d85916ee6c235d587c853c9b190edd1a2))
* **pipeline-cli:** do not check an unchanged PR for being superseded again (AISDLC-1833) ([#4363](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4363)) ([1349571](https://github.com/ai-sdlc-framework/ai-sdlc/commit/13495710deeae60666b2a0c14a068d175f50a55e))
* **pipeline-cli:** give verify slots in arrival order (AISDLC-1894) ([#4405](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4405)) ([6e243f3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6e243f3202b89ff689640f66a2c9ecccff26eda1))
* **pipeline-cli:** hierarchy status does less work and reads in parallel (AISDLC-1838) ([#4365](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4365)) ([b3e4a9e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b3e4a9e67515c68904e4007472c49f6428d7417b))
* **pipeline-cli:** no model call when free readiness checks fail (AISDLC-1839) ([#4331](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4331)) ([53716d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/53716d221db2fc26f4b031025f4cd3265a13da95))
* **pipeline-cli:** no row of a replaced gate run decides a PR state (AISDLC-1966) ([#4477](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4477)) ([45cf91e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/45cf91efc5755da0cbfcc9c502c4cbd8dcbf67c2))
* **pipeline-cli:** question records can be opened for an RFC that is only in a worktree (AISDLC-1841) ([#4347](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4347)) ([9a633a6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9a633a6e1c3a373dd7182a390af0c5dd4a541b37))
* **pipeline-cli:** run price refresh and routing upkeep from the hierarchy tick (AISDLC-1934) ([#4466](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4466)) ([15a729c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/15a729cde2e77d3d6a5fd15132074ba795cbd668))
* **pipeline-cli:** run the staged review with structural facts and run results (AISDLC-1928) ([#4461](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4461)) ([22274c1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/22274c19d831b0e96b7fe36c3a198a3194c41717))
* **pipeline-cli:** the watchdog restarts a reconcile scheduler that runs an old build (AISDLC-1967) ([#4492](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4492)) ([5071b2f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5071b2f7ba668aa8a20930727fb2f1054ab7780a))
* **pipeline-cli:** validate stored eval results before their commit reaches git (AISDLC-1962) ([#4474](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4474)) ([aca4c3a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/aca4c3a53221261b7cc49c673aba1f83d92dd8e4))
* stop an executor whose finished task was requeued, also under a hold (AISDLC-1852) ([#4396](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4396)) ([30cd236](https://github.com/ai-sdlc-framework/ai-sdlc/commit/30cd2364574a548b5b4fedf5716ad7c94b0949be))
* supersede an unexpanded matrix row of a cancelled gate run (AISDLC-1895) ([#4430](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4430)) ([3b9d3d3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3b9d3d32c10fb82201cf1b49b1e0542d3096c3ba))
* the files backend keeps its retrieval index current (AISDLC-1925) ([#4451](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4451)) ([ef58893](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ef58893db87568f4d1a8a46163f498bab8038dcd))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.59.0

## [0.58.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.57.0...pipeline-cli-v0.58.0) (2026-12-28)


### Features

* a late-pr alarm records its cause and closes when the PR merges (AISDLC-1750) ([#4156](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4156)) ([7728d79](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7728d7939330246b078a422bd91ab9d9e03f0e50))
* **desktop-app:** the decision map shows settled decisions and leaves out alarms (AISDLC-1803) ([#4205](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4205)) ([cadbc88](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cadbc88e08726b9fe8ce3cc23fc84d2101387e39))
* **desktop-app:** the Plans screen lists backlog documents from a configured folder (AISDLC-1801) ([#4234](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4234)) ([e50232f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e50232f9f541362ed9b6947462a5846ac360b8da))
* feat(desktop-app): transcript retention is set in the app and its disk use is watched (AISDLC-1815) ([#4295](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4295)) ([8ea4243](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8ea424398d8e5540d6960d9b493b388c6c05bcc4))
* fix(pipeline-cli): a held draft stays a draft and a fix task leaves one task file (AISDLC-1821) ([#4283](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4283)) ([025134e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/025134e4ae1a11be313ff1174d46f1b3858d1602))
* fix(pipeline-cli): later verify rounds use the affected scope when only docs or root scripts changed (AISDLC-1817) ([#4279](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4279)) ([ec9b710](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ec9b710bb68c6a02e6f891113c0fb45f8c05ea83))
* fix(pipeline-cli): plans count only questions that are really open (AISDLC-1819) ([#4321](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4321)) ([339ff78](https://github.com/ai-sdlc-framework/ai-sdlc/commit/339ff78d96202aaaa54d4265d9d268f0a135633d))
* one validator covers every settings file the app shows (AISDLC-1822) ([#4284](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4284)) ([eb05646](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eb056463192cdb4008a2adf9de46844a267f5070))
* **pipeline-cli:** a fork PR a maintainer approved merges when its checks are green (AISDLC-1758) ([#4094](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4094)) ([f4f671a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f4f671a8bcc4da434ba96bbd9d8f22abc26eeb73))
* **pipeline-cli:** a fork PR always says what happens next (AISDLC-1759) ([#4154](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4154)) ([2cb833a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2cb833a008f8a25bd8fd19f359b896c7bdb6a0f4))
* **pipeline-cli:** past decision research records its links (AISDLC-1804) ([#4209](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4209)) ([8882fa9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8882fa96d8ff8e3f99940754beb4da7d2bb4b471))
* **pipeline-cli:** the executor cap follows idle CPU instead of load average (AISDLC-1808) ([#4224](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4224)) ([6c5f067](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c5f06729a90be370a1c389d7555333cbdb90286))
* **pipeline-cli:** the tick log names the limit that set the executor cap (AISDLC-1779) ([#4246](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4246)) ([d1460e2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d1460e28c9931b068280270cde87c8f548ff748f))
* preview decision options and drill into linked decisions (AISDLC-1745) ([#4121](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4121)) ([6c661c9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c661c9162372081846437db26c3a67996b58313))
* rebuild and restart the control service and desktop app when main changes (AISDLC-1768) ([#4150](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4150)) ([afaedcb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/afaedcb45fde2960da4b383295dc93c19f7e74b6))
* record the counter-argument of a recommendation and show it on the Decisions screen (AISDLC-1767) ([#4151](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4151)) ([7293664](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7293664eff21e7873d79d9a3ad0af4c7cee334e6))
* show the decision map and the best order to answer (AISDLC-1746) ([#4179](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4179)) ([1267b2a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1267b2a1227a7df50d532fc363a5d961b61f2e97))
* the facts of a decision draft are generated from commands (AISDLC-1752) ([#4215](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4215)) ([0c52863](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0c52863f993c7363c26c436626752e1f3fbf5a84))
* wait for main when a check is red outside the task change (AISDLC-1751) ([#4114](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4114)) ([8c61139](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8c61139fb1fb56cc3022d670a4d097235d814dd1))
* watchdog reports a planner-tier decision with no research started (AISDLC-1754) ([#4163](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4163)) ([b682685](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b68268518859bee020618598e871241906ee9554))


### Bug Fixes

* a spawned executor always starts at the repository root (AISDLC-1805) ([#4208](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4208)) ([8764c7e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8764c7eb7c98855d2a186fbd067f9e9c7f1c0523))
* an executor whose task was retired is stopped, not restarted (AISDLC-1836) ([#4311](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4311)) ([7246b47](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7246b477f6c93f31428ce8bc295179dae4f9f869))
* decisions show does not put a counter-argument under another option (AISDLC-1795) ([#4247](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4247)) ([e5be6fd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e5be6fda9c526fe0f96426d84e3c3d1e6f11c61c))
* **desktop-app:** automatic alarms stand apart from decisions in the app (AISDLC-1829) ([#4296](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4296)) ([8eeab93](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8eeab93e420932b2951a3ce999c438e1b35eef21))
* **desktop-app:** list closed decisions by last change (AISDLC-1764) ([#4220](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4220)) ([7365cb2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7365cb2df862134e191d73d2b3db81ea5132586b))
* **pipeline-cli:** a fixes-pr chain continues after a verdict without fixesPr (AISDLC-1761) ([#4217](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4217)) ([af55fef](https://github.com/ai-sdlc-framework/ai-sdlc/commit/af55feffa4a2c769735c934aaeccd96652db9b3a))
* **pipeline-cli:** a fork contributor reads a true and plain status (AISDLC-1794) ([#4228](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4228)) ([39268b4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/39268b436f61e9fafcde5b5e18fe7e907d1dc88b))
* **pipeline-cli:** a late handoff raises no lasting restart alarm (AISDLC-1793) ([#4225](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4225)) ([ba92f57](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ba92f57694919fffd31dc4d025f8acda09fd0708))
* **pipeline-cli:** a planner-ordered round can resolve a rebase conflict (AISDLC-1788) ([#4188](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4188)) ([3430a67](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3430a67a59508ae59a8eca2868fac985eb8f3466))
* **pipeline-cli:** a queued CI round is not reported as a used-up round (AISDLC-1792) ([#4223](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4223)) ([dc1c912](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dc1c912b75afb76da58ac26c2892c0e08bb59c7c))
* **pipeline-cli:** a rejected push is retried without a new developer round (AISDLC-1777) ([#4221](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4221)) ([d935a05](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d935a0513764a85dcfef680fabae5fe3aaccf981))
* **pipeline-cli:** a slow webhook probe opens no outage (AISDLC-1762) ([#4173](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4173)) ([e8a3ee5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e8a3ee5cbf677e1b6a83700da4573f59a92d8d71))
* **pipeline-cli:** a task held for main is released once its own failures pass (AISDLC-1828) ([#4300](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4300)) ([e97b8ae](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e97b8aef78f02c607388b5d66a8b3d1f88ff8ebe))
* **pipeline-cli:** a webhook forwarder that starts late is not recorded as dead (AISDLC-1802) ([#4230](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4230)) ([1930b12](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1930b12a49539dc11a34f282a58f3f6ec1547e08))
* **pipeline-cli:** an escalation file and a rotation alarm close when their decision or session is gone (AISDLC-1770) ([#4204](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4204)) ([ba858fc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ba858fc9cd856fb769b6a6853ea8970c9cb0ba5e))
* **pipeline-cli:** brief --notify accepts a safe Windows path (AISDLC-1806) ([#4226](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4226)) ([ef3b353](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ef3b353277536d484391c3ec1df9091024cf683a))
* **pipeline-cli:** build after the pre-sign rebase before the push (AISDLC-1776) ([#4152](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4152)) ([90dc5a1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/90dc5a1df720ac2452be053918b833ae5b686466))
* **pipeline-cli:** cli-hierarchy status reads the board once (AISDLC-1781) ([#4157](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4157)) ([097e2df](https://github.com/ai-sdlc-framework/ai-sdlc/commit/097e2df0d7888df7f60eeff7bac43b6602e1a388))
* **pipeline-cli:** decisions add and answer accept a stored structure block (AISDLC-1791) ([#4238](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4238)) ([02f17ca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/02f17ca589d3cd14951d67db3c1df8eaf5e49745))
* **pipeline-cli:** every machine-run test suite waits for a host-wide verify slot (AISDLC-1769) ([#4153](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4153)) ([9e9f712](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9e9f712e1623bb44f947968c3519dd533ca9c39c))
* **pipeline-cli:** git ignores the decision log lock file (AISDLC-1771) ([#4236](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4236)) ([cba1cc7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cba1cc7ab1e8b7f13db45aaf37adb74083e77a58))
* **pipeline-cli:** keep evidence ledgers valid when quoted code moves (AISDLC-1784) ([#4192](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4192)) ([70a855d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/70a855d82bf4a601f3ad8791513fd79c0d60646a))
* **pipeline-cli:** keep the roster status test off the live catalog (AISDLC-1818) ([#4262](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4262)) ([6f7394f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6f7394fbe4a5654dece158a336cbdde0d34a3a9f))
* **pipeline-cli:** knowledge ingest does not overwrite an entry from another file (AISDLC-1797) ([#4227](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4227)) ([265ff97](https://github.com/ai-sdlc-framework/ai-sdlc/commit/265ff9775d4a642f274c33963b09669959a4188f))
* **pipeline-cli:** knowledge ingest keeps every section when headings repeat (AISDLC-1772) ([#4155](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4155)) ([207481f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/207481ffe4c914296a3863c4497d8c4374bbcaf5))
* **pipeline-cli:** one dispatch tick builds the session list once (AISDLC-1837) ([#4312](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4312)) ([1981ac8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1981ac8d2df41f6f9a058a324f2af81436004698))
* **pipeline-cli:** read only the due decisions' tier moves from remote refs (AISDLC-1834) ([#4306](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4306)) ([b8cbd61](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b8cbd61d65353f2142fb707e6532497d216e209c))
* **pipeline-cli:** rerun a red verdict check when the record is valid now (AISDLC-1832) ([#4298](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4298)) ([899fb89](https://github.com/ai-sdlc-framework/ai-sdlc/commit/899fb8992608a19f3769fe2bc1f8dfb117d73b8a))
* **pipeline-cli:** status says when the scheduler runs old code (AISDLC-1780) ([#4241](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4241)) ([8b59fdb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b59fdbfdd9f6f2cc2ea8e23af914b2f96dc102e))
* **pipeline-cli:** the caller check recognises a registered session on Windows (AISDLC-1807) ([#4229](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4229)) ([0b84f33](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0b84f33b46a27456e696697c9db88dc9d653a042))
* **pipeline-cli:** the orchestrator start test makes no GitHub call (AISDLC-1835) ([#4309](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4309)) ([4122dd1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4122dd131ebadd6a029e5cde2d446035d2ba91db))
* **pipeline-cli:** the overlap hold counts only the files a task changed (AISDLC-1809) ([#4235](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4235)) ([66ebc04](https://github.com/ai-sdlc-framework/ai-sdlc/commit/66ebc0406d4df21f5f0a08443d80f37fa6a221a6))
* **pipeline-cli:** the watchdog asks for no research on a KPI episode (AISDLC-1820) ([#4318](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4318)) ([6271cdd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6271cdd4a1f241c214269217dbc5a7ab11231a4a))
* **pipeline-cli:** the worktree sweep leaves a worktree that is still in use (AISDLC-1796) ([#4203](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4203)) ([1e4ed71](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1e4ed71eab254a220bf2ed540d2055263d64447b))
* **plugin:** refuse a second pull request before it opens (AISDLC-1799) ([#4207](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4207)) ([779d671](https://github.com/ai-sdlc-framework/ai-sdlc/commit/779d671214c40d991e2bc35a3f2a921c8df4a308))
* the Codex reviewers receive the project conventions (AISDLC-1786) ([#4206](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4206)) ([e8474ed](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e8474ed073c0b0fe05008b1b7fec3ce9a0ff6bbb))
* the fork PR sandbox has time to test pipeline-cli (AISDLC-1760) ([#4106](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4106)) ([c0b9f1c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c0b9f1c3cea0f0fc50e6dca38d0a37a9382f3bec))
* the staged review trial completes its runs and reports a stall (AISDLC-1787) ([#4197](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4197)) ([db52724](https://github.com/ai-sdlc-framework/ai-sdlc/commit/db52724b74dd2ccb6961c8c5091446ba1bf45a40))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.58.0

## [0.57.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.56.1...pipeline-cli-v0.57.0) (2026-12-26)


### Features

* **control-contract:** read resource samples and every configured limit (AISDLC-1736) ([#4060](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4060)) ([977dee2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/977dee2fbd55480d5f6f7a40ef794113f4002cb0))
* **control-service:** sample and log the resources ai-sdlc uses (AISDLC-1735) ([#4057](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4057)) ([d85e7cf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d85e7cf86d5634dee1745df9f7e1a7a6ec429237))
* **desktop-app:** add the resources view with live use, history and limits (AISDLC-1737) ([#4078](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4078)) ([4cf4436](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4cf44367a1d32592a062d8b98b1afb5ca09af4ff))
* **desktop-app:** switch plugins and MCP servers per role in Settings (AISDLC-1742) ([#4109](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4109)) ([c802369](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c8023699f1e1d04549d0bdeab2f0d698394a6fe5))
* every new decision has real options and a recommended one (AISDLC-1765) ([#4111](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4111)) ([c72b1b2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c72b1b21eb8f4dd382ec3c40d60462733badaaa1))
* **pipeline-cli:** check decision links, option effects and undo cost in ledgers (AISDLC-1744) ([#4108](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4108)) ([d85c64f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d85c64fc3a14514d131e8ed7310c700b60e634f1))
* **pipeline-cli:** choose the plugins and MCP servers each role loads (AISDLC-1740) ([#4062](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4062)) ([d92ff7d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d92ff7d1543767e8508457341003667822b67973))
* **pipeline-cli:** warn when resources near a limit or background jobs stop (AISDLC-1739) ([#4079](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4079)) ([34f4e4a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/34f4e4a25d0eab9361e338fb90bda8ad88afe02d))
* start the fork PR security review by itself within a daily budget (AISDLC-1757) ([#4090](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4090)) ([5230154](https://github.com/ai-sdlc-framework/ai-sdlc/commit/52301541a23523880c3a390f6b6cd0465b7ce392))


### Bug Fixes

* loop canary waits while no executor may start (AISDLC-1743) ([#4089](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4089)) ([8447081](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8447081bf4bfd3eeb6a46ab5988583a4234132de))
* **pipeline-cli:** a ledger stored by add or answer without --file passes format:check (AISDLC-1748) ([#4061](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4061)) ([b7839a6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b7839a61b15b9a3581aefc7b27be5ba94af2e49f))
* **pipeline-cli:** a pinned executor is started once (AISDLC-1730) ([#4037](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4037)) ([20fd754](https://github.com/ai-sdlc-framework/ai-sdlc/commit/20fd75447c0ff74171463ab1c25f342d955573a2))
* **pipeline-cli:** claim-wait and control-service idle tests hold under machine load (AISDLC-1749) ([#4066](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4066)) ([405d800](https://github.com/ai-sdlc-framework/ai-sdlc/commit/405d8007529831d882d3dac584f556d7c2dcffcb))
* **pipeline-cli:** dispatch takes a planner brief only after it is confirmed (AISDLC-1724) ([#4018](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4018)) ([e6baf00](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e6baf00c63a1f3951cbade3bd2e1a023f7a1ce9b))
* **pipeline-cli:** duplicate gate run alarm ignores all-skipped runs (AISDLC-1722) ([#3989](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3989)) ([4fbcae5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4fbcae5dbe8af0772a1e72e433f621c638986f41))
* **pipeline-cli:** generated commits name no fixed model (AISDLC-1732) ([#4069](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4069)) ([6be46b1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6be46b132e9e30e81c3c3bda38f5d07786586e06))
* **pipeline-cli:** keep the --max-seconds limit in Codex usage ingest (AISDLC-1729) ([#4067](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4067)) ([2a9e44a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2a9e44a9d7e735e5cad84e5588be0171f0ef2dd6))
* **pipeline-cli:** name skipped decision event files (AISDLC-1726) ([#4019](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4019)) ([e241292](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e2412925e319af3ad346f140c5b2ba8abdf33aeb))
* **pipeline-cli:** query latency test times processor use, not wall clock (AISDLC-1755) ([#4068](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4068)) ([798e39c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/798e39c747eced882937cff71403a1c2134fbf7b))
* **pipeline-cli:** repoint task references when a task completes (AISDLC-1727) ([#4056](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4056)) ([9b736ba](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9b736bae9889914662dc4f65be203aebba7812a3))
* **pipeline-cli:** store decision notices until the planner has read them (AISDLC-1753) ([#4059](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4059)) ([47ee640](https://github.com/ai-sdlc-framework/ai-sdlc/commit/47ee640a66a432312beeeb77f54df148ed9fbc2b))
* **pipeline-cli:** verification summary states the result of the check (AISDLC-1731) ([#4074](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4074)) ([da2b147](https://github.com/ai-sdlc-framework/ai-sdlc/commit/da2b147e75a5cccb814a0d5904f55f3d985b57ed))
* **pipeline-cli:** write the clear stamp a stopped tick missed (AISDLC-1734) ([#4065](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4065)) ([c9eae52](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c9eae525ef2740524d5fac0be3809104b1704f4b))
* **plugin:** a hierarchy session keeps the model it was started with (AISDLC-1741) ([#4077](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4077)) ([854f791](https://github.com/ai-sdlc-framework/ai-sdlc/commit/854f7917efe00d850a6f33181fa0658e8cd274db))


### Performance Improvements

* **pipeline-cli:** an idle dispatch tick starts fewer processes (AISDLC-1738) ([#4070](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4070)) ([701111d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/701111db34b66c527114fa4cccc4009b8f02c1f3))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.57.0

## [0.56.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.56.0...pipeline-cli-v0.56.1) (2026-12-24)


### Bug Fixes

* a fixes-pr task runs on the target PR branch in the next-step engine (AISDLC-1717) ([#3969](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3969)) ([471fd91](https://github.com/ai-sdlc-framework/ai-sdlc/commit/471fd910a6b426f99475416422b0b20f2bc49c15))
* a reenter note reaches the developer prompt in every round type (AISDLC-1715) ([#3965](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3965)) ([f3464d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f3464d201bcf1484f0f053b8c793df579c89fb48))
* an executor records its RESUME HERE text through handoff write (AISDLC-1718) ([#3968](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3968)) ([034f55b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/034f55b252be8a60d0ee5814a026c95733e7120f))
* ignore a cancelled gate run while the newer run is in progress (AISDLC-1712) ([#3956](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3956)) ([a2a6d37](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a2a6d377c9e90db41eeec754775bcf55924efd56))
* judge a leftover webhook hook by its own ping delivery (AISDLC-1713) ([#3961](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3961)) ([3915dd2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3915dd252338b98dfa7192cea64f61e425d60db6))
* parent upkeep reports other untracked files instead of refusing (AISDLC-1710) ([#3955](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3955)) ([aa1322d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/aa1322d61e908465a1071985c18e850f5353297f))
* **pipeline-cli:** run the CLI of the restarted session's plugin version (AISDLC-1709) ([#3954](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3954)) ([c668218](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c668218c06025293974170a319422307ba128f1e))
* the ship step leaves a PR draft when someone converted it back to draft (AISDLC-1716) ([#3964](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3964)) ([4f12acc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4f12accb375bd93d6b5edc4ed29d8469f9fb71ed))
* the watchdog sends the planner one message per report (AISDLC-1711) ([#3959](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3959)) ([2f730c4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f730c4426dba1373225d003ccae6ca310cb0578))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.56.1

## [0.56.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.55.0...pipeline-cli-v0.56.0) (2026-12-23)


### Features

* every open RFC question on main has a decision record (AISDLC-1700) ([#3928](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3928)) ([0577e6d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0577e6d47e884e628212a8a549ecb08320756e07))
* **pipeline-cli:** per-repository webhook secret with a rotate command (AISDLC-1705) ([#3934](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3934)) ([85561f3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/85561f3bfbad17c049f4dca51e8b227ff4b51646))


### Bug Fixes

* the Decisions pane shows every open decision on first load (AISDLC-1703) ([#3932](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3932)) ([a538e88](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a538e888aab0180173420c66a910c0c5e4d0da7f))
* withdrawn and archived decisions are not listed as open (AISDLC-1701) ([#3921](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3921)) ([57e1d92](https://github.com/ai-sdlc-framework/ai-sdlc/commit/57e1d9250b9ea982594f6c366d1c622505729eb6))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.56.0

## [0.55.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.54.0...pipeline-cli-v0.55.0) (2026-12-23)


### Features

* **control-service:** sign of life the watchdog can read (AISDLC-1690) ([#3891](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3891)) ([c213dc2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c213dc212ab49b9a440cb751a9b6ce802f3ca476))
* one shared log file per component with age and size limits (AISDLC-1691) ([#3898](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3898)) ([40b27cd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/40b27cde3139b2a24eff608bedd4c2cf9cc53073))
* one trace id per task run in logs, timings and board events (AISDLC-1694) ([#3907](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3907)) ([9f7f86e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9f7f86e730ccf88d997199d66adfd16f4350a21b))
* **pipeline-cli:** cli-logs shows a task run as one timeline (AISDLC-1695) ([#3911](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3911)) ([b37e15c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b37e15c493d9025bdc234a1008c337c216c8414d))


### Bug Fixes

* a finished or waiting executor goes idle without an alert (AISDLC-1689) ([#3895](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3895)) ([f332674](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f33267450199b361de4690755f40f9380a5af1a3))
* **hooks:** tell the planner at once about a dirty parent checkout (AISDLC-1678) ([#3861](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3861)) ([6acd694](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6acd694fcf71b9ee7648f4e1fe94026f0fcab301))
* **pipeline-cli:** floor the seven-day budget line after a weekly reset (AISDLC-1633) ([#3875](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3875)) ([630b63d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/630b63dabd56f1ab23bc37418918656912ee3fbc))
* **pipeline-cli:** move the slow tick parts out of the tick (AISDLC-1681.1) ([#3908](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3908)) ([06ba29b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/06ba29bc661d1b265156cfbff155b660d17cfc00))
* **pipeline-cli:** progress report lists only open pull requests (AISDLC-1696) ([#3905](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3905)) ([0053859](https://github.com/ai-sdlc-framework/ai-sdlc/commit/00538591324c70057234be76ea530aed42a64c1c))
* **pipeline-cli:** refuse backlog filenames Windows cannot check out (AISDLC-1688) ([#3862](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3862)) ([b2382be](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b2382be06651f08bdcab2432a250ecdd31ff850e))
* **pipeline-cli:** skip documented gate-run pair in duplicate-gate-run alarm (AISDLC-1677) ([#3828](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3828)) ([c867da2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c867da28852d2a29f8e58bedb5ccf643da880dab))
* **pipeline-cli:** tests start no background usage ingest (AISDLC-1698) ([#3910](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3910)) ([0fbba21](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0fbba21e7240bec16925fb886313aa004d8f49a0))
* **pipeline-cli:** watchdog skips answered escalation files unread (AISDLC-1697) ([#3909](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3909)) ([c891064](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c891064d0d045406f2813346ef7daca1d19954a5))
* **pipeline-cli:** write judgment state where the liveness alarm reads (AISDLC-1684) ([#3871](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3871)) ([e0c5a51](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e0c5a5163e4f41a11847bea31ed467691d54a50a))
* time the dispatch tick work outside the named steps (AISDLC-1681) ([#3869](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3869)) ([73b8c0c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/73b8c0ca09ee4d78b1d171e9e8c9849856afa3a1))
* watchdog skips a held PR whose change is already on main (AISDLC-1679) ([#3863](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3863)) ([2130475](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2130475d9d3e59a32d98c9cfdad4027d09d3c44e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.55.0

## [0.54.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.53.0...pipeline-cli-v0.54.0) (2026-12-22)


### Features

* a research request notifies the planner session at once (AISDLC-1665) ([#3778](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3778)) ([73435c9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/73435c959ffb8eb52c05c67ab8aa8184cc3ea9c4))
* attach an evidence ledger and recommendation to an open decision (AISDLC-1661) ([#3752](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3752)) ([9333a4f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9333a4f3ef39a23a31fe1b1691757fb8c5d2173c))
* match the Decisions answer form to the mockup (AISDLC-1663) ([#3787](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3787)) ([8f0ec1c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8f0ec1ca833468a7485a8d469470603b3f67644e))
* **pipeline-cli:** report disk growth and bound kept worktree output (AISDLC-1646) ([#3720](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3720)) ([2db3b1e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2db3b1e2a0227d0fcd148eba7af359c58a13ca27))
* **pipeline-cli:** store the decision draft and show it on the Decisions screen (AISDLC-1664) ([#3774](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3774)) ([491e817](https://github.com/ai-sdlc-framework/ai-sdlc/commit/491e817245a125f41ab06e18792f701a4403b2b6))
* show research running, failed and re-run on the Decisions screen (AISDLC-1662) ([#3757](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3757)) ([c3ef12a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c3ef12abe3e740ed5490365d0f055ec8456fbb67))


### Bug Fixes

* **desktop-app:** list plans with open questions first, then newest (AISDLC-1657) ([#3741](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3741)) ([d318b55](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d318b55ecd1ceadaae0a6e4af39d59d4764fa8f4))
* ping the forwarder hook before judging it stale (AISDLC-1660) ([#3739](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3739)) ([b7ccaf9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b7ccaf99cc5431e50ff37d5241c81684b241e317))
* **pipeline-cli:** dequeue retires a stale queued manifest of a landed task (AISDLC-1667) ([#3788](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3788)) ([50d8490](https://github.com/ai-sdlc-framework/ai-sdlc/commit/50d849095d98c4f957ad25a72d02d21121e6fe16))
* **pipeline-cli:** do not requeue a live executor's silent claim (AISDLC-1666) ([#3784](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3784)) ([aca8688](https://github.com/ai-sdlc-framework/ai-sdlc/commit/aca8688bc3e1811e390036a942b4acfbee4c3f12))
* **pipeline-cli:** fix the four open high CodeQL alerts (AISDLC-1670) ([#3798](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3798)) ([016a2fb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/016a2fb5c45283a98349f32037da9554f6782f1a))
* **pipeline-cli:** fold repeat unclassified escalations into the open one (AISDLC-1655) ([#3736](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3736)) ([6f7ea23](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6f7ea236233a1bd3dc8b4a07deb3b74065957451))
* **pipeline-cli:** kpi alarms raise one decision per key and remember it (AISDLC-1668) ([#3785](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3785)) ([2f3d43c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f3d43c97e86202ec0bee623b0a38fa4b52c66a0))
* **pipeline-cli:** name the iteration cap when routing a held draft PR (AISDLC-1656) ([#3740](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3740)) ([2de9df9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2de9df9cda051b0a90a2c66e89dc9c0ffd80c7b2))
* **pipeline-cli:** no executor-cap report while the executor ceiling is filled (AISDLC-1675) ([#3812](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3812)) ([5c1f277](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5c1f277f0851cc7c9cda9734bf53a3f5acf801e3))
* resume runs the missing required reviewers when the verdict record is short (AISDLC-1674) ([#3808](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3808)) ([0b8a6f2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0b8a6f2e1f212fbd511d32c033f845e41eadbe76))


### Performance Improvements

* cut CLI startup with lazy subcommand imports and the compile cache (AISDLC-1658) ([#3742](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3742)) ([caed9cc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/caed9cc0b71e3cce00a430a220d8d71515156cfb))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.54.0

## [0.53.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.52.0...pipeline-cli-v0.53.0) (2026-12-17)


### Features

* cli-context related and graph use a serving store backend (AISDLC-1640) ([#3690](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3690)) ([ceb8875](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ceb8875404e15d29b02b55cb320d4e6a917472f7))
* **control-contract:** add decisions.evidence and hierarchy.boardItems calls (AISDLC-1591) ([#3544](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3544)) ([d82da34](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d82da3412b95f41bceda0d11b464dbd971ea30e0))
* **control-service:** control contract and local read service (AISDLC-1560) ([#3524](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3524)) ([ba4ae97](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ba4ae9722583458ba5de4da1954221ab2a6a87b3))
* **control-service:** several projects, the project registry and the service as a job (AISDLC-1561) ([#3526](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3526)) ([c1bafb5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c1bafb5daa61dd380510ceb4516cc58710de0d99))
* **control-service:** write actions behind an executor hook rule (AISDLC-1565) ([#3587](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3587)) ([65eb0b8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/65eb0b8d4dcd857c7c65ed81153df7f0e8134fc9))
* **desktop-app:** browse the knowledge graph in the Knowledge view (AISDLC-1629) ([#3654](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3654)) ([477522b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/477522b4e9ae129d2198f934215277c1882c8974))
* **desktop-app:** in-app notices and drill-down from a failed or held item (AISDLC-1568) ([#3623](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3623)) ([4f4c747](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4f4c7476690fd828407063d0a6425a2dff47ccf4))
* **desktop-app:** publish unsigned desktop bundles on a desktop-app release (AISDLC-1590) ([#3542](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3542)) ([48117c5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/48117c52f13ffab41b8488dd9496a42daad999fd))
* **desktop-app:** show stage, summary, questions and tasks per plan (AISDLC-1608) ([#3589](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3589)) ([38ccdc9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/38ccdc97a62e12b8ca9145be92699bd03bdec7e6))
* **desktop-app:** task detail with metadata, criteria and body sections (AISDLC-1610) ([#3612](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3612)) ([907370b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/907370b0c0d43411ec0eb152892bb13f039f73d7))
* **desktop-app:** tasks board in flow order with PR state (AISDLC-1609) ([#3588](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3588)) ([ec4afb0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ec4afb0f634cbe872c49f75bf44a2b4fd1836214))
* Judgment liveness does not read a cache hit after a provider call as down (AISDLC-1553) ([#3458](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3458)) ([01e1c04](https://github.com/ai-sdlc-framework/ai-sdlc/commit/01e1c0400d857d67e4557099fd18fbad9499e32e))
* **pipeline-cli:** answer executor permission prompts by hook, never wait (AISDLC-1549) ([#3425](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3425)) ([458f0a1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/458f0a14e11a7e33a76af4d9626a4315909cf3ba))
* **pipeline-cli:** backlog and worktree read seams (AISDLC-1557) ([#3520](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3520)) ([0f9352b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0f9352bbaf5b11897450d4f51c88e2c9a91f5013))
* **pipeline-cli:** cli-context create --propose for unknown terms (AISDLC-1539.5) ([#3426](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3426)) ([1da50c3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1da50c3e4b52a069f452bc107e78158992822041))
* **pipeline-cli:** cli-context export filters and markdown format (AISDLC-1539.7) ([#3422](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3422)) ([5df45ed](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5df45ed5d32ba5a7af14c3fdc124e44d93b43b51))
* **pipeline-cli:** cli-context related, graph and configurable embedder (AISDLC-1539.8) ([#3432](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3432)) ([2b4fa80](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2b4fa8098b7b06728dc3701f9d0e0f40fe3c5245))
* **pipeline-cli:** cli-decisions list hides settled decisions unless --all (AISDLC-1545) ([#3431](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3431)) ([e00fc44](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e00fc44c4fe2df1373b8ae9f68ad48b53be24e80))
* **pipeline-cli:** context-hygiene vocabulary report (AISDLC-1539.6) ([#3427](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3427)) ([4cd810d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4cd810d3b875e06553c41f55db1c5e5e5c614e2f))
* **pipeline-cli:** decisions answer function, paged list and show seams (AISDLC-1555) ([#3506](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3506)) ([3f0fc22](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3f0fc22ecd155f2929829c635571879ab7db678d))
* **pipeline-cli:** hold a task whose files overlap an inflight task (AISDLC-1596) ([#3545](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3545)) ([b96404b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b96404b65712b16b6695700d9991f560e4e08eda))
* **pipeline-cli:** knowledge store vocab rename and merge with entries re-pointed (AISDLC-1539.4) ([#3424](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3424)) ([748bcf4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/748bcf4eef7cc09143004277c2972c34814b31da))
* **pipeline-cli:** knowledge store vocabulary proposals scored by per-store bands (AISDLC-1539.3) ([#3418](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3418)) ([e63ec3b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e63ec3bac2a6f19f059786b3bf23664c5f2f91e4))
* **pipeline-cli:** knowledge, RFC and memory read seams (AISDLC-1556) ([#3519](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3519)) ([178a2af](https://github.com/ai-sdlc-framework/ai-sdlc/commit/178a2af104291b1582b6d29938f6c530e9c09810))
* **pipeline-cli:** notify the operator of a decision at the operator tier (AISDLC-1567) ([#3494](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3494)) ([cc9ac53](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cc9ac539a07182b1913389fdb381f0d857797079))
* **pipeline-cli:** per-PR flow alarms and DIRTY time counted (AISDLC-1594) ([#3559](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3559)) ([2426fdb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2426fdba495e32494846fe49e02962418975b0e4))
* **pipeline-cli:** planner orientation is one budgeted cli-hierarchy orient call (AISDLC-1546) ([#3433](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3433)) ([1c82970](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1c82970fae0921d78b6a42d71c1cd79c9ae0c812))
* **pipeline-cli:** seed knowledge store from decisions and rules (AISDLC-1628) ([#3653](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3653)) ([d4599a1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d4599a1d6de21c6e0f2f6ff16ee31758c6441bb4))
* **pipeline-cli:** side-effect-free status read and ./hierarchy read seam (AISDLC-1554) ([#3497](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3497)) ([8504971](https://github.com/ai-sdlc-framework/ai-sdlc/commit/85049711d78bc1f700a0ba2140c42fbef7f6f144))
* **pipeline-cli:** stale handoff recall digests only turns after last handoff write (AISDLC-1547) ([#3429](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3429)) ([2aeffdd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2aeffdd0c2b0f0b3030ce03a4d5181e861ab75df))
* triage worktrees kept for unsaved files (AISDLC-1645) ([#3713](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3713)) ([5aa7624](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5aa7624491c5d3bf933672630373591c71d2b367))


### Bug Fixes

* bootstrap smoke never loads a launchd job; doctor removes leaked jobs (AISDLC-1578) ([#3517](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3517)) ([ab30ef0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ab30ef046000c1a1b38da6778cfd0772f40f91d6))
* bound the reconcile log and take the board backup off the tick (AISDLC-1644) ([#3698](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3698)) ([7f6bd40](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7f6bd40e6a626e4937d70acb2ccbf0866abf6fe3))
* **ci:** resolve CodeQL and Scorecard alerts that code can clear (AISDLC-1621) ([#3647](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3647)) ([b519b8d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b519b8db5294dec49ec83e74c874819e71b12c8a))
* **desktop-app:** match the approved mockup in the decisions view (AISDLC-1613) ([#3615](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3615)) ([876e3bd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/876e3bd254c1f88bbca70741b53d9482558ae3c5))
* **desktop-app:** shell, projects rail and Tasks board list match the approved mockup (AISDLC-1615) ([#3642](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3642)) ([c5ff51c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c5ff51c91f46c3e27be99b4eac722840d3e226e9))
* **desktop-app:** show a plain sentence when the store cannot draw a graph (AISDLC-1641) ([#3691](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3691)) ([0aba7c5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0aba7c5adbe9003569e32198803d9c83ad0b78c2))
* **desktop-app:** task rows show own PR, a title and a scannable layout (AISDLC-1617) ([#3649](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3649)) ([43d2484](https://github.com/ai-sdlc-framework/ai-sdlc/commit/43d248422dd7d3855b226fad076b089e0f68addb))
* **hooks:** planner rotation uses one handoff path, the latest reply and one prompt (AISDLC-1575) ([#3522](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3522)) ([f6199e7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f6199e7dbe479b190f809422ebcc0d24070c2de0))
* **hooks:** scope the SessionStart frame rules to the hierarchy role (AISDLC-1544) ([#3430](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3430)) ([61c9551](https://github.com/ai-sdlc-framework/ai-sdlc/commit/61c955117621d731c83dbee1fc5af25d3775c3e9))
* keep recorded open-question counts in spec/rfcs (AISDLC-1580) ([#3518](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3518)) ([5ae7c3a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5ae7c3ac2bac79c4839f788fa9324314a010100f))
* **pipeline-cli:** a failed decision-log sync says why and the next tick retries it (AISDLC-1653) ([#3727](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3727)) ([6513451](https://github.com/ai-sdlc-framework/ai-sdlc/commit/65134518830fbbe4d664c164daf3551486c62156))
* **pipeline-cli:** answers record principal and scribe, cite a checked prompt (AISDLC-1612) ([#3638](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3638)) ([e26c1aa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e26c1aae58b349004c732f40457c0b69f155df37))
* **pipeline-cli:** batch the verdict-ref fetch on resume and keep the heartbeat fresh (AISDLC-1592) ([#3541](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3541)) ([3a92dc7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3a92dc731fe28e8e048c98aaeb0e911c2f607c95))
* **pipeline-cli:** bound status --json and drain stdout on exit (AISDLC-1550) ([#3440](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3440)) ([e3a6b9a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e3a6b9a0f7e698ebbe9368f575d6229b7810656a))
* **pipeline-cli:** cli-file pushes nothing without --pr and gains --check (AISDLC-1579) ([#3523](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3523)) ([8ab8d40](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8ab8d40689818a3d860fdac5481c0240f7fa853f))
* **pipeline-cli:** declare ajv as a runtime dependency and gate undeclared imports (AISDLC-1559) ([#3521](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3521)) ([b5e8461](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b5e8461d44d63c9cef74c6036932c25295e3950f))
* **pipeline-cli:** judgment liveness ignores designed abstains (AISDLC-1605) ([#3572](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3572)) ([977cee1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/977cee1737f542c504709c94475430d567f51c61))
* **pipeline-cli:** judgment liveness treats precheck exclusions as designed abstains (AISDLC-1634) ([#3687](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3687)) ([86a676e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/86a676ef1983476deef9d7fca1e4ccf5a8cd4a1d))
* **pipeline-cli:** land step skips PRs with pending checks (AISDLC-1649) ([#3714](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3714)) ([3f57c96](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3f57c96f7ff12ab54499760e95fba8c65f6213cb))
* **pipeline-cli:** loop canary stage deadlines do not count held time (AISDLC-1625) ([#3651](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3651)) ([ab05824](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ab05824e1e86a3e6a3900399a47d7cda5c3df262))
* **pipeline-cli:** one self-closing tick-failure record and a per-step tick log (AISDLC-1577) ([#3498](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3498)) ([298f247](https://github.com/ai-sdlc-framework/ai-sdlc/commit/298f2476b37976d425120bbb4a328d35b2c55c73))
* **pipeline-cli:** record recovery closure as a withdrawal, not an operator answer (AISDLC-1654) ([#3724](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3724)) ([6ed44ce](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6ed44ce122c5da4cf2eba81b47c1d15166f3ce97))
* **pipeline-cli:** record why a judgment call failed, report down only on real outage (AISDLC-1597) ([#3558](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3558)) ([e8b4c90](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e8b4c909a581457b22d9db0909786d5adde973c3))
* **pipeline-cli:** reenter --note on a task that never ran requeues it fresh (AISDLC-1626) ([#3652](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3652)) ([3875824](https://github.com/ai-sdlc-framework/ai-sdlc/commit/38758249dc5ee99321c97b81df97a9625b24ad69))
* **pipeline-cli:** repair open cli-file filings and update PRs in place (AISDLC-1601) ([#3557](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3557)) ([00a2799](https://github.com/ai-sdlc-framework/ai-sdlc/commit/00a27993de652b6319cfc95ce6e2f5aab42c38de))
* **pipeline-cli:** report executor-cap 0 only when work is claimable (AISDLC-1622) ([#3650](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3650)) ([210ce84](https://github.com/ai-sdlc-framework/ai-sdlc/commit/210ce84f702c4344ff4fccc42d6a79d0554afc2f))
* **pipeline-cli:** resolve high-severity CodeQL alerts in code (AISDLC-1620) ([#3627](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3627)) ([bb6173d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bb6173db94fbcc7e9d59dd6dac10453cb40aaff0))
* **pipeline-cli:** reverse an answered decision by authority (AISDLC-1576) ([#3509](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3509)) ([0dca1ef](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0dca1ef07bb02d77d524dd956addc7d019f38cac))
* **pipeline-cli:** round fractional hunk-risk scores, bump definition to v2 (AISDLC-1606) ([#3575](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3575)) ([ab8f38e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ab8f38e0849bfcaab7ec7c8478731cd27d8d54cb))
* **pipeline-cli:** service install works from a checkout and registers the project (AISDLC-1623) ([#3629](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3629)) ([ab64e77](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ab64e7705c26c8e126da4eb53414e898453dc4be))
* **pipeline-cli:** split an oversized reviewer prompt into parts (AISDLC-1589) ([#3529](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3529)) ([d50bb14](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d50bb147f4af8ece31584429f8a1a60839606d15))
* **pipeline-cli:** start watchdog-restarted sessions in the project root (AISDLC-1552) ([#3443](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3443)) ([58ecca4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/58ecca412ae7baa2618a887acbd5a7f8f968f012))
* **pipeline-cli:** watchdog stops counting completed and non-task items as gaps (AISDLC-1551) ([#3441](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3441)) ([09e2d19](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09e2d195e9562b812c93a9309cb840d238007b0b))
* **reference:** stop billing review.hunk-risk calls that cannot match (AISDLC-1598) ([#3562](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3562)) ([88db07d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/88db07d4682b3e8070a94d8f393dce7394dd1afc))
* resolve a conflicted task PR in one push that carries its verdict (AISDLC-1595) ([#3554](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3554)) ([3bb7b36](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3bb7b365ff5e8b94a8c42b73ba17eb1fb5e10d6a))
* retire a delivered claim instead of requeueing it (AISDLC-1642) ([#3686](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3686)) ([51cb46a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/51cb46a4383f44d479bb27386facd6e83c0932a7))
* stop the control service re-reading the board while idle (AISDLC-1638) ([#3683](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3683)) ([17d9890](https://github.com/ai-sdlc-framework/ai-sdlc/commit/17d989052ac9003e06ec4a1f044a9577fb52fc2e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.53.0

## [0.52.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.51.0...pipeline-cli-v0.52.0) (2026-12-10)


### Features

* breach episode wakes the dispatch model, with digest section and status line (AISDLC-1533) ([#3410](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3410)) ([27a800c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/27a800c19bcb8e5ad113cabd6406961d747eae96))
* channel above the planner, desktop notice and optional webhook (AISDLC-1528) ([#3408](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3408)) ([4d2decb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4d2decba2660257e325e42be700d73df9861f98e))
* **pipeline-cli:** flow KPI mitigations, two dispatch actions and planner requests (AISDLC-1534) ([#3413](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3413)) ([203dbb8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/203dbb88d8effa527936614c5c35ea58760dcf9a))
* **pipeline-cli:** knowledge store vocabulary add and alias routes (AISDLC-1539.2) ([#3416](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3416)) ([556f198](https://github.com/ai-sdlc-framework/ai-sdlc/commit/556f1981565dbc8d03dd773514911597d830404e))
* **pipeline-cli:** land envelope PRs and dependabot lockfile follow-ups (AISDLC-1548) ([#3417](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3417)) ([20aff15](https://github.com/ai-sdlc-framework/ai-sdlc/commit/20aff151a12946b4888b0006b965483853d7c032))
* **pipeline-cli:** watchdog repair catalogue with a hold check on the requeue (AISDLC-1526) ([#3407](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3407)) ([6e5dbf2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6e5dbf2e29404dbe370db0c4508b2d34a163b7df))
* **pipeline-cli:** watchdog restarts a component whose liveness row is bad (AISDLC-1527) ([#3409](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3409)) ([0fa4bfb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0fa4bfb8ca6f86dedcbd89b6422d1ee78eab1038))
* push watchdog gaps to the planner with a confirmed delivery (AISDLC-1525) ([#3406](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3406)) ([921f25b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/921f25baf9a4c9e4e3294f2adb23b963977c2d74))
* watchdog launchd job per repository, installed by up, checked by doctor (AISDLC-1524) ([#3355](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3355)) ([4cbb8ab](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4cbb8abc8aeaed5f5786ad93ef9d211dd32fb8ac))


### Bug Fixes

* down finished dynamic executors with a stale pane, never re-task them (AISDLC-1543) ([#3401](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3401)) ([09787f8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09787f8c349a8167552dbbb9733538006d5ee39a))
* **hooks:** show the hooks build each dispatch host loaded (AISDLC-1541) ([#3404](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3404)) ([7d6feee](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7d6feee6a97ba5d00a519f36e0d2cb2f27db9bd1))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.52.0

## [0.51.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.50.0...pipeline-cli-v0.51.0) (2026-12-09)


### Features

* An executor escalation checks whether its requested action is already done, and routes actions the planner can take to the planner instead of the operator (AISDLC-1509) ([#3348](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3348)) ([6655e26](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6655e265c1d39235c25cbbd7869daa61fc20bae1))
* count ids in status and hide finished briefs (AISDLC-1537) ([#3371](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3371)) ([777d040](https://github.com/ai-sdlc-framework/ai-sdlc/commit/777d0405bddba0048a23b70c3c01ea07ec781673))
* **pipeline-cli:** a usage-limit stop with a reset time is a timed wait (AISDLC-1515) ([#3326](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3326)) ([1ecf6d6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1ecf6d6ae72ed4984f7aab856599c3a7fdb3e2ad))
* **pipeline-cli:** flow KPI registry, snapshot and status command (AISDLC-1531) ([#3359](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3359)) ([3aa238c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3aa238cb7ffa96f8f385378da4864c34560daf57))
* **pipeline-cli:** flow KPI targets and one breach episode per KPI (AISDLC-1532) ([#3360](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3360)) ([950c821](https://github.com/ai-sdlc-framework/ai-sdlc/commit/950c821999200f55b607b6559c98e5c4dddc4450))
* **pipeline-cli:** hand-off table and gap watchdog in report-only mode (AISDLC-1523) ([#3343](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3343)) ([81651a4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/81651a4cb003fdf5483253b73d875d0b5aaee174))
* **pipeline-cli:** local git diff for PRs over 300 changed files (AISDLC-1505) ([#3321](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3321)) ([16d2a98](https://github.com/ai-sdlc-framework/ai-sdlc/commit/16d2a989ff8e1e845ae02299c172e3386f273c34))
* **pipeline-cli:** pr-hold --until, a hold expiry the watchdog reads (AISDLC-1529) ([#3358](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3358)) ([f7e3420](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f7e34204f04f140bc8986ca6605bc4af3d0c2a1d))
* **pipeline-cli:** scheduled restart --all job that reports every failed run (AISDLC-1522) ([#3353](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3353)) ([d395f54](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d395f5459804b1659f10c20d54257081b334c9e3))
* **pipeline-cli:** scheduler plugin hook in the dispatch tick (AISDLC-1513) ([#3356](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3356)) ([e111ce8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e111ce8b8632694e3cca6c7b94b6436b9c837da0))
* **pipeline-cli:** stub lockfile and generated-file hunks in review prompts (AISDLC-1510) ([#3354](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3354)) ([cb7f731](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cb7f73165080566f4ea6bb2356dd9fb5723e0156))
* **pipeline-cli:** withdraw closes a moot decision (AISDLC-1501) ([#3290](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3290)) ([ef5e498](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ef5e4983121e0c346a2fbc108d366c266e24aa77))
* restart --all can include the planner when it is idle and its handoff is proven (AISDLC-1521) ([#3333](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3333)) ([4a3ddac](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4a3ddac1e1f83494244627628663e9f7d8ff6fd6))
* trim the default handoff read view (AISDLC-1535) ([#3372](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3372)) ([5b6e66e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5b6e66ea583c421deeb01079d1366a7fb743d874))


### Bug Fixes

* **hooks:** pin dispatch module board-dir and work-dir to the project (AISDLC-1514) ([#3327](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3327)) ([c189a6b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c189a6bc3b75022468072d51b1f1e29fdd2eb3da))
* **hooks:** scope plugin-store keys per project and re-check queued control lines (AISDLC-1517) ([#3328](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3328)) ([1e0677f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1e0677f3ac9bb65e1b3f537db927920bb3295391))
* **pipeline-cli:** always stamp an author and refuse open duplicates (AISDLC-1406) ([#3316](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3316)) ([3dc6995](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3dc69958e71a3ef4ce6fd26b1f2273ed86399287))
* **pipeline-cli:** answer finds the evidence ledger on origin (AISDLC-1500) ([#3287](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3287)) ([dfe4a2d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dfe4a2d6353bcf14e868c89a7e21ca59859d95ee))
* **pipeline-cli:** drop finished claims and wait for the reconcile lock (AISDLC-1518) ([#3329](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3329)) ([143ee4c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/143ee4ca487142c16741de35ae082308c3b50f27))
* **pipeline-cli:** never report an answer filed when its add PR merged before the push (AISDLC-1499) ([#3286](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3286)) ([9b0e789](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9b0e7895cf7e4608f18be14d33b9dab8be229887))
* **pipeline-cli:** pr-hold edits the hold label through the REST API (AISDLC-1503) ([#3320](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3320)) ([d0f8f59](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d0f8f59184901a497cfdf8b9a3e5a26101f8f31b))
* **pipeline-cli:** recover the forwarder's orphaned hook, report a failing feed (AISDLC-1516) ([#3357](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3357)) ([12ada0e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/12ada0e475ffb46fba4d9c366ad481f8b6c8770d))
* **pipeline-cli:** refuse decision id allocation on unreadable remotes (AISDLC-1512) ([#3325](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3325)) ([ce93fcb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ce93fcbda8df95ed8396404a62b420ad57cb64f6))
* **pipeline-cli:** resolve the dispatch board from the main checkout root (AISDLC-1504) ([#3342](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3342)) ([b05cead](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b05cead487a84aaf23d5a97dcd9fd4069b0b75b1))
* **pipeline-cli:** restart --all waits for a busy dispatch session (AISDLC-1520) ([#3331](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3331)) ([fe2e44f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fe2e44f92992d173bc3e58127e3682ec9448b1b2))
* **pipeline-cli:** reuse mechanical conflict resolvers in the pre-sign rebase (AISDLC-1511) ([#3324](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3324)) ([a1eb614](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a1eb614585bf7bbca38f5bec70d677a1f21ae34d))
* **pipeline-cli:** unowned-PR route note names the repair per reason (AISDLC-1508) ([#3346](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3346)) ([0c2e0ab](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0c2e0ab9b2caed8dea346342fad68c09afb63e1a))
* **pipeline-cli:** worktree sweep keeps unsaved work and logs every removal (AISDLC-1519) ([#3330](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3330)) ([19edc53](https://github.com/ai-sdlc-framework/ai-sdlc/commit/19edc5312cf6ca8fb97b7b25ff55785cc1d17504))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.51.0

## [0.50.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.49.0...pipeline-cli-v0.50.0) (2026-12-01)


### Features

* **pipeline-cli:** add decisions import for historical records (AISDLC-1491) ([#3265](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3265)) ([7a459da](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7a459daf08f3154f10bacd8b81e0d26c5dcbc83d))
* **pipeline-cli:** ingest RFC and task bodies and ingest-sections directories (AISDLC-1496) ([#3278](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3278)) ([d8f9fc7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d8f9fc7c50f4bcee332c259df69f4e93f5e48d7e))
* **pipeline-cli:** merge git-ignored context.local.yaml over context.yaml (AISDLC-1497) ([#3274](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3274)) ([92e8810](https://github.com/ai-sdlc-framework/ai-sdlc/commit/92e8810366f4de8eb20b1a2fe0b4cebcd2648ffd))
* **pipeline-cli:** record an outcome row for every knowledge query (AISDLC-1494) ([#3275](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3275)) ([a74bb61](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a74bb61c029b4bbd1d2778d6c48198bffde8ce60))
* **pipeline-cli:** warn when a filing cites no knowledge entry (AISDLC-1495) ([#3277](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3277)) ([3a8b11d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3a8b11d252dfcf211b02d6ab32d1770fe75a4bf2))


### Bug Fixes

* **pipeline-cli:** delete the typed pane /clear for rotation (AISDLC-1465) ([#3260](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3260)) ([1b3bb0d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1b3bb0dad3610454248aa55c38d7027c0e266ea5))
* **pipeline-cli:** keep one handoff block and RESUME HERE on its own line (AISDLC-1490) ([#3264](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3264)) ([7fa8fde](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7fa8fde3ec7e0b9b2fca99e4bb97576ed7347a35))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.50.0

## [0.49.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.48.0...pipeline-cli-v0.49.0) (2026-12-01)


### Features

* **pipeline-cli:** adopt a fork contributor PR into a task branch (AISDLC-1486) ([#3245](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3245)) ([21598f3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/21598f30f79091bccf83acd635abf337db5e76d6))
* **pipeline-cli:** deliver the digest of questions settled without the operator (AISDLC-1446) ([#3234](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3234)) ([9ae75b3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9ae75b3d7df4c6f1aa526b5f06db2ddaf3e5fc1c))
* **pipeline-cli:** keep an all-blocked task off auto-brief and auto-enqueue (AISDLC-1482) ([#3244](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3244)) ([fbec058](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fbec0587110befdba9fa35ca25cdc225445a9f0a))
* **pipeline-cli:** let the operator park an open task PR (AISDLC-1480) ([#3243](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3243)) ([e2778e5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e2778e5e237e75d903d02318bb930859aff23a12))
* **pipeline-cli:** let the planner run reenter &lt;pr&gt; --executor-round (AISDLC-1481) ([#3219](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3219)) ([fa6ff16](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fa6ff1661b63344faec4b60a0e6ef3f29d0ce80e))
* **pipeline-cli:** record command, gate and wait timings (AISDLC-1414) ([#3141](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3141)) ([70e7420](https://github.com/ai-sdlc-framework/ai-sdlc/commit/70e74202be3c0446d7f29fdc188f487281ac6e26))
* **pipeline-cli:** record the recommended option of a question (AISDLC-1447) ([#3233](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3233)) ([1adbad1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1adbad135dca67bcf98acab8d1655ee311757aa3))
* **pipeline-cli:** report dropped and refused writes in knowledge status (AISDLC-1472) ([#3237](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3237)) ([7c904f5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7c904f594c2c967c69ff6259ebbf00cf6a830bbb))
* **plugin:** run a planner reenter request from the dispatch host (AISDLC-1488) ([#3240](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3240)) ([99bf8b4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/99bf8b4be0888c08dc42100c00d8aac26a4d5385))
* **reference:** run operator-question.auto-answer in shadow with labels (AISDLC-1445) ([#3248](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3248)) ([dcdcc03](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dcdcc03816ad28068537598c1b1706ea8e1cbf22))


### Bug Fixes

* **pipeline-cli:** accept task ids with nested dot suffixes (AISDLC-1467) ([#3235](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3235)) ([a513332](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a513332eb78139ede0538d6b42dbfad9da8ce177))
* **pipeline-cli:** coverage gate reuses step 7 changed paths (AISDLC-1471) ([#3203](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3203)) ([f491b44](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f491b445e5018a255d0d78cbb7cf10188c7624bf))
* **pipeline-cli:** down rostered executors whose session is gone (AISDLC-1487) ([#3230](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3230)) ([967ed42](https://github.com/ai-sdlc-framework/ai-sdlc/commit/967ed421de381f47e15667c56ec6457137e06ead))
* **pipeline-cli:** drop unused React default imports from TUI tests (AISDLC-1484) ([#3228](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3228)) ([5f09b35](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5f09b3576cc4a5f9c97a1e73ad9f78a585be4376))
* **pipeline-cli:** publish close and repeat update on fresh branches (AISDLC-1477) ([#3238](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3238)) ([943bc9a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/943bc9ae2998b4950b88deed2e1557e33e800921))
* **pipeline-cli:** split unbriefed tasks waiting on dependencies (AISDLC-1475) ([#3258](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3258)) ([0e032ae](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0e032aee274db0fb2df51a0760fe5f2b092b13b6))
* **pipeline-cli:** treat bot-blocked URLs as unverified in gate 3 (AISDLC-1390) ([#3256](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3256)) ([79886cc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/79886cc240f43f39e7442a0b213d023835afd49c))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.49.0

## [0.48.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.47.0...pipeline-cli-v0.48.0) (2026-11-30)


### Features

* **pipeline-cli:** cli-context create, list and get through the KnowledgeStore (AISDLC-1470) ([#3202](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3202)) ([7688032](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7688032ba0744376e46ab24e86d6a2110866ce78))
* **pipeline-cli:** refer task PRs to their issues, comment on landing (AISDLC-1397) ([#3177](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3177)) ([bc4bb97](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bc4bb9770ef5913c346ab2c41f73fdf6b0d3d7f1))


### Bug Fixes

* **pipeline-cli:** accept repeated routing-changed moves when filing (AISDLC-1469) ([#3201](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3201)) ([f65a2dc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f65a2dc2d61af32b846993729664e06c3c2890c9))
* **pipeline-cli:** format filed files with the repository prettier (AISDLC-1474) ([#3204](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3204)) ([8be7ee9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8be7ee9e6bdb728cd2ee6b313b71744f9b08b10d))
* **pipeline-cli:** land decision evidence ledgers in the docs lane (AISDLC-1476) ([#3206](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3206)) ([3876c06](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3876c0634448c6ebaea85c8f696ba62691cb6e6b))
* **pipeline-cli:** spawn and coverage gate read one reviewer-set rule (AISDLC-1468) ([#3200](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3200)) ([5ea1c6c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5ea1c6c5917706c965f02986926bba68a5fc4f07))
* **pipeline-cli:** step 8 coverage checks roles, honours reviewerSet three (AISDLC-1473) ([#3205](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3205)) ([c0a275d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c0a275d7a5370bd798dcac46c8a8ccddf301464d))
* **plugin:** gate rotation on code-run handoff write; flag stale handoffs (AISDLC-1466) ([#3181](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3181)) ([81fd05c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/81fd05cb0ee9a6b553bd8643c6a46ae404653c82))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.48.0

## [0.47.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.46.0...pipeline-cli-v0.47.0) (2026-11-28)


### Features

* **orchestrator:** doctor warns when autoMemoryDirectory is not set (AISDLC-1395) ([#3171](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3171)) ([584b2f8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/584b2f8cba8b325706199f48cdb791341dd18e3d))
* **pipeline-cli:** add async named knowledge store writes (AISDLC-1455) ([#3134](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3134)) ([866a56e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/866a56efe3632f898c8f7563938a6dbb4cb68480))
* **pipeline-cli:** add optional knowledge sync and status commands (AISDLC-1459) ([#3137](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3137)) ([0679269](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0679269fe78e85d087c2b3ad46b179f027fc26c6))
* **pipeline-cli:** add optional knowledge-store concurrency token (AISDLC-1457) ([#3146](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3146)) ([98ca52c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/98ca52c654bbf87ed9380b2da47df5ebcc729cb0))
* **pipeline-cli:** check decision facts with an evidence ledger (AISDLC-1451) ([#3155](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3155)) ([b585650](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b585650a55c1d2f24a61ee6511de7de122ce8e02))
* **pipeline-cli:** check knowledge backend local paths in scope gate and doctor (AISDLC-1433) ([#3132](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3132)) ([7adc4a0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7adc4a07e92a53bd3711c174adbc158021498a44))
* **pipeline-cli:** gate questions, decisions and RFC resolutions on evidence (AISDLC-1452) ([#3162](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3162)) ([f1b7beb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f1b7bebee21fe24b99a9944b35d4198b3a346277))
* **pipeline-cli:** hold one PR with the ai-sdlc/hold label (AISDLC-1386) ([#3098](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3098)) ([9679e38](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9679e3851282c7a45f239180a72dd8b3d27afb8b))
* **pipeline-cli:** hold RFC changes with declared review authorities (AISDLC-1449) ([#3153](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3153)) ([505f032](https://github.com/ai-sdlc-framework/ai-sdlc/commit/505f032f70cb592637b00fe42bc87c231fbcf283))
* **pipeline-cli:** ingest a generated source of records from JSON (AISDLC-1436) ([#3127](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3127)) ([907c3b8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/907c3b855fe4baa38684dbbebb9654ddc2f38d93))
* **pipeline-cli:** let a knowledge backend supply the ontology (AISDLC-1435) ([#3133](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3133)) ([cadb3b0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cadb3b030c5229d571dbd4c8428e9a26973a185f))
* **pipeline-cli:** move knowledge callers to write and create (AISDLC-1456) ([#3138](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3138)) ([2c9425a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2c9425a7c7c58cb106df320751cbfdfdceab2a00))
* **pipeline-cli:** pass backend factory the project root and options (AISDLC-1432) ([#3126](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3126)) ([7f62d99](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7f62d99072459753dd01367f6d719a79a44cb0ed))
* **pipeline-cli:** read the jev key from .env, run liveness on the tick (AISDLC-1442) ([#3147](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3147)) ([05c6e38](https://github.com/ai-sdlc-framework/ai-sdlc/commit/05c6e3813fbe163440f2bb8378ef82924545c6dd))
* **plugin:** gate operator questions at AskUserQuestion (AISDLC-1443) ([#3149](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3149)) ([d70fbaf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d70fbafa2b4ae0221ec3e9caabdd1b2433ee9645))


### Bug Fixes

* **pipeline-cli:** answer --file appends to the open add filing PR (AISDLC-1388) ([#3168](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3168)) ([04ff0d3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/04ff0d3ae4f20913e20b3e82a669420bf13ade95))
* **pipeline-cli:** bound verify slot waits and name the holder (AISDLC-1413) ([#3124](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3124)) ([c07a225](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c07a22581fb8d0d34d3b6f804b171ede06fac531))
* **pipeline-cli:** dependency preflight reads origin/main for a just-merged dependency (AISDLC-1450) ([#3128](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3128)) ([fea2759](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fea2759cc769bf9de70704fdb069f9c602f39c0c))
* **pipeline-cli:** forward push events to the webhook receiver (AISDLC-1399) ([#3102](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3102)) ([faed74b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/faed74b7b13eef4494483cd7b8e2672e378347c8))
* **pipeline-cli:** hold a PR the merge gate refused on a trust fact (AISDLC-1387) ([#3165](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3165)) ([f0b856b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f0b856ba502bdd7787183bc353a8bc31c1aa895d))
* **pipeline-cli:** ignore a superseded cancelled gate run (AISDLC-1462) ([#3154](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3154)) ([1dce5ee](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1dce5eef6f85758ba05edfb529514048a6cdc3da))
* **pipeline-cli:** never clear or restart a session before its handoff is proven (AISDLC-1448) ([#3150](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3150)) ([e6f8f3b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e6f8f3b601510afac1c939c0a98ad6b43b3421ee))
* **pipeline-cli:** never flip ready a PR someone converted back to draft (AISDLC-1385) ([#3097](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3097)) ([4ce28fb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4ce28fbe5f7af88b7f8ab7b7a29b763156397397))
* **pipeline-cli:** refuse unattributed decision answers (AISDLC-1405) ([#3104](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3104)) ([d350f4d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d350f4de46b9075c76b0ae6fee090c5345333d96))
* **pipeline-cli:** run the reconciler's re-entry in process (AISDLC-1453) ([#3131](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3131)) ([fa2bb02](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fa2bb0285b1a9687c0f26107782d8ea40ec4e105))
* **pipeline-cli:** send a conflicted routed PR back to an executor (AISDLC-1454) ([#3135](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3135)) ([a17b44e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a17b44ee85c87e398a8c6b7622cdb0c3b6ec3452))
* **pipeline-cli:** send reaches a relaunched session or fails loudly (AISDLC-1392) ([#2964](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2964)) ([90eff7b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/90eff7b9604ed9721fa113883e07a9e678833444))
* **pipeline-cli:** stop pane and raw-socket delivery, add receipts (AISDLC-1464) ([#3161](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3161)) ([916e065](https://github.com/ai-sdlc-framework/ai-sdlc/commit/916e06571f84004555c9135fa765d657c3fc00f5))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.47.0

## [0.46.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.45.0...pipeline-cli-v0.46.0) (2026-11-27)


### Features

* **orchestrator:** ask once whether agents may merge (AISDLC-1384) ([#3096](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3096)) ([ef248e0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ef248e00b2b50a59e056afdc2b8b1a58398f2503))
* **pipeline-cli:** record GitHub quota and rate-limit errors per token (AISDLC-1439) ([#3075](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3075)) ([18d2683](https://github.com/ai-sdlc-framework/ai-sdlc/commit/18d2683357f147a1456e08ef7d48be4d49ac9845))
* **plugin:** escalate dependency limits to the operator (AISDLC-1438) ([#3074](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3074)) ([62b7906](https://github.com/ai-sdlc-framework/ai-sdlc/commit/62b7906b3d2ec0256e48d522cd3a26d1e81f401e))


### Bug Fixes

* **pipeline-cli:** ask the store whether memory was ingested before a re-ingest (AISDLC-1426) ([#3063](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3063)) ([90b934d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/90b934db165c8eb2db63bc943c0f4201240b9dcc))
* **pipeline-cli:** declare Node &gt;=22.12.0 for ES-module knowledge backends (AISDLC-1427) ([#3064](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3064)) ([9c0284d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9c0284d9924656e3c718731609477a017a22c591))
* **pipeline-cli:** keep protected values out of the corrected log event (AISDLC-1424) ([#3059](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3059)) ([df959d1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/df959d1f94c08c23171e26c331bf3d60866d39f7))
* **pipeline-cli:** keep the completed task file prettier-clean (AISDLC-1430) ([#3068](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3068)) ([d6d3631](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d6d3631f1a0134c1a6ddcd8a62ce9b7c45aad9eb))
* **pipeline-cli:** never treat a filing commit or PR as the task landing (AISDLC-1428) ([#3065](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3065)) ([8447a8c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8447a8c92e20fc5c7425b3bec209c07e2b880483))
* **pipeline-cli:** reclaim pid-less verify slots and name long-wait holders (AISDLC-1383) ([#3092](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3092)) ([89296d7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/89296d74970db4f87a11a7e50f9e7b1e83e47091))
* **pipeline-cli:** stop a finished dynamic executor whatever the hold (AISDLC-1417) ([#3062](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3062)) ([0f798fa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0f798fa3548995f75326587ad961a9d46cbd74c9))
* **pipeline-cli:** write data-room captures under the memory trunk (AISDLC-1425) ([#3060](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3060)) ([4481ae0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4481ae0d43e6db03868fbacd3843d260e0f25f0c))


### Performance Improvements

* **pipeline-cli:** cut dispatch gh call volume with a shared read cache (AISDLC-1440) ([#3091](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3091)) ([abba52c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/abba52cc2f7d64284c70eacce4661c6be877a0e6))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.46.0

## [0.45.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.44.0...pipeline-cli-v0.45.0) (2026-11-26)


### Features

* **pipeline-cli:** add knowledge.backend registration seam (AISDLC-1421) ([#3021](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3021)) ([535c025](https://github.com/ai-sdlc-framework/ai-sdlc/commit/535c025072afebde4b79457ac78a150b67faf8b7))
* **pipeline-cli:** export the knowledge store seam as ./knowledge (AISDLC-1422) ([#3022](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3022)) ([7f86663](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7f86663ef0bca65ef339d182b0b93ad59ab86a9b))
* **pipeline-cli:** init scaffolds the knowledge store configuration (AISDLC-1408) ([#3009](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3009)) ([8195911](https://github.com/ai-sdlc-framework/ai-sdlc/commit/81959114d39a1548e1b6ff07899f4e8d16bc5438))
* **pipeline-cli:** poll on the slow interval while the webhook is healthy (AISDLC-1379) ([#2955](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2955)) ([9a907c6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9a907c6e9149c0bd7347affd09ba0b6f8de81ab6))
* **pipeline-cli:** print a result on success for dor-check --task and init --check (AISDLC-1371) ([#2959](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2959)) ([cc7f14a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cc7f14ab825453663b84a6d36cb8a003dcf04dcd))
* **pipeline-cli:** record the acting principal on knowledge-log events (AISDLC-1420) ([#3019](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3019)) ([df2f11e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/df2f11e4cb7dc87fc292fe51d1e617ffa2cb4ad4))
* **pipeline-cli:** run the protected knowledge checks on adopter pushes (AISDLC-1409) ([#3010](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3010)) ([949b65e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/949b65e66163000a80ede36982563846a592b798))


### Bug Fixes

* **orchestrator:** repair the runtime gitignore on every setup and init (AISDLC-1407) ([#3004](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3004)) ([b287e2b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b287e2b0a82b3e6d09b3a820b4d1c4b09c860f74))
* **pipeline-cli:** delete the heartbeat-age reap DEC-0392 rejected (AISDLC-1416) ([#3008](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3008)) ([2d1b4a9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2d1b4a97bfc8ea50f1007b4802fd2e877ac1f4ac))
* **pipeline-cli:** retire a task as landed only when completed on main (AISDLC-1381) ([#2941](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2941)) ([f1d15a5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f1d15a53c25ee24a3440c8b470231993a7f60455))
* **pipeline-cli:** send planner notices to the session socket, never the pane (AISDLC-1391) ([#2958](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2958)) ([f12e244](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f12e24413415a8f42e2f079619e12c37d39e25e4))
* **pipeline-cli:** stop six false planner escalations (AISDLC-1382) ([#3001](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3001)) ([117bfcc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/117bfcc3dbd02c5d5dbacd5e0d57fddac0dedda0))
* **pipeline-cli:** sweep removes only registered worktrees (AISDLC-1412) ([#3003](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3003)) ([066866b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/066866be8611c66169ec50472461325c2853a178))
* **pipeline-cli:** zero branch and statement floors in related-only coverage (AISDLC-1407.1) ([#3006](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3006)) ([05716e4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/05716e4069c3403e5cd1e13e0a6923d541e6640e))


### Performance Improvements

* cache static and sha-keyed dispatch gh reads (AISDLC-1380) ([#2940](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2940)) ([a0c7761](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a0c7761e68f95028be255c0b50a8db8689c50190))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.45.0

## [0.44.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.43.0...pipeline-cli-v0.44.0) (2026-11-22)


### Features

* **hooks:** leaseOnOwnBranch allows a fix task to lease push the PR head branch (AISDLC-1363) ([#2896](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2896)) ([f3bd120](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f3bd120d1e4c8e7bda072640a26a8467d067626a))
* **orchestrator:** scaffolded gate and DoR workflows use the repo package manager (AISDLC-1362) ([#2895](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2895)) ([90ab222](https://github.com/ai-sdlc-framework/ai-sdlc/commit/90ab2228a68a70d575b9058bab164d201c165d2b))
* **orchestrator:** setup and init share one manifest template (AISDLC-1354) ([#2884](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2884)) ([9131b88](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9131b882da1c2c4949f77a48bd815d0adb154a32))
* **pipeline-cli:** allow SDK Python and Go sources in untrusted PR Stage 1 (AISDLC-1295) ([#2757](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2757)) ([6121616](https://github.com/ai-sdlc-framework/ai-sdlc/commit/612161601e5105cddef5a089257b6af195b49400))
* **pipeline-cli:** heartbeat reports last tick result, module runs recorded CLI (AISDLC-1358) ([#2882](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2882)) ([db953ab](https://github.com/ai-sdlc-framework/ai-sdlc/commit/db953ab2f1e0d8afde1567f9e7c538b222403f76))
* **pipeline-cli:** local verify and pre-push run only affected tests (AISDLC-1377) ([#2931](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2931)) ([bfba97a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bfba97af0a8be7353222952a32ff3e5639d915a8))
* **pipeline-cli:** planner steps down the strength order when fable is unavailable (AISDLC-1364) ([#2900](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2900)) ([687e0d5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/687e0d596953d4fa0cd233eea78b9c843079b772))
* **pipeline-cli:** scaffold merge settings, report a board that cannot merge (AISDLC-1351) ([#2886](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2886)) ([375142d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/375142dc080db8671cb1c47e40a2e82333db99dd))
* **pipeline-cli:** space and cap decisions sync pull requests (AISDLC-1344) ([#2859](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2859)) ([679b56f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/679b56f81579db80cb01a2ffc2ddcbd27a6c28e3))
* **pipeline-cli:** up and status name every missing piece, STALLED only when late (AISDLC-1357) ([#2891](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2891)) ([456e8d3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/456e8d3f79962bf869a68293dfcdbfcc548ba922))
* **pipeline-cli:** verify uses repo package manager and adopter task prefix (AISDLC-1360) ([#2893](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2893)) ([cc8ff71](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cc8ff71027b9737feb18a26a226db2ee030cee34))
* **pipeline-cli:** webhook receiver serves only its own repository (AISDLC-1349) ([#2874](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2874)) ([cb3d2fa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cb3d2fa44d779bbd23b9c35eb04138c58b55f5ad))
* Webhook health reads healthy only after an event was delivered, and the decision text names the real port (AISDLC-1345) ([#2864](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2864)) ([338e682](https://github.com/ai-sdlc-framework/ai-sdlc/commit/338e68204995f1c508422bca86296972b88da204))


### Bug Fixes

* **orchestrator:** explain first adopter PR and name missing AI_SDLC_PAT secret (AISDLC-1336) ([#2847](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2847)) ([925a6b7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/925a6b7c5cf64d5f02477888e682a7409e717c85))
* **orchestrator:** init gitignore covers artifacts/_dor and artifacts/_capabilities (AISDLC-1366) ([#2906](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2906)) ([3c906f2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3c906f26b6f87ba00c95ce80894ea466bf86f87b))
* **orchestrator:** scaffold only posted checks, show merge refusal (AISDLC-1352) ([#2871](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2871)) ([2215d20](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2215d20f16803b6a6c483d8d98cf4d376c41cadc))
* **pipeline-cli:** accept lone dash as next-step --result value (AISDLC-1337) ([#2848](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2848)) ([02a63f0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/02a63f071b353effa0c57eb2592c282ed9686a2e))
* **pipeline-cli:** blockers list uses the eligible-queue rule for done prerequisites (AISDLC-1341) ([#2852](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2852)) ([a823608](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a823608e651b207327c46d3d45539d3bf337fe06))
* **pipeline-cli:** hold planner notices while the operator is typing (AISDLC-1373) ([#2915](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2915)) ([bd6d062](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bd6d06225ddf1ef6020651dacd1f216b2a348c07))
* **pipeline-cli:** isolate webhook receiver, gh wrapper and state per board (AISDLC-1376) ([#2930](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2930)) ([f33628d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f33628d8cdb25f2e2d61103a116e17423ad84088))
* **pipeline-cli:** keep webhook feed on restart, bind before install (AISDLC-1350) ([#2885](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2885)) ([e9559f2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e9559f2c3d6a6eaffa267f8ee46b857ad69546c1))
* **pipeline-cli:** land decision filing PRs as docs, not routed to planner (AISDLC-1374) ([#2919](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2919)) ([cd53eb2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cd53eb237c3164eeda4325ebd201c95cb7b3d6b3))
* **pipeline-cli:** name the installed CLI, not a path inside this repo (AISDLC-1359) ([#2894](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2894)) ([14959aa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/14959aa7ce36cb5b0b435b002a64af7dda9a39a1))
* **pipeline-cli:** one full verify suite per machine, pre-push never unslotted (AISDLC-1378) ([#2932](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2932)) ([13bff44](https://github.com/ai-sdlc-framework/ai-sdlc/commit/13bff44e48013aba159090b9a752f75a0d894530))
* **pipeline-cli:** promote a decision once when its event file is missing locally (AISDLC-1343) ([#2856](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2856)) ([fec0e37](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fec0e377d9327a29647d4c07413cc07dffcb0a18))
* **pipeline-cli:** re-run a reviewer alone when its transcript lacks the nonce marker (AISDLC-1335) ([#2849](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2849)) ([4919c82](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4919c820a86fa289575e66517d19c7a44c095871))
* **pipeline-cli:** report a dirty parent once with its files and spare task retries (AISDLC-1346) ([#2867](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2867)) ([2134949](https://github.com/ai-sdlc-framework/ai-sdlc/commit/213494951d1d6f8632b574a553a6dd41cf4a8344))
* **pipeline-cli:** restarted executor keeps its taskId and task env (AISDLC-1340) ([#2851](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2851)) ([409e6de](https://github.com/ai-sdlc-framework/ai-sdlc/commit/409e6de91ea2dc88e6d60c02a9c207d16fefaa87))
* **pipeline-cli:** say when a board has no webhook feed (AISDLC-1348) ([#2883](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2883)) ([34c4586](https://github.com/ai-sdlc-framework/ai-sdlc/commit/34c4586cd647d9277ffceaacf712921513adc4bf))
* **pipeline-cli:** spawn agents by registered names, state real review count (AISDLC-1369) ([#2911](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2911)) ([ea5d901](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea5d9015d27de3a3a21b8b8c2fdb258029fa8e57))
* **pipeline-cli:** standalone first push is plain and a new PR marks the stale summary (AISDLC-1365) ([#2903](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2903)) ([86295bb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/86295bbb26160c220342a0da25fe92340581f3ca))
* **pipeline-cli:** webhook self-repair clears stale hooks and adopts the board agent (AISDLC-1375) ([#2921](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2921)) ([077b341](https://github.com/ai-sdlc-framework/ai-sdlc/commit/077b34105bc51a367b7bc45c0c649dcc8f1b28e8))
* **plugin:** a reviewer harness failure is never counted as a verdict (AISDLC-1333) ([#2846](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2846)) ([aad0772](https://github.com/ai-sdlc-framework/ai-sdlc/commit/aad0772b15f57338acc0f0160889b20b7e1dde80))
* **plugin:** reviewers write only to the task and worktree named in their prompt (AISDLC-1334) ([#2850](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2850)) ([b689f33](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b689f33e1a7bb14cdb739c8bfbeea629bb03af0f))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.44.0

## [0.43.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.42.0...pipeline-cli-v0.43.0) (2026-11-19)


### Features

* **conformance:** parity manifest of the reference checked by Python and Go suites (AISDLC-1305) ([#2781](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2781)) ([91d79f5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/91d79f5e26683dcfc4d7785708becf8ecc6f056b))
* **hooks:** protect build and agent files, ignore untrusted allowlist (AISDLC-1276) ([#2677](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2677)) ([1ffab4a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1ffab4a1a4cb4fcfa0d5e106af86e88cc8ead478))
* **pipeline-cli:** add fetch container for sandbox dependencies (AISDLC-1291) ([#2713](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2713)) ([28a4fb3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/28a4fb33a703c9a3a03d049dab5e065ed5ba43a7))
* **pipeline-cli:** cap untrusted PR gate model spend, gate on approval (AISDLC-1266) ([#2646](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2646)) ([de0ae8e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/de0ae8ed26aa0eb2ef4e49ff8db1def1aa69aa69))
* **pipeline-cli:** check untrusted branch for protected paths before push (AISDLC-1275) ([#2674](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2674)) ([04b322c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/04b322c7c63c90a48447e14ccd8d58c7d05135e0))
* **pipeline-cli:** gate outsider issues and fence issue text (AISDLC-1269) ([#2655](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2655)) ([7770e5d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7770e5d293ba40544e2fb1df7095b4f3e915dac4))
* **pipeline-cli:** isolate untrusted-run agent from host credentials (AISDLC-1277) ([#2675](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2675)) ([e939db1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e939db16efca8851b125ac8e8ca3064856d7643c))
* **pipeline-cli:** per-project webhook port selection and forwarder URL (AISDLC-1254) ([#2625](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2625)) ([0590862](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0590862831be344e9ee9d537f89a7498ada83784))
* **pipeline-cli:** per-repo verification commands override (AISDLC-1263) ([#2632](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2632)) ([7a67b6f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7a67b6f922caec19b6c067b71fbe30a4ac37c9f7))
* **pipeline-cli:** restart --all restarts scheduler and webhook (AISDLC-1272) ([#2659](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2659)) ([3b2dce9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3b2dce928cf5daec490160eb0d5f7ada11522454))
* **pipeline-cli:** run python and go suites in the untrusted PR gate by changed path (AISDLC-1293) ([#2719](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2719)) ([d8f73eb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d8f73ebe0030f77bcd75ce27a0535e021035baab))
* **pipeline-cli:** run the untrusted developer agent in a container (AISDLC-1278) ([#2676](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2676)) ([9ba950c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9ba950ccbb04ab08327ddf1e38fcf15474a82aab))
* **spec:** gate published pages for implemented RFCs (AISDLC-1316) ([#2830](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2830)) ([7ddb7d6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7ddb7d64ff0386e6a686a500a942735d719b68bd))
* webhook feed repairs itself before opening a decision (AISDLC-1299) ([#2756](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2756)) ([048217d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/048217de1458086f6ff5462251cd02bd42a2d768))


### Bug Fixes

* **ci:** no green gate status without a review; fork heads need a clean-room verdict (AISDLC-1268) ([#2645](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2645)) ([20dca52](https://github.com/ai-sdlc-framework/ai-sdlc/commit/20dca528fcf437f51fd7e3107be6335a4d19eecc))
* **ci:** throttle sweep on default board and remember refused cancels (AISDLC-1298) ([#2749](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2749)) ([60f7013](https://github.com/ai-sdlc-framework/ai-sdlc/commit/60f70136e2270be6f60e62b84f8f00cbbae15516))
* **hooks:** write subagent markers to the task worktree (AISDLC-1260) ([#2628](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2628)) ([abdea96](https://github.com/ai-sdlc-framework/ai-sdlc/commit/abdea968e330eabae9f8a3d1fdb45e19e20cd562))
* **orchestrator:** drop removed attestation-sign script from adopter pre-push hook (AISDLC-1261) ([#2633](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2633)) ([c2bf663](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c2bf6638c947662b82ec64a526e08be9f89b6930))
* **orchestrator:** scaffold pipeline without deprecated spec.stages (AISDLC-1281) ([#2714](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2714)) ([12962a1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/12962a13ebf6f84ee09146ab86aa63e5084e8522))
* **pipeline-cli:** accept SDK version constants and keep sdk-go below 1.0 (AISDLC-1342) ([#2833](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2833)) ([a6ca918](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a6ca918ad392c0c90f9f83073df18fbceca5356e))
* **pipeline-cli:** add acceptance criteria to bug form and drop /dor-recheck (AISDLC-1287) ([#2717](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2717)) ([0026f54](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0026f542b6b1810a2a2fac8817eb837b3a0f211e))
* **pipeline-cli:** bound tick tmux calls and watchdog stalled scheduler ticks (AISDLC-1255) ([#2667](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2667)) ([0944807](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0944807d43a76da023d28151b7b66e53bd0937e9))
* **pipeline-cli:** budget pacer lifts its hold inside the margin and status shows HOLD (AISDLC-1319) ([#2811](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2811)) ([64ff2e4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/64ff2e4a39e82485f1c7ac9b825efc6ace49e32b))
* **pipeline-cli:** circular held class needs a real dependency cycle (AISDLC-1273) ([#2664](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2664)) ([0991544](https://github.com/ai-sdlc-framework/ai-sdlc/commit/099154484cc9058c74720557fe081ee79ed2e4ae))
* **pipeline-cli:** clean-room record satisfies the merge gate coverage check (AISDLC-1321) ([#2816](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2816)) ([2f99c45](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f99c45724620c6f3fa3793115701b9b4f6f93a9))
* **pipeline-cli:** find plugin scripts from the installed plugin (AISDLC-1328) ([#2823](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2823)) ([d52c91b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d52c91b2dd775afb0864c5b79c1e7c7a808caf0b))
* **pipeline-cli:** forwarder agent runs real gh and health reads running, not loaded (AISDLC-1285) ([#2706](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2706)) ([f891651](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f891651bed96fc6c8dbb90a254f4a954fa39cb15))
* **pipeline-cli:** keep the tail of suite output and print it on self-test failure (AISDLC-1312) ([#2778](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2778)) ([db9624d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/db9624d72fbc4d605bff26d503b539ac369f317a))
* **pipeline-cli:** load js-yaml statically and fail closed on gate config errors (AISDLC-1265) ([#2652](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2652)) ([ac204c8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ac204c87ce789cdb1b742e8349967f9d3af292c5))
* **pipeline-cli:** make fetch container /tmp executable for install scripts (AISDLC-1294) ([#2732](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2732)) ([708125e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/708125e914ccc7bc3395377c07f74e5d62822ed6))
* **pipeline-cli:** put prepared pnpm on PATH in sandbox fetch container (AISDLC-1300) ([#2761](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2761)) ([23736fa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/23736fadd8a2c7e42441e9f0c03ba3ddcce94691))
* **pipeline-cli:** re-add global URL-scoped credential helpers in trusted push (AISDLC-1262) ([#2637](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2637)) ([da91695](https://github.com/ai-sdlc-framework/ai-sdlc/commit/da91695a9589806c7a7ccde58336230c144a1a7e))
* **pipeline-cli:** recover webhook forwarder from launchctl bootstrap error 5 (AISDLC-1256) ([#2673](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2673)) ([4bc42bb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4bc42bb71c11d509d4ad3d3b73ad4106d3be45d4))
* **pipeline-cli:** restart verifies roster against the new tmux window (AISDLC-1258) ([#2665](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2665)) ([285060e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/285060ebb0d26d2a75aa1fa2fa8bde90a13097f6))
* **pipeline-cli:** retire failed verdict only for own code PR (AISDLC-1297) ([#2759](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2759)) ([4799de7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4799de7aadf959f1e5ad0f65f87a01980b23b93c))
* **pipeline-cli:** sandbox run container gets pnpm, a built tree and package scope (AISDLC-1296) ([#2738](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2738)) ([63db215](https://github.com/ai-sdlc-framework/ai-sdlc/commit/63db21595eec201c4621b73e67d274b05bfe2655))
* **pipeline-cli:** sandbox test result gates untrusted PR approval (AISDLC-1267) ([#2654](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2654)) ([2a8547c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2a8547ce13ca4f0f60144ab6b4835cd843dfc415))
* **pipeline-cli:** skip embedded and quoted urls in gate 3 extraction (AISDLC-1264) ([#2670](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2670)) ([c1a0d25](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c1a0d25ec1c4f5bd79cfc8b383b0702176fbbc53))
* **pipeline-cli:** start one task per sequence group (AISDLC-1330) ([#2835](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2835)) ([4deb3af](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4deb3afddf01ba05b36da7d18e1c7b5c2be3035b))
* **pipeline-cli:** step 10.5 commits the task-file status flip before rebase (AISDLC-1257) ([#2666](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2666)) ([7f35af0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7f35af0d5218fb0f0989eb6de7004f006981e849))
* **pipeline-cli:** untrusted PR gate comment says why each path was blocked (AISDLC-1288) ([#2718](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2718)) ([44a8c8a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/44a8c8a8ca5d9c2defc44bdd557835932e4f0f45))
* **pipeline-cli:** upstream OQ gate counts only open questions and lists file:line (AISDLC-1320) ([#2814](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2814)) ([90b881a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/90b881a30c71d84aad13aebb0edf7cb6edf53c3d))
* **pipeline-cli:** verdict record counts only for its own pull request (AISDLC-1270) ([#2661](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2661)) ([31594ba](https://github.com/ai-sdlc-framework/ai-sdlc/commit/31594ba8f75d8b2e53ccf3163f64151966f93a86))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.43.0

## [0.42.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.41.0...pipeline-cli-v0.42.0) (2026-11-09)


### Features

* **pipeline-cli:** cli-file task --close moves a superseded task to completed (AISDLC-1241) ([#2578](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2578)) ([37fc45b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/37fc45b2ccac233c3fda9b87f1b459f96d1eae9a))
* **pipeline-cli:** enqueue a landed filing's task from its brief on the tick (AISDLC-1242) ([#2590](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2590)) ([101baad](https://github.com/ai-sdlc-framework/ai-sdlc/commit/101baadc90f4ead6bbf6490ccd3d56bc42d68291))
* **pipeline-cli:** route held tasks that cannot clear to the planner once (AISDLC-1244) ([#2593](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2593)) ([1389dd2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1389dd2e85ab0580f51dfe041ecc91f83cc20ba3))
* **pipeline-cli:** run Stage-3 reviewers inside a proxy-only container (AISDLC-521) ([#2584](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2584)) ([b1b54fc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b1b54fc3e089a2630e4fc5ae4a24fa9cad7d7e0d))
* **pipeline-cli:** tick retires failed verdicts of landed tasks (AISDLC-1243) ([#2592](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2592)) ([49b9ef3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/49b9ef328f1386e49e4d07016530b8084e33fb13))


### Bug Fixes

* **orchestrator:** init scaffolds manifest entries; doctor --fix stays inside the repo (AISDLC-1240) ([#2572](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2572)) ([27057e2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/27057e2f1cf1ce2ad14f27a69726345fd63e7fd5))
* **pipeline-cli:** compute review spawn list from the Step 8 coverage rule (AISDLC-1251) ([#2606](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2606)) ([26db95e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/26db95e817ff9854d9c7318dfb2032176b9742a2))
* **pipeline-cli:** decision --file filings use per-event branches (AISDLC-1249) ([#2601](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2601)) ([324dbf2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/324dbf21900c59622eba2de4474347c279e7c48d))
* **pipeline-cli:** read task class from base-ref task file (AISDLC-654.1) ([#2574](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2574)) ([accd803](https://github.com/ai-sdlc-framework/ai-sdlc/commit/accd803ee831edc0d1974a9249694a8955bb6b37))
* **pipeline-cli:** refuse filing branches in classifyPr and write-manifest (AISDLC-1248) ([#2599](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2599)) ([051123e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/051123e34a42bc654cea5bccfe983f330e25cacb))
* **pipeline-cli:** scope the orphan-executor sweep to its own board (AISDLC-1252) ([#2608](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2608)) ([e32cb30](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e32cb30bb1c3bb897360ffca93ffd0555accffb0))
* **pipeline-cli:** spawn list always covers the coverage rule (AISDLC-1247) ([#2604](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2604)) ([d975a2c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d975a2c4f37dd8e824be4838446792a92eb2519d))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.42.0

## [0.41.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.40.0...pipeline-cli-v0.41.0) (2026-11-08)


### Features

* back up agent memory daily and rebuild it from transcripts (AISDLC-1131) ([#2275](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2275)) ([8bed9ac](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8bed9ac131a0e6f430ddd8fc394ac09c18f063a0))
* cli-decisions supersede closes a decision overruled by a later one (AISDLC-1162) ([#2304](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2304)) ([aa395b3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/aa395b3ff46c4987286a80106604cfdd1f077d80))
* cli-hierarchy scale ceiling and load-aware spawn cap (AISDLC-1083) ([#2277](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2277)) ([5a5b929](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5a5b929f422145c719a70571f02478755ed4d0d1))
* cli-hierarchy up requires the repo root and sets CLAUDE_PROJECT_DIR (AISDLC-664.6) ([#2259](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2259)) ([16e1989](https://github.com/ai-sdlc-framework/ai-sdlc/commit/16e1989c2604e58d3d04ca80f08ba52aeabf4496))
* data-room read-only root, write denial and protected partition (AISDLC-787) ([#2261](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2261)) ([251e591](https://github.com/ai-sdlc-framework/ai-sdlc/commit/251e5912ce677e52b542a8c2ba883d5224869add))
* dispatch board rebuild, daily backup and restore (AISDLC-1130) ([#2263](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2263)) ([4f47398](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4f4739807f16ac284270e033e659ef1f053c6d9e))
* evaluation corpus and ranking gate for cli-context (AISDLC-778) ([#2257](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2257)) ([f453dc8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f453dc8e889f59127bcaaa1bd398598428aaf5e2))
* every failed verdict ends in a repair, a timeboxed decision or a notification (AISDLC-1156) ([#2308](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2308)) ([722e613](https://github.com/ai-sdlc-framework/ai-sdlc/commit/722e61378886bfda920f719fb384606df5213800))
* executor cap is min of executors.max and pacer allowance (AISDLC-1076) ([#2258](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2258)) ([1825800](https://github.com/ai-sdlc-framework/ai-sdlc/commit/182580080f31127608dd0ea61172d29bffa8c028))
* **hooks:** deny release source kind for executor sessions (AISDLC-717) ([#2509](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2509)) ([88f502a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/88f502aac7c523ae1348a81797efaa78598aaa47))
* **hooks:** executor module publishes executor state to the board (AISDLC-1216) ([#2483](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2483)) ([c328a7e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c328a7e4c75bdde6ded1488cf32149d502ac5e8c))
* landing retires the failed verdict of its task (AISDLC-1158) ([#2305](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2305)) ([7c224d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7c224d2af6d4bc4cadf5b25a57c779b14e3d148c))
* launch profiles restrict tools per hierarchy role (AISDLC-1151) ([#2280](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2280)) ([381caf5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/381caf52e5fa1c5c30587dbbdedfad15cd1b27c7))
* narrow later verify rounds to affected packages (AISDLC-1188) ([#2376](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2376)) ([b703ca3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b703ca3022ab4d4e1c79d651dfb929194cbd8ec7))
* **pipeline-cli:** --file writes decision events through cli-file from the parent (AISDLC-1161) ([#2303](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2303)) ([70870d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/70870d2b460e4228831364826763e1307629f66e))
* **pipeline-cli:** bounded policy consistency check at config validation (AISDLC-1215) ([#2476](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2476)) ([5e94b5c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5e94b5c51e4ec210b82637aff299e1382ea7fa26))
* **pipeline-cli:** budget priority floor; delete RFC-0010 s14 quota modules (AISDLC-1209) ([#2465](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2465)) ([7795749](https://github.com/ai-sdlc-framework/ai-sdlc/commit/77957498a64fc20d7b40643208bd28d4edb5f91e))
* **pipeline-cli:** clean-replay carry-forward rule for verdicts (AISDLC-1170) ([#2339](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2339)) ([bc77fc2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bc77fc2ba49fac1d47e91275d5c8a3fc9bb09647))
* **pipeline-cli:** cut over to the verdict check, drop v6 gate (AISDLC-1172) ([#2399](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2399)) ([ed94201](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ed942013c1fe1bb81418681d6b44e20541c74427))
* **pipeline-cli:** executor retries a CI failure itself with the failing log (AISDLC-1231) ([#2545](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2545)) ([dcaf595](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dcaf59599c20248de5aa35b7f6e156b7b78923f1))
* **pipeline-cli:** gVisor sandbox driver, refuse unavailable drivers (AISDLC-515.1) ([#2496](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2496)) ([186bec3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/186bec3ba1a56393141e95e79500a0de9ca88d3e))
* **pipeline-cli:** harden attestation leaf binding, nonce required for independent (AISDLC-701) ([#2542](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2542)) ([27f129b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/27f129b1d545e956db1902dde7795b012cae583f))
* **pipeline-cli:** land and repair open PRs before claiming new tasks (AISDLC-1189) ([#2413](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2413)) ([065ef20](https://github.com/ai-sdlc-framework/ai-sdlc/commit/065ef208bb850668439e917bd0ba9111ad062510))
* **pipeline-cli:** next-step runs verification itself, delete test waiver (AISDLC-1086) ([#2256](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2256)) ([c70e9fb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c70e9fba7fec32bffd88ce46640d1144b5b54823))
* **pipeline-cli:** open-PR cap excludes re-entering task PRs, adds ceiling (AISDLC-1234) ([#2549](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2549)) ([43c5dc5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/43c5dc53ee5aeb636553675de67fe57b69c42be0))
* **pipeline-cli:** pane exit posts to dispatch and requeues the claim (AISDLC-1217) ([#2485](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2485)) ([33c49f5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/33c49f5c9fee18b9c9365bbef38dc2e17b818147))
* **pipeline-cli:** rank live claim order by effective priority and critical path (AISDLC-1208) ([#2456](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2456)) ([8b01cad](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b01cadcef7878100bdc2a60657df0a33f237691))
* **pipeline-cli:** real taskClass on assignment rows and label extractor (AISDLC-1210) ([#2464](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2464)) ([607c2d5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/607c2d5f58740ebab2703fdf3e348ed1a5dcfd88))
* **pipeline-cli:** reenter --note on a task with no PR (AISDLC-1203) ([#2520](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2520)) ([ba20d96](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ba20d9641c0a67e15baab5028eb3456b721940e5))
* **pipeline-cli:** register release signing public key in trusted-reviewers (AISDLC-1206) ([#2447](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2447)) ([0b0df55](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0b0df555c1b5fe1c3d0b376c9622d7a78579531e))
* **pipeline-cli:** rotate at configured thresholds and carry pending asks (AISDLC-1163) ([#2307](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2307)) ([9d6beea](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9d6beea678460b0a26dbeca73f4de4f31f6add82))
* **pipeline-cli:** route planner reports to the planner (AISDLC-1190) ([#2414](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2414)) ([da25d1d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/da25d1d2649d52db7e333885b847f6d0ee775aca))
* **pipeline-cli:** shadow verdict check job, reason codes and catch report (AISDLC-1169) ([#2337](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2337)) ([1d46449](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1d46449986446ecab1e15133d5eb742e5d368bd0))
* **pipeline-cli:** synthesizer fails closed on uncovered high-risk hunks (AISDLC-707) ([#2508](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2508)) ([a2ea628](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a2ea62831feef7dba04953dc26d908aa3885b3aa))
* **pipeline-cli:** tick sweeps closed, no-PR and stale worktrees (AISDLC-1108) ([#2272](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2272)) ([dee9b4f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dee9b4fc6724c7f1bb86b803afd3301c40897e24))
* **pipeline-cli:** usage ingest is single-instance and spaced out (AISDLC-1191) ([#2411](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2411)) ([2cd45a9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2cd45a9fe59343df9e58b46da5a11242634db55f))
* **pipeline-cli:** verdict record for untrusted PRs via clean-room artifact (AISDLC-1171) ([#2341](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2341)) ([d552650](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d552650b4d6fa5e243efc3bf87f07f8d915708c3))
* **pipeline-cli:** verdict record, atomic verdict ref push and OQ-8 fence (AISDLC-1168) ([#2333](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2333)) ([f7f4ac0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f7f4ac01e9379ed56a44a93ba7dbe103406ac81c))
* **pipeline-cli:** webhook up supervises the gh forwarder as a launchd agent (AISDLC-1207) ([#2450](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2450)) ([b62558b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b62558b78eafb9811bf30b3f70f86361e49fad32))
* planner rotation runs the handoff routine as a model turn before the clear (AISDLC-1159) ([#2302](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2302)) ([73ff66a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/73ff66af5fa7873f19dfe13f4e3a54dded0364f4))
* pre-push recomputes the patch gate from verify coverage on a tree match (AISDLC-1187) ([#2379](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2379)) ([9a752cf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9a752cf43ea3972ba0be854637ad0872da4ba58c))
* **reference:** capability-liveness doctor check, required capabilities and Decisions (AISDLC-644) ([#2541](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2541)) ([a612e66](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a612e66ad2cb58204b4229b00edf2d6b825ba7cc))
* verify runs share two board slots and cap vitest workers (AISDLC-1087) ([#2271](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2271)) ([4fc61d5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4fc61d5b2bba29ba5b2859fdba1b1ffb16ee9ea3))
* verify runs touched packages with coverage and records the tree (AISDLC-1185) ([#2374](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2374)) ([350630a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/350630a778c8f24694d9c801ace88f89f79d68cb))
* webhook health class on the operator tick (AISDLC-1157) ([#2301](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2301)) ([ec4bafb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ec4bafb907809ca777bcbc832b94b72213f7ce42))


### Bug Fixes

* budget override and window tracking survive reset-time jitter (AISDLC-1166) ([#2319](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2319)) ([931355c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/931355cec2e69be4d9a72194b5d2430d59883616))
* budget pacer draws its line from reset minus window length (AISDLC-1184) ([#2367](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2367)) ([df30921](https://github.com/ai-sdlc-framework/ai-sdlc/commit/df30921b831cbb272c3c34cc9e581d52be209376))
* consume rotate wakes in executor module, skip unclaimable spawns (AISDLC-1121) ([#2266](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2266)) ([c6a9d8e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c6a9d8e53f65dfecafebe9e168636c7eababe9de))
* docs-only lane excludes trust-chain paths (AISDLC-971) ([#2251](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2251)) ([1794619](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1794619c5cd70560734a144e59ae2dbd5d2118a4))
* fall back to plain fast-forward push on stale resume lease (AISDLC-1154) ([#2286](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2286)) ([7163dc4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7163dc44b42d071fb43c1f131d1d961100d5ab9e))
* hook signer binds the workflow digest and ship classifies push failures by cause (AISDLC-1164) ([#2314](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2314)) ([b5567d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b5567d2ac6f5aea48f200c8d9edc1d5630f66ec1))
* **hooks:** trusted pipeline push and protect .git hooks/config for untrusted runs (AISDLC-731) ([#2521](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2521)) ([2fa3bfb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2fa3bfb2fa264f8d53033664f8458e9c190cfc75))
* make cli-hierarchy down safe inside the hierarchy (AISDLC-1106) ([#2252](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2252)) ([259b5b1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/259b5b1b8ae85489908f2ddc97d88e236a7dc624))
* narrow backlog-drift gate to errors, add creates: deliverables (AISDLC-1148) ([#2249](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2249)) ([abfb485](https://github.com/ai-sdlc-framework/ai-sdlc/commit/abfb48524588982753abdee2879a9a744a2571ea))
* one webhook-health decision per outage and write-time duplicate id refusal (AISDLC-1167) ([#2321](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2321)) ([7bfc3eb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7bfc3eb51eee5a3312386da0f77215e35e94d0c5))
* open task PRs ready when CodeQL does not run on pull requests (AISDLC-1149) ([#2273](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2273)) ([9dadf31](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9dadf314286653df5c9e43a10d0d7847906c8353))
* over-context restart requests a graceful rotate before any kill (AISDLC-1150) ([#2274](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2274)) ([5760ca4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5760ca423d5ab850d86f68e953f0da2af9ee3442))
* **pipeline-cli:** ci round yields to planner ruling, no-content round routes (AISDLC-1238) ([#2567](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2567)) ([ff85959](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ff8595936135e099f693168af27b209f2b328db7))
* **pipeline-cli:** cli-file removes its own local filing branch after push (AISDLC-1221) ([#2479](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2479)) ([582ca2e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/582ca2e803c690c24ae50c529abe76fc2e5716b6))
* **pipeline-cli:** delete heartbeat-age reap, reap idle-with-claim on executor state (AISDLC-1218) ([#2499](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2499)) ([470d40c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/470d40c2281ff1991e897148e429661e2f432df7))
* **pipeline-cli:** developer round owns its budget, no restart from zero (AISDLC-1219) ([#2489](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2489)) ([a6bbc55](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a6bbc55d46056fdd741905996c5dedd167c9056e))
* **pipeline-cli:** do not count failing checks on a live-claim task (AISDLC-1202) ([#2498](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2498)) ([af8ec32](https://github.com/ai-sdlc-framework/ai-sdlc/commit/af8ec326e6a456f0b1bb54ff80b6ef059b6c6acc))
* **pipeline-cli:** escalation file is written once per task, message and head (AISDLC-1200) ([#2491](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2491)) ([97d784f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/97d784fdaa71118816dee05c8ba8fb126fd7ea3d))
* **pipeline-cli:** every approved push carries a verdict ref (AISDLC-1193) ([#2394](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2394)) ([2f181e1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f181e153c1b742ee47d7e624165cc571d7bbcc0))
* **pipeline-cli:** grace done-phase idle reap, idempotent complete (AISDLC-1230) ([#2529](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2529)) ([2d8959f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2d8959f2d01e9c79bac61dfa218ee2032716ddf5))
* **pipeline-cli:** idle-with-claim reap spares live background agents (AISDLC-1225) ([#2510](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2510)) ([d6d2a3b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d6d2a3b960e6be9967146f43b6909c7cd08934b1))
* **pipeline-cli:** key permissiveAllowed on task file origin (AISDLC-636.1) ([#2540](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2540)) ([8b47997](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b47997e81301abc1434ba6b990543eabd6f54b0))
* **pipeline-cli:** landing retires a blocked task to done (AISDLC-1204) ([#2550](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2550)) ([cb0d19b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cb0d19b9c7b82ef7e7948f6dae4f14781482f643))
* **pipeline-cli:** mark-ready skips a draft with no verdict ref for its head (AISDLC-1237) ([#2563](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2563)) ([588004e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/588004eb4d73224a36f6b13311d6cd11e9a80c9a))
* **pipeline-cli:** reap and wake read pipeline progress (AISDLC-1226) ([#2512](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2512)) ([ea9c4a0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea9c4a008bd06b51dcd82b8e2cd139d1237baf68))
* **pipeline-cli:** reenter tolerates a plain queue manifest (AISDLC-1228) ([#2528](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2528)) ([61d178d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/61d178db6746454f31b970d690d04c684d362021))
* **pipeline-cli:** reject approvals that miss required reviewers (AISDLC-1197) ([#2444](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2444)) ([431a36a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/431a36ac7369dc95e6f5b15991e9aba15bb88460))
* **pipeline-cli:** rerun a stale verdict-check once per head (AISDLC-1232) ([#2544](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2544)) ([9b55d3e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9b55d3eeb73bba631de412d07c8f2457406ce98c))
* **pipeline-cli:** resumed developer round commits only; Step 11 stays sole pusher (AISDLC-1227) ([#2543](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2543)) ([20f7f87](https://github.com/ai-sdlc-framework/ai-sdlc/commit/20f7f87346a82775c615d6b3a7cdd3c6ea684cdc))
* **pipeline-cli:** resumed review keeps two-reviewer set, scopes baseline to PR (AISDLC-1220) ([#2472](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2472)) ([beec0f7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/beec0f7bfccf936ba95aff27ce224dc0cfb7d1e2))
* **pipeline-cli:** retire a failed verdict only on the task code PR (AISDLC-1177) ([#2336](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2336)) ([0e4719a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0e4719ab85e28e96e1c59be12a5d6bf56a0fd384))
* **pipeline-cli:** scan OQ headings only and print upstream-OQ reason (AISDLC-1175) ([#2331](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2331)) ([bce18ba](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bce18ba27a0a15f985db00f0b58bb22300dfbb5e))
* **pipeline-cli:** shadow review-verdict status never blocks a merge (AISDLC-1192) ([#2390](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2390)) ([7afdfc4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7afdfc4ae34d654570b855ee65fd930a39f2009e))
* **pipeline-cli:** stale-worker reaper spares executor with live next-step (AISDLC-1198) ([#2429](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2429)) ([7555606](https://github.com/ai-sdlc-framework/ai-sdlc/commit/75556067ccb1558ea93ea598a1d10ae8a75a7d89))
* **pipeline-cli:** treat cli-file --update PR as docs lane, add unland (AISDLC-1235) ([#2559](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2559)) ([3ec8dbb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3ec8dbb5641a08c2519dc3ef6270065461cc07cc))
* **pipeline-cli:** use coverage-rule reviewer set in staged fallback (AISDLC-1229) ([#2524](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2524)) ([eb6eaae](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eb6eaaedec8c767b46a6689d3a2faea6ab483b83))
* queued cli-file brief replays the real argv; drift checks the filed source (AISDLC-1160) ([#2306](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2306)) ([c146e81](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c146e81f99ed89e2aac2f90fc7eef5654a038ddf))
* re-entered review round always ends with a verdict ref (AISDLC-1196) ([#2427](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2427)) ([da9bd76](https://github.com/ai-sdlc-framework/ai-sdlc/commit/da9bd769c208776afffd5ae755b6ea014e3d02b1))
* small corrections to prompt digest, diff base, worktree cap, stale comments (AISDLC-1214) ([#2475](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2475)) ([bcc7090](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bcc70901b36564439f876d862231ac040a56f11a))
* stop leaking workflow state env and name failing tests in verify (AISDLC-1155) ([#2292](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2292)) ([fedc569](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fedc5699007f4e48f0abc16192ef3c078ef56591))
* strip hierarchy session env in verify gate and vitest setup (AISDLC-1153) ([#2282](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2282)) ([b48d5a2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b48d5a2e46de32dc74907189bdb84a8067d54c05))
* supersede writes its event through recordEvents (AISDLC-1165) ([#2311](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2311)) ([8c7a4af](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8c7a4af1aac7401afac7e25ea0b50b07a408055e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.41.0

## [0.40.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.39.0...pipeline-cli-v0.40.0) (2026-11-01)


### Features

* drop attestation schemas v3/v4/v5, v6 only (AISDLC-1147) ([#2245](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2245)) ([c411aba](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c411abae92fc4d4bd18b4db2c208faa0649ba701))
* **pipeline-cli:** credit newest v6 leaf per reviewer, older leaves superseded (AISDLC-1144) ([#2234](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2234)) ([f4bad30](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f4bad30fb5b4af8695b4e970fd5ca0d035181de8))
* **pipeline-cli:** decision-point moment in the DoR gate (AISDLC-785) ([#2150](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2150)) ([ec64a4a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ec64a4ad1e2f64e0ee7e935a64aad8644d27763d))
* **pipeline-cli:** transcript recall digest embedded in handoff (AISDLC-1132) ([#2204](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2204)) ([86f27d6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/86f27d6494a044a1eb861d6e2dc80027f6935bd1))
* reconciler reclaims draft task PRs with a signed failed verdict (AISDLC-1139) ([#2239](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2239)) ([603ccb7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/603ccb72f3a091164d4fcf6da39cf811cca43188))
* release PR bumps plugin runtime pins; delete pin-sync job (AISDLC-1142) ([#2244](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2244)) ([75401e5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/75401e5fec606c631356b353c607a82608ae70d0))
* security findings become backlog tasks with a dismissal rule (AISDLC-940) ([#2060](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2060)) ([d92e5f1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d92e5f1fc4e45b2c9ae2084374524dac73392a79))
* warn on signing deprecated attestation schemas v3/v4/v5 (AISDLC-585) ([#2171](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2171)) ([4d07dae](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4d07dae9365176b663b68cfa37dc4dafeb64b722))
* weekly token budget pacer holds claims ahead of the reset line (AISDLC-1072) ([#2064](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2064)) ([ea65e34](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea65e34bcf533efe69511d0ae7c9823f8f982f75))


### Bug Fixes

* harden reviewer replay against minor review findings (AISDLC-655.3) ([#2111](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2111)) ([0f1d7c8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0f1d7c81f8fe04ddee22f7978c399e5cb9e0495a))
* **pipeline-cli:** enqueue fix-on-PR for completed task files (AISDLC-1141) ([#2223](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2223)) ([0e50595](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0e5059524940cd670c817ff728b31fde87dca075))
* **pipeline-cli:** lease-push step 11 when origin already has the branch (AISDLC-1138) ([#2220](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2220)) ([5b75a45](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5b75a4565f1f96340070ea741a580f7ad6f902c9))
* **pipeline-cli:** refuse duplicate decision-opened sync, drop DEC-0167 fixture (AISDLC-1135) ([#2214](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2214)) ([af11205](https://github.com/ai-sdlc-framework/ai-sdlc/commit/af112057829bf494c5af4db6f30e18ed59256d31))
* read stale-base Backlog Drift red as behind-or-dirty (AISDLC-1140) ([#2221](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2221)) ([4b7dfef](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4b7dfefd6e71c4b34430ddd42a111c768b1fc4aa))
* scrub executor session env from pre-push test child (AISDLC-1137) ([#2219](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2219)) ([bbcb8e7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bbcb8e703c75d735bfe18c3d4812f0ce1cda9067))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.40.0

## [0.39.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.38.0...pipeline-cli-v0.39.0) (2026-10-31)


### Features

* auto-memory trunk ingest adapter (AISDLC-783) ([#2182](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2182)) ([966709d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/966709d613bc8526e9f7a6b2540db659b068b9f8))
* hierarchy loop canary drives claim, develop, verdict, clear and re-claim (AISDLC-1102) ([#2174](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2174)) ([5410dbf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5410dbf5dc8bb2a0f9d65f95230d53e9c19f295b))
* make the RFC-0056 workflow engine the default next-step path (AISDLC-1077) ([#2127](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2127)) ([685304d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/685304d6304adb71421a1cfcbc96a8ff6c6be9fe))
* pairwise replay comparison, corpus merge, per-review timeout (AISDLC-655.4) ([#2114](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2114)) ([b726dd0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b726dd057d8739a24d099fc8b29fdcc596dedd0c))
* **pipeline-cli:** cache-versus-JIT report in the usage ledger (AISDLC-784) ([#2151](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2151)) ([d2da863](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d2da8637326171d7cc596df798dce6d1e280371e))
* **pipeline-cli:** per-task, per-role, per-day cost views and per-tick ingest (AISDLC-1122) ([#2179](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2179)) ([32e15cf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/32e15cfb4d6e58e8bf8ca897984eacdd3ee54b32))
* restart any roster session or --all, drop down confirm, opt-in resource gate (AISDLC-1104) ([#2169](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2169)) ([5e44868](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5e4486855254dcbf340197a3e3bb802a0d669d41))
* restart lock, auto-restart rules and restart-request file (AISDLC-1110) ([#2178](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2178)) ([f6314e2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f6314e23ff861855c4a616a325bb1e87a2b70e41))
* ship home-page demo scenario, retire dead scenarios (AISDLC-1120) ([#2170](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2170)) ([9ae4bef](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9ae4bef9590a4ab67c2a2c848a377efeb9ce3166))
* **spec:** session load-once ledger with reset, compaction and locking (AISDLC-780) ([#2148](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2148)) ([5e2ab96](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5e2ab96f097aa2f3bbd65dfa10e015d95ca0df97))
* **spec:** sqlite RetrievalIndex with cli-context index and query (AISDLC-775) ([#1989](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1989)) ([e0a12b6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e0a12b65913c0f036b4de5cce60cb08ffd22563f))


### Bug Fixes

* decisions CLI tests must not notify live sessions (AISDLC-1113) ([#2141](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2141)) ([09fb981](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09fb98129cc736aa9d49b2188e53a7f2201b9504))
* executor busy predicate reads the board, not turn state (AISDLC-1124) ([#2184](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2184)) ([a64b974](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a64b974517e45a039270c4a87dab879ae89a0907))
* **hooks:** strip GIT_DIR from the pre-push chain and vitest workers (AISDLC-1126) ([#2191](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2191)) ([8b80942](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b80942001f3060aa3a10e1f77a78827874c8198))
* **orchestrator:** exclude decision log from patch-id (AISDLC-737) ([#2024](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2024)) ([52ba889](https://github.com/ai-sdlc-framework/ai-sdlc/commit/52ba889677518e6a91ce19cfad8d1fb4fe4c8ed4))
* **pipeline-cli:** rebuild the workspace after a rebase and before sign or push (AISDLC-1111) ([#2139](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2139)) ([c588976](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c588976d67e30c6009c545428e2a67b91b09fa76))
* **pipeline-cli:** reclaim orphaned executor tmux sessions and surface spawn errors (AISDLC-1117) ([#2156](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2156)) ([0ffc0f7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0ffc0f7a71b71b88ef516cc1d9349ccdb403949b))
* **pipeline-cli:** route a twice-failed reconcile action to the planner (AISDLC-1125) ([#2189](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2189)) ([694a537](https://github.com/ai-sdlc-framework/ai-sdlc/commit/694a5371272914200fc73ce38d0734383ce6184b))
* reap ephemeral executors on holder state, not heartbeat grace (AISDLC-1103) ([#2177](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2177)) ([0ab2481](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0ab2481a435933a099c0d56128769b411cc9a077))
* treat review logs and transcript leaves as docs-equivalent (AISDLC-1116) ([#2173](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2173)) ([eccd244](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eccd24476454117a88c959ac711c525ce9fbe800))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.39.0

## [0.38.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.37.0...pipeline-cli-v0.38.0) (2026-10-29)


### Features

* add cli-attestation finalize one-shot wrapper (AISDLC-615) ([#2106](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2106)) ([cd06783](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cd0678399163f7bd2bb0ec895f35f08c30b1e09f))
* add cli-hierarchy brief-status and use it in planner (AISDLC-668.4) ([#2122](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2122)) ([0f80300](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0f80300db1a15360d9ea6ad187c44f7ea784eff3))
* add model and permission mode to HierarchySessionStarted (AISDLC-664.4) ([#2116](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2116)) ([a6b3f90](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a6b3f90973ae73a00a65f67bbbecd701254ac380))
* attribute main-session usage to hierarchy roster roles (AISDLC-664.3) ([#2113](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2113)) ([02f7bb4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/02f7bb4ed83dc3911d2aceedd6090a951e55fdaf))
* cli-dispatch peek reports oldest queued task and its age (AISDLC-1085) ([#2124](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2124)) ([2d827ef](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2d827ef154fb2c0d3e1d5488c4f671a85c2dbbc9))
* cli-judgment shadow view of agreement with the incumbent (AISDLC-631.2) ([#2107](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2107)) ([604f5e1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/604f5e1f0c3688bb17e6216f552a98ecc3f8d9cc))
* detect drain stalls in the dispatch tick and report the stage (AISDLC-1101) ([#2068](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2068)) ([3969ae0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3969ae071d1fce7bb2fcdae47fe04dcfa779c436))
* dispatch clears an executor from the verdict file (AISDLC-1107) ([#2085](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2085)) ([583c164](https://github.com/ai-sdlc-framework/ai-sdlc/commit/583c16426e2952c06e78c4e27bf8db986cb31606))
* dispatch tick markers, turns-per-tick scorecard and budget Decision (AISDLC-667.1) ([#2095](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2095)) ([c6a3802](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c6a380240266637d97c94389544e448a42bbd70d))
* enqueue --from-brief reports unresolved after ids, add round-trip test (AISDLC-668.1) ([#2125](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2125)) ([23aa4f1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/23aa4f184d3ab017f1081c844157d325904632a7))
* hold fetched price drifting from seed, manual or median (AISDLC-659.1) ([#2112](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2112)) ([afe1b93](https://github.com/ai-sdlc-framework/ai-sdlc/commit/afe1b93f9515b7849ca57e904310bfd565bfba48))
* human surface for cli-context confirm, correct, supersede, coverage (AISDLC-786) ([#2130](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2130)) ([f129f9f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f129f9f777bd28f1c32c2fcf86c8ddf043835982))
* open PR aging sweep re-runs stale actions and alarms in status (AISDLC-1092) ([#2098](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2098)) ([4208b63](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4208b637a9e0e15f9f7ef1af03b7868d7e4e1a39))
* **orchestrator:** dispatch tick downs, sweeps and spawns ephemeral executors (AISDLC-1074) ([#2022](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2022)) ([d23763d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d23763d2346a0e8f6a1873e40d4b82033b48f146))
* **orchestrator:** lease-push accepts planner filing branches (AISDLC-830) ([#2026](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2026)) ([d73cf91](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d73cf9175bde828df587f4ef64246c63a7570967))
* **orchestrator:** route apply turns an approved proposal into a routing-table PR (AISDLC-656.2) ([#2070](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2070)) ([42de400](https://github.com/ai-sdlc-framework/ai-sdlc/commit/42de4005cf99602872920b8d63758ba5d2b714b5))
* **orchestrator:** send wrapper accepts a reply to a received message's from address (AISDLC-1080) ([#2034](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2034)) ([8388b8f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8388b8fb812dc992b17c65deadc7079f44880776))
* **orchestrator:** up defaults to zero executors, status lists dynamic ones (AISDLC-1075) ([#2027](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2027)) ([5a83872](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5a838726f68bd43b3c3ecd805e098e3c9d37ceea))
* planner lists only design-routed decisions (AISDLC-668.2) ([#2118](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2118)) ([b4e7861](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b4e7861a2441ce42122917115fb29e8d3a263aeb))
* promotion verifier, knowledge log and cli-context audit (AISDLC-776) ([#2072](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2072)) ([a4d274f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a4d274f3b0cdadf2da23d2742563cdf08b55664a))
* reconciler owns every open PR, no skip lane (AISDLC-1091) ([#2053](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2053)) ([2202e7d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2202e7df92632ad5c4890fe573fbcbdcc9aae09c))
* scheduler ticks for a silent dispatch host and events are pruned (AISDLC-1096) ([#2056](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2056)) ([1ece53c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1ece53c1976eb4c64e06521372baf59b0458d00d))
* staged review shadow comparison, compare --bar, replay --set (AISDLC-677) ([#2071](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2071)) ([b3e6ec0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b3e6ec0bd0c2576c3688ee1fa42d9e4da30f9b28))
* track PRs closed unmerged as a waste KPI (AISDLC-831) ([#1910](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1910)) ([baf3e02](https://github.com/ai-sdlc-framework/ai-sdlc/commit/baf3e0273d273f4ea4c9618d0d17081e71c3a23b))
* wake idle executors on every tick with eligible work (AISDLC-1089) ([#2051](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2051)) ([a179312](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a17931261b667c39c45afedec26aac13ea734d2b))
* wire cli-dispatch record-agent into the executor path (AISDLC-564.1) ([#2090](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2090)) ([ffc0c8e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ffc0c8e4ec9bbfcfe3ed3a0ab20dab8275db6af9))


### Bug Fixes

* agree on strict up-to-date rule and re-arm disarmed PRs (AISDLC-1097) ([#2131](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2131)) ([1d20b4d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1d20b4d6de0a7351bc538e74dbdb37dbe094589a))
* announce tier promotion only for a decision still open (AISDLC-1109) ([#2121](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2121)) ([1da0f10](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1da0f103508d5cd49c28d9e9d4d7bda43a2f7aff))
* clear executors after verdict, submit pane messages (AISDLC-1099) ([#2052](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2052)) ([a83eb22](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a83eb22d54bad9a9c43217507d235b0b8a9b4dda))
* doctor ignores committed state, CSV formula escaping (AISDLC-651.1) ([#2092](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2092)) ([91780aa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/91780aaec5cfd07d9bebe00c370c0713cfb6d68a))
* harden consumer-CI agent-def resolution (AISDLC-584) ([#2094](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2094)) ([de44bf3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/de44bf36f86067e2dd619bd02c4eb4605d67fd53))
* harden dispatch brief generation against minor findings (AISDLC-668.5) ([#2097](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2097)) ([63b92d6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/63b92d693359b303a81ea44698a74deda2eaedc8))
* harden follow-up gate against fence, heading and marker bypasses (AISDLC-661) ([#2096](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2096)) ([85d511f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/85d511ff101d734fc2dd9e040d4050671bfd90e9))
* harden hierarchy preflight and roster name handling (AISDLC-664.5) ([#2120](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2120)) ([3aa12bf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3aa12bf9da902d621c4575cf53a4dc73a7660ffb))
* **orchestrator:** register hierarchy tick as clock.every(ms, fn) and log swallowed failures (AISDLC-1082) ([#2019](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2019)) ([8cf9459](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8cf9459c0cf664bc3496f45adbd21f77afed727c))
* pre-sign rebase stages its own attestation deletion (AISDLC-1098) ([#2083](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2083)) ([e4c2e9e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e4c2e9e7144c31a50cfb79a59c699ed2b8dae71c))
* read context.tokens from session.measure so auto-clear fires (AISDLC-1100) ([#2055](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2055)) ([fea782c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fea782c80621f1f56c6c8a1d702fa60db12ace8b))
* reconciler reenters coverage, test and waiver reds with a developer round (AISDLC-1093) ([#2128](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2128)) ([98a152e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/98a152e6919b2ee0f766dd9c97aa97d703cfeb4f))
* reenter loop guard releases on a developer-round note or answered decision (AISDLC-1105) ([#2073](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2073)) ([ff8efeb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ff8efeb48e1f0d2593402b7a71a05d537ae7061e))
* run conflict resolver in reenter resume, keep task tie (AISDLC-1094) ([#2054](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2054)) ([5d40764](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5d40764b1ec200bd68d5ae0e6e4de9edf839f4a5))
* status reads the session's own Node, not an MCP child's (AISDLC-906) ([#1663](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1663)) ([283bcd8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/283bcd8181d6b594513f31dbf2118a3030aac805))
* treat cancelled duplicate runs with passing sibling as passing (AISDLC-724) ([#2119](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2119)) ([1eb76cb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1eb76cbb3fccf64f3bd374a81c74970dcfcb5ce8))
* verifier requires approved verdict on credited review leaves (AISDLC-977) ([#2059](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2059)) ([c0f7327](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c0f73274f7dd1f95b5688712abab645f0890974f))
* vitest 30 s timeouts, no-bail root test, hermetic tick tests (AISDLC-1088) ([#2101](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2101)) ([ff59a02](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ff59a02b54cf6a563fab795eac9c27b9518cf5ae))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.38.0

## [0.37.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.36.0...pipeline-cli-v0.37.0) (2026-10-27)


### Features

* knowledge ingest adapters for decisions, RFCs, reviews, events, tasks (AISDLC-774) ([#2007](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2007)) ([699af7c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/699af7c8742936aa78f84c1bfccb19fe205aa3a6))
* **orchestrator:** cli-hierarchy demo regenerates the terminal demo clip (AISDLC-1079) ([#2016](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2016)) ([be6822c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/be6822c195232e7b49e645ba4cb6b825fece9523))
* **orchestrator:** cli-hierarchy spawn creates a per-task executor session (AISDLC-1073) ([#2017](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2017)) ([caf223f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/caf223f578112307191571d353dc92b6e91abcdd))
* **orchestrator:** fixed-prefix tiering, path-bound rules and control linter (AISDLC-782) ([#1988](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1988)) ([45aba26](https://github.com/ai-sdlc-framework/ai-sdlc/commit/45aba2643c32e4e9adec40cd3174c0ec78eba00a))
* **orchestrator:** status CONTEXT column flags sessions over their clear threshold (AISDLC-1066) ([#2005](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2005)) ([7343754](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7343754b45d056d673b069de30c8d6fb0a99728e))
* **orchestrator:** step 6 runs verify commands and gates on exit status (AISDLC-1078) ([#2013](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2013)) ([a2210e4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a2210e43cd3654ba14031c367302bb4ebdfb2979))
* show hooks-module health in status and fail up when dispatch has none (AISDLC-1061) ([#1980](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1980)) ([5965c97](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5965c972fa780201fb419ba8c1a4bf0efd12f62e))


### Bug Fixes

* **orchestrator:** refuse fork and protected fixesPr heads, add takeover pipeline test (AISDLC-1070) ([#2012](https://github.com/ai-sdlc-framework/ai-sdlc/issues/2012)) ([494112c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/494112ce8b49aaea94dd7a7e4de6a5bea7062c85))
* refuse executor-start --wait without a module and guard idle repeats (AISDLC-1065) ([#1991](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1991)) ([89d5c53](https://github.com/ai-sdlc-framework/ai-sdlc/commit/89d5c53933e3f9556cc9df6329989f201efec50b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.37.0

## [0.36.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.35.0...pipeline-cli-v0.36.0) (2026-10-23)


### Features

* a --until rule gates the claim and an unchecked executor start is refused (AISDLC-1025) ([#1883](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1883)) ([b0d06fd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b0d06fdb979489814335219471117236c4a44972))
* A dispatch wake reads one PR snapshot and re-evaluates only PRs whose head or checks moved since the last wake (AISDLC-959) ([#1761](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1761)) ([19956af](https://github.com/ai-sdlc-framework/ai-sdlc/commit/19956af6a39efb576a3cb5e0c5f0bafd2eec0cb2))
* a manifest with fixesPr runs on and pushes to that PR's head branch (AISDLC-1054) ([#1954](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1954)) ([2f5c040](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f5c0400a436edaad64351d54ea0693c3f73801e))
* Add the CLI-level test for the cli-workflow graph subcommand so PR [#1907](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1907) passes the patch coverage gate (AISDLC-1052) ([#1950](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1950)) ([bd0343b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bd0343b3353dc7217702997eb2fac3a84a898aa0))
* add Workflow schema, manifest entry, init scaffold and doctor check (AISDLC-992) ([#1955](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1955)) ([d35dc12](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d35dc12d787759b9ba0e430ab326cfef40c5ddb2))
* allowForcePush mode lease for any non-protected branch (AISDLC-1005) ([#1828](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1828)) ([3820bda](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3820bda7b65c19203fc41fee5e7a68331527e717))
* attestation and leaf growth is a measured row in the tooling-limitations register (AISDLC-968) ([#1884](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1884)) ([3824ed0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3824ed0d7a72c10e75486deaabbf34a429e52614))
* **ci:** post-merge pipeline canary on macOS holds the drain and files a hotfix (AISDLC-1023) ([#1895](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1895)) ([c0ee0f2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c0ee0f2ae7b56c004d459fb4654cb0744a201400))
* clear writes a start token that executor-start consumes (AISDLC-1028) ([#1893](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1893)) ([dc1ec86](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dc1ec865d539618e21e290dd6ade704856da431c))
* cli-dispatch reprioritize and peek --order show and change claim order (AISDLC-904) ([#1709](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1709)) ([853967e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/853967e167dc090d55637986ed85017638f3df16))
* cli-file task --update edits an existing task on main (AISDLC-921) ([#1742](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1742)) ([98ef1ed](https://github.com/ai-sdlc-framework/ai-sdlc/commit/98ef1ed33dd4f567617c3627c45a7af2f675d4ce))
* **cost:** per-PR, per-rung model spend report ledger and readers (AISDLC-885) ([#1770](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1770)) ([ca9fb47](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ca9fb47d585dfd39d080d58d9387c70bf9e3deeb))
* delete the command-text matcher from the blocked-actions hook (AISDLC-1014) ([#1845](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1845)) ([6ff154d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6ff154d77ceb9101da027cd9d36cf69364dc7e67))
* delete the hierarchy keystroke layer, clear becomes a rotate request (AISDLC-1037) ([#1964](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1964)) ([3f1c1cf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3f1c1cfd907372ed8b430b2abd3a707d396985b6))
* delivered vs landed definition of done, claim pause on undelivered PR (AISDLC-816) ([#1707](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1707)) ([2bd9cb6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2bd9cb637e3762272febd3e7031dba42327b7d95))
* dispatch tick owns parent-checkout upkeep (AISDLC-981) ([#1816](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1816)) ([6a3283b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6a3283bb42365b3784a88d5e8ed1638a1551c6b1))
* docs lane accepts docs/* head branches (AISDLC-1006) ([#1838](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1838)) ([d04a71d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d04a71de80c33ee6b623ae0db60c43aa80345b6a))
* drop earlier attestation chore commits before re-signing (AISDLC-999) ([#1817](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1817)) ([bcf6fb3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bcf6fb3ec09eedce8bc7833d1af4ad83c5d44f79))
* enforce fresh reviewer context and one worktree per task (AISDLC-995) ([#1914](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1914)) ([de0ddf1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/de0ddf10063317d3cf4f89dd1f879d536d055bf6))
* executor clear handshake polls for the identity line (AISDLC-1000) ([#1823](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1823)) ([2b19092](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2b19092ddfc2d499dd51cf6679a2c9960b026b89))
* finalize runs waived-tests governance check locally (AISDLC-1056) ([#1962](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1962)) ([21f4533](https://github.com/ai-sdlc-framework/ai-sdlc/commit/21f45330e2ffb1244d6f14cd560b3d8afa58b618))
* hierarchy hooks module executor role, executor-start loses --wait and token (AISDLC-1034) ([#1947](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1947)) ([074da29](https://github.com/ai-sdlc-framework/ai-sdlc/commit/074da29810dc0955f294fde040d345683c8318c4))
* hierarchy mod planner role and roster send wrapper (AISDLC-1036) ([#1959](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1959)) ([5a6c1b4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5a6c1b4edcd82012895a0fd14853fb58d6e5e0b9))
* model-less dispatch host, delete idle-backoff and dispatch clear (AISDLC-1035) ([#1957](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1957)) ([0946dca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0946dcac09086bc253073aa74dca6858797b0d83))
* model-routing.yaml is the single source for role to model; fill the cells; pins gate asserts frontmatter equals the table (AISDLC-982) ([#1804](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1804)) ([5c28f1c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5c28f1c4001d1c9b55ad427b2968529e6e20dd01))
* **orchestrator:** auto-clear at threshold, log every exit (AISDLC-1007) ([#1843](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1843)) ([50777a2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/50777a2b7113cd7965d5744530b65be4c311f8ff))
* **orchestrator:** cli-dispatch block parks a queued task (AISDLC-1043) ([#1935](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1935)) ([0023d7d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0023d7d0fb1be33d19e0e9bd30d0507e4396d7e1))
* **orchestrator:** close CLI-opened PRs superseded by identical landed content (AISDLC-1011) ([#1849](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1849)) ([0b7eab2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0b7eab2929cf192cfd9fa788875247933fee10a0))
* **orchestrator:** correct a filed-but-unmerged task via cli-file rebase --source (AISDLC-1045) ([#1933](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1933)) ([d125843](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d12584365b14f45bdd311c3cdac4f5d5d89f88bf))
* **orchestrator:** handoff note ledger of outward actions and exact-text gate (AISDLC-1049) ([#1943](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1943)) ([b4590e6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b4590e6e06b7548fb61f5257ec0cbb221b24fe03))
* **orchestrator:** hold is a board state set by cli-hierarchy, never stops reporting (AISDLC-899) ([#1660](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1660)) ([b8284f7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b8284f7651b8b3efecbfb03422135940a0ee591f))
* **orchestrator:** land-prep runner with guarded ready flip (AISDLC-881) ([#1600](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1600)) ([ed12110](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ed12110447c5dd642d56c61ee9fed1564dcd3d74))
* **orchestrator:** log every gh call with session and quota, report in status (AISDLC-963) ([#1775](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1775)) ([4ade6d9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4ade6d98a9680258b980eeaa86b6bd891e6f9326))
* pace cli-file --pr against the installation rate-limit bucket (AISDLC-986) ([#1803](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1803)) ([5442d65](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5442d65dafe8e3eef37056d79be9049bb213e1af))
* pipeline hotfix lane pins the executor to the last canary-green build (AISDLC-1024) ([#1902](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1902)) ([6ddfacf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6ddfacf3d84ddae9a3660e35d9f2a75d3baaf74d))
* reenter --developer-round forces a developer round (AISDLC-1053) ([#1953](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1953)) ([2e404cc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2e404ccc1db506197e452097714afa2626e4de89))
* refuse a stale pipeline-cli build at hierarchy launch (AISDLC-988) ([#1781](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1781)) ([cedd846](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cedd8466eac01e79a2ec4cbb94e6ab92dea7948b))
* report rejected briefs every tick and retry on parent head change (AISDLC-952) ([#1702](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1702)) ([a60b32b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a60b32b7f3a8cb6ad419e920aeb2135461ffb3c7))
* reviewer harness default from model-routing.yaml (AISDLC-1003) ([#1821](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1821)) ([10ba9a7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/10ba9a7fbc92f00ed6b74c24d50597e476d957aa))
* run CI sweep every 15 minutes and keep busy tick board-only (AISDLC-960) ([#1809](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1809)) ([cf7502a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cf7502a3b6b01c5a573c27b4b227c9b1739a1cf2))
* **spec:** render standing decision rules into prompts (AISDLC-873) ([#1765](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1765)) ([196cd9f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/196cd9f667a463c965f88b3b427a2a03a375125f))
* verifier requires a verified envelope chain for delta review ranges (AISDLC-970) ([#1853](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1853)) ([3e629c9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3e629c937350a58c2cbadbd26387abe4ff86f344))
* wire pr-lifecycle operational keys, drop trust constants (AISDLC-980) ([#1815](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1815)) ([4dd3322](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4dd33227182c3da7b2a44e9a1db9e9a961685928))
* workflow engine behind AI_SDLC_WORKFLOW_ENGINE=1 with workflowDigest (AISDLC-993) ([#1958](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1958)) ([6e1e469](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6e1e469f128bdf4a7da0d4a6d97fa46e214f89ae))
* workflow overlays, frozen set with cited enforcers, base-branch pr-lifecycle (AISDLC-994) ([#1960](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1960)) ([9cfcde3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9cfcde3d3aa0e78faeb077e0fe171fd04da876e3))


### Bug Fixes

* a failed emit-leaf at step 7d fails the run there, not at signing (AISDLC-978) ([#1890](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1890)) ([c77fb08](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c77fb0856ec8e4dbcf1b368a5cce143b418850ec))
* a verified executor start stays verified until the next clear (AISDLC-1032) ([#1904](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1904)) ([7b5e143](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7b5e143ec1d9aeeec57343e7e6b26185bd0831ad))
* arm uses the right source kind and executor keeps stdout refusal reason (AISDLC-919) ([#1919](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1919)) ([c2570c9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c2570c911c35585d727e8856f7d02f7f74b2fef1))
* brief keeps its slug and full dependency list (AISDLC-923) ([#1908](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1908)) ([cfd1713](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cfd1713293af85998a3f747ffed46bd6fa001d56))
* build pipeline-cli where staleness is detected instead of falling back (AISDLC-1001) ([#1811](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1811)) ([ef286b8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ef286b83ff11f0a190ef5a727951433b063cd62e))
* close-superseded names the PR that landed the content (AISDLC-1055) ([#1956](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1956)) ([f8a7feb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f8a7feb2c682f227ee31d86ed66e0f3e84f55cee))
* **deps:** migrate to zod 4, ZodError.errors to .issues (AISDLC-1038) ([#1916](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1916)) ([5487fa5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5487fa5509659688225a26ad69db85615bc01b72))
* derive after from dependencies and hold a claim until each has landed (AISDLC-1027) ([#1885](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1885)) ([a882b7c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a882b7ced79291bf9ae3782e9557ed5582c17365))
* derive executor test default model from the routing resolver (AISDLC-1002) ([#1812](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1812)) ([0d0e34a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0d0e34a183dc203076b916df792c4f818fa0886b))
* gitignore claude memory dream output so step 0.5 stops aborting (AISDLC-869) ([#1906](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1906)) ([972cb68](https://github.com/ai-sdlc-framework/ai-sdlc/commit/972cb689ce12015f975f61665d4f63e558ca7a41))
* guard against pushing a task branch from the parent checkout (AISDLC-1019) ([#1870](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1870)) ([96f085a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/96f085a8ebcabdfaa8284293a24711aee0c58a35))
* hand reviewers a bootstrapPrompt naming the prompt file (AISDLC-1031) ([#1901](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1901)) ([e50702e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e50702e6f140a6a95017799e2a80d04eb57bd1f3))
* merged PR completes its iterate-needed task (AISDLC-1030) ([#1903](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1903)) ([7cf9100](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7cf9100cadbcc70a0d578af0e98e1930daa4ba63))
* one review-ledger path helper and a lint gate on hand-built paths (AISDLC-1020) ([#1879](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1879)) ([3bb16d6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3bb16d6752e8940c53545af80963b08184b7476d))
* **orchestrator:** a resume of a delivered task never rewrites its task file (AISDLC-1026) ([#1882](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1882)) ([0e4956c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0e4956c884da8b410defdbf6dd6eee90b2dc6c88))
* **orchestrator:** clear confirms the resume command was submitted or fails loudly (AISDLC-1029) ([#1900](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1900)) ([3b795de](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3b795de43b72b2d314e6f16eac1b4df18dedd9bb))
* **orchestrator:** fail Step 10.5 when the review ledger cannot be staged (AISDLC-967) ([#1848](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1848)) ([fce26ed](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fce26ed503f940a6c2aa0d9f41ec9bf5ba99a554))
* **orchestrator:** lease-push Step 11 own pre-sign rebase (AISDLC-1016) ([#1858](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1858)) ([7b5e72d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7b5e72d2228d301c7a2df51b8186bb71b1df5aba))
* **orchestrator:** reprioritize must not create a resume block (AISDLC-1015) ([#1857](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1857)) ([4726e20](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4726e207146f86a34c407d88166491b2edab5cd0))
* **orchestrator:** step 0 sweep makes one batched gh call and caches landed branches (AISDLC-958) ([#1739](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1739)) ([ce2a182](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ce2a182981bc66ab8d85cc49ffe75561a604b103))
* **orchestrator:** up owns the reconcile scheduler; receiver touches .reconcile-wake (AISDLC-932) ([#1729](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1729)) ([191a3cc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/191a3cca193432f832c095e229b26dfe025437a2))
* playbook runs rebase-push on push-non-fast-forward (AISDLC-918) ([#1783](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1783)) ([0946321](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09463218a9b7bd94b7e822559ad7297d222fa731))
* reconcile cli-hierarchy docs with code, share gate-run lookup (AISDLC-983) ([#1772](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1772)) ([434f593](https://github.com/ai-sdlc-framework/ai-sdlc/commit/434f593a44a013b63a68326cc151320213aefa54))
* reconciler arms the decisions-sync PR with its own source kind (AISDLC-935) ([#1771](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1771)) ([9baa4ff](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9baa4ffa8025e9c1b7f4a959423635faf3e8253f))
* reenter machine route reruns the resolved gate run id (AISDLC-962) ([#1744](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1744)) ([a385360](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a385360b46b815ba070d57afbb7ed97d108e7e72))
* render Follow-up from structured followups, check at finalize (AISDLC-997) ([#1801](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1801)) ([b935436](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b935436d49895f1d8a2428694798e853c7ae784f))
* report what GitHub shows for --arm, land directly without auto-merge (AISDLC-1009) ([#1844](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1844)) ([b0aefed](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b0aefedea1e33237ca30aa3fd9bf88725a8632fe))
* reprioritize --note never overwrites resume.note (AISDLC-1047) ([#1940](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1940)) ([e542085](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e54208506b108eab93ec9630058684f85e87af9e))
* route remaining auto-arm calls through merge-if-eligible (AISDLC-975) ([#1864](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1864)) ([694e94e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/694e94e72323eeedb989ec9b8bfa8831905a8ed1))
* ship and resume fail closed when head has no v6 envelope (AISDLC-984) ([#1777](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1777)) ([4eac182](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4eac18203e4dc0a8d19fe753224f694c221bccff))
* sign with the post-rebase patch-id (AISDLC-998) ([#1802](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1802)) ([d5b7d5e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d5b7d5eb2c74d35f7e7b8915a8753a9bd6106d0f))
* stage the review ledger by its lowercase path in Step 10.5 (AISDLC-1017) ([#1872](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1872)) ([88f3018](https://github.com/ai-sdlc-framework/ai-sdlc/commit/88f3018e079542c01be51a93764f8178a1a4ecd4))
* staged verdict is advisory in review-finalize aggregation (AISDLC-974) ([#1778](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1778)) ([b58909e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b58909eb98c7cc21c5eb9f534f9d8104c5f0f915))
* write landing-gate audit under the main checkout (AISDLC-1010) ([#1856](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1856)) ([3331ea8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3331ea89eb919075e8b706dbeb255a28c2b36939))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.36.0

## [0.35.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.34.0...pipeline-cli-v0.35.0) (2026-10-17)


### Features

* add memory dream command to consolidate agent memory (AISDLC-729) ([#1522](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1522)) ([f7c7cb3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f7c7cb317e1fdf4914501eb2f2383d693b2f27cc))
* alert-only stall notice (AISDLC-871) ([#1728](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1728)) ([e8d736d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e8d736d31a770462a60dd814719eccb48e9b58a3))
* **ci:** docs lane skips lint, DoR treats sibling filing PR refs as pending (AISDLC-879) ([#1621](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1621)) ([1e2bb5a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1e2bb5ab98a3f1116147e7ebf8f389bed925c9c6))
* decisions-sync PR opens ready; trusted decisions-sync source kind (AISDLC-895) ([#1601](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1601)) ([65713e6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/65713e6cce015bba62e622e65c8ffd0ee5cc0d34))
* **docs:** an executor never parks on a question (AISDLC-948) ([#1694](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1694)) ([ec7319c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ec7319cf7a3a348b8f0764eed17b79b7a46e774b))
* Failed executor work is re-claimable by the normal loop: resume finds a completed task file and a push-only refusal falls through to a full resume (AISDLC-946) ([#1699](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1699)) ([91ffb7f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/91ffb7f9bb77d1937a8db9f3518f80ea516cc1ac))
* incremental review works in every case [needs-human-attention] (AISDLC-725) ([#1346](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1346)) ([0080319](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0080319f4c5b94cadf908710fe433f40643378da))
* **orchestrator:** add pr throughput kpi command and page (AISDLC-877) ([#1599](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1599)) ([791f547](https://github.com/ai-sdlc-framework/ai-sdlc/commit/791f5470e788f94f157026e479688726bacb3c56))
* **orchestrator:** clear on context threshold only, not per tick or idle wait (AISDLC-815) ([#1696](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1696)) ([efb32d7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/efb32d707fa56eb53ae40100b00388d81c29eab8))
* **orchestrator:** dispatch tick lands eligible own-author PRs (AISDLC-894) ([#1612](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1612)) ([ec657c0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ec657c0bd5cf6ef33a6f52333c6b4e146ac7b829))
* **orchestrator:** docs lane for cli-file filing PRs (AISDLC-878) ([#1622](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1622)) ([ebd5f8e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ebd5f8e662aff32f3a6df3a795946aa3deb4ea15))
* **orchestrator:** init scaffolds required consumer config from one manifest (AISDLC-910) ([#1606](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1606)) ([6f3bffc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6f3bffc94705144e779dda6a2ddacacf313cd626))
* **orchestrator:** reenter &lt;pr|task&gt; replaces resume and requeue --note (AISDLC-882) ([#1603](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1603)) ([30b7326](https://github.com/ai-sdlc-framework/ai-sdlc/commit/30b7326991e68a876075d6b33b138b0fb173930f))
* **orchestrator:** resume skips review when the patch id is unchanged (AISDLC-947) ([#1700](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1700)) ([301b9cc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/301b9ccc48f10d04d0ebb64a4889c136d384fb85))
* **orchestrator:** same-head loop guard; drop stale-claim row and ci-failure-watcher (AISDLC-883) ([#1608](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1608)) ([30cf5ca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/30cf5ca5bd7eae959bdffb8e336ed2ceeb876ccb))
* **orchestrator:** surface PRs needing a human in tick report and digest (AISDLC-888) ([#1607](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1607)) ([eec20c6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eec20c6946c7996f7fd02970f5b5a3c97b295122))
* **orchestrator:** webhook receiver and event records (AISDLC-880) ([#1602](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1602)) ([39b1493](https://github.com/ai-sdlc-framework/ai-sdlc/commit/39b14937cf9894fd29197a32652d290f3443d509))


### Bug Fixes

* **ci:** format the mcp tarball envelope writer like the others (AISDLC-875) ([#1568](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1568)) ([c1eca71](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c1eca71364a687039478796438068883faa7f77f))
* classify installation rate-limit red as rate-limited (AISDLC-949) ([#1695](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1695)) ([be1e14b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/be1e14b5e2fb4815eb9d20e082508dbec507bd63))
* cli-file task accepts a task file written outside the parent tree (AISDLC-931) ([#1668](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1668)) ([d8da92e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d8da92e0c1579f5e31dda998b8b4713caea2e471))
* commit review ledger with leaves before step 10.5 rebase (AISDLC-951) ([#1701](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1701)) ([7df782c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7df782c1f44acaf5c23c93c083886e0933a7e01a))
* **docs:** handoff write keeps one notes block and archives older prose (AISDLC-933) ([#1725](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1725)) ([1d72025](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1d72025c3e6461e4b4740a8f728d8222ef5f6c80))
* isolate CODEX_HOME for every bin-invocation test (AISDLC-908) ([#1595](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1595)) ([7305525](https://github.com/ai-sdlc-framework/ai-sdlc/commit/73055259bad3cf338920363409c657c6b3bdd3c9))
* make cli-usage ingest tests hermetic against real codex home (AISDLC-915) ([#1590](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1590)) ([a8f9c7c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a8f9c7c2fddc810aaac9324de5ade41ea2178a0b))
* **orchestrator:** auto-brief a filed task so it reaches the dispatch board (AISDLC-930) ([#1666](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1666)) ([a80de7b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a80de7b2872e3d11199907993b86a0528fdec5f8))
* **orchestrator:** classify Detect Changes failed + downstream skipped as rate-limited (AISDLC-953) ([#1708](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1708)) ([0f8b4d5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0f8b4d5e3042fc607698637cce9e9219c019204a))
* **orchestrator:** cli-file decision reads and writes the per-event decisions store (AISDLC-852) ([#1597](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1597)) ([02f5e3c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/02f5e3c224b8027800a3480b040bafce34bd2c75))
* **orchestrator:** cli-file removes its source copy after push (AISDLC-950) ([#1697](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1697)) ([9b39cb4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9b39cb47d60f6690c7cdc6c0ecfde3023585ca80))
* **orchestrator:** close three dispatch board gaps from the 2026-10-14 hand-off (AISDLC-868) ([#1598](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1598)) ([dc67ee9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dc67ee94a8580d63b01f01a273566074047eaaf2))
* **orchestrator:** decision events skip the parent; ff cleans identical copies (AISDLC-874) ([#1710](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1710)) ([857308c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/857308c6bd0bc77ccedee3f1075e72fa8ac3fac1))
* **orchestrator:** decisions-sync commit uses the session git identity (AISDLC-928) ([#1631](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1631)) ([888f554](https://github.com/ai-sdlc-framework/ai-sdlc/commit/888f554031d472d08e6a6ddcca753209cd72843b))
* **orchestrator:** dequeue retires a stale queued manifest with a reason (AISDLC-907) ([#1638](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1638)) ([fd39caf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fd39caf11458e19e5532298063d3feaaecdb6251))
* **orchestrator:** dispatch facts gatherer fills state mapping and failing line (AISDLC-913) ([#1645](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1645)) ([f1937a6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f1937a6785bd5f7ca8473504947ad03d040671dd))
* **orchestrator:** dispatch keeps planner rulings and drains its inbox first (AISDLC-903) ([#1609](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1609)) ([8e134ab](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e134abd64ca39a1fdc8e7d3aedda54f33f2a136))
* **orchestrator:** enqueue and Step 2 share one branch name (AISDLC-851) ([#1571](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1571)) ([642e281](https://github.com/ai-sdlc-framework/ai-sdlc/commit/642e281f4e863f459c4147d48c61c90df9bf990c))
* **orchestrator:** envelope formatter counts key prefix in line width (AISDLC-916) ([#1637](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1637)) ([f87e3ae](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f87e3aedee911233d28c48c84322020dedafa183))
* **orchestrator:** findTaskFile accepts both task filename shapes (AISDLC-965) ([#1734](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1734)) ([2f48fe0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f48fe03013cb46c7431a9a6c4325a8a6444bf4a))
* **orchestrator:** gate 3 ignores task ids in body prose (AISDLC-898) ([#1604](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1604)) ([7dfbfda](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7dfbfda25e081f03b9674cac1f9042a6234ff70e))
* **orchestrator:** handoff read shows state block plus newest prose (AISDLC-889) ([#1679](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1679)) ([af0c9ed](https://github.com/ai-sdlc-framework/ai-sdlc/commit/af0c9ed28aa64453cfd79818d6439643a4c014e0))
* **orchestrator:** label attestation leaf with real reviewer harness (AISDLC-911) ([#1614](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1614)) ([388de20](https://github.com/ai-sdlc-framework/ai-sdlc/commit/388de204509c571114eddf4181f8af1c4b49734c))
* **orchestrator:** mark-ready flips task PRs ready when the repo has no CodeQL (AISDLC-896) ([#1636](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1636)) ([9cb8ff0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9cb8ff009b4307a3809b85f433c33baf33e49e4e))
* **orchestrator:** name the cwd cause on a lease-push refusal (AISDLC-905) ([#1650](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1650)) ([ff2015a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ff2015a19ad728ab2556392150ac5117b115b361))
* **orchestrator:** planner auto clear resumes after 3s, not 60s (AISDLC-912) ([#1724](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1724)) ([30b4162](https://github.com/ai-sdlc-framework/ai-sdlc/commit/30b4162d6f131d252002aa901eed3b3ea3eeb01c))
* **orchestrator:** reconciler reruns resolve the gate run id (AISDLC-945) ([#1706](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1706)) ([9b7f048](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9b7f048b93835b703234aaf0bf32fcd8d3e114d7))
* **orchestrator:** requeue counts prNumber-only OPEN PR as follow-up (AISDLC-857) ([#1573](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1573)) ([30033a9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/30033a9320b34f495550160197ef73a0290ff086))
* **orchestrator:** resolve target repo via GitHub (AISDLC-897) ([#1580](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1580)) ([c6392f6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c6392f62df9e4813c5e868554a0244ff1ab1ef0c))
* **orchestrator:** rewrite queued manifest branch from PR head (AISDLC-901) ([#1615](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1615)) ([541495a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/541495a5ae94e3d97383e32c09a18d22914ddaf2))
* **orchestrator:** treat installation rate-limit reds as wait-and-rerun (AISDLC-926) ([#1642](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1642)) ([a386cd8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a386cd85e085fa73285097b75ec9ac11cd1a01f4))
* red main is surfaced by the dispatch tick, not a GitHub issue (AISDLC-929) ([#1662](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1662)) ([e983ef2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e983ef2a2a0e1f304cd17cc65339164530afb819))
* reenter loop guard keys on the origin head (AISDLC-937) ([#1693](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1693)) ([81075ff](https://github.com/ai-sdlc-framework/ai-sdlc/commit/81075fff380c1764374c9983baec7e0cd01255a3))
* send route-to-planner once per PR, head sha and reason (AISDLC-924) ([#1664](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1664)) ([cd65a33](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cd65a3389736790c9ff7aa84551e528d9557b66d))
* **test:** cli-usage ingest tests no longer walk real codex sessions (AISDLC-887) ([#1585](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1585)) ([36d3ab6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/36d3ab626516bc6661ec0b60f12b4de4f42a04b7))
* warn on pre-existing duplicate pairs on main in cli-file (AISDLC-922) ([#1661](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1661)) ([2a57859](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2a578596a5d14606723a72f5095a9721045e977c))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.35.0

## [0.34.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.33.0...pipeline-cli-v0.34.0) (2026-10-15)


### Features

* dispatch tick PR and board state machine (AISDLC-823) ([#1520](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1520)) ([bfa4b3f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bfa4b3f9bfd25e512e687354b8f8aa6b500b2c64))
* **orchestrator:** accept DEC-0202 test waiver in developer return (AISDLC-864) ([#1582](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1582)) ([5357ab3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5357ab3f85d2b972c62df76b8f18a87b3c098c1f))
* **orchestrator:** coded PR reconciler, scheduler and landing records (AISDLC-829) ([#1546](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1546)) ([47f899e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/47f899ee322394fe862e08f686850db3057e530e))


### Bug Fixes

* **ci:** keep approval across a rebase-only force-push (AISDLC-872) ([#1545](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1545)) ([2f98e94](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f98e94c6b3ad203c8842ac45a9a62ee61740833))
* planner auto-clear waits for an idle pane and logs failures (AISDLC-886) ([#1572](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1572)) ([cc5096b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cc5096b483180e5259c963b0f60ce9732881e614))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.34.0

## [0.33.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.32.0...pipeline-cli-v0.33.0) (2026-10-14)


### Features

* GitHub Actions load discipline, cli-ci sweep and queue (AISDLC-799) ([#1389](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1389)) ([b6e2241](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b6e224165ce025e5558a9b248431d06598a89798))
* governance rules enforced in prose move to hooks and CI checks (AISDLC-764) ([#1368](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1368)) ([217cdb2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/217cdb25d1ca475d6135646ff2f878041e5944b9))
* reviewerSet staged, staged Step 7 pipeline, stage leaves, staged ledger role [needs-human-attention] (AISDLC-676) ([#1360](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1360)) ([c42ea82](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c42ea82748dc006ddd1a4ca2106bfe8fd12553d5))


### Bug Fixes

* **ci:** step 0.5 files tasks via cli-file and refuses duplicate ids (AISDLC-860) ([#1505](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1505)) ([165c5a0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/165c5a0092b8a3f24ac0e8b50faf1c592013687f))
* reuse existing sync branch and PR in step 0.5 on resume (AISDLC-858) ([#1499](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1499)) ([8eb024e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8eb024e405752a2abb197383c0c1078305ff03f6))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.33.0

## [0.32.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.31.0...pipeline-cli-v0.32.0) (2026-10-13)


### Features

* anchor artifacts dir at the project root for routing (AISDLC-654.2) ([#1375](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1375)) ([456b0ae](https://github.com/ai-sdlc-framework/ai-sdlc/commit/456b0aef828359af61b85484baf200877a8d3fb4))
* audit, not refuse, governance paths for trusted merge-if-eligible PRs (AISDLC-789) ([#1336](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1336)) ([62bc063](https://github.com/ai-sdlc-framework/ai-sdlc/commit/62bc0633bb3d4cca76b0bb229fd07d7ea09e5d89))
* automatic revert and strength-only overrides for model routing (AISDLC-656.3) ([#1351](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1351)) ([77940db](https://github.com/ai-sdlc-framework/ai-sdlc/commit/77940db935ed3395c76f8239dded82e2cfd380fd))
* **ci:** correctness-only review for test-only and docs-adjacent diffs (AISDLC-723) ([#1344](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1344)) ([4371be5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4371be554924552890c1269846e64cd4fda9be73))
* **ci:** knowledge store schema, ontology and protected-scope checks (AISDLC-773) ([#1306](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1306)) ([ab41ed5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ab41ed561e3373ca9f674141bdea2a1bb0df1e11))
* cli-file validates and files planner records (AISDLC-801) ([#1435](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1435)) ([9c3f280](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9c3f280994a2dce696dddfdd65fab8dc18688aba))
* continuous handoff files and automatic context clearing (AISDLC-766) ([#1292](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1292)) ([2843e58](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2843e585858c9cb021fdec57cbec6e24efa0be55))
* decisions filed from a task worktree land in the parent catalog (AISDLC-825) ([#1454](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1454)) ([bb7031f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bb7031f950b8041f7e92f272b65f8b3117287533))
* developer run turn budget with warning, stop notice and parked return (AISDLC-651.3) ([#1365](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1365)) ([853ed1a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/853ed1aa4f2967a9ec34d155abc519983176bdc0))
* dispatch tick reaps stalled executors and relaunches them (AISDLC-826) ([#1450](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1450)) ([9ec8d8a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9ec8d8ad5dde4354575ee553bfcc92adbcc341e9))
* enforce dispatch board invariants in code (AISDLC-800) ([#1391](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1391)) ([fd6e13f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fd6e13fbbab93670f6b861150db6bbf5e329f63d))
* execute command body becomes a next-step state machine (AISDLC-762) ([#1303](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1303)) ([0f75632](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0f7563231acaff05c6c5e0016f2ff4b277eb03f4))
* fold Codex ingester into cli-usage ingest and harden it (AISDLC-650.1) ([#1378](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1378)) ([8f6760b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8f6760b0ddbef93606829796b4e9c7799cc78d45))
* guarantee and verify the hierarchy launch env for executors (AISDLC-791) ([#1330](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1330)) ([4e6e7c6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4e6e7c663b364b329e3ee4de41c73e8628e33fdb))
* hierarchy sessions default to bypassPermissions, planner included (AISDLC-752) ([#1259](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1259)) ([31117a4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/31117a4f189c43e6557b1dcb6eeab6a8c7255181))
* large tool output notice, explore-first rule, tool names in ledger (AISDLC-651.5) ([#1366](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1366)) ([935d0b0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/935d0b0f4fdcf08deca301406e03ff78cff4ace8))
* launch hierarchy sessions under the pinned Node and flag mismatches in status (AISDLC-812) ([#1413](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1413)) ([7fc3084](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7fc3084067147b82264df371f706372042581b2f))
* lease-push preflight names the failing hook condition before Step 10.5 (AISDLC-798) ([#1436](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1436)) ([4e0aa4f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4e0aa4fd0dc9e51dcaa6707b248077ff3a39bc21))
* **orchestrator:** escalation chain routing, parking, tier-scoped answers, timeboxes (AISDLC-669) ([#1317](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1317)) ([e02db2f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e02db2f930a6f9cd9588ae60962b16d13a905f71))
* per-role context budgets, Stop-hook notice, turns since clear (AISDLC-651.4) ([#1348](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1348)) ([99f8495](https://github.com/ai-sdlc-framework/ai-sdlc/commit/99f8495d8f84a44c9726c51c47ec1c1eb2e04a44))
* persist the dispatch agent recovery key in the session record (AISDLC-564) ([#1372](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1372)) ([63adf95](https://github.com/ai-sdlc-framework/ai-sdlc/commit/63adf95c7a8d09bcec6e6d1244169766f5c5ea6e))
* push-only resume mode for tasks with an approved verdict (AISDLC-821) ([#1429](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1429)) ([da05b62](https://github.com/ai-sdlc-framework/ai-sdlc/commit/da05b6294359272d633c8452c8039ca09decbfcb))
* replay-run usage records carry repoId (AISDLC-653.2) ([#1349](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1349)) ([7a24d68](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7a24d683b94c6df81f85ca19dd68a0217da00976))
* report capability outcomes from every registered seam and the judgment runtime (AISDLC-643) ([#1315](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1315)) ([843883b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/843883b16ca972e83d42b625b329338a721255d6))
* requeue past the retry cap when the failed task has an open PR (AISDLC-847) ([#1478](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1478)) ([c596d6a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c596d6a1587f32a4f4da3fe0c3bd97b6161d5929))
* require a five-step review paragraph on fix and rule tasks in DoR (AISDLC-804) ([#1394](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1394)) ([090ade3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/090ade364ef506daf1fe8cbd52c20f019e16f43d))
* restart or re-register a single hierarchy session (AISDLC-713) ([#1379](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1379)) ([b47581d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b47581dce808551b816e267b57544b0ada0e5c70))
* **spec:** review planner and synthesizer agents with grounded findings (AISDLC-674) ([#1181](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1181)) ([34e6d40](https://github.com/ai-sdlc-framework/ai-sdlc/commit/34e6d40f3c424e831da314250705a7268bb9bbf9))
* tree-sitter StructuralProvider for stage 1 and trace probe (AISDLC-692) ([#1355](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1355)) ([dbdb62c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dbdb62c2c7fcabe082f1db1258b69017a66d0d79))
* two reviewers by default for PRs touching no trust-chain path (AISDLC-722) ([#1347](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1347)) ([8a09acd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8a09acd63a9d22f22dbb927ecd8a6850023e34d2))
* usage audit CLI and idle-sessions doctor check (AISDLC-765) ([#1363](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1363)) ([270ce03](https://github.com/ai-sdlc-framework/ai-sdlc/commit/270ce03829e2c304b5f234a0f0abbf29d292569b))
* vscode extension opens one terminal per hierarchy agent (AISDLC-755) ([#1398](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1398)) ([72fd350](https://github.com/ai-sdlc-framework/ai-sdlc/commit/72fd35028ea16810e6fae7bae5ec6e68e00370a7))
* warn when verdicts are written but no attestation signer is reachable (AISDLC-556) ([#1371](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1371)) ([a5a548c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a5a548c5c296a6c41ead9999e88e1be43929f7fd))


### Bug Fixes

* accept a task file in backlog/completed on resume at validation (AISDLC-822) ([#1432](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1432)) ([d6272b4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d6272b4f7f9ac63e6ce4d5e9e54e4e9de1116bfb))
* check-sender derives the pid from the harness uds socket ref (AISDLC-827) ([#1449](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1449)) ([6038f6c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6038f6c2c09365f74bec8891e06fa7e1db1c73da))
* cli-dispatch resume accepts iterate-needed and failed verdicts, requeue takes a note (AISDLC-807) ([#1386](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1386)) ([3aeaf24](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3aeaf243d8847e176020e4a756ee4f778f40d992))
* correct seed prices, price cache-write tokens, release-date effectiveFrom (AISDLC-648.1) ([#1374](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1374)) ([b57ee54](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b57ee54a4a8c4fbc868285901afe84ec3e06a9fb))
* embed review nonce in prompts and keep committed envelopes in sign hook (AISDLC-739) ([#1316](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1316)) ([8aa6db3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8aa6db30055badbdd4a9962f2751d6666eed918d))
* eval reads no cache by default; cache hits make a promotion not met (AISDLC-631.6) ([#1403](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1403)) ([c25b303](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c25b303a843947b19e739167572fc0ae23f7e3f1))
* gitignore parent runtime state so Step 0.5 stops refusing fresh executes (AISDLC-811) ([#1439](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1439)) ([37c5fbd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/37c5fbd353810883f10567ba76bbd68eb9ee7bfd))
* harden kind lookups and add routing-table follow-up tests (AISDLC-699) ([#1387](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1387)) ([4e3a0ca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4e3a0caceec8f01a6e0033ee60763248fc48af56))
* inference proxy error responses return code-based detail (AISDLC-744) ([#1272](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1272)) ([679a690](https://github.com/ai-sdlc-framework/ai-sdlc/commit/679a69039b9de0a97df9a33d04ec322a3b016d96))
* keep the verifier-required reviewer set on trust-chain diffs (AISDLC-850) ([#1482](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1482)) ([154b851](https://github.com/ai-sdlc-framework/ai-sdlc/commit/154b851a425ed56dca9a6101160cb1ebd82ec321))
* next-step init resumes an existing worktree or branch (AISDLC-762.1) ([#1412](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1412)) ([382832c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/382832c17eadda852a2b27c7d0f5439e8e422462))
* next-step resume reads the branch from manifest, PR or worktree (AISDLC-762.2) ([#1430](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1430)) ([4bad2d5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4bad2d58d15919231de0e919aecd33ffdf3bf20a))
* **orchestrator:** one file per decision event so concurrent PRs merge cleanly (AISDLC-719) ([#1243](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1243)) ([7042011](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7042011e63f2ed69c6092a571fe372b5e85393d5))
* re-sign orphaned envelope subject in pre-push hook (AISDLC-810) ([#1396](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1396)) ([264aa79](https://github.com/ai-sdlc-framework/ai-sdlc/commit/264aa796898e8783103901bba8ed54d08e604c2c))
* resolve review diff base from trusted workDir with qualified refs (AISDLC-638.1) ([#1361](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1361)) ([f6ecdd1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f6ecdd11cff92e9d1f729a50a9fab6cc42f89b25))
* resume finds a task file already in backlog/completed (AISDLC-849) ([#1481](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1481)) ([32fe9a7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/32fe9a7a97be55c887055cc09aec099ad56fad59))
* review plan validator counts baseline run probes in the cap (AISDLC-695) ([#1380](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1380)) ([8e13ebd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e13ebdbf47059d26f973969688583b502b38569))
* route review ledger writes to the task worktree (AISDLC-793) ([#1331](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1331)) ([cc22e6b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cc22e6b8028cc771303feb9b354c393fe50934ca))
* **spec:** commit leaves before pre-sign rebase (AISDLC-848) ([#1479](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1479)) ([d17a759](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d17a759fb84a9c3c3cc9fbd9c0b123fe78fc5153))
* step 10.5 rebases once and names conflicting files (AISDLC-818) ([#1428](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1428)) ([896a305](https://github.com/ai-sdlc-framework/ai-sdlc/commit/896a305f51c5a38a6770156d766ea68d67a734a3))
* stop TUI App tests shelling out to real gh pr list (AISDLC-819) ([#1423](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1423)) ([5ee9d58](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5ee9d58a252f7173428c1fbcb0177afb8c89e180))
* unwrap quoted pane_start_command in hasLaunchEnv (AISDLC-791.1) ([#1385](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1385)) ([8720818](https://github.com/ai-sdlc-framework/ai-sdlc/commit/87208183c7f98e647cd909512690bf8b723b5af8))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.32.0

## [0.31.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.30.0...pipeline-cli-v0.31.0) (2026-10-10)


### Features

* **orchestrator:** up regenerates VS Code tasks with a CLI path (AISDLC-754) ([#1309](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1309)) ([51d6978](https://github.com/ai-sdlc-framework/ai-sdlc/commit/51d697809515c5b96f192faf297c7806753c590f))


### Bug Fixes

* **orchestrator:** bind main-rooted hierarchy executor lease push to its claimed task (AISDLC-756) ([#1305](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1305)) ([912e41a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/912e41a519415641727c061eaec684359e292445))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.31.0

## [0.30.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.29.0...pipeline-cli-v0.30.0) (2026-10-09)


### Features

* add mark-ready-after-codeql to dispatch operational authority (AISDLC-736) ([#1264](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1264)) ([afed0d8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/afed0d87c6556e16d18e0b83bfcaa5a650c63113))
* clock discipline lint rule, test convention and reviewer check (AISDLC-769) ([#1288](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1288)) ([6c9ccd8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c9ccd832bee37c179f6e638e3b29b53a9da0034))
* context discipline in the hierarchy command bodies: dispatch self-clears after every tick, planner clears at 150k (AISDLC-741) ([#1246](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1246)) ([347d48a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/347d48a50d988d8575099e7d94a1416312e02a13))
* executor idle path blocks on claim and self-clears (AISDLC-759) ([#1287](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1287)) ([92e1d1b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/92e1d1bf2c1bf449f7d90dd100ec3434883e349b))
* merge policy follows governance.allowMerge everywhere (AISDLC-753) ([#1258](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1258)) ([39e37d7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/39e37d762986f8b1a15ad0526dbce09cc9f3876e))
* **orchestrator:** dispatch idle hibernation and self-clear on every wake path (AISDLC-760) ([#1290](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1290)) ([3cafb1d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3cafb1db115593d131a18a84e486e8a9f6c66848))
* **orchestrator:** resume a done task with feedback, wake idle executors (AISDLC-738) ([#1295](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1295)) ([23643ec](https://github.com/ai-sdlc-framework/ai-sdlc/commit/23643ec973e35d4d36bd666994229b9ba097018b))


### Bug Fixes

* clear known dependency vulnerabilities reported by Scorecard (AISDLC-745) ([#1273](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1273)) ([5b7a40e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5b7a40e501c802a400b47b508ce65b204f6454c1))
* harden git fetch against option injection in three sites (AISDLC-704.3) ([#1263](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1263)) ([4400224](https://github.com/ai-sdlc-framework/ai-sdlc/commit/44002247ffebd833a389b58121d6672d1c7b3d1f))
* hash-pin PyPI build deps and drop identity replace (AISDLC-704.4) ([#1266](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1266)) ([92e6e25](https://github.com/ai-sdlc-framework/ai-sdlc/commit/92e6e25b4633d622b1339d960453c7a48163c58e))
* linear-time spec-kit parser matching, no polynomial ReDoS (AISDLC-704.1) ([#1262](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1262)) ([04c7ccc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/04c7ccca96e202c9ab1af05e8692d9d04be4afda))
* **orchestrator:** dor-evaluate feeds frontmatter dependencies to Gate 7 (AISDLC-758) ([#1300](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1300)) ([481581b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/481581be80aa899d68c8db3031c7456df3a52904))
* **orchestrator:** persist Decision Catalog to the remote on add/answer/escalate (AISDLC-546) ([#1236](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1236)) ([11c9de3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/11c9de3d2d52d1bab7256771b7930b0372ea45f2))
* **orchestrator:** untrusted-run marker survives child agents, all outside paths (AISDLC-730) ([#1235](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1235)) ([cc00c7e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cc00c7ea5a314428b15bed6916c20b7d8e4fe0f0))
* **pipeline-cli:** usage pane bad-ledger-line test pins the clock (AISDLC-767) ([#1282](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1282)) ([22aa377](https://github.com/ai-sdlc-framework/ai-sdlc/commit/22aa377e17b1b7a62deb712e34e04ba3a87b36ba))
* task-from-file tick works for a task file not on main (AISDLC-770) ([#1289](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1289)) ([4628da1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4628da13d36820da97fff92d57f4d3af141362af))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.30.0

## [0.29.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.28.0...pipeline-cli-v0.29.0) (2026-10-06)


### Features

* **ci:** mark untrusted workflow jobs and lint INTERNAL_RUN placement (AISDLC-720.1) ([#1229](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1229)) ([fe6c699](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fe6c699dbd65860b7d00d2c4bcba445dfce68e01))


### Bug Fixes

* **orchestrator:** eliminate attestation re-sign races (AISDLC-543) ([#1234](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1234)) ([04416a7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/04416a70cb83a81ab53b0c60afc60799a6500f41))
* **orchestrator:** idempotent leaf re-emit, signer task env fallback, bounded verify (AISDLC-734) ([#1226](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1226)) ([7839425](https://github.com/ai-sdlc-framework/ai-sdlc/commit/783942530119bb73f02f9dcf6c25f814877af849))
* **orchestrator:** write prettier-formatted envelope JSON (AISDLC-732) ([#1219](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1219)) ([912a91c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/912a91c2165860913d6b5037365bce325531482e))
* **security:** fix critical DangerousWorkflow alerts and triage code-scanning backlog (AISDLC-704) [supersedes [#1223](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1223)] ([#1232](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1232)) ([1ea76c1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1ea76c17e77f692b0320dd5f989c5c8958913a20))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.29.0

## [0.28.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.27.0...pipeline-cli-v0.28.0) (2026-10-05)


### Features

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


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.28.0

## [0.27.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.26.1...pipeline-cli-v0.27.0) (2026-10-04)


### Features

* **orchestrator:** advisory ac-coverage and finding-grounding judgments (AISDLC-637) ([#1131](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1131)) ([aeb2266](https://github.com/ai-sdlc-framework/ai-sdlc/commit/aeb226619e7b6d509bc53935e3e9c262c64eae6b))
* **orchestrator:** board ordering, requeue reaper, enqueue (AISDLC-665) ([#1115](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1115)) ([c17c875](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c17c875e0e64773d8265b19d54ef06350a23081d))
* **orchestrator:** claude code transcript ingester and cli-usage ingest (AISDLC-649) ([#1109](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1109)) ([0048523](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0048523839b30b32f2d2527244ea42f8b5f971fc))
* **orchestrator:** complexity factors, failure class and injection screen judgments (AISDLC-639) ([#1136](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1136)) ([501aa7b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/501aa7b646f9463a441f8657f14856a4282e1960))
* **orchestrator:** judgment-first DoR Stage B with tighten and relax definitions (AISDLC-636) ([#1144](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1144)) ([d272b47](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d272b474ee004c6112520824ce0cc7d669f66386))
* **orchestrator:** model routing table, resolveModel and deterministic exploration (AISDLC-654) ([#1114](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1114)) ([b0f50e0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b0f50e0767b7edfdd586f65cb01ef838b395b2fd))
* **orchestrator:** one tmux session per hierarchy agent, plus attach and terminals (AISDLC-688) ([#1179](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1179)) ([3e67cfb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3e67cfbd3df511c9c99fb11d11a17221dcb92771))
* **orchestrator:** operator tui usage pane with window view and top consumers (AISDLC-652) ([#1123](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1123)) ([4e9808a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4e9808a5d08a4cbbbcb846104333af7651df2899))
* **orchestrator:** review executor probes with contained, redacted evidence (AISDLC-675) ([#1178](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1178)) ([699f3fe](https://github.com/ai-sdlc-framework/ai-sdlc/commit/699f3fef42c42a5e80dd054a6a2f12b134019f22))
* **orchestrator:** review plan schema, baseline checklist and allowlist (AISDLC-673) ([#1164](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1164)) ([618cd8f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/618cd8fc64399ba7d9c7a15f0ebaf2740dd62eb3))
* **orchestrator:** review routing and per-PR reviewer-set judgments (AISDLC-638) ([#1140](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1140)) ([7109589](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7109589f358168e2c28a2fca1ee157456a050fe5))
* **orchestrator:** RFC-0051 executor loop skill, claim-bound complete, next-subid (AISDLC-666) ([#1170](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1170)) ([8a4fbce](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8a4fbce3b16c41ac3c52a00fd718c9b7edda3fe1))
* **orchestrator:** routing bar evaluation and weekly proposal (AISDLC-656.1) ([#1161](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1161)) ([0da3e64](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0da3e645942b5b46ec1de0969102fccc3a93652e))
* **orchestrator:** stable repoId in the usage ledger (AISDLC-653.1) ([#1150](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1150)) ([bbc2b6b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bbc2b6b521c278f44a2a8904e3be6a8353191d9b))
* **orchestrator:** usage reports, allotment tracking and usage config (AISDLC-651) ([#1119](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1119)) ([85c1294](https://github.com/ai-sdlc-framework/ai-sdlc/commit/85c1294493952c4de8d531e09ff0183ebef9efca))
* **reference:** bridge the classifier substrate to the judgment layer (AISDLC-634) ([#1139](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1139)) ([873a8a6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/873a8a66407e717a43c6e435d133edf2dbbfebec))
* **reference:** cli-judgment doctor/list/ask/eval/replay and live contract test (AISDLC-632) ([#1133](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1133)) ([8c2c6c6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8c2c6c67bff04f4dfebbe8a425b0ddbbd00a1aad))
* **reference:** evaluateJudgment runtime, catalog, JudgmentConfig and loader (AISDLC-630) ([#1118](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1118)) ([530c712](https://github.com/ai-sdlc-framework/ai-sdlc/commit/530c712f7c9be11afb4ec50f6a5f4cf4f3ac678e))
* **reference:** judgment log, cache, cost, events and doctor check (AISDLC-631) ([#1129](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1129)) ([468b54d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/468b54d7d73bb81c352d34aed8becaf30e601a27))
* **reference:** model price feed with dated history and held rows (AISDLC-659) ([#1108](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1108)) ([f70ba22](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f70ba2252252895f8a55c6e7f46659ce1d2ff9d8))
* **reference:** registration-time safety rules for judgment definitions (AISDLC-630.1) ([#1130](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1130)) ([10725b0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/10725b09ccf0513a1d580a625cc2d474983bb7fc))
* **reference:** RFC-0049 Group A decision and estimation judgments, conservative form (AISDLC-635) ([#1141](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1141)) ([9c19374](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9c19374edf4b5ba658a16d03363d544abce09684))
* RFC-0049 section 9.5: follow-ups in a completed task must cite a filed task, say none, or be explicitly declined (AISDLC-645) ([#1103](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1103)) ([1b02908](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1b029089a3ca1827486a236461fff4a6142005d9))
* RFC-0050 Part A: Codex session ingester and direct usage reporters for API runners and embeddings (AISDLC-650) ([#1107](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1107)) ([26a9c28](https://github.com/ai-sdlc-framework/ai-sdlc/commit/26a9c285b9eebb110883dc49500f0866de9598ca))
* RFC-0050 Part B: offline reviewer replay (corpus builder, cli-usage replay, budget and off-peak scheduling) (AISDLC-655) ([#1126](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1126)) ([afc8857](https://github.com/ai-sdlc-framework/ai-sdlc/commit/afc88576f02c72762befceea79cff2f32584b80a))
* RFC-0051: cli-hierarchy brief generates a dispatch brief with waves and sequence groups from task metadata (AISDLC-668) ([#1120](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1120)) ([a3e2748](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a3e27485789b57c038aaf7abc42042aa8522556b))
* RFC-0051: hierarchy roster schema and cli-hierarchy up/status/down bootstrapping named tmux sessions per role (AISDLC-664) ([#1116](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1116)) ([5963b0b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5963b0b96f1a8b236add11be4cac36903fb9e64d))
* **spec:** add cli-usage scorecard joining usage to review outcomes (AISDLC-653) ([#1122](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1122)) ([95dc642](https://github.com/ai-sdlc-framework/ai-sdlc/commit/95dc6429b9d48c239a84538490b8a6edfed49c16))
* **spec:** review risk map stages 0 to 2 behind an injected structural provider (AISDLC-672) ([#1175](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1175)) ([a2e70ff](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a2e70ff56374ffb45a1dac0d29a3aa225450c54a))


### Bug Fixes

* bind attestation leaves to their own reviewer run (AISDLC-697) ([#1182](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1182)) ([86745fe](https://github.com/ai-sdlc-framework/ai-sdlc/commit/86745fe7ed9fc052b66552e28cd6c85aed7947df))
* **hooks:** coverage gate reaps workers and caps memory; vitest workers die with parent (AISDLC-681) ([#1158](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1158)) ([ce802d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ce802d25ffe657ecbc33c75f8e497f28aa3f1280))
* **orchestrator:** add scorecardMinTasks to the usage pane test fixture (AISDLC-652.1) ([#1125](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1125)) ([f1bf3c0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f1bf3c00e8a0754ded3ce55d913edd77acc2d64f))
* **orchestrator:** align default artifacts dir of resolver, scorecard and replay (AISDLC-657.2) ([#1153](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1153)) ([593e857](https://github.com/ai-sdlc-framework/ai-sdlc/commit/593e857eb38ae6a6b010458635eb10fab7f8a470))
* **pipeline-cli:** bound and linearise failure classifier heuristics (AISDLC-682) ([#1165](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1165)) ([f619a82](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f619a8274e69344020caab0bd41033cfb0171ae2))
* **reference:** skip judgment cache reads in enforce mode (AISDLC-631.3) ([#1147](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1147)) ([232230f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/232230f4f276a45fc92bc33e283f34922faf7060))
* **spec:** harden cli-merge-if-eligible before the allowMerge grant (AISDLC-663.5) ([#1134](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1134)) ([ea6b7da](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ea6b7da08bf7c58acb459a43c076be048a20b288))
* **spec:** parse diff headers without backtracking regex (AISDLC-672) ([#1184](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1184)) ([3de7c5f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3de7c5f76f9eca16bef06b5aa0522282c007ab9a))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.27.0

## [0.26.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.26.0...pipeline-cli-v0.26.1) (2026-09-18)


### Miscellaneous

* **pipeline-cli:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.26.1

## [0.26.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.25.0...pipeline-cli-v0.26.0) (2026-09-17)


### Bug Fixes

* hermetic DoR gate 3 skips url/github refs instead of failing them (AISDLC-621) ([#1075](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1075)) ([8b80e51](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b80e517a6a16d053184e527c1953c4fcc522f26))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.26.0

## [0.25.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.24.2...pipeline-cli-v0.25.0) (2026-09-15)


### Features

* add opt-in merged correctness reviewer, keep security separate (AISDLC-617) ([#1069](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1069)) ([7d3522a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7d3522adb203baf0b4fff8d68d75d7b2f68470ce))
* persist reviewer findings to an append-only ledger (AISDLC-616) ([#1066](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1066)) ([ad809b7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ad809b7042bcb3072d6960f1d341ed1fee7513e9))


### Bug Fixes

* bring check-attestation-sign.sh patch-id exclusions into lockstep (AISDLC-618) ([#1073](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1073)) ([0735fbd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0735fbd9f70e7a28554fb62bbf85f445faafdd19))
* harden reviews-ledger append IO + prototype pollution, add test coverage (AISDLC-619) ([#1072](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1072)) ([80c5e7c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/80c5e7c5995d51073c55cc41163fd5115f3d562f))
* route no-required-checks exit-1 to check-run fallback (AISDLC-620) ([#1071](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1071)) ([d51eec1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d51eec1bbb2218eefcfa9ccc7af7236957e8747f))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.25.0

## [0.24.2](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.24.1...pipeline-cli-v0.24.2) (2026-09-14)


### Bug Fixes

* lockstep attestation patch-id exclusions across emit-leaf/sign-v6/verifier (AISDLC-610) ([#1063](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1063)) ([5bd2a60](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5bd2a60ca02c562a01cde7b2b9978390817e769a))
* make Step 0.5 parent-sync/prune task-id-prefix-agnostic (AISDLC-609) ([#1061](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1061)) ([7bef389](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7bef389c7dd54d3f2555d03465c4a533f002553d))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.24.2

## [0.24.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.24.0...pipeline-cli-v0.24.1) (2026-09-08)


### Bug Fixes

* cli-merge-if-eligible unusable in consumer / no-branch-protection repos (AISDLC-607) ([#1054](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1054)) ([528f9f9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/528f9f9893aa32594b7bb47cd079c374b122b111))
* honor spec.branching.targetBranch, not hardcoded main (AISDLC-606) ([#1053](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1053)) ([50547c0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/50547c08ea9aa2e88ccc1c671f5b7695a106edd7))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.24.1

## [0.24.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.23.0...pipeline-cli-v0.24.0) (2026-09-07)


### Features

* deterministic merge-if-eligible CLI helper (AISDLC-603) ([#1046](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1046)) ([1edf1ec](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1edf1ecf07993db5aaf4c98d0d21cf07f4f1cb6b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.24.0

## [0.23.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.22.0...pipeline-cli-v0.23.0) (2026-09-07)


### Features

* add anchorEvidence audit-only leaf field (AISDLC-594) ([#1025](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1025)) ([d722f0e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d722f0e15f734d55498837b0359906ca839d43d7))
* rfc-0046 phase 4 — requiredTier policy + gate-agnostic enforcement (AISDLC-591) ([#1030](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1030)) ([5517164](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5517164bdacc406d0758801702a79b9e41a21e29))
* rfc-0047 phase 1 — ci-only trust marker + verifier key partitioning (AISDLC-593) ([#1026](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1026)) ([cac3387](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cac33878f6fede0d55d20a2547ba7f61b5a64d51))
* rfc-0047 phase 3 — verifier isolated re-derivation (AISDLC-595) ([#1028](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1028)) ([1c9ef0c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1c9ef0c78ee3c623032625ffe95221821fec757f))
* rfc-0047 phase 4 — isolated producer + ci-only clean-room signer (AISDLC-596) ([#1029](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1029)) ([677a2cc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/677a2cca9fd8f0ee59fba26b337710d3d865a8a7))
* rfc-0047 phase 5 — flip isolated capability gate into requiredTier policy (AISDLC-597) ([#1031](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1031)) ([3a409a7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3a409a7205b7e8d1be7ae788d7746e797a5b07f1))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.23.0

## [0.22.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.21.0...pipeline-cli-v0.22.0) (2026-09-06)


### Features

* rfc-0046 phase 1 — independenceTier leaf schema + verifier dual-read (AISDLC-588) ([#1018](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1018)) ([aa8409f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/aa8409f60e9e2ce1ad33f1b90f0a43ab41e43e4c))
* rfc-0046 phase 2 — attested tier fixes worktree project-dir + agentType namespace (AISDLC-589) ([#1020](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1020)) ([68f3d14](https://github.com/ai-sdlc-framework/ai-sdlc/commit/68f3d143b5466d56689aece5b124de0488f203a6))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.22.0

## [0.21.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.20.1...pipeline-cli-v0.21.0) (2026-09-06)


### Bug Fixes

* resolve reviewer agent-defs from installed plugin, not repo-only path (AISDLC-583) ([#1013](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1013)) ([715e956](https://github.com/ai-sdlc-framework/ai-sdlc/commit/715e9562a658bdcf685a27541bbebd488f560271))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.21.0

## [0.20.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.20.0...pipeline-cli-v0.20.1) (2026-09-05)


### Bug Fixes

* single-source v6 Merkle primitives to fix multi-leaf verify (AISDLC-579) ([#1005](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1005)) ([9042b6e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9042b6efb5ff0402809f067b5015562410d18c3c))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.20.1

## [0.20.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.19.0...pipeline-cli-v0.20.0) (2026-09-05)


### Features

* plugin-less `cli-attestation verify` subcommand (AISDLC-575) ([#1001](https://github.com/ai-sdlc-framework/ai-sdlc/issues/1001)) ([a5fe3ee](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a5fe3ee110e307e8c73c83f9488097a4229db659))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.20.0

## [0.19.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.18.0...pipeline-cli-v0.19.0) (2026-09-05)


### Features

* wire nonce injection into reviewer dispatch (AISDLC-573) ([#996](https://github.com/ai-sdlc-framework/ai-sdlc/issues/996)) ([575cb69](https://github.com/ai-sdlc-framework/ai-sdlc/commit/575cb69b28435358a63211c43e8b4f8ccce4520e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.19.0

## [0.18.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.17.2...pipeline-cli-v0.18.0) (2026-09-05)


### Features

* bind attestation leaf to reviewer's harness transcript, sign-time-only (AISDLC-570) ([#993](https://github.com/ai-sdlc-framework/ai-sdlc/issues/993)) ([be02c44](https://github.com/ai-sdlc-framework/ai-sdlc/commit/be02c44280605532b95468256d5b84899c86798f))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.18.0

## [0.17.2](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.17.1...pipeline-cli-v0.17.2) (2026-09-05)


### Bug Fixes

* bind verdictClass independent to reviewer role, not just timing (AISDLC-572) ([#990](https://github.com/ai-sdlc-framework/ai-sdlc/issues/990)) ([708abc6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/708abc6cdc8ac6c18e9906a5232990805cef1cb8))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.17.2

## [0.17.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.17.0...pipeline-cli-v0.17.1) (2026-09-04)


### Bug Fixes

* register SubagentStart hook in canonical marketplace manifest (AISDLC-571) ([#988](https://github.com/ai-sdlc-framework/ai-sdlc/issues/988)) ([bf37c2b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bf37c2b437d789094733e19527ddbcd52f96fc73))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.17.1

## [0.17.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.16.0...pipeline-cli-v0.17.0) (2026-09-04)


### Features

* add verdictClass trust class to v6 attestation leaves (AISDLC-568) ([#986](https://github.com/ai-sdlc-framework/ai-sdlc/issues/986)) ([338df4e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/338df4e362cf61c985d8afb16aff7d6e14fce3ee))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.17.0

## [0.16.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.15.0...pipeline-cli-v0.16.0) (2026-09-04)


### Features

* configurable .github/workflows blocking + worktree isolation (AISDLC-567) ([#982](https://github.com/ai-sdlc-framework/ai-sdlc/issues/982)) ([880538f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/880538f615e923c5e7ad005a42bf3a6e2bab1e05))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.16.0

## [0.15.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.14.0...pipeline-cli-v0.15.0) (2026-09-04)


### Bug Fixes

* populate DoR Gate 7 declared-dependency refs from frontmatter (AISDLC-563) ([#969](https://github.com/ai-sdlc-framework/ai-sdlc/issues/969)) ([73ed370](https://github.com/ai-sdlc-framework/ai-sdlc/commit/73ed370b4f2fb5615f5a02a96c782409d13107d0))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.15.0

## [0.14.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.13.0...pipeline-cli-v0.14.0) (2026-07-29)


### Features

* **orchestrator:** dispatch→merge lifecycle profiling instrumentation (AISDLC-493) ([#909](https://github.com/ai-sdlc-framework/ai-sdlc/issues/909)) ([906f53a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/906f53a9ae2a05389b623873f58e0642de4d1578))


### Bug Fixes

* de-flake capture.test.ts against-current-pr graceful fallback (AISDLC-533) ([#902](https://github.com/ai-sdlc-framework/ai-sdlc/issues/902)) ([40d652f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/40d652f1a15e36600357d5f8efc4e6519a6f826d))
* **security:** resolve CodeQL source-code findings — ReDoS, cmd-injection, sanitization (AISDLC-535) ([#913](https://github.com/ai-sdlc-framework/ai-sdlc/issues/913)) ([64f0165](https://github.com/ai-sdlc-framework/ai-sdlc/commit/64f016554ee1cea21cef4ca86c89af1332dd9df9))
* stop pipeline-cli test runs leaving _artifacts/ and mutating classifier-corpus (AISDLC-518) ([#907](https://github.com/ai-sdlc-framework/ai-sdlc/issues/907)) ([bd5605e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bd5605e904d2cddc1419f0513ee47b137379973f))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.14.0

## [0.13.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.12.0...pipeline-cli-v0.13.0) (2026-06-10)


### Features

* AISDLC-480 surface dispatched-session decisions to Decision Catalog (async escape hatch) ([#830](https://github.com/ai-sdlc-framework/ai-sdlc/issues/830)) ([80cd5a7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/80cd5a7efb5a336be15aa310a5b2ae8075dc6c55))
* AISDLC-481 dispatch-session heartbeat reaper + cancel back-channel (v1 cancel-only) ([#827](https://github.com/ai-sdlc-framework/ai-sdlc/issues/827)) ([9adc050](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9adc0502d748770591e0af956027c8ff9c188e1f))
* AISDLC-483 default code/test review to Codex harness (cost control) ([#826](https://github.com/ai-sdlc-framework/ai-sdlc/issues/826)) ([6ff5c39](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6ff5c392d9e0c639e60d67b790be56b167841d2e))
* **ci:** wire RFC-0043 AQ2 InferenceProxy in sandbox-run (AISDLC-520) ([#868](https://github.com/ai-sdlc-framework/ai-sdlc/issues/868)) ([b23d87d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b23d87d4a3acaa296cf881c36e9f3335f3f011ee))
* cli-decisions priority/timebox/resolve/auto-expire — AISDLC-463 core slice ([#797](https://github.com/ai-sdlc-framework/ai-sdlc/issues/797)) ([631d6de](https://github.com/ai-sdlc-framework/ai-sdlc/commit/631d6de22b208f382284887d107e634385d6b123))
* inference.local credential-withholding proxy (AISDLC-510) ([#858](https://github.com/ai-sdlc-framework/ai-sdlc/issues/858)) ([19f3583](https://github.com/ai-sdlc-framework/ai-sdlc/commit/19f358306987b35dac281233935af2e416a6a827))
* **orchestrator:** AISDLC-449 reverify cached blockers before extending passive heartbeat ([#804](https://github.com/ai-sdlc-framework/ai-sdlc/issues/804)) ([93c3671](https://github.com/ai-sdlc-framework/ai-sdlc/commit/93c3671fcd6701106538875d02d973f5e55af981))
* **orchestrator:** instrument parallel-dispatch profiling (AISDLC-479) ([#774](https://github.com/ai-sdlc-framework/ai-sdlc/issues/774)) ([424372e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/424372e06213ab295c0c592a6a371d79fd60293e))
* real DockerSandboxDriver — isolation, enforcement, teardown (AISDLC-508) ([#857](https://github.com/ai-sdlc-framework/ai-sdlc/issues/857)) ([5d01aad](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5d01aad169beb5079c55f637a2cee5421512985a))
* rfc-0043 phase 1 — trust classifier + AST gate + drift workflow (AISDLC-497) ([#843](https://github.com/ai-sdlc-framework/ai-sdlc/issues/843)) ([a94dad8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a94dad812787474760c77f1293c32279a4686faa))
* rfc-0043 phase 2 — report schema + Zod validator + clean-room signer (AISDLC-498) ([#844](https://github.com/ai-sdlc-framework/ai-sdlc/issues/844)) ([e615cb0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e615cb056ecc629372b861c51da6314fdb5c8ce3))
* rfc-0043 phase 3 — sandbox runner + driver abstraction + resource limits (AISDLC-499) ([#845](https://github.com/ai-sdlc-framework/ai-sdlc/issues/845)) ([7eeced5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7eeced5d9847cd6bb0d0588d9cd4d8f592a33b68))
* rfc-0043 phase 4 — hardened reviewer matrix + prompt-injection hardening (AISDLC-500) ([#846](https://github.com/ai-sdlc-framework/ai-sdlc/issues/846)) ([886d640](https://github.com/ai-sdlc-framework/ai-sdlc/commit/886d640c9a27b4a1e1d04217f742787c36164b65))
* rfc-0043 phase 5 — untrusted-pr-gate workflow + flag + degradation (AISDLC-501) ([#847](https://github.com/ai-sdlc-framework/ai-sdlc/issues/847)) ([5927c3d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5927c3d2cf7b839cdc35f97c2949862b558d777e))
* rfc-0043 phase 7 — differential test execution in sandbox (AISDLC-509) ([#859](https://github.com/ai-sdlc-framework/ai-sdlc/issues/859)) ([68b84a2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/68b84a24ba8a33a0a6b2ad5a87db66be4ad0a553))
* rfc-0043 phase 7 — in-sandbox reviewer execution + real verdicts (AISDLC-511) ([#860](https://github.com/ai-sdlc-framework/ai-sdlc/issues/860)) ([fd2ecde](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fd2ecde8ba5b899e3513f7de140a8352e417562a))
* rfc-0043 phase 7 integration glue and resolveModelClient hard error (AISDLC-512) ([#861](https://github.com/ai-sdlc-framework/ai-sdlc/issues/861)) ([44afbb2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/44afbb28791b84dc179bd106a35ddd6d09e111fc))


### Bug Fixes

* AISDLC-482 guard rm -rf on possibly-empty path vars (autonomous-run safety) ([#823](https://github.com/ai-sdlc-framework/ai-sdlc/issues/823)) ([afb54d9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/afb54d94fc6c86a66c7b1f7e1ef7e48abfafba4e))
* **ci:** AISDLC-475 remove per-SHA v6 attestation bridge — kill the re-sign loop ([#808](https://github.com/ai-sdlc-framework/ai-sdlc/issues/808)) ([e2f17ad](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e2f17ad5a3d2c6ea7faae4efefa2b0e921f72265))
* harden 17 ReDoS-prone regexes (CodeQL js/polynomial-redos) ([#820](https://github.com/ai-sdlc-framework/ai-sdlc/issues/820)) ([070864e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/070864e01bddd88d6fa3175cd80c59792b52318e))
* **orchestrator:** anchor **/ glob prefix to separator boundary (AISDLC-505) ([#855](https://github.com/ai-sdlc-framework/ai-sdlc/issues/855)) ([2ca1bc4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2ca1bc46deae1148542e5595b91759115483ac75))
* **orchestrator:** narrow DoR Gate 7 regex to dep-phrase + tracked-work-id pairs (AISDLC-457) ([#748](https://github.com/ai-sdlc-framework/ai-sdlc/issues/748)) ([4308763](https://github.com/ai-sdlc-framework/ai-sdlc/commit/430876332fa2d93d92cb88623eb9623c97ebd2fd))
* **RFC-0043:** port fork-proven UCVG AQ2 fixes to ai-sdlc main (AISDLC-522) ([#871](https://github.com/ai-sdlc-framework/ai-sdlc/issues/871)) ([d6010dd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d6010dd22acd25a8483e2272db9b42d1975817a2))
* **security:** harden command-injection sites (CodeQL js/shell-command-constructed-from-input) ([#812](https://github.com/ai-sdlc-framework/ai-sdlc/issues/812)) ([be944e9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/be944e92bd262172408223dbc999a9504e02e8fc))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.13.0

## [0.12.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.11.0...pipeline-cli-v0.12.0) (2026-05-29)


### Miscellaneous

* **pipeline-cli:** Synchronize node-packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.12.0

## [0.11.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.10.0...pipeline-cli-v0.11.0) (2026-05-28)


### Features

* add --timebox flag to cli-decisions for urgency escalation (AISDLC-447) ([#747](https://github.com/ai-sdlc-framework/ai-sdlc/issues/747)) ([efa0c82](https://github.com/ai-sdlc-framework/ai-sdlc/commit/efa0c8297b0ebf0a39e5913273949c0a15e84345))
* add /ai-sdlc execute-parallel tmux wrapper (AISDLC-462) ([#764](https://github.com/ai-sdlc-framework/ai-sdlc/issues/764)) ([dda8c5c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dda8c5c5edee0d29775c870f6226534ddc7582b7))
* add cli-compliance-audit export CLI + deterministic .tar.gz bundle (AISDLC-325) ([#651](https://github.com/ai-sdlc-framework/ai-sdlc/issues/651)) ([25feb30](https://github.com/ai-sdlc-framework/ai-sdlc/commit/25feb302de5f9c6cccecfbe6c66377ceb5d64067))
* ai-sdlc rfc init scaffold + framework-rfc template (AISDLC-327) ([#751](https://github.com/ai-sdlc-framework/ai-sdlc/issues/751)) ([0221d88](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0221d883b98b764cfa4d981fe64f8182c6e49a8b))
* allow orchestrator Codex spawner selection (AISDLC-326) ([#497](https://github.com/ai-sdlc-framework/ai-sdlc/issues/497)) ([b38f429](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b38f4292c971f0fd013a1f994e8676341aeca2f2))
* **ci:** content-address envelope filenames via git patch-id (AISDLC-398) ([#632](https://github.com/ai-sdlc-framework/ai-sdlc/issues/632)) ([b15e312](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b15e31238e25aad0c411dd863421458ae99ad5fe))
* **ci:** flaky-test convention + nightly workflow + pre-commit short-circuit (AISDLC-371 reopen) ([#561](https://github.com/ai-sdlc-framework/ai-sdlc/issues/561)) ([21e3f2d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/21e3f2d5a9d7aed7a475b49f7a87f831b2f9eb9c))
* **cli-deps:** RFC-0041 Phase 3.2 — recommendedWorkerKind annotation (AISDLC-377.5) ([#591](https://github.com/ai-sdlc-framework/ai-sdlc/issues/591)) ([724df65](https://github.com/ai-sdlc-framework/ai-sdlc/commit/724df65721318851763d276d1ecfd07ca3033400))
* **deps:** frontier dispatch-readiness rubric (AISDLC-451) ([#746](https://github.com/ai-sdlc-framework/ai-sdlc/issues/746)) ([af36f9f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/af36f9fdfec8ebcd4a22f4ef44dd3a5276975d28))
* **deps:** promote AI_SDLC_DEPS_COMPOSITION default-ON (AISDLC-410) ([#642](https://github.com/ai-sdlc-framework/ai-sdlc/issues/642)) ([154639b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/154639ba182066beb193ee83b10d6b0528ad9976))
* **dispatch:** RFC-0041 Phase 1.5 — iteration mechanism (Conductor-triggered, Worker-driven session resumption) [needs-human-attention] (AISDLC-377.2) ([#586](https://github.com/ai-sdlc-framework/ai-sdlc/issues/586)) ([8dfcfa0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8dfcfa03a6de7e6d6158c4780f233aba2296c2f7))
* **docs:** agentic scope-creep prevention guardrails (AISDLC-308) ([#630](https://github.com/ai-sdlc-framework/ai-sdlc/issues/630)) ([705fef8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/705fef8da784a890c5885547be81e262e7ea4c5b))
* **docs:** prohibit subagent inline OQ resolution + add reviewer check (AISDLC-298) ([#540](https://github.com/ai-sdlc-framework/ai-sdlc/issues/540)) ([fb55bad](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fb55badb5c7fbf6cb2f38918baf30addb45df685))
* emit transcript leaves after reviewer runs (AISDLC-383.8) ([#602](https://github.com/ai-sdlc-framework/ai-sdlc/issues/602)) ([87fc52b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/87fc52b2b8f31270eba9a96aaff5e56640a27aca))
* **execute:** accept GH issue numbers (Option A: inline TaskSpec + sourceKind) (AISDLC-393, closes [#612](https://github.com/ai-sdlc-framework/ai-sdlc/issues/612)) ([#620](https://github.com/ai-sdlc-framework/ai-sdlc/issues/620)) ([ca72663](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ca726635122417a890c29a5be2a72852164f7e8d))
* **hooks:** pre-push DoR gate (AISDLC-370) ([#565](https://github.com/ai-sdlc-framework/ai-sdlc/issues/565)) ([6814cdf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6814cdf21e3a077e14dacb2bd604cd1201fd5552))
* **orchestrator:** add --spawner claude (real shell-out to claude -p) (AISDLC-349) ([#510](https://github.com/ai-sdlc-framework/ai-sdlc/issues/510)) ([36eeac2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/36eeac2cb9d1a4e9ba698761f46bc8a45aaf2194))
* **orchestrator:** add compliance-posture wizard step to ai-sdlc init (AISDLC-324) ([#546](https://github.com/ai-sdlc-framework/ai-sdlc/issues/546)) ([dbeaac2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dbeaac229555dbc5ba79099f1c158bb00fd42fae))
* **orchestrator:** add CopilotHarnessAdapter and --spawner copilot resolver (AISDLC-429.2) ([#740](https://github.com/ai-sdlc-framework/ai-sdlc/issues/740)) ([932db71](https://github.com/ai-sdlc-framework/ai-sdlc/commit/932db7132869ed78466ac84d11f8af0b251d9164))
* **orchestrator:** add HC_cost admission channel per RFC-0009 §7.4 (AISDLC-318) ([#649](https://github.com/ai-sdlc-framework/ai-sdlc/issues/649)) ([c7e1a4e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c7e1a4ef5e2097bb4ea66289a508086e2e28bb94))
* **orchestrator:** add JSONL vector storage + cli-embedding-gc (AISDLC-338) ([#660](https://github.com/ai-sdlc-framework/ai-sdlc/issues/660)) ([3f4d9d4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3f4d9d438bccb92f565dd0989cf7a68bfe61fbda))
* **orchestrator:** add resume-from-draft + rework-pr recovery paths (AISDLC-273) ([#489](https://github.com/ai-sdlc-framework/ai-sdlc/issues/489)) ([39acbcb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/39acbcb4fd44650cbbbeace5bbaf2e6772998bac))
* **orchestrator:** ci-triggered PR conflict-resolver agent (AISDLC-460) ([#761](https://github.com/ai-sdlc-framework/ai-sdlc/issues/761)) ([f84c3e1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f84c3e186c8b9feb824fa64b1e4edd6925d8b711))
* **orchestrator:** cli-embedding-bump + stale-vector + deprecation lifecycle (AISDLC-339) ([#688](https://github.com/ai-sdlc-framework/ai-sdlc/issues/688)) ([a953222](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a9532224aa55f9743b5ab3763f96310750baf231))
* **orchestrator:** decisions-pending TUI pane + multi-surface notify (AISDLC-292) ([#541](https://github.com/ai-sdlc-framework/ai-sdlc/issues/541)) ([86facd2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/86facd2eca7006ee302e7704e645e946995d87b1))
* **orchestrator:** default spawner = claude + ANTHROPIC_API_KEY warning (AISDLC-352) ([#532](https://github.com/ai-sdlc-framework/ai-sdlc/issues/532)) ([7863ca2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7863ca2e41a3aaeb2ec8ebabf9bf6e7eeee40daf))
* **orchestrator:** flip v6 attestation default-ON (AISDLC-409) ([#641](https://github.com/ai-sdlc-framework/ai-sdlc/issues/641)) ([1640698](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1640698a36634ba31f0521ac449dbcae3943e3d0))
* **orchestrator:** harden estimation log + cache for Phase-5 concurrency (AISDLC-328) ([#661](https://github.com/ai-sdlc-framework/ai-sdlc/issues/661)) ([8f55cb7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8f55cb7cf86fe0c38637cb710ef7d1ccea1b4044))
* **orchestrator:** Pattern X — dev pushes, Conductor reconciles (AISDLC-396) ([#621](https://github.com/ai-sdlc-framework/ai-sdlc/issues/621)) ([dae8a58](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dae8a588739c81c6a645f26a2c903da692c70609))
* **orchestrator:** promote AI_SDLC_AUTONOMOUS_ORCHESTRATOR default-ON (AISDLC-411) ([#644](https://github.com/ai-sdlc-framework/ai-sdlc/issues/644)) ([4fa6041](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4fa604171768228d54497aa7a250cae5ccf0a1c5))
* **orchestrator:** prune stale parent debris when task ID in completed (AISDLC-446) ([#735](https://github.com/ai-sdlc-framework/ai-sdlc/issues/735)) ([9a7f4b5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9a7f4b5c7476088abab3e6e4c8b18a3bfe66bbd6))
* **orchestrator:** reconcile sub-tick + reviewer-pass cache (AISDLC-418) ([#662](https://github.com/ai-sdlc-framework/ai-sdlc/issues/662)) ([8bbb777](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8bbb77796b30fd40b9f2686c8964df384cf0c958))
* **orchestrator:** RFC-0016 Phase 4 — Stage B LLM tie-breaker + Q5 ensemble (AISDLC-282) ([#514](https://github.com/ai-sdlc-framework/ai-sdlc/issues/514)) ([53efd12](https://github.com/ai-sdlc-framework/ai-sdlc/commit/53efd12c2707f9d47083f7d22a4623f376e39abf))
* **orchestrator:** rfc-0016 phase 5 — per-class bias + 3-state token + pr-comment (AISDLC-283) ([#522](https://github.com/ai-sdlc-framework/ai-sdlc/issues/522)) ([c76c443](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c76c44303e248b671fef2b344f61aa9e9d71b9d8))
* **orchestrator:** rfc-0025 phase 5 coverage-gap + determinism + op-time-cost (AISDLC-306) ([#665](https://github.com/ai-sdlc-framework/ai-sdlc/issues/665)) ([d0e5307](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d0e5307ee6a560ecb5a29cf50f85e6b7da855c79))
* **orchestrator:** RFC-0025 refit phase 1 — quality monitoring substrate salvage (AISDLC-302) ([#550](https://github.com/ai-sdlc-framework/ai-sdlc/issues/550)) ([aeb5de9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/aeb5de995a999d9e21474a61fc02d1422940d2c5))
* **orchestrator:** rfc-0036 phase 4 — cli-import-spec spec-kit bridge (AISDLC-329) ([#668](https://github.com/ai-sdlc-framework/ai-sdlc/issues/668)) ([f935954](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f935954c817d1bd41125ede01e58267436affc1b))
* **orchestrator:** rfc-0036 phase 5 dor gate at import (AISDLC-330) ([#670](https://github.com/ai-sdlc-framework/ai-sdlc/issues/670)) ([2520a13](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2520a132d0c7c0c6a28747885ac002e94f3f4d9e))
* **orchestrator:** RFC-0041 Phase 2 — supervisor daemon + claude-p-shell Worker (AISDLC-377.3) ([#588](https://github.com/ai-sdlc-framework/ai-sdlc/issues/588)) ([e14bbc9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e14bbc9e8d5b54695da0d6adf5069a9315e33b30))
* **orchestrator:** warn on legacy --spawner claude-cli (AISDLC-377.4) ([#590](https://github.com/ai-sdlc-framework/ai-sdlc/issues/590)) ([c44fc87](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c44fc87425383869eea131f3a897f92572ce2af1))
* **orchestrator:** wire --spawner copilot through umbrella + operator docs (AISDLC-429.3) ([#759](https://github.com/ai-sdlc-framework/ai-sdlc/issues/759)) ([7430cd6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7430cd635c9922850dde583e6615896d24f9311d))
* **orchestrator:** wire emitDorDecisions into DorReadiness filter (AISDLC-395) ([#616](https://github.com/ai-sdlc-framework/ai-sdlc/issues/616)) ([6c82370](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c823706b2b3fb97784e28938447b10e8d480a44))
* **orchestrator:** wire RFC-0019 phase 4 pipeline schema + embedding load (AISDLC-340) ([#690](https://github.com/ai-sdlc-framework/ai-sdlc/issues/690)) ([cd8425f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cd8425fc0d4163d87ec21d9e67be28febe51ae58))
* Phase 1 Merkle leaf index + root computation (AISDLC-383.2) ([#594](https://github.com/ai-sdlc-framework/ai-sdlc/issues/594)) ([ef183d7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ef183d7a13d51d5840372efc616406c6ea460655))
* Phase 1 transcript capture in reviewer subagents (AISDLC-383.1) ([#593](https://github.com/ai-sdlc-framework/ai-sdlc/issues/593)) ([bc55b5c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bc55b5c5c2c5dd72f7840005f1171748a51390c4))
* **pipeline-cli:** RFC-0035 Phase 1 — Decision resource schema + cli-decisions {list, show, add} (AISDLC-285) ([#504](https://github.com/ai-sdlc-framework/ai-sdlc/issues/504)) ([019cdfe](https://github.com/ai-sdlc-framework/ai-sdlc/commit/019cdfe265a3301580c003c06a792d6e1ef89c03))
* **quality:** RFC-0025 refit phase 3 — multi-window recurrence + first-capture MTTR (AISDLC-304) ([#566](https://github.com/ai-sdlc-framework/ai-sdlc/issues/566)) ([a084c68](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a084c68122fe259fc86180e34a69b06259dc4141))
* RFC-0011 DoR upstream-OQ gate (AISDLC-296) ([#507](https://github.com/ai-sdlc-framework/ai-sdlc/issues/507)) ([8332994](https://github.com/ai-sdlc-framework/ai-sdlc/commit/83329947a4fa0987968a06d7ca99b72945c5a725))
* RFC-0016 Phase 1 — Stage A signals + class-default fallback (AISDLC-279) ([#495](https://github.com/ai-sdlc-framework/ai-sdlc/issues/495)) ([5c8dd02](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5c8dd02163f81e00ba439eb00ef4acaf6d997661))
* RFC-0016 Phase 2 — estimate log writer + class cache (AISDLC-280) ([#498](https://github.com/ai-sdlc-framework/ai-sdlc/issues/498)) ([023e845](https://github.com/ai-sdlc-framework/ai-sdlc/commit/023e8454479ad452e19ba4273f8fab958e8f7f1f))
* RFC-0016 Phase 3 — measurement + monthly-rotated calibration writer (AISDLC-281) ([#508](https://github.com/ai-sdlc-framework/ai-sdlc/issues/508)) ([bedec2e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bedec2e3c0b40cf097ad9f05fc27b8d444016619))
* rfc-0016 phase 6 — soak + drift detection + class proposals (AISDLC-284) ([#524](https://github.com/ai-sdlc-framework/ai-sdlc/issues/524)) ([986895a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/986895a57f3d297ed6d5edd7a1838086d121edd1))
* RFC-0024 refit phase 1 — draft capture state machine + tiered deletion (AISDLC-320) ([#549](https://github.com/ai-sdlc-framework/ai-sdlc/issues/549)) ([0cf19ed](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0cf19edac71d64e8bf7f48269c6620e8ba0b6387))
* RFC-0024 Refit Phase 2 — Shared classifier substrate (AISDLC-321) ([#669](https://github.com/ai-sdlc-framework/ai-sdlc/issues/669)) ([086449f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/086449fbf0c93a27e35ca008dac0e204da434d43))
* rfc-0024 refit phase 3 threshold-gated triage + severity (AISDLC-275) ([#675](https://github.com/ai-sdlc-framework/ai-sdlc/issues/675)) ([84a2750](https://github.com/ai-sdlc-framework/ai-sdlc/commit/84a27506dde1e92093261a45b1242d7ff8d96351))
* rfc-0024 refit phase 4 — pr-comment auto-classifier + bidirectional sync (AISDLC-276) ([#687](https://github.com/ai-sdlc-framework/ai-sdlc/issues/687)) ([61ca469](https://github.com/ai-sdlc-framework/ai-sdlc/commit/61ca4690553b9028d0461d61dc83cf895742389e))
* rfc-0024 refit phase 5 — dor-classifier integration (AISDLC-277) ([#694](https://github.com/ai-sdlc-framework/ai-sdlc/issues/694)) ([b22fc38](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b22fc384be964acc340090abbd94c676f546f104))
* rfc-0025 phase 2 confidence-bucketed classifier (AISDLC-303) ([#672](https://github.com/ai-sdlc-framework/ai-sdlc/issues/672)) ([4552c9f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4552c9fc5cb605bfc68f8f91d23a2c1c6c6143bd))
* rfc-0025 phase 4 suggest-only attribution + config schema (AISDLC-305) ([#676](https://github.com/ai-sdlc-framework/ai-sdlc/issues/676)) ([e8c5d75](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e8c5d75befdaad9735ec17d63e7887b1f51d4da7))
* RFC-0035 phase 2 — stage-a scorer and dep-graph blast-radius (AISDLC-286) ([#512](https://github.com/ai-sdlc-framework/ai-sdlc/issues/512)) ([d926466](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d926466cb4f6f2b41055f45cf21e295b080d76b0))
* rfc-0035 phase 3 — stage B rubric scorer + actor routing (AISDLC-287) ([#521](https://github.com/ai-sdlc-framework/ai-sdlc/issues/521)) ([d2a9eb4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d2a9eb4f7dda662b85bc708839a28b3560204777))
* ship cli-rfc index for adopter RFC ↔ Decision Catalog cross-ref (AISDLC-334) ([#693](https://github.com/ai-sdlc-framework/ai-sdlc/issues/693)) ([4c39eaf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4c39eafd7472a8c25589525a5ea5fbb9dcde1801))
* ship rfc-0025 phase 6 upstream reporting and namespace enforce (AISDLC-307) ([#569](https://github.com/ai-sdlc-framework/ai-sdlc/issues/569)) ([2ffb846](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2ffb846260294737ad641c269ab9763df76f764c))
* **spec:** add backlog-task.v1.schema.json with optional specRef field (AISDLC-444) ([#729](https://github.com/ai-sdlc-framework/ai-sdlc/issues/729)) ([d6d0ce4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d6d0ce4f816dae179a347212e7ca2ac9651b178d))
* **spec:** add dispatch board protocol + in-session-agent worker (AISDLC-377.1) ([#576](https://github.com/ai-sdlc-framework/ai-sdlc/issues/576)) ([0685b95](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0685b9512661fb6c9fe29b41dc6f70216b7a345c))
* **spec:** phase 7 decision-catalog capacity + fatigue (AISDLC-291) ([#689](https://github.com/ai-sdlc-framework/ai-sdlc/issues/689)) ([42d9a6e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/42d9a6e73428711abfd07bc9392aca98018d76cb))
* **spec:** render RFC-0035 Phase 6 decision support surface (AISDLC-290) ([#681](https://github.com/ai-sdlc-framework/ai-sdlc/issues/681)) ([81c7871](https://github.com/ai-sdlc-framework/ai-sdlc/commit/81c7871f895cf3b3cdef03e1814d2ec946daf798))
* **spec:** rfc-0024 refit phase 6 — §15.1 lifecycle defaults + oq-6 + oq-9 (AISDLC-278) ([#739](https://github.com/ai-sdlc-framework/ai-sdlc/issues/739)) ([d39b285](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d39b285e1960a4e38865009437fa089b9a8d1661))
* **spec:** rfc-0035 phase 10 — research subagent + visual graphs (AISDLC-294) ([#757](https://github.com/ai-sdlc-framework/ai-sdlc/issues/757)) ([e012766](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e0127663f45521c519207d7eebfef39de3b9b8fb))
* **spec:** rfc-0035 phase 5 — stage c llm classifier + corpus (AISDLC-289) ([#673](https://github.com/ai-sdlc-framework/ai-sdlc/issues/673)) ([4745f93](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4745f93acd0cbcc884f2354f8fae215656aa866b))
* **spec:** rfc-0035 phase 9 override-driven calibration loop (AISDLC-293) ([#677](https://github.com/ai-sdlc-framework/ai-sdlc/issues/677)) ([14f44f9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/14f44f9ac517bed49e9a005730b311a92f38d93c))
* **spec:** rfc-0036 phase 6 import-spec reconcile drift handling (AISDLC-331) ([#674](https://github.com/ai-sdlc-framework/ai-sdlc/issues/674)) ([30435ac](https://github.com/ai-sdlc-framework/ai-sdlc/commit/30435ac835f616a54b810b391664229b7fe3d165))
* **spec:** split RFC requires/assumes dependency semantics (AISDLC-311) ([#684](https://github.com/ai-sdlc-framework/ai-sdlc/issues/684)) ([c2b9200](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c2b9200b9a14d4845ecb8703dc7ff6b571471e08))
* v6 envelope schema + signer (RFC-0042 phase 2) (AISDLC-383.3) ([#598](https://github.com/ai-sdlc-framework/ai-sdlc/issues/598)) ([666858d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/666858d89a7f7149dde5d1ab63296fe3568d7be2))
* wire rfc-0011 dor clarification rounds into decision catalog (AISDLC-288) ([#511](https://github.com/ai-sdlc-framework/ai-sdlc/issues/511)) ([bec9699](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bec96993f13e450013ffe48518a21fbcf6a1242e))


### Bug Fixes

* **attestation:** exclude transcript-leaves/ from patch-id (AISDLC-422) ([#680](https://github.com/ai-sdlc-framework/ai-sdlc/issues/680)) ([a42309e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a42309e8503996518785f38b3d76affd36d7f15a))
* **ci:** DoR ingress workflow fails the status check on violations (AISDLC-379) ([#625](https://github.com/ai-sdlc-framework/ai-sdlc/issues/625)) ([1aee660](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1aee660d1a3014b71b7558c54e6239e4b562b78e))
* **ci:** v5 attestation rebase-fragility + queue/orchestration robustness (AISDLC-369) ([#559](https://github.com/ai-sdlc-framework/ai-sdlc/issues/559)) ([9c7d01c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9c7d01c15a29bd7094c38dd010eec73d83df82db))
* drop compliance-audit manifest self-sha + validate regime + honest AC-8 test (AISDLC-416) ([#664](https://github.com/ai-sdlc-framework/ai-sdlc/issues/664)) ([8b0312a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b0312aa3fc22c7769b5b1cebe342d943323d6b9))
* harden Codex spawn bridge output handling ([#500](https://github.com/ai-sdlc-framework/ai-sdlc/issues/500)) ([42ed716](https://github.com/ai-sdlc-framework/ai-sdlc/commit/42ed7160152b99884225873f65186d9559a8d4ea))
* **orchestrator:** add OpenPullRequestExists filter to close deadlock (AISDLC-361) ([#534](https://github.com/ai-sdlc-framework/ai-sdlc/issues/534)) ([09d78be](https://github.com/ai-sdlc-framework/ai-sdlc/commit/09d78be549eb5cab6d2ba7289183d0bdf100a4ee))
* **orchestrator:** address PR [#576](https://github.com/ai-sdlc-framework/ai-sdlc/issues/576) unaddressed majors + file AISDLC-380 governance task (AISDLC-377.1) ([#577](https://github.com/ai-sdlc-framework/ai-sdlc/issues/577)) ([87aab49](https://github.com/ai-sdlc-framework/ai-sdlc/commit/87aab494b340e43c38d0dfc64e3d5d0943cd1ba0))
* **orchestrator:** auto-rearm after force-push + branch-slug helper (AISDLC-356) ([#533](https://github.com/ai-sdlc-framework/ai-sdlc/issues/533)) ([6a36c62](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6a36c62deb4c233bda989bea952b8fbf42188670))
* **orchestrator:** parent-must-be-on-main guard in state check + loop tick (AISDLC-358) ([#528](https://github.com/ai-sdlc-framework/ai-sdlc/issues/528)) ([f4a48b7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f4a48b7625dc3eb03bb3b26395442ba087f857bf))
* **orchestrator:** parseClaudeOutput strips markdown fences + extracts embedded JSON (AISDLC-351) ([#515](https://github.com/ai-sdlc-framework/ai-sdlc/issues/515)) ([a03dd41](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a03dd416112c12dbcbc6cd2ccea548133fe0a0b2))
* **orchestrator:** pipeline error propagation + PR auto-promote + gh PATH detection (AISDLC-354) ([#531](https://github.com/ai-sdlc-framework/ai-sdlc/issues/531)) ([b365b2b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b365b2bcbd701e14e39f5b0b6fb1777d6b9cdd56))
* **orchestrator:** resume-from-draft stale verdict + verdict shape + degenerate retry (AISDLC-355) ([#527](https://github.com/ai-sdlc-framework/ai-sdlc/issues/527)) ([117f4b9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/117f4b9f33b23b3df4c4ffdea6aa32c43a6416fb))
* **orchestrator:** scrub GIT_DIR/GIT_WORK_TREE/GIT_INDEX_FILE in checkpoint.ts production git calls (AISDLC-260) ([#461](https://github.com/ai-sdlc-framework/ai-sdlc/issues/461)) ([af8c8ca](https://github.com/ai-sdlc-framework/ai-sdlc/commit/af8c8ca59814cf23d5cb6b53d49038955359293e))
* **orchestrator:** skip parent-branch-guard in GH merge-queue probe (AISDLC-363) ([#537](https://github.com/ai-sdlc-framework/ai-sdlc/issues/537)) ([bfe412d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bfe412d47c3d3fbf78a3387efea62561d7818659))
* **reference:** handle loader-private YAML kinds without false-positive warnings (AISDLC-265) ([#474](https://github.com/ai-sdlc-framework/ai-sdlc/issues/474)) ([e51029c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e51029c0da04ac4ef6025281579361470e2039ff))
* **spec:** per-patch-id transcript-leaves files (AISDLC-421) ([#679](https://github.com/ai-sdlc-framework/ai-sdlc/issues/679)) ([c626459](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c626459b39a29dd3984ceaa09d73632df8784fa5))
* **tui:** align CRITICAL PATH + OPERATOR THROUGHPUT panel borders (AISDLC-259) ([#459](https://github.com/ai-sdlc-framework/ai-sdlc/issues/459)) ([4326a80](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4326a800967158f3807ea778d8259e7f607246b7))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.11.0

## [0.10.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/pipeline-cli-v0.1.0...pipeline-cli-v0.10.0) (2026-05-11)


### Features

* add ai-sdlc-pipeline execute umbrella subcommand for end-to-end dispatch (AISDLC-182) ([b980987](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b980987aef8acc139aeb953b2d7d83de206123b1))
* add DoR ingress shims + idempotent comment loop + staleness (AISDLC-115.4) ([f6178b2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f6178b27ed5198ffd5461a4e6a47f5f99b95318b))
* add Stage B LLM-evaluator + composite Stage A+B refinement reviewer (AISDLC-115.3) ([27a596f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/27a596f1c8cfdb1f1b12495d4cb1454cd4c6142f))
* add Step 0.5 to auto-sync untracked parent task files (AISDLC-217) ([#370](https://github.com/ai-sdlc-framework/ai-sdlc/issues/370)) ([473856c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/473856ce66b2d469b2096d67bf5c56701f1209e5))
* atomic Codex task completion + duplicate-detection gate (AISDLC-203) ([#346](https://github.com/ai-sdlc-framework/ai-sdlc/issues/346)) ([05f65a1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/05f65a11adb45b6e8a0495da0d38de447ab0914c))
* **ci:** add canonical codex-spawn-agent-bridge.mjs for --spawner codex (AISDLC-251) ([#422](https://github.com/ai-sdlc-framework/ai-sdlc/issues/422)) ([c754f89](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c754f89f627c6df43e4ac07675315065040b9c2f))
* **ci:** cost-savers — skip CI reviewers on valid attestation + budget circuit breaker (AISDLC-147) ([136dae8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/136dae894f927f32303d0fe84e7c636894eb7407))
* **ci:** open PR as draft, sign envelope before ready (1 CI run per PR) (AISDLC-218) ([#376](https://github.com/ai-sdlc-framework/ai-sdlc/issues/376)) ([23d7e54](https://github.com/ai-sdlc-framework/ai-sdlc/commit/23d7e54e1add058855bce398d4fc65b4ad1d2802))
* **ci:** persist DoR calibration to artifacts + aggregator CLI (AISDLC-161) ([b8659ee](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b8659eebf79926b4a1a0ed25bb3823bdd3f9af2b))
* Codex harness adapter + Step 2 slug fallback (AISDLC-202.2) ([#402](https://github.com/ai-sdlc-framework/ai-sdlc/issues/402)) ([767f5f3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/767f5f329c4df331fd196d7483b91652a1625683))
* create @ai-sdlc/pipeline-cli package — RFC-0012 Phase 1 (AISDLC-100.1) ([14850ae](https://github.com/ai-sdlc-framework/ai-sdlc/commit/14850aefe33c668129c5d6aa4382ad5ef1ee3050))
* **dashboard:** add dor calibration page (AISDLC-162) ([a8f9ff9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a8f9ff91c26c49eb25c95a644c57e2a921a6f62c))
* **deps:** cli-deps dependency graph + dispatch frontier integration (AISDLC-117) ([dd5230f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dd5230f74f5a6d164eb31a50fc8f42523db50465))
* **deps:** cli-pr-unstick deterministic PR-blocker auto-resolver (AISDLC-139) ([edc44a3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/edc44a3dcce8481356ec4dac55a5039c25854558))
* **deps:** hmac integrity for incremental-review marker (AISDLC-146) ([35a7976](https://github.com/ai-sdlc-framework/ai-sdlc/commit/35a7976a25b8dbbd79c97232dca3721f24ef0519))
* **deps:** incremental review — skip/delta when contenthash unchanged (AISDLC-142) ([2f85444](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2f85444a129602d5552c35a007331daa515dab02))
* **deps:** rfc-0014 phase 1 deps snapshot artifact + GC + externalDependencies (AISDLC-166) ([e5d8fd6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e5d8fd610fb215ccc447d648801bd0b4919bcb76))
* **deps:** rfc-0014 phase 2 — depth-aware priority dispatcher (AISDLC-167.2) ([40b3b97](https://github.com/ai-sdlc-framework/ai-sdlc/commit/40b3b97ba19dc459a415b2c5811728e397eb9f33))
* **deps:** rfc-0014 phase 3 — DoR blast-radius surfacing (AISDLC-167.3) ([a0abb46](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a0abb46cc9e2e01e4f5c46857d995b6bb9f568ef))
* **deps:** rfc-0014 phase 4 — Slack digest + dashboard critical-path surfacing (AISDLC-167.4) ([45902c9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/45902c93c4de81094e9f07496b42b76e7e585868))
* **deps:** rfc-0014 phase 5 — soak corpus aggregator + hybrid promotion runbook (AISDLC-167.5) ([61189d8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/61189d896538919f21752a4392409a744d691f90))
* **deps:** rfc-0015 phase 1 — bare orchestrator loop (AISDLC-169.1) ([976b211](https://github.com/ai-sdlc-framework/ai-sdlc/commit/976b211e09af7eb1e7be950e74b4154c58704a4d))
* **deps:** rfc-0015 phase 2 — failure playbook (9 modes) (AISDLC-169.2) ([b8e7602](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b8e76023c1aa701765ff8547124d2266fe8342c6))
* **deps:** rfc-0015 phase 3 — pre-dispatch filter chain (AISDLC-169.3) ([1aecbcf](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1aecbcf95048dfcd54631b50c83229c31b9a18b4))
* **deps:** rfc-0015 phase 4 — events.jsonl writer + cli-status --orchestrator (AISDLC-169.4) ([26daa6f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/26daa6f71ee8c784ebafb93e9ff57e8cd5291d2c))
* **deps:** tessellated-platform shard naming for Gate 5 + regression test (AISDLC-115.8 partial) ([3fe06f8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3fe06f82c4480b7f7573aa42aeb09c72739cbb38))
* **deps:** wire conditional review classifier into Step 7 (AISDLC-141) ([69ba3d7](https://github.com/ai-sdlc-framework/ai-sdlc/commit/69ba3d7a2d65f9704f3d92e4473c487388cc9763))
* expand umbrella rollback to aborted + unknown-failure outcomes (AISDLC-191) ([f7d76ff](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f7d76ffbc0816a75816bab8cddba82cad34d9194))
* harden DoR SECRET_PATTERNS trailing-leak + key block (AISDLC-128) ([16af739](https://github.com/ai-sdlc-framework/ai-sdlc/commit/16af73942cb6535486ac6c454e3ba4210e67ccc1))
* implement ShellClaudeP + ClaudeCodeSDK SubagentSpawners (AISDLC-100.2) ([c1c9ed0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c1c9ed0e8bbf4455b0cf8011e9a5c383f84d771e))
* make @ai-sdlc/pipeline-cli publishable + register in release-please (AISDLC-100.8 prep) ([bf07e0e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bf07e0e614ecb364b7859023e49111bdd3903d23))
* **orchestrator:** add BlastRadiusOverlapFilter to dispatch admission chain (AISDLC-231) ([#425](https://github.com/ai-sdlc-framework/ai-sdlc/issues/425)) ([d05f8f5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d05f8f50755105ddb40bae6d81726373d7368d0d))
* **orchestrator:** add BlockedFilter admission gate + blocked frontmatter (AISDLC-223) ([#378](https://github.com/ai-sdlc-framework/ai-sdlc/issues/378)) ([b058407](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b0584072fd94ae0e8428352436fe680e8c1333c2))
* **orchestrator:** add claude-cli inline spawner (Option 3, AISDLC-198) ([#353](https://github.com/ai-sdlc-framework/ai-sdlc/issues/353)) ([4eaa21b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4eaa21baa2e93f8344c3277547aa82d4acbffa84))
* **orchestrator:** add DispatchabilityFilter for dispatchable:false frontmatter (AISDLC-243) ([#413](https://github.com/ai-sdlc-framework/ai-sdlc/issues/413)) ([8b93759](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b9375993336ec4e1c5d2f83c0e33d64619cb3b8))
* **orchestrator:** add phase + iteration discriminator to retry event (AISDLC-196) ([5dc3a7d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5dc3a7dc5a3d3be239d5d0258e5f2ea76c1a6bec))
* **orchestrator:** autonomous loop sweeps merged worktrees per tick (AISDLC-256) ([#433](https://github.com/ai-sdlc-framework/ai-sdlc/issues/433)) ([8d3b20d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8d3b20d489e7ccaeda8793b282f1464647d4687d))
* **orchestrator:** dor bypass + 3-round escalation (AISDLC-115.7) ([9af3ed3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9af3ed355082ed57df0ade0d1461f00834255fef))
* **orchestrator:** dor metrics + slack digest (AISDLC-115.6) ([421255b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/421255bb74af8f8a90140a3c558b605e17127ea7))
* **orchestrator:** harden Stage B prompt against fence-breakout prompt injection (AISDLC-121) ([8b660e3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8b660e31400abc0c3d6b1caecb647136deeaad9b))
* **orchestrator:** in-flight detection filter (AISDLC-227) ([#404](https://github.com/ai-sdlc-framework/ai-sdlc/issues/404)) ([c6669cb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c6669cb6330d308ab408a77a01cfd7e94978f970))
* **orchestrator:** inline spawner consumer bridge for /ai-sdlc orchestrator-tick (AISDLC-225) ([#390](https://github.com/ai-sdlc-framework/ai-sdlc/issues/390)) ([c5e5e3a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c5e5e3a1958a586379331af674737a64cdbc41c5))
* **orchestrator:** instrument spawner with stderr/exit-code/signal capture (AISDLC-239) ([#406](https://github.com/ai-sdlc-framework/ai-sdlc/issues/406)) ([dd85548](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dd85548d902f3373dc79a66c426009c58f476f95))
* **orchestrator:** late-rebase in Step 11 before push (AISDLC-232) ([#407](https://github.com/ai-sdlc-framework/ai-sdlc/issues/407)) ([296085c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/296085c9f18de9a022371df592b11aefb6b5e60d))
* **orchestrator:** mode switching + configuration browser TUI (AISDLC-178.5) ([#389](https://github.com/ai-sdlc-framework/ai-sdlc/issues/389)) ([d1da8f6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d1da8f6606a132ebede452e5ac690bd7b0f36dd3))
* **orchestrator:** pr critical-path ordering for the PRs pane (AISDLC-178.4.1) ([#386](https://github.com/ai-sdlc-framework/ai-sdlc/issues/386)) ([8558eb2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8558eb2d6eaddf601acb5a0dbc10b939308582a6))
* **orchestrator:** redact secrets in DoR calibration log + gitignore artifacts/ (AISDLC-122) ([8e9c328](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e9c3289ab760b4caa09855f54ef6423b40aa82a))
* **orchestrator:** resume from interrupted runs (AISDLC-242) ([#415](https://github.com/ai-sdlc-framework/ai-sdlc/issues/415)) ([b063657](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b063657f62c9082d5af795caba18a1e10ebde301))
* **orchestrator:** rfc-0011 phase 4 — definition-of-ready composition (AISDLC-115.5) ([6c0e997](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c0e9977f52405bb5d333b8e4e65d79f2f720715))
* **orchestrator:** rfc-0015 phase 5 chaos test + corpus aggregator (AISDLC-169.5) ([0dc03c6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0dc03c66e1d078530257df08e11b19587724d2e4))
* **orchestrator:** rfc-0023 phase 1 skeleton — cli-tui binary + Ink Overview Mode (AISDLC-178.1) ([2d723d2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2d723d2f16153313ed89421e10236e26cd23a3af))
* **orchestrator:** rfc-0023 phase 2 — TUI data sources + React hooks (AISDLC-178.2) ([7804a91](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7804a914afa0b4d25ced627600af3f1953479ea2))
* **orchestrator:** rfc-0023 phase 4 — PRs pane + Critical Path pane (AISDLC-178.4) ([#384](https://github.com/ai-sdlc-framework/ai-sdlc/issues/384)) ([e9488fc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e9488fc31c9ef56a1589f8c5ba819c56121784aa))
* **orchestrator:** rfc-0023 phase 6 — analytics pane + operator throughput (AISDLC-178.6) ([#392](https://github.com/ai-sdlc-framework/ai-sdlc/issues/392)) ([6c33fa6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c33fa655b135850edcefff2ee3f5f8925f6bf65))
* **orchestrator:** step 3 auto-cleans stale branches in autonomous mode (AISDLC-224) ([#377](https://github.com/ai-sdlc-framework/ai-sdlc/issues/377)) ([35892f5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/35892f5275eb97af622f6529d549d762a45c5826))
* **orchestrator:** tick invokes ai-sdlc-pipeline execute umbrella (AISDLC-229) ([#391](https://github.com/ai-sdlc-framework/ai-sdlc/issues/391)) ([14fd58f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/14fd58f7618f80a2fa49cffcb1ce093f2f709b85))
* **orchestrator:** tui corpus aggregator + hybrid promotion runbook (AISDLC-178.7) ([#434](https://github.com/ai-sdlc-framework/ai-sdlc/issues/434)) ([8cf9027](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8cf90273a82ca25aba5b5ae8be56a895b0cbdae1))
* phase 3 Blockers pane — decision-pending detection, sort, drill-down (AISDLC-178.3) ([#383](https://github.com/ai-sdlc-framework/ai-sdlc/issues/383)) ([342e9c4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/342e9c4be6a47fd82e93f3775afa7be2ccf99004))
* **pipeline-cli:** expand SECRET_PATTERNS with 9 new credential formats (AISDLC-126) ([2bbc6d5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2bbc6d5e7c37c870cd3af59810c25e3f8df91f7c))
* **pipeline-cli:** make publishable as @ai-sdlc/pipeline-cli npm package (AISDLC-245.1) ([#442](https://github.com/ai-sdlc-framework/ai-sdlc/issues/442)) ([a2f527a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a2f527a9752e315577d4d17142047ca8f422c3dd))
* **pipeline:** Step 0.5 reconciles path-mismatched task files (AISDLC-222) ([#432](https://github.com/ai-sdlc-framework/ai-sdlc/issues/432)) ([ed4e394](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ed4e39407e0d38dd15d19f801354a5f5d361c337))
* rfc-0011 phase 2a — deterministic stage A + test corpus (AISDLC-115.2) ([781ff3d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/781ff3db172e8b442b124cd4e7baec802f430e32))
* **spec:** attestation harness context + Codex finalization via MCP task_complete (AISDLC-202.3) ([#414](https://github.com/ai-sdlc-framework/ai-sdlc/issues/414)) ([c994a1b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c994a1bb476ddb9cee35de6c20b6d3bb01250f91))
* **spec:** make pipeline.yaml canonical; deprecate pipeline-backlog.yaml (AISDLC-245.5) ([#444](https://github.com/ai-sdlc-framework/ai-sdlc/issues/444)) ([281d139](https://github.com/ai-sdlc-framework/ai-sdlc/commit/281d1397400778f7dd90ff78ad24197303b6643f))
* width-pinned TUI snapshot test infrastructure (AISDLC-255) ([#436](https://github.com/ai-sdlc-framework/ai-sdlc/issues/436)) ([45acc50](https://github.com/ai-sdlc-framework/ai-sdlc/commit/45acc50fc96c7b114bb50febfccb9fa962feadb0))
* wire rollbackDispatch + drop inert flag in execute umbrella (AISDLC-182 iteration 2) ([9eccffd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9eccffdf5e62051ed46296df1c1dd95080cc892c))


### Bug Fixes

* address reviewer feedback for AISDLC-100.1 ([14767a1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/14767a158d44773b1224884708343c94362a24c9))
* atomicity hardening + input validation in completeTaskAtomically (AISDLC-209) ([#363](https://github.com/ai-sdlc-framework/ai-sdlc/issues/363)) ([b482d62](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b482d62fd1a750ec50fdb25a967c883c28b4ec88))
* **ci:** invoke pipeline-cli CLIs via node directly, not pnpm exec (AISDLC-156) ([a27ef13](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a27ef133830ec16cb3e878956b10a47b69d58a9c))
* **ci:** regular workflows short-circuit on docs-only merge_group, retire fallbacks (AISDLC-214) ([#358](https://github.com/ai-sdlc-framework/ai-sdlc/issues/358)) ([1398d0b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1398d0bb4ec14540c0c0867c68da7e75b183f2f9))
* **ci:** replace pnpm exec ai-sdlc-pipeline in dor-ingress (AISDLC-181) ([76ae77a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/76ae77ae48fd63b57d8f87139a3e00ad929a5d26))
* **ci:** shell-validate PRIOR_SHA after jq extraction (AISDLC-151) ([06ddd28](https://github.com/ai-sdlc-framework/ai-sdlc/commit/06ddd28e3c9a8d5525ba38daf8731a6d5cdfad3a))
* **deps:** budget classifier — detect budget exhaustion in valid-verdict findings (AISDLC-149) ([d89abb6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d89abb60b33b2fe1619454c175c5778111709595))
* **deps:** budget classifier — substring fallback uses whole stdout, not last line (AISDLC-154) ([87dd463](https://github.com/ai-sdlc-framework/ai-sdlc/commit/87dd463d2518b107faf189f190605d3c83447b24))
* **deps:** budget classifier — suppress when only NON-OK reviewers are budget-exhausted (AISDLC-157) ([98e9d9d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/98e9d9dcfa58d7cbb6e8cbc1d78d1a9dc62e9875))
* **deps:** cli-incremental-decide emits single-line JSON (AISDLC-142 round 3 — CRITICAL SKIP-path) ([887dbf8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/887dbf83f196a1b109ef6bfc841c377a1ae3d326))
* **deps:** cli-pr-unstick — gate forwards by parent + handle paginated runs (AISDLC-139) ([d4db863](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d4db8631d10a25007aeb9f256078d240099b0d98))
* **deps:** frontier CLI consults status field, not just file location (AISDLC-153) ([f0dfef4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f0dfef44c7c43a3711097e7284cd1fd99f79b358))
* **deps:** harden classifier — docs extension safelist + auth regex (AISDLC-145) ([fcc287f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fcc287fa534daeb03cf43d8e691d51922cf8c9cb))
* **deps:** incremental-review marker requires trusted author (AISDLC-142 round 2 — CRITICAL) ([eedc0df](https://github.com/ai-sdlc-framework/ai-sdlc/commit/eedc0df5ef42d546b87fe72135e715efdf72c765))
* **deps:** parse YAML frontmatter via js-yaml in slug computation (AISDLC-180) ([2754e7e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2754e7ef4df73a80422607b6743ef59edbe30a1a))
* make TUI hook tests await microtask flush (AISDLC-188) ([d06262b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d06262b7eafe716482fd3cf097b07b32a1ace521))
* **orchestrator:** add alt-screen buffer mode to cure TUI down-arrow content drift (AISDLC-236) ([#424](https://github.com/ai-sdlc-framework/ai-sdlc/issues/424)) ([8656a90](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8656a90b939c296fc9f78c8c8a5bca6e2383021f))
* **orchestrator:** auto-rebuild stale pipeline-cli/dist before tick (AISDLC-226) ([#410](https://github.com/ai-sdlc-framework/ai-sdlc/issues/410)) ([acc4d2d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/acc4d2d696bee91b4a8c4275b8e7a10bb66fa6f8))
* **orchestrator:** enforce dev subagent JSON contract with one retry on parse failure (AISDLC-176) ([28bc0ea](https://github.com/ai-sdlc-framework/ai-sdlc/commit/28bc0eae3dd9ecd3f7fc967d4e57e64cfbd92825))
* **orchestrator:** expand cleanup/rollback boundary to cover Step 3+ throws (AISDLC-200) ([#337](https://github.com/ai-sdlc-framework/ai-sdlc/issues/337)) ([886db3b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/886db3b714c32d3ca8aec9bcf08d7465f99e9a0a))
* **orchestrator:** filter orphan-parent tasks from frontier dispatch (AISDLC-175) ([cc024a8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cc024a863f82cb2463dfc175a16ecb71490272a8))
* **orchestrator:** fix TUI layout corruption on terminal resize (AISDLC-235) ([#417](https://github.com/ai-sdlc-framework/ai-sdlc/issues/417)) ([dbc1e3a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dbc1e3ab8beb9ba64e9c421de74100063d23f0ba))
* **orchestrator:** frontier resolver filters In Progress tasks (AISDLC-183) ([cfe4cfa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cfe4cfa9271c4a3a9546ba041ec0f846df7ec2a0))
* **orchestrator:** guard quarantine with isReallyStale() 4-signal check (AISDLC-228) ([#408](https://github.com/ai-sdlc-framework/ai-sdlc/issues/408)) ([6c7e916](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c7e916d5fa9a2640e98aef7047a2e1e06a61d69))
* **orchestrator:** harden checkpoint test fixtures against GIT_DIR env bleed (AISDLC-253) ([#429](https://github.com/ai-sdlc-framework/ai-sdlc/issues/429)) ([8ea17dc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8ea17dcad9782ee98fc13424dd8fb0f81bf4a356))
* **orchestrator:** rollback event payload + ms-precision quarantine refs (AISDLC-186) ([f8f7fe3](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f8f7fe38ba0f86680e6e7a3bd265f21634895774))
* **orchestrator:** rollback task status + sweep worktree on developer-failed (AISDLC-177) ([04ed1b1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/04ed1b15cf49d1bb89430b034004a267beed7446))
* **orchestrator:** step 4 beginTask targets worktree, not parent checkout (AISDLC-199) ([#336](https://github.com/ai-sdlc-framework/ai-sdlc/issues/336)) ([db8d492](https://github.com/ai-sdlc-framework/ai-sdlc/commit/db8d4929e16e48ee1c66099264a8c35d221d7ee3))
* **orchestrator:** tick reverts to legacy direct-spawner default until AISDLC-225 ships (AISDLC-240) ([#398](https://github.com/ai-sdlc-framework/ai-sdlc/issues/398)) ([32cf576](https://github.com/ai-sdlc-framework/ai-sdlc/commit/32cf5763c1aacb832600314a38fa4f5a70e76df3))
* **orchestrator:** track in-flight dispatches to prevent concurrent re-dispatch (AISDLC-179) ([df274e1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/df274e18a06a6969fa5d3c116fa2a13cc1a286a3))
* **orchestrator:** wire onDeveloperContractRetry through Step 9 iteration loop (AISDLC-184) ([3ad8475](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3ad84752077b2cf47d96cd969f36603c6d995f94))
* **orchestrator:** worktree mutex serializes git ops to prevent .git/config.lock races (AISDLC-241) ([#409](https://github.com/ai-sdlc-framework/ai-sdlc/issues/409)) ([1d0184b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1d0184b8aef246b68feba52e7b7b1178c60ef786))
* **pipeline-cli:** gh-pr-cache fast-recovery on transient failures (AISDLC-187) ([01d6a50](https://github.com/ai-sdlc-framework/ai-sdlc/commit/01d6a50c516dc0c40b1cc11659ce78deee725424))
* **pipeline-cli:** require explicit run for execute dispatch ([#328](https://github.com/ai-sdlc-framework/ai-sdlc/issues/328)) ([7f7ad3f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7f7ad3f4b7b7b13a40f76db42136160f6908b652))
* sweep squash-merged worktrees via --state all query (AISDLC-204) ([#349](https://github.com/ai-sdlc-framework/ai-sdlc/issues/349)) ([714606c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/714606c6334c53a38b0b48356e3da056cd154e4e))
* **tui:** remove hardcoded fixed-width dividers that overflow pane borders (AISDLC-254) ([#430](https://github.com/ai-sdlc-framework/ai-sdlc/issues/430)) ([658ed9b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/658ed9b7741f3b79ac332570b5aa11c6267b7b1c))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @ai-sdlc/reference bumped to 0.10.0
