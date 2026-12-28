import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { loadAdopterAuthoringConfig } from '../import-spec/config.js';
import { docGoalText, taskLinksDoc } from './plan-docs.js';
import { listRfcs, rfcDetail, showRfc } from './rfcs.js';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'plan-docs-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  while (dirs.length) removeFixtureDir(dirs.pop()!);
});

function put(root: string, file: string, body: string): void {
  mkdirSync(join(root, file, '..'), { recursive: true });
  writeFileSync(join(root, file), body);
}

const doc = (id: string, title: string, status?: string, body = ''): string =>
  `---\nid: ${id}\ntitle: ${title}\n${status ? `status: ${status}\n` : ''}---\n\n${body}\n`;

const configure = (root: string, docsDir: string): void =>
  put(root, '.ai-sdlc/adopter-authoring.yaml', `plans:\n  docsDir: ${JSON.stringify(docsDir)}\n`);

function fixture(): string {
  const root = tmp();
  put(root, 'rfcs/RFC-0001-a.md', '---\ntitle: A\nlifecycle: Draft\n---\n# A\n\nSummary.\n');
  const d = 'backlog/docs';
  put(root, `${d}/doc-1 - Old.md`, doc('doc-1', 'Old', 'Superseded'));
  put(root, `${d}/doc-2 - Plain.md`, doc('doc-2', 'Plain', undefined, '## Goal\n\nShip it.'));
  put(root, `${d}/doc-25 - Gone.md`, doc('doc-25', 'Gone', 'archived'));
  put(root, `${d}/doc-3 - Live.md`, doc('doc-3', 'Live', 'active', 'No goal here.'));
  put(root, `${d}/notes.md`, '# not a document\n');
  return root;
}

const task = (root: string, id: string, extra: string): void =>
  put(
    root,
    `backlog/tasks/${id} - t.md`,
    `---\nid: ${id}\ntitle: ${id}\nstatus: To Do\n${extra}\n---\n`,
  );

