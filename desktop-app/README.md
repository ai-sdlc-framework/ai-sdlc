# @ai-sdlc/desktop-app

The RFC-0066 desktop app: a React and Vite web client inside a Tauri shell (system web view, Rust core). The client talks to the local control service (`@ai-sdlc/control-service`) over WebSocket with the token the service writes to `~/.config/ai-sdlc/control-service.token`. The client's files ship in the app bundle; the service serves none.

## Install

Download two things from the same `desktop-app-v<version>` release: the app for your platform and the control service archive `ai-sdlc-service_<version>_<platform>.tar.gz` (`macos-arm64`, `macos-x64` or `linux-x64`) or, on Windows, `ai-sdlc-service_<version>_windows-x64.zip`. The service first, run inside the project you want to see:

```sh
VERSION=<version>            # the number of the release
PLATFORM=macos-arm64         # or macos-x64, linux-x64
curl -LO "https://github.com/ai-sdlc-framework/ai-sdlc/releases/download/desktop-app-v$VERSION/ai-sdlc-service_${VERSION}_$PLATFORM.tar.gz"
tar -xzf "ai-sdlc-service_${VERSION}_$PLATFORM.tar.gz"
"./ai-sdlc-service_${VERSION}_$PLATFORM/ai-sdlc-service" install
```

On Windows, in PowerShell:

```powershell
$v = "<version>"              # the number of this release
curl.exe -LO "https://github.com/ai-sdlc-framework/ai-sdlc/releases/download/desktop-app-v$v/ai-sdlc-service_${v}_windows-x64.zip"
tar -xf "ai-sdlc-service_${v}_windows-x64.zip"
& ".\ai-sdlc-service_${v}_windows-x64\ai-sdlc-service.cmd" install
```

Then install the app (next section). Details and the Linux case are in [`RELEASE_NOTES.md`](RELEASE_NOTES.md).

## The app: an unsigned build

