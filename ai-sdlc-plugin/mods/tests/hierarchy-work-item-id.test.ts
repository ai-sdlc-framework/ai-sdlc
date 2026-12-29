import { describe, expect, it } from 'vitest';
import { WORK_ITEM_ID_SOURCE as parser } from '../../../pipeline-cli/src/dispatch/work-item-id.ts';
import { classify, parseReenter } from '../../hooks/hierarchy/dispatch.ts';
import { WORK_ITEM_ID_SOURCE as mirror } from '../../hooks/hierarchy/work-item-id.ts';

describe('hook work-item id', () => {
  it('mirrors the parser', () => {
    expect(mirror).toBe(parser);
  });

  it('keeps a tracker board id whole', () => {
    expect(parseReenter('reenter JIRA-PROJ-123')).toMatchObject({
      ok: true,
      request: { target: 'JIRA-PROJ-123' },
    });
    expect(classify('LINEAR-ENG-12 success, PR 4, decisions none').kind).not.toBe('unknown');
  });
});