describe('plans from backlog documents', () => {
  it('changes nothing without plans.docsDir', () => {
    const root = fixture();
    const before = [
      listRfcs(root),
      showRfc(root, 'RFC-0001'),
      rfcDetail(root, 'RFC-0001'),
      showRfc(root, 'doc-2'),
      rfcDetail(root, 'doc-2'),
    ];
    expect(before[0]).toEqual({
      items: [
        {
          id: 'RFC-0001',
          title: 'A',
          lifecycle: 'Draft',
          openQuestions: 0,
          taskTotal: 0,
          landedCount: 0,
          stage: 'no-tasks',
          next: { kind: 'sign-off', text: 'Sign off the plan' },
        },
      ],
      stages: { implemented: 0, decide: 0, building: 0, 'no-tasks': 1, close: 0 },
      nextPlanId: null,
      total: 1,
      offset: 0,
      limit: 50,
      nextOffset: null,
    });
    expect(before[2]).not.toHaveProperty('goal');
    expect(before[3]).toMatchObject({ ok: false });
    expect(before[4]).toMatchObject({ ok: false });
    put(root, '.ai-sdlc/adopter-authoring.yaml', 'plans: {}\n');
    expect(listRfcs(root)).toEqual(before[0]);
  });

  it('lists doc-N files with id, title and stage, retired ones last across pages', () => {
    const root = fixture();
    configure(root, 'backlog/docs');
    const all = listRfcs(root);
    expect(all.items.map((i) => [i.id, i.title, i.lifecycle])).toEqual([
      ['RFC-0001', 'A', 'Draft'],
      ['doc-3', 'Live', 'active'],
      ['doc-2', 'Plain', 'no status'],
      ['doc-25', 'Gone', 'archived'],
      ['doc-1', 'Old', 'Superseded'],
    ]);
    expect(all.retired).toBe(2);
    const pages = [0, 2, 4].map((offset) => listRfcs(root, { offset, limit: 2 }));
    expect(pages.flatMap((p) => p.items)).toEqual(all.items);
    expect(pages.map((p) => p.retired)).toEqual([2, 2, 2]);
  });

  it('shows the text, and the goal or its absence in the detail', () => {
    const root = fixture();
    configure(root, 'backlog/docs');
    expect(showRfc(root, 'doc-2')).toMatchObject({ ok: true, title: 'Plain' });
    expect(rfcDetail(root, 'doc-2')).toMatchObject({ goal: 'Ship it.', summary: '' });
    expect(rfcDetail(root, 'DOC-3')).toMatchObject({ goal: null });
    expect(rfcDetail(root, 'RFC-0001')).not.toHaveProperty('goal');
    put(
      root,
      'backlog/docs/doc-4 - Long.md',
      doc('doc-4', 'Long', 'x', `# Goals\n${'a'.repeat(900)}`),
    );
    const long = rfcDetail(root, 'doc-4');
    expect(long.ok && long.goal).toHaveLength(600);
  });

  it('links tasks by whole id only', () => {
    const root = fixture();
    configure(root, 'backlog/docs');
    task(root, 'T-1', 'references:\n  - doc-2');
    task(root, 'T-2', 'documentation:\n  - backlog/docs/doc-25 - Gone.md');
    const ids = (id: string) => {
      const r = rfcDetail(root, id);
      return r.ok ? r.tasks.map((t) => t.id) : null;
    };
    expect(ids('doc-2')).toEqual(['T-1']);
    expect(ids('doc-25')).toEqual(['T-2']);
    const links = (ref: string) => taskLinksDoc({ extras: { references: [ref, 3] } }, 'doc-2');
    expect(['doc-2', 'x/doc-2 - A.md', 'see DOC-2.'].map(links)).toEqual([true, true, true]);
    expect(['doc-25', 'doc-2.1', 'mydoc-2', 'my-doc-2'].map(links)).toEqual(Array(4).fill(false));
  });

  it('refuses a folder outside the project root, also through a symlink', () => {
    const outside = tmp();
    put(outside, 'doc-9 - Secret.md', doc('doc-9', 'Secret'));
    const root = fixture();
    symlinkSync(outside, join(root, 'linked'));
    for (const dir of [outside, '..', 'linked']) {
      configure(root, dir);
      expect(() => listRfcs(root)).toThrow(/outside the project root/);
      expect(() => showRfc(root, 'doc-9')).toThrow(/outside the project root/);
      expect(() => rfcDetail(root, 'doc-9')).toThrow(/outside the project root/);
    }
    symlinkSync(join(outside, 'doc-9 - Secret.md'), join(root, 'backlog/docs/doc-9 - Secret.md'));
    configure(root, 'backlog/docs');
    expect(showRfc(root, 'doc-9')).toMatchObject({ ok: false });
  });

  it('lists nothing for a missing folder or a malformed config', () => {
    const root = fixture();
    configure(root, 'nowhere');
    expect(listRfcs(root).total).toBe(1);
    put(root, '.ai-sdlc/adopter-authoring.yaml', 'plans: [unclosed\n');
    expect(listRfcs(root).total).toBe(1);
  });

  it('falls back to the file name, and reads goal headings outside code fences only', () => {
    const root = tmp();
    configure(root, '.');
    put(root, 'doc-7 - From name.md', 'no frontmatter\n');
    expect(listRfcs(root).items).toMatchObject([
      { id: 'doc-7', title: 'From name', lifecycle: 'no status', openQuestions: 0 },
    ]);
    expect(docGoalText('```\n## Goal\nx\n```\n', 600)).toBeNull();
    expect(docGoalText('## 1. Objective:\n\n## Next\ny', 600)).toBe('');
    expect(docGoalText('## Outcome\none\ntwo\n```\ncode\n```', 600)).toBe('one two');
    expect(loadAdopterAuthoringConfig({ workDir: root }).plans).toEqual({ docsDir: '.' });
  });
});
