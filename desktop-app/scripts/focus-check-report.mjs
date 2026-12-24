// What the native typing check (AISDLC-1708) asks of a person and what it says about each step.
// No app, tmux or terminal here, so all of it has unit tests.

/** Each step, naming the visible labels to click, in order. */
export const stepInstructions = (project, session) => [
  `In the app click "${project}", then "Sessions", then "Attach" (row ${session}). Click the terminal.`,
  'Click another application, then click ONCE in the terminal of the app and type at once.',
  'Above the terminal in the app click "Pop out". Click the terminal in the new window.',
  'Click another application, then click ONCE in the terminal window and type at once.',
  'Cover or minimise the app window. Click the terminal window and type.',
  'Close the terminal window. Click the terminal in the app window.',
];

/**
 * Whether the session read `marker`: only its own `got:` line says so. The line the terminal
 * echoes while a person types does not.
 */
export const received = (screen, marker) =>
  screen.split('\n').some((line) => line.trimEnd() === `got:${marker}`);

/**
 * Waits, with no time limit, until the marker arrives or the person skips the step. `attached` in
 * the result is true when a terminal was attached to the session at any time in the step.
 */
export async function awaitStep({ marker, screen, attached, skipped, pause }) {
  let seen = false;
  for (;;) {
    seen = attached() || seen;
    if (received(screen(), marker)) return { passed: true, attached: seen };
    if (skipped()) return { passed: false, attached: seen };
    await pause();
  }
}

/** The line printed when a step ends. */
export function stepMessage({ passed, attached }) {
  if (passed) return 'PASS';
  return attached
    ? 'SKIPPED: a terminal was attached to the session, but the marker did not reach it. If you typed it, the typing was lost.'
    : 'SKIPPED: no terminal was attached to the session at any time in this step. This does not show that typing was lost.';
}
