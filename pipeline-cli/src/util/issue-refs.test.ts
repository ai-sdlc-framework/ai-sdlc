import { describe, expect, it } from 'vitest';

import { landedIssueComment, parseRepoSlug, referencedIssues, refsLines } from './issue-refs.js';

const SLUG = 'ai-sdlc-framework/ai-sdlc';

describe('parseRepoSlug (AISDLC-1397)', () => {
  it.each([
    ['https://github.com/ai-sdlc-framework/ai-sdlc.git', SLUG],
    ['https://github.com/ai-sdlc-framework/ai-sdlc', SLUG],
    ['git@github.com:ai-sdlc-framework/ai-sdlc.git', SLUG],
    ['ssh://git@github.com/ai-sdlc-framework/ai-sdlc.git\n', SLUG],
    ['https://gitlab.com/a/b.git', undefined],
  ])('%s', (url, slug) => {
    expect(parseRepoSlug(url)).toBe(slug);
  });
});

describe('referencedIssues (AISDLC-1397)', () => {
  it('reads issue URLs of this repository from references and body, and bare #N references', () => {
    expect(
      referencedIssues(
        {
          references: [
            'https://github.com/ai-sdlc-framework/ai-sdlc/issues/2754',
            '#42',
            'pipeline-cli/src/steps/11-push-and-pr.ts',
          ],
          rawBody: 'See https://github.com/AI-SDLC-Framework/ai-sdlc/issues/2754 and PR (#3174).',
          description: 'also https://github.com/ai-sdlc-framework/ai-sdlc/issues/7',
        },
        SLUG,
      ),
    ).toEqual([2754, 42, 7]);
  });

  it('ignores an issue URL of another repository', () => {
    expect(
      referencedIssues(
        {
          references: ['https://github.com/someone/else/issues/2754'],
          rawBody: 'https://github.com/someone/else/issues/9',
        },
        SLUG,
      ),
    ).toEqual([]);
  });

  it('reads no URL when the repository is unknown', () => {
    expect(
      referencedIssues(
        { references: ['https://github.com/ai-sdlc-framework/ai-sdlc/issues/1', '#5'] },
        undefined,
      ),
    ).toEqual([5]);
    expect(referencedIssues({}, undefined)).toEqual([]);
  });
});

describe('refsLines and landedIssueComment (AISDLC-1397)', () => {
  it('reads only whole Refs lines, once each', () => {
    expect(refsLines('Refs #1\nRefs #1\nnot Refs #2\nCloses #3\nRefs #4 \n')).toEqual([1, 4]);
  });

  it('omits the task and sha when unknown', () => {
    expect(landedIssueComment(5, undefined, undefined)).toBe(
      'Work referencing this issue landed in #5. This comment does not close the issue; a maintainer closes it when the issue is fully resolved.',
    );
  });
});
