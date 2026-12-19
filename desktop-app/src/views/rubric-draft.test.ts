import { describe, expect, it } from 'vitest';
import { rubricSections } from './rubric-draft.js';

describe('rubricSections', () => {
  it('leaves a draft without steps whole', () => {
    expect(rubricSections('One.\n\nTwo.')).toEqual({ intro: 'One.\n\nTwo.', rows: [] });
  });

  it('opens a row at a numbered or bold step and not inside a code fence', () => {
    const r = rubricSections(
      '# Title\r\n\r\n**What would reject all of these.** Nothing.\r\n```\r\nProblem. not a step\r\n```',
    );
    expect(r.intro).toBe('# Title');
    expect(r.rows).toEqual([
      {
        label: 'What would reject all of these',
        text: 'Nothing.\n```\nProblem. not a step\n```',
      },
    ]);
  });
});
