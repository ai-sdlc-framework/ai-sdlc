// The native half of the typing check (AISDLC-1706). It starts the BUILT app against a throwaway
// control service and tmux session, then a PERSON does each step and types the marker shown; the
// script reads it back from tmux. A step has no time limit: Return in the Terminal window skips it
// (AISDLC-1708). It sends no synthetic input, so it needs no Accessibility
// permission. It takes the keyboard focus: run it only when the operator says so, with the
// operator's app and control service closed.
//
//   pnpm build && pnpm --filter @ai-sdlc/desktop-app tauri:build
//   pnpm --filter @ai-sdlc/desktop-app native:focus-check --operator-go
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT } from '../../control-contract/dist/index.js';
import { awaitStep, stepInstructions, stepMessage } from './focus-check-report.mjs';
import { PROJECT, SESSION, startSandbox } from './typing-sandbox.mjs';

const binary = fileURLToPath(
  new URL('../src-tauri/target/release/ai-sdlc-desktop', import.meta.url),
);

function stop(message) {
  console.error(message);
  process.exit(2);
}

if (!process.argv.includes('--operator-go')) {
  stop('This takes the keyboard focus. Run it only on the operator’s go, with --operator-go.');
}
if (process.platform !== 'darwin') stop('This check is for macOS.');
if (!existsSync(binary)) stop(`Build the app first; no binary at ${binary}`);
if (spawnSync('pgrep', ['-x', 'ai-sdlc-desktop']).status === 0) {
  stop('The app is already running. Close it first.');
}

let app;
let ending;

async function stopApp() {
  if (!app?.pid || app.exitCode !== null || app.signalCode !== null) return;
  const gone = new Promise((r) => app.once('exit', r));
  app.kill();
  const force = setTimeout(() => app.kill('SIGKILL'), 5_000);
  await gone;
  clearTimeout(force);
}

/** Stops the app, then removes the sandbox folder and its tmux server. Runs once. */
const cleanUp = () =>
  (ending ??= (async () => {
    await stopApp();
    // A signal may arrive while the sandbox is still starting.
    await (await starting.catch(() => undefined))?.close();
  })());

const endEarly = () => void cleanUp().finally(() => process.exit(130));
// SIGHUP is a closed Terminal window: writing to it fails from then on, which must not stop this.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, endEarly);
for (const out of [process.stdout, process.stderr]) out.on('error', () => {});

// The app connects to the default port only. A service already there makes this fail, untouched.
const starting = startSandbox({ port: DEFAULT_PORT });
const sandbox = await starting.catch((e) =>
  stop(`The check could not start (is your control service running?): ${e.message}`),
);
// Ending early: the handler exits once it has cleaned up.
if (ending) await new Promise(() => {});
app = spawn(binary, [], {
  env: { ...process.env, HOME: sandbox.home, XDG_CONFIG_HOME: sandbox.config },
  stdio: 'ignore',
});
// Not a raw terminal, so Ctrl-C stays a signal.
const input = createInterface({ input: process.stdin, terminal: false });
input.once('close', () => {
  if (!ending) endEarly();
});
let failed = 0;
try {
  for (const [i, step] of stepInstructions(PROJECT, SESSION).entries()) {
    const marker = `check${i + 1}`;
    console.log(`\nStep ${i + 1}: ${step}\n  then type ${marker} there and press Return.`);
    console.log('  (To skip this step, press Return here, in the Terminal window.)');
    let skipped = false;
    const skip = () => (skipped = true);
    input.on('line', skip);
    const result = await awaitStep({
      marker,
      screen: sandbox.screen,
      attached: sandbox.attached,
      skipped: () => skipped,
      pause: () => new Promise((r) => setTimeout(r, 250)),
    });
    input.off('line', skip);
    if (ending) await new Promise(() => {});
    if (!result.passed) failed += 1;
    console.log(`  ${stepMessage(result)}`);
  }
  // The records say whether the page had the click and the focus when a marker was lost.
  const logs = join(sandbox.home, 'Library', 'Logs', 'dev.ai-sdlc.desktop');
  console.log('\nPointer and focus records:');
  for (const name of existsSync(logs) ? readdirSync(logs) : []) {
    for (const line of readFileSync(join(logs, name), 'utf8').split('\n')) {
      if (line.includes('terminal-diag')) console.log(line);
    }
  }
} finally {
  await cleanUp();
  input.close();
}
process.exitCode = failed === 0 ? 0 : 1;