Each `desktop-app-v<version>` GitHub release carries bundles built by `release.yml`: a macOS `.dmg` for Apple Silicon (`aarch64`) and one for Intel (`x64`), a Windows NSIS `.exe`, a Linux `.AppImage` and `.deb`, the four control service archives, and `SHA256SUMS.txt` over all nine files. The release is never marked Latest (the plugin release keeps that flag). The macOS app is ad-hoc signed (`bundle.macOS.signingIdentity` is `-`, [Tauri: ad-hoc signing](https://v2.tauri.app/distribute/sign/macos/#ad-hoc-signing)) and not notarized; no signing secret is read. Update feeds and a tray icon are out of scope. To rebuild the bundles for an existing tag, run the Release workflow with `desktop_app_tag` set to that tag.

The first-run steps for an unsigned app on each platform, with their sources, are in [`RELEASE_NOTES.md`](RELEASE_NOTES.md); the release workflow appends that file to the release body. In short: macOS needs System Settings, Privacy & Security, Open Anyway (or `xattr -dr com.apple.quarantine /Applications/AI-SDLC.app`); Windows SmartScreen needs More info, Run anyway; a Linux AppImage needs `chmod +x`. All of them need the control service installed first (above).

## The Rust core

The core (`src-tauri/src/lib.rs`) hosts the web view and has two commands: `read_token`, which reads the service's token file and returns the token, and `restart_app`, which starts the app again into a newer build. It runs no other program and opens no other file except its own log. The capability file of the app window (`src-tauri/capabilities/main.json`) grants only `allow-read-token`, `allow-restart-app`, the dialog plugin's `dialog:allow-open` (the folder picker of "Add project") and the log plugin's `log:allow-log`. No shell, no file-system scope, no remote origin. `scripts/tauri-config.test.ts` asserts this against the configuration files.

## The log file

Rust and webview records go to one file, `desktop.log`, in the app's log directory (on macOS `~/Library/Logs/dev.ai-sdlc.desktop/`). Each record has a UTC timestamp, a level and a source: `desktop-rust` or `desktop-web`. The file rotates at 1 MB and four rotated files are kept. A Rust panic is written as `fatal`; the webview's `console.error`, uncaught errors, unhandled rejections and errors caught by the React error boundary are written as `error`. The service token is removed from every record, and objects passed to `console.error` are written by type name only, so that terminal data is not copied.

While a terminal pane is mounted (AISDLC-1683), `info` records starting with `terminal-diag` report pointer and focus events (tag and class names, the focused element, buttons, computed cursor, pointer position against the window edges), changes of the element or cursor under the pointer, and whether the attach came from "Attach" or "Attach again". No typed keys, element text or terminal data is read.

## What the client does

- Connects with the token, calls `meta`, and refuses a service of another contract major version, saying which side is older.
- Reconnects after the service restarts (new token) and re-reads a project when it sees a gap in its event sequence.
- Says so, and names `cli-hierarchy service install`, when the service is not installed or not answering.
- Lists every registered project with its count of decisions waiting for a person, sessions running and failures, kept current from events.
- Shows the RFC's per-project menu (Decisions, Plans, Tasks, Knowledge, Memories, Sessions, Worktrees, Settings) with empty views; the views are AISDLC-1563 and AISDLC-1564.
- Has a `Runs` entry (RFC-0072): every claim of a task with its attempt, start, duration, outcome and agent count, filtered by task, outcome and start. A run opens with two tabs, the conversation of its agents (one tool call opens in full) and the log records `cli-logs --trace` prints. Transcripts are shown as plain text, and secret redaction is best effort. It changes nothing.
- Has a `Resources` entry that shows the whole machine (AISDLC-1737): the newest sample against its limits and the sentence that says why work is held, use by project, session and task, charts over one hour, 24 hours and 14 days, and the configured limits. It reads every 10 seconds while the window is visible and changes nothing.

## For contributors: build from a checkout

The web client alone needs Node and pnpm:

```sh
pnpm install
pnpm --filter @ai-sdlc/control-contract build   # the client imports the built contract
pnpm --filter @ai-sdlc/desktop-app test
pnpm --filter @ai-sdlc/desktop-app build        # type-check and bundle the client into dist/
```

The Tauri shell also needs the [Rust toolchain](https://rustup.rs) and, on macOS, the Xcode command line tools. Start the service first (below), then:

```sh
# Run the unsigned development build with live reload
pnpm --filter @ai-sdlc/desktop-app tauri:dev

# Build the unsigned app (no bundle, no signing) at src-tauri/target/release/ai-sdlc-desktop
pnpm --filter @ai-sdlc/desktop-app tauri:build
```

A development build is unsigned; signing is AISDLC-1573. The terminal, writes, a tray icon and an update feed are out of scope for this version.

### Typing checks (AISDLC-1706)

`test:e2e` runs the built page in WebKit against a throwaway control service and a real tmux session on a private socket: a click, then typing, in the pane. The Tauri core is stood in for, so it covers nothing native: no window activation, no click on an inactive window, no throttling of a hidden window.

It also checks the layout of every view (`e2e/layout.e2e.test.ts`): each menu entry, and one item of it, at 1200x800, 1440x900 and 1920x1080. A screenshot per stop is written to `e2e-screenshots/` and uploaded from CI. A new view needs an entry in `DETAILS`; a fault that stays needs an entry in `EXCEPTIONS` with its view, element and reason.

A review of a change to the app looks at these screenshots (AISDLC-1855): pipeline-cli takes them for the views the change affects (`AI_SDLC_LAYOUT_VIEWS=Plans,Tasks`, unset for all) and names them in the reviewer's prompt. A change under `src/design/` or outside every view affects all views.

```sh
pnpm build
pnpm --filter @ai-sdlc/desktop-app exec playwright install webkit   # once
pnpm --filter @ai-sdlc/desktop-app test:e2e
```

### An agent as the operator (AISDLC-1856)

Fixed checks find only what somebody thought of. `seeded-app` serves the built app to a normal browser against the seeded project of the layout check, with its own control service, token, tmux socket and `HOME`; `claude`, `gh`, the editors and the terminal launcher are stubs. The session's tmux server has no prefix key and no key bindings, so keys typed in the app's terminal go to the session and open no window or command prompt, and when the session's program ends no shell takes its place (AISDLC-1900). It prints one JSON line with the address and runs until Ctrl-C.

```sh
pnpm build
pnpm --filter @ai-sdlc/desktop-app seeded-app
```

Then give an agent `scripts/operator-agent-prompt.md` with that address at its end.

**This is not a sandbox for the agent.** `--tools ""` removes the built-in tools and `--strict-mcp-config` leaves one MCP server, but that server runs on your machine with your rights. Its tools include `browser_run_code_unsafe`, which runs code in the server's own process, so the agent can reach what you can: your files, your programs and the network. The prompt tells it to change no code and read no source; that is an instruction, not a limit. The seeded app's private service, `HOME` and tmux server limit what the app reaches, not what the agent reaches. Run it only where you would let an agent act as you.

From an empty folder, so that no project instructions load:

```sh
cd "$(mktemp -d)"
{ cat <checkout>/desktop-app/scripts/operator-agent-prompt.md; echo "Address: <url>"; } |
  claude -p --model sonnet --output-format json --setting-sources project --strict-mcp-config \
    --mcp-config '{"mcpServers":{"playwright":{"command":"npx","args":["-y","@playwright/mcp@0.0.88","--headless","--isolated","--browser","webkit","--output-dir","."]}}}' \
    --tools "" --allowedTools mcp__playwright > run.json
```

The MCP server brings its own WebKit build. Install it once with `npx @playwright/mcp@0.0.88 install-browser webkit`; that install can remove the build the checks use, so run `pnpm --filter @ai-sdlc/desktop-app exec playwright install webkit` after it.

`run.json` holds the report (`result`), the time (`duration_ms`) and the tokens (`usage`). The agent files nothing: the planner checks the report against open tasks and files the faults. It runs on no schedule.

`native:focus-check` covers the native windows with a person at the keyboard: it starts the built app against its own service and tmux session, asks for each step and reads the typed marker back. What is typed is visible; only the session's `got:` line counts. A step has no time limit: Return in the Terminal window skips it, and the result says whether a terminal was attached to the session in that step, so a step nobody reached is not read as lost typing. Ctrl-C or closing the Terminal window stops the test app and removes its folder and tmux server. It takes the keyboard focus, so run it only on the operator's go, with the operator's app and service closed (the script's header has the commands).

### The service from a checkout

1. Clone the repository and run `pnpm install && pnpm build` (this builds the control service).
2. From inside the project you want to see, run `node <checkout>/pipeline-cli/bin/cli-hierarchy.mjs service install`. It loads the launchd job and registers that project when it has a `.ai-sdlc/` directory; from elsewhere it registers nothing, and you add a project later from the app.
3. Check it with `... service status` (`job: installed`, `service: answering`), then start the app.
