// The native half of the typing check (AISDLC-1706). It starts the BUILT app against a throwaway
// control service and tmux session, then a PERSON does each step and types the marker shown; the
// script reads it back from tmux. It sends no synthetic input, so it needs no Accessibility
// permission. It takes the keyboard focus: run it only when the operator says so, with the
// operator's app and control service closed.
//
//   pnpm build && pnpm --filter @ai-sdlc/desktop-app tauri:build
//   pnpm --filter @ai-sdlc/desktop-app native:focus-check --operator-go
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT } from '../../control-contract/dist/index.js';
import { SESSION, startSandbox } from './typing-sandbox.mjs';

const STEPS = [
  `Open the project, then Sessions, then Attach ${SESSION}. Click the terminal.`,
  'Click another application, then click ONCE in the terminal of the app and type at once.',
  'Press Pop out. Click the terminal in the new window.',
  'Click another application, then click ONCE in the terminal window and type at once.',
  'Cover or minimise the app window. Click the terminal window and type.',
  'Close the terminal window. Click the terminal in the app window.',
];
const STEP_MS = 120_000;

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

// The app connects to the default port only. A service already there makes this fail, untouched.
const sandbox = await startSandbox({ port: DEFAULT_PORT }).catch((e) =>
  stop(`The check could not start (is your control service running?): ${e.message}`),
);
const app = spawn(binary, [], {
  env: { ...process.env, HOME: sandbox.home, XDG_CONFIG_HOME: sandbox.config },
  stdio: 'ignore',
});
let failed = 0;
try {
  for (const [i, step] of STEPS.entries()) {
    const marker = `check${i + 1}`;
    console.log(`\nStep ${i + 1}: ${step}\n  then type ${marker} and press Return.`);
    const end = Date.now() + STEP_MS;
    while (!sandbox.screen().includes(`got:${marker}`) && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 250));
    }
    const ok = sandbox.screen().includes(`got:${marker}`);
    if (!ok) failed += 1;
    console.log(ok ? '  PASS' : '  FAIL: the marker did not reach the session');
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
  app.kill();
  await sandbox.close();
}
process.exitCode = failed === 0 ? 0 : 1;
