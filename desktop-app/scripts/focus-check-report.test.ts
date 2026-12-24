import { describe, expect, it } from 'vitest';
import { awaitStep, received, stepInstructions, stepMessage } from './focus-check-report.mjs';

describe('received', () => {
  it('counts the got: line, not the echoed line', () => {
    expect(received('check1\n', 'check1')).toBe(false);
    expect(received('check1\ngot:check1   \n', 'check1')).toBe(true);
  });

  it('does not count a got: line that only contains the marker', () => {
    expect(received('got:got:check1\ngot:check12\n', 'check1')).toBe(false);
  });
});

describe('stepMessage', () => {
  it('says PASS', () => {
    expect(stepMessage({ passed: true, attached: true })).toBe('PASS');
  });

  it('tells lost typing apart from nobody attached', () => {
    const lost = stepMessage({ passed: false, attached: true });
    const nobody = stepMessage({ passed: false, attached: false });
    expect(lost).toMatch(/^SKIPPED: a terminal was attached .* the typing was lost\.$/);
    expect(nobody).toMatch(/^SKIPPED: no terminal was attached .* does not show/);
  });
});

/** Runs a step whose world changes on each pause. */
function run(ticks: { screen?: string; attached?: boolean; skipped?: boolean }[]) {
  let i = 0;
  return awaitStep({
    marker: 'check1',
    screen: () => ticks[i]?.screen ?? '',
    attached: () => ticks[i]?.attached ?? false,
    skipped: () => ticks[i]?.skipped ?? false,
    pause: async () => void (i += 1),
  });
}

describe('awaitStep', () => {
  it('waits until the marker arrives', async () => {
    const waiting = Array.from({ length: 1000 }, () => ({ screen: 'check1' }));
    const result = await run([...waiting, { screen: 'got:check1', attached: true }]);
    expect(result).toEqual({ passed: true, attached: true });
  });

  it('remembers a terminal that was attached earlier in the step', async () => {
    const result = await run([{ attached: true }, { skipped: true }]);
    expect(result).toEqual({ passed: false, attached: true });
  });

  it('reports that nobody attached in a skipped step', async () => {
    const result = await run([{}, { skipped: true }]);
    expect(result).toEqual({ passed: false, attached: false });
  });
});

describe('stepInstructions', () => {
  it('names the labels to click in order', () => {
    const steps = stepInstructions('typing-check', 'a-session');
    expect(steps[0]).toMatch(/"typing-check".*"Sessions".*"Attach"/);
    expect(steps[2]).toContain('"Pop out"');
  });
});
