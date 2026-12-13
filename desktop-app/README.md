# @ai-sdlc/desktop-app

The RFC-0066 desktop app: a React and Vite web client inside a Tauri shell (system web view, Rust core). The client talks to the local control service (`@ai-sdlc/control-service`) over WebSocket with the token the service writes to `~/.config/ai-sdlc/control-service.token`. The client's files ship in the app bundle; the service serves none.

## The Rust core

The core (`src-tauri/src/lib.rs`) hosts the web view and has one command, `read_token`, which reads the service's token file and returns the token. It runs no commands and opens no other file. The capability file (`src-tauri/capabilities/main.json`) grants only `allow-read-token`: no shell, no file-system scope, no remote origin. `scripts/tauri-config.test.ts` asserts this against the configuration files.

## What the client does

- Connects with the token, calls `meta`, and refuses a service of another contract major version, saying which side is older.
- Reconnects after the service restarts (new token) and re-reads a project when it sees a gap in its event sequence.
- Says so, and names `cli-hierarchy service install`, when the service is not installed or not answering.
- Lists every registered project with its count of decisions waiting for a person, sessions running and failures, kept current from events.
- Shows the RFC's per-project menu (Decisions, RFCs and features, Issues, Knowledge, Memories, Sessions, Worktrees, Settings) with empty views; the views are AISDLC-1563 and AISDLC-1564.

## Commands

The web client alone needs Node and pnpm:

```sh
pnpm install
pnpm --filter @ai-sdlc/control-contract build   # the client imports the built contract
pnpm --filter @ai-sdlc/desktop-app test
pnpm --filter @ai-sdlc/desktop-app build        # type-check and bundle the client into dist/
```

The Tauri shell also needs the [Rust toolchain](https://rustup.rs) and, on macOS, the Xcode command line tools. Start the service first (`cli-hierarchy service install`), then:

```sh
# Run the unsigned development build with live reload
pnpm --filter @ai-sdlc/desktop-app tauri:dev

# Build the unsigned app (no bundle, no signing) at src-tauri/target/release/ai-sdlc-desktop
pnpm --filter @ai-sdlc/desktop-app tauri:build
```

A development build is unsigned; signing is AISDLC-1573. The terminal, writes, a tray icon and an update feed are out of scope for this version.
