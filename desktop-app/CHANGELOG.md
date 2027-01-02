# Changelog

## [0.7.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/desktop-app-v0.6.0...desktop-app-v0.7.0) (2027-01-02)


### Features

* an Extensions screen lists and shows what sessions load (AISDLC-1910) ([#4609](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4609)) ([b170d83](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b170d83b443c61feccce9f66db4b170603cf75f2))
* **desktop-app:** a running attempt shows its last activity and what it waits for (AISDLC-1906) ([#4628](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4628)) ([afe60cb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/afe60cba82bb3dc05f321e6f61e5563635d606ec))
* **desktop-app:** a Runs view shows the history and logs of each task run (AISDLC-1695.1) ([#4613](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4613)) ([5011746](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5011746f49b704e55d99da70a10a4b706c017b1c))

## [0.6.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/desktop-app-v0.5.0...desktop-app-v0.6.0) (2026-12-30)


### Features

* **ci:** every release carries a prebuilt control service (AISDLC-1848) ([#4349](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4349)) ([e7f29a5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e7f29a55ff54f17624cdf3c9db3a3c773cb7782d))
* **control-service:** the control service installs and runs on Windows (AISDLC-1849) ([#4368](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4368)) ([f1fc4c4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f1fc4c44cb2783716a0a3bf20ee2f6e379ebff06))
* **control-service:** the control service starts at login on Linux (AISDLC-1850) ([#4409](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4409)) ([8e5762d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e5762d88e7446ee418aaa9aa1e89d346cc38128))
* **desktop-app:** an agent uses the app like an operator and reports what is broken (AISDLC-1856) ([#4427](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4427)) ([936d4a9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/936d4a9780be7fb87c10e5fcc3144c8c4fd91843))
* **desktop-app:** the Plans screen shows progress and the next step (AISDLC-1843) ([#4351](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4351)) ([4589f28](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4589f2869ebfa4e7db056e51da1153f90372fb07))
* read decisions from the catalog and delete the copied entries (AISDLC-1884) ([#4428](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4428)) ([7cac686](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7cac68667a96aa44e02aee567b3933c7c5b22258))
* reviewers look at screenshots of the desktop app before a change to it lands (AISDLC-1855) ([#4423](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4423)) ([451decd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/451decde744988636a3fd8065985af086aec97f9))


### Bug Fixes

* **control-service:** resource charts keep their history after a service restart (AISDLC-1814) ([#4316](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4316)) ([93293cb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/93293cb68a5d044fb9538dd74df6e71c22006be1))
* **desktop-app:** decision, task and knowledge text reads correctly (AISDLC-1899) ([#4439](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4439)) ([d32ff9c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d32ff9cc6e6a6df4c8520a205f7e3b793c847b9c))
* **desktop-app:** opening a task and going back keeps the focus and the place (AISDLC-1898) ([#4479](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4479)) ([89fa516](https://github.com/ai-sdlc-framework/ai-sdlc/commit/89fa516c68730ae55ddc580f7319a80d407252d2))
* **desktop-app:** panes stay usable at narrow widths (AISDLC-1897) ([#4435](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4435)) ([c2a7564](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c2a756480151f6721bf54d5911ad2dffc4b159dd))
* **desktop-app:** Plans task rows stay in their box, the split is draggable and the reader uses the width (AISDLC-1853) ([#4378](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4378)) ([c22b915](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c22b9158d5308956eecbcd773262faaa4dcba4fc))
* **desktop-app:** the operator agent run states its real limits (AISDLC-1900) ([#4434](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4434)) ([fe88d91](https://github.com/ai-sdlc-framework/ai-sdlc/commit/fe88d916ae54667be0ff9c0425ff1c13de364abb))

## [0.5.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/desktop-app-v0.4.0...desktop-app-v0.5.0) (2026-12-28)


### Features

* **desktop-app:** a plan opens in a full width markdown reader (AISDLC-1816) ([#4289](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4289)) ([df857f1](https://github.com/ai-sdlc-framework/ai-sdlc/commit/df857f1fcb1d39d76ea5bfa5c110900889c02c52))
* **desktop-app:** memories open as readable text beside the list (AISDLC-1810) ([#4248](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4248)) ([b4aae1f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b4aae1fd58c2421953f5041fe4df801d1de32634))
* **desktop-app:** running sessions have a shortcut under Sessions in the menu (AISDLC-1811) ([#4304](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4304)) ([f928134](https://github.com/ai-sdlc-framework/ai-sdlc/commit/f9281343169c364b4d2cba4acb9168ab754ac9b8))
* **desktop-app:** the decision map shows settled decisions and leaves out alarms (AISDLC-1803) ([#4205](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4205)) ([cadbc88](https://github.com/ai-sdlc-framework/ai-sdlc/commit/cadbc88e08726b9fe8ce3cc23fc84d2101387e39))
* **desktop-app:** the Plans screen lists backlog documents from a configured folder (AISDLC-1801) ([#4234](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4234)) ([e50232f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e50232f9f541362ed9b6947462a5846ac360b8da))
* feat(desktop-app): transcript retention is set in the app and its disk use is watched (AISDLC-1815) ([#4295](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4295)) ([8ea4243](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8ea424398d8e5540d6960d9b493b388c6c05bcc4))
* **pipeline-cli:** the executor cap follows idle CPU instead of load average (AISDLC-1808) ([#4224](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4224)) ([6c5f067](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c5f06729a90be370a1c389d7555333cbdb90286))
* preview decision options and drill into linked decisions (AISDLC-1745) ([#4121](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4121)) ([6c661c9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6c661c9162372081846437db26c3a67996b58313))
* rebuild and restart the control service and desktop app when main changes (AISDLC-1768) ([#4150](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4150)) ([afaedcb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/afaedcb45fde2960da4b383295dc93c19f7e74b6))
* record the counter-argument of a recommendation and show it on the Decisions screen (AISDLC-1767) ([#4151](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4151)) ([7293664](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7293664eff21e7873d79d9a3ad0af4c7cee334e6))
* show the decision map and the best order to answer (AISDLC-1746) ([#4179](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4179)) ([1267b2a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1267b2a1227a7df50d532fc363a5d961b61f2e97))


### Bug Fixes

* **desktop-app:** a file diff opens under its own row in Worktrees (AISDLC-1812) ([#4252](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4252)) ([c4550b5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c4550b54d31d2523589c3165f110c01eea37f114))
* **desktop-app:** automatic alarms stand apart from decisions in the app (AISDLC-1829) ([#4296](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4296)) ([8eeab93](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8eeab93e420932b2951a3ce999c438e1b35eef21))
* **desktop-app:** list closed decisions by last change (AISDLC-1764) ([#4220](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4220)) ([7365cb2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/7365cb2df862134e191d73d2b3db81ea5132586b))
* **desktop-app:** the app window never scrolls as a whole (AISDLC-1813) ([#4257](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4257)) ([bbbbf10](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bbbbf1098dc50b8b484e568cd40125381dad8926))

## [0.4.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/desktop-app-v0.3.2...desktop-app-v0.4.0) (2026-12-26)


### Features

* **desktop-app:** add the resources view with live use, history and limits (AISDLC-1737) ([#4078](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4078)) ([4cf4436](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4cf44367a1d32592a062d8b98b1afb5ca09af4ff))
* **desktop-app:** switch plugins and MCP servers per role in Settings (AISDLC-1742) ([#4109](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4109)) ([c802369](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c8023699f1e1d04549d0bdeab2f0d698394a6fe5))
* every new decision has real options and a recommended one (AISDLC-1765) ([#4111](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4111)) ([c72b1b2](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c72b1b21eb8f4dd382ec3c40d60462733badaaa1))
* **pipeline-cli:** warn when resources near a limit or background jobs stop (AISDLC-1739) ([#4079](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4079)) ([34f4e4a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/34f4e4a25d0eab9361e338fb90bda8ad88afe02d))


### Bug Fixes

* **desktop-app:** answering a decision no longer requires a reason (AISDLC-1733) ([#4016](https://github.com/ai-sdlc-framework/ai-sdlc/issues/4016)) ([bfad920](https://github.com/ai-sdlc-framework/ai-sdlc/commit/bfad92083018fab91c5da9fe53363d3a9a316b37))
* **desktop-app:** remove the pop-out terminal window (AISDLC-1719) ([#3973](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3973)) ([8e5d163](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8e5d163886c780c71b13b5074d2464cd52e6c92f))

## [0.3.2](https://github.com/ai-sdlc-framework/ai-sdlc/compare/desktop-app-v0.3.1...desktop-app-v0.3.2) (2026-12-24)


### Bug Fixes

* native typing check shows typed text and reports unattached steps (AISDLC-1708) ([#3950](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3950)) ([6a5f1ea](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6a5f1ea26c4c91a0c8f2e04ed5b788643523b873))

## [0.3.1](https://github.com/ai-sdlc-framework/ai-sdlc/compare/desktop-app-v0.3.0...desktop-app-v0.3.1) (2026-12-23)


### Bug Fixes

* the Decisions pane shows every open decision on first load (AISDLC-1703) ([#3932](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3932)) ([a538e88](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a538e888aab0180173420c66a910c0c5e4d0da7f))

## [0.3.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/desktop-app-v0.2.0...desktop-app-v0.3.0) (2026-12-23)


### Features

* **desktop-app:** log terminal pointer and focus diagnostics (AISDLC-1683) ([#3867](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3867)) ([1ab2c2f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/1ab2c2fb90c7b88ca25160cea4edc3cf2de4d705))
* **desktop-app:** open the attached terminal in its own always-on-top window (AISDLC-1652) ([#3870](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3870)) ([d5bb2bb](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d5bb2bb3f05c07c9daaf08a4022df895bd5aee6e))


### Bug Fixes

* **desktop-app:** drop the inset stripe on the selected decision row (AISDLC-1686) ([#3872](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3872)) ([daa9859](https://github.com/ai-sdlc-framework/ai-sdlc/commit/daa985910bb1aeeb17e1f3ddcb5b5b501cc57cab))
* keep an attached terminal attached across view switches (AISDLC-1650) ([#3715](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3715)) ([d45559d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d45559d2a65c4ad464d2e00c1d301b658b05d9fd))

## [0.2.0](https://github.com/ai-sdlc-framework/ai-sdlc/compare/desktop-app-v0.1.0...desktop-app-v0.2.0) (2026-12-22)


### Features

* a research request notifies the planner session at once (AISDLC-1665) ([#3778](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3778)) ([73435c9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/73435c959ffb8eb52c05c67ab8aa8184cc3ea9c4))
* attach an evidence ledger and recommendation to an open decision (AISDLC-1661) ([#3752](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3752)) ([9333a4f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/9333a4f3ef39a23a31fe1b1691757fb8c5d2173c))
* desktop app writes a rotating log file and records crashes (AISDLC-1673) ([#3806](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3806)) ([58eb94f](https://github.com/ai-sdlc-framework/ai-sdlc/commit/58eb94f423391bc71e54d6ae8314d1885cac8320))
* match the Decisions answer form to the mockup (AISDLC-1663) ([#3787](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3787)) ([8f0ec1c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8f0ec1ca833468a7485a8d469470603b3f67644e))
* **pipeline-cli:** store the decision draft and show it on the Decisions screen (AISDLC-1664) ([#3774](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3774)) ([491e817](https://github.com/ai-sdlc-framework/ai-sdlc/commit/491e817245a125f41ab06e18792f701a4403b2b6))
* show research running, failed and re-run on the Decisions screen (AISDLC-1662) ([#3757](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3757)) ([c3ef12a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c3ef12abe3e740ed5490365d0f055ec8456fbb67))


### Bug Fixes

* **desktop-app:** list plans with open questions first, then newest (AISDLC-1657) ([#3741](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3741)) ([d318b55](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d318b55ecd1ceadaae0a6e4af39d59d4764fa8f4))

## 0.1.0 (2026-12-17)


### Features

* **control-contract:** add decisions.evidence and hierarchy.boardItems calls (AISDLC-1591) ([#3544](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3544)) ([d82da34](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d82da3412b95f41bceda0d11b464dbd971ea30e0))
* **control-service:** in-app session terminal and a Detach button (AISDLC-1566) ([#3655](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3655)) ([e726e10](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e726e103ee74f60fcd8fd8b4a3fdb1a53c56a32e))
* **control-service:** the in-app terminal resizes the session to fill its pane while attached (AISDLC-1635) ([#3682](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3682)) ([32a758a](https://github.com/ai-sdlc-framework/ai-sdlc/commit/32a758a5171b3371e1a8c4bb6149beb00d738b84))
* **control-service:** write actions behind an executor hook rule (AISDLC-1565) ([#3587](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3587)) ([65eb0b8](https://github.com/ai-sdlc-framework/ai-sdlc/commit/65eb0b8d4dcd857c7c65ed81153df7f0e8134fc9))
* **desktop-app:** a design system applied to every view (AISDLC-1600) ([#3560](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3560)) ([6d826a6](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6d826a64591dd573c9fa7c7c54b2a24f828a2a56))
* **desktop-app:** add a project from the projects list with a folder picker (AISDLC-1616) ([#3648](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3648)) ([311cc11](https://github.com/ai-sdlc-framework/ai-sdlc/commit/311cc115b7a3d1f2939ef7b4cfa407df66f2d1a5))
* **desktop-app:** add go-to-anything palette on cmd and k (AISDLC-1604) ([#3577](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3577)) ([dacb46d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/dacb46de49a42795e79249b1d7acd0c7e8e2c402))
* **desktop-app:** add read-only Decisions, RFCs, Issues, Knowledge and Memories views (AISDLC-1563) ([#3530](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3530)) ([912f2a4](https://github.com/ai-sdlc-framework/ai-sdlc/commit/912f2a4f6159e808d631da5995a71baa837cf106))
* **desktop-app:** add the desktop app shell, client and project list (AISDLC-1562) ([#3527](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3527)) ([6bbc512](https://github.com/ai-sdlc-framework/ai-sdlc/commit/6bbc512e26736e25f30a21a6f71ed4335b6eaabc))
* **desktop-app:** apply Impeccable to the desktop app (AISDLC-1602) ([#3565](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3565)) ([5c46479](https://github.com/ai-sdlc-framework/ai-sdlc/commit/5c4647957e7b4b7c137a9164201feb83d17edca4))
* **desktop-app:** browse the knowledge graph in the Knowledge view (AISDLC-1629) ([#3654](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3654)) ([477522b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/477522b4e9ae129d2198f934215277c1882c8974))
* **desktop-app:** design audit and critique fixes, window size and zoom (AISDLC-1603) ([#3573](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3573)) ([8fc0a70](https://github.com/ai-sdlc-framework/ai-sdlc/commit/8fc0a70178927e74d267ed699acff906b4da836f))
* **desktop-app:** in-app notices and drill-down from a failed or held item (AISDLC-1568) ([#3623](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3623)) ([4f4c747](https://github.com/ai-sdlc-framework/ai-sdlc/commit/4f4c7476690fd828407063d0a6425a2dff47ccf4))
* **desktop-app:** projects rail, Plans and Tasks names, back link navigation (AISDLC-1607) ([#3585](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3585)) ([e50a05d](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e50a05da8cf12924b372ff0a151d73718927e8eb))
* **desktop-app:** publish unsigned desktop bundles on a desktop-app release (AISDLC-1590) ([#3542](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3542)) ([48117c5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/48117c52f13ffab41b8488dd9496a42daad999fd))
* **desktop-app:** read-only Sessions, Worktrees and Settings views (AISDLC-1564) ([#3532](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3532)) ([3bf31f0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/3bf31f08ab0b262ed8dd5c0cc297924de9f1bb2d))
* **desktop-app:** show stage, summary, questions and tasks per plan (AISDLC-1608) ([#3589](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3589)) ([38ccdc9](https://github.com/ai-sdlc-framework/ai-sdlc/commit/38ccdc97a62e12b8ca9145be92699bd03bdec7e6))
* **desktop-app:** task detail with metadata, criteria and body sections (AISDLC-1610) ([#3612](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3612)) ([907370b](https://github.com/ai-sdlc-framework/ai-sdlc/commit/907370b0c0d43411ec0eb152892bb13f039f73d7))
* **desktop-app:** tasks board in flow order with PR state (AISDLC-1609) ([#3588](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3588)) ([ec4afb0](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ec4afb0f634cbe872c49f75bf44a2b4fd1836214))


### Bug Fixes

* **desktop-app:** add Close to the terminal and rename Detach to Open in Terminal (AISDLC-1636) ([#3685](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3685)) ([20a2762](https://github.com/ai-sdlc-framework/ai-sdlc/commit/20a276204105482e00d36ecc8a80392ae5d8a1e2))
* **desktop-app:** keep the in-app terminal inside its pane at the session's size (AISDLC-1630) ([#3660](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3660)) ([2e30cdc](https://github.com/ai-sdlc-framework/ai-sdlc/commit/2e30cdc6345b8c3cde991774d8a2d841c9e7f455))
* **desktop-app:** keep the Knowledge search field one line high with an empty store (AISDLC-1639) ([#3689](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3689)) ([b21a415](https://github.com/ai-sdlc-framework/ai-sdlc/commit/b21a415009c74d83258249c62a959c8728884db8))
* **desktop-app:** mark the selected menu entry and style it (AISDLC-1599) ([#3556](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3556)) ([0a33c22](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0a33c22aa85af6f07b54cb8a06c908baae2fcfc6))
* **desktop-app:** match the approved mockup in the decisions view (AISDLC-1613) ([#3615](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3615)) ([876e3bd](https://github.com/ai-sdlc-framework/ai-sdlc/commit/876e3bd254c1f88bbca70741b53d9482558ae3c5))
* **desktop-app:** move the session hierarchy controls to the top of the Sessions view (AISDLC-1631) ([#3672](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3672)) ([a58ab4e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a58ab4e2dc74a7f1459a79208373267757833406))
* **desktop-app:** shell, projects rail and Tasks board list match the approved mockup (AISDLC-1615) ([#3642](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3642)) ([c5ff51c](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c5ff51c91f46c3e27be99b4eac722840d3e226e9))
* **desktop-app:** show a plain sentence when the store cannot draw a graph (AISDLC-1641) ([#3691](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3691)) ([0aba7c5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/0aba7c5adbe9003569e32198803d9c83ad0b78c2))
* **desktop-app:** show refused terminal input and mark terminal focus (AISDLC-1648) ([#3702](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3702)) ([165d85e](https://github.com/ai-sdlc-framework/ai-sdlc/commit/165d85e92b6ea7ec33b265e180bf3e823e976cb8))
* **desktop-app:** stack decision row state and make the list split draggable (AISDLC-1632) ([#3675](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3675)) ([e464871](https://github.com/ai-sdlc-framework/ai-sdlc/commit/e464871ff8932b85b84994c5711017ec3c5d919b))
* **desktop-app:** task rows show own PR, a title and a scannable layout (AISDLC-1617) ([#3649](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3649)) ([43d2484](https://github.com/ai-sdlc-framework/ai-sdlc/commit/43d248422dd7d3855b226fad076b089e0f68addb))
* **desktop-app:** the in-app terminal uses the app colour tokens and theme (AISDLC-1637) ([#3688](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3688)) ([a7d8c95](https://github.com/ai-sdlc-framework/ai-sdlc/commit/a7d8c959607c7b5473d99555bede6bcb0ce6c597))
* **desktop-app:** the Plans view matches the approved mockup (AISDLC-1614) ([#3619](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3619)) ([c4a20aa](https://github.com/ai-sdlc-framework/ai-sdlc/commit/c4a20aa2cbfea48d8dfd35e090984371b44ad9c4))
* **desktop-app:** version from package.json, first release 0.1.0 (AISDLC-1627) ([#3635](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3635)) ([d9ec1c5](https://github.com/ai-sdlc-framework/ai-sdlc/commit/d9ec1c5572a9664b41b483a56bab27d31f6cf106))
* **pipeline-cli:** service install works from a checkout and registers the project (AISDLC-1623) ([#3629](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3629)) ([ab64e77](https://github.com/ai-sdlc-framework/ai-sdlc/commit/ab64e7705c26c8e126da4eb53414e898453dc4be))
* stop the control service re-reading the board while idle (AISDLC-1638) ([#3683](https://github.com/ai-sdlc-framework/ai-sdlc/issues/3683)) ([17d9890](https://github.com/ai-sdlc-framework/ai-sdlc/commit/17d989052ac9003e06ec4a1f044a9577fb52fc2e))
