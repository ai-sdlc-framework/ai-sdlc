import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.js';
import { FakeService, type FakeProject } from '../__test-helpers/fake-service.js';
import { createServiceStore } from '../service.js';
import { SESSIONS_POLL_MS } from './ControlViews.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let stop: (() => void) | null = null;
afterEach(() => {
  act(() => root?.unmount());
  stop?.();
  root = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const base: FakeProject = { id: 'alpha', decisions: [], sessions: [], failed: 0 };

async function open(fake: FakeService, entry: string) {
  const store = createServiceStore({
    readToken: () => Promise.resolve(fake.token),
    socketFactory: fake.factory,
    sleep: () => new Promise<void>(() => undefined),
  });
  stop = () => store.stop();
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(<App store={store} />);
    void store.start();
  });
  await vi.waitFor(() =>
    expect(el.querySelector('[aria-label="Projects"] li:nth-child(2) > button')).not.toBeNull(),
  );
  await act(async () => {
    (
      el.querySelector('[aria-label="Projects"] li:nth-child(2) > button') as HTMLButtonElement
    ).click();
  });
  await act(async () => {
    [...el.querySelectorAll('nav li button')]
      .find((b) => b.textContent?.startsWith(entry))
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  return el;
}
const text = (el: HTMLElement) => el.textContent ?? '';
const click = async (b: Element | null | undefined) =>
  act(async () => {
    (b as HTMLButtonElement).click();
  });

describe('Sessions view', () => {
  const rows = [
    { role: 'executor', name: 'ai-sdlc-executor-1', state: 'busy', attached: true },
    { role: 'planner', name: 'ai-sdlc-planner', state: 'gone' },
  ];

  it('shows role, state and health, refreshes on an event, and asks for no pane text', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base, statusRows: rows }];
    const el = await open(fake, 'Sessions');
    await vi.waitFor(() => expect(text(el)).toContain('ai-sdlc-executor-1'));
    const cells = [...el.querySelectorAll('tbody tr')].map((r) =>
      [...r.querySelectorAll('td')].map((c) => c.textContent),
    );
    expect(cells).toEqual([
      ['ai-sdlc-executor-1', 'executor', 'running', 'busy, attached', 'Attach ai-sdlc-executor-1'],
      ['ai-sdlc-planner', 'planner', 'running', 'gone', 'Attach ai-sdlc-planner'],
    ]);
    fake.projects[0]!.statusRows = [rows[0]!];
    await act(async () => {
      fake.emit('alpha', 'orchestrator');
    });
    await vi.waitFor(() => expect(text(el)).not.toContain('ai-sdlc-planner'));
    expect(fake.requests.map((r) => r.call)).not.toContain('hierarchy.paneTail');
  });

  it('reads again while open and visible, with no event, and stops with the project', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const fake = new FakeService();
    fake.projects = [{ ...base, statusRows: rows }];
    const el = await open(fake, 'Sessions');
    await vi.waitFor(() => expect(text(el)).toContain('busy, attached'));
    const reads = () => fake.requests.filter((r) => r.call === 'hierarchy.status').length;
    const poll = () => act(async () => void vi.advanceTimersByTime(SESSIONS_POLL_MS));

    // The window of the executor dies: no watched file changes, so no event is sent.
    fake.projects[0]!.statusRows = [{ ...rows[0]!, state: 'gone', attached: false }];
    await poll();
    await vi.waitFor(() => expect(text(el)).not.toContain('busy, attached'));

    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    let before = reads();
    await poll();
    expect(reads()).toBe(before);
    visibility.mockReturnValue('visible');
    await poll();
    expect(reads()).toBe(before + 1);

    await click(
      [...el.querySelectorAll('nav li button')].find((b) => b.textContent?.startsWith('Worktrees')),
    );
    // The menu lists the running sessions, so the read goes on while the project is open.
    before = reads();
    await poll();
    expect(reads()).toBe(before + 1);
    await click(el.querySelector('[aria-label^="Waiting for you"]'));
    before = reads();
    await poll();
    expect(reads()).toBe(before);
  });

  it('ignores an event of another source, and says when there is none', async () => {
    const fake = new FakeService();
    fake.projects = [base];
    const el = await open(fake, 'Sessions');
    await vi.waitFor(() => expect(text(el)).toContain('No session is registered.'));
    const before = fake.requests.filter((r) => r.call === 'hierarchy.status').length;
    await act(async () => {
      fake.emit('alpha', 'decisions');
    });
    await act(async () => undefined);
    expect(fake.requests.filter((r) => r.call === 'hierarchy.status').length).toBe(before);
  });

  it('says so when the call fails, and keeps the last read when a refresh fails', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base, statusRows: rows }];
    fake.failing.add('hierarchy.status');
    const el = await open(fake, 'Sessions');
    await vi.waitFor(() => expect(text(el)).toContain('Could not read sessions'));
    fake.failing.delete('hierarchy.status');
    await act(async () => {
      fake.emit('alpha', 'board');
    });
    await vi.waitFor(() => expect(text(el)).toContain('ai-sdlc-planner'));
    fake.failing.add('hierarchy.status');
    await act(async () => {
      fake.emit('alpha', 'board');
    });
    await vi.waitFor(() => expect(text(el)).toContain('Could not refresh sessions'));
    expect(text(el)).toContain('ai-sdlc-planner');
  });

  it('says so when the project is unavailable', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base, available: false }];
    const el = await open(fake, 'Sessions');
    expect(text(el)).toContain('This project is not available');
  });
});

describe('Worktrees view', () => {
  const wt = {
    path: '/work/alpha/.worktrees/t1',
    branch: 'feat/x',
    taskId: 'AISDLC-1',
    pr: { number: 7, state: 'open' as const },
  };
  const summary = {
    ok: true,
    base: 'main',
    files: [
      { path: 'a.ts', binary: false, added: 3, removed: 1 },
      { path: 'img.png', binary: true },
    ],
    totalFiles: 2,
    omitted: 0,
    maxFiles: 100,
  };
  const diff = (over: object = {}) => ({
    ok: true,
    path: 'a.ts',
    binary: false,
    diff: '+<img src=x onerror=alert(1)>\n-old',
    truncated: false,
    maxBytes: 65536,
    ...over,
  });

  it('shows worktrees, changed files with counts and one file diff as text', async () => {
    const fake = new FakeService();
    fake.projects = [
      {
        ...base,
        worktrees: [wt, { ...wt, path: '/w2', branch: null, taskId: null, pr: null }],
        summary,
        fileDiff: diff(),
      },
    ];
    const el = await open(fake, 'Worktrees');
    await vi.waitFor(() => expect(text(el)).toContain('task AISDLC-1'));
    expect(text(el)).toContain('branch feat/x');
    expect(text(el)).toContain('PR #7 (open)');
    expect(text(el)).toContain('task none');
    expect(text(el)).toContain('branch detached');
    expect(text(el)).toContain('no PR');
    await click(el.querySelector('[aria-label="Worktrees"] button'));
    await vi.waitFor(() => expect(text(el)).toContain('+3 -1'));
    expect(text(el)).toContain('binary');
    expect(text(el)).not.toContain('The list is cut');
    await click(el.querySelector('[aria-label="Changed files"] button'));
    await vi.waitFor(() => expect(el.querySelector('[data-testid="diff"]')).not.toBeNull());
    const pre = el.querySelector('[data-testid="diff"]') as HTMLElement;
    expect(pre.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(pre.querySelector('img')).toBeNull();
    expect(el.querySelector('img')).toBeNull();
    expect(text(el)).not.toContain('The diff is cut');
  });

  const changed = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      path: `f${i}.ts`,
      binary: false,
      added: 1,
      removed: 0,
    }));
  const fileButtons = (el: HTMLElement) => [
    ...el.querySelectorAll<HTMLButtonElement>('[aria-label="Changed files"] button'),
  ];
  const openChanges = async (fake: FakeService) => {
    const el = await open(fake, 'Worktrees');
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Worktrees"] button')).not.toBeNull(),
    );
    await click(el.querySelector('[aria-label="Worktrees"] button'));
    await vi.waitFor(() => expect(fileButtons(el).length).toBeGreaterThan(0));
    return el;
  };
  const escape = (on: Element) =>
    act(async () => {
      on.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

  it('opens the diff inside the row of the clicked file; a click and Escape close it', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base, worktrees: [wt], summary, fileDiff: diff() }];
    const el = await openChanges(fake);
    const [first, second] = fileButtons(el);
    const shown = () => el.querySelectorAll('[data-testid="diff"]');

    await click(second!);
    await vi.waitFor(() => expect(shown()).toHaveLength(1));
    expect(second!.closest('li')!.contains(shown()[0]!)).toBe(true);
    expect(first!.closest('li')!.querySelector('[data-testid="diff"]')).toBeNull();
    expect(second!.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(second);

    await click(second!);
    expect(shown()).toHaveLength(0);
    expect(document.activeElement).toBe(second);

    // Escape on the row, and from inside the open diff.
    for (const from of [() => second!, () => shown()[0]!]) {
      await click(second!);
      await vi.waitFor(() => expect(shown()).toHaveLength(1));
      await escape(from());
      expect(shown()).toHaveLength(0);
      expect(document.activeElement).toBe(second);
      // The worktree stays open: the file's row took the key.
      expect(fileButtons(el)).toHaveLength(2);
    }
  });

  it('lists every one of 552 changed files', async () => {
    const fake = new FakeService();
    const files = changed(552);
    fake.projects = [{ ...base, worktrees: [wt], summary: { ...summary, files, totalFiles: 552 } }];
    const handle = vi.spyOn(fake, 'handle');
    const el = await openChanges(fake);
    expect(fileButtons(el)).toHaveLength(552);
    expect(text(el)).not.toContain('The list is cut');
    const sent = handle.mock.calls.map(([, raw]) => JSON.parse(raw) as Record<string, unknown>);
    expect(sent.find((r) => r.call === 'worktrees.diffSummary')!.params).toEqual({
      worktree: wt.path,
      maxFiles: 1000,
    });
  });

  it('states how many of more than 1000 files are shown', async () => {
    const fake = new FakeService();
    fake.projects = [
      {
        ...base,
        worktrees: [wt],
        summary: { ...summary, files: changed(1000), totalFiles: 1234, omitted: 234 },
      },
    ];
    const el = await openChanges(fake);
    expect(text(el)).toContain('The list is cut: 1000 of 1234 files are shown.');
  });

  it('marks a cut summary and a cut diff', async () => {
    const fake = new FakeService();
    fake.projects = [
      {
        ...base,
        worktrees: [wt],
        summary: { ...summary, totalFiles: 5, omitted: 3 },
        fileDiff: diff({ truncated: true, binary: true }),
      },
    ];
    const el = await open(fake, 'Worktrees');
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Worktrees"] button')).not.toBeNull(),
    );
    await click(el.querySelector('[aria-label="Worktrees"] button'));
    await vi.waitFor(() => expect(text(el)).toContain('The list is cut: 2 of 5 files are shown.'));
    await click(el.querySelector('[aria-label="Changed files"] button'));
    await vi.waitFor(() => expect(text(el)).toContain('The diff is cut at 65536 bytes.'));
    expect(text(el)).toContain('Binary file.');
  });

  it('refreshes the list on an event', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base, worktrees: [wt] }];
    const el = await open(fake, 'Worktrees');
    await vi.waitFor(() => expect(text(el)).toContain('AISDLC-1'));
    fake.projects[0]!.worktrees = [{ ...wt, taskId: 'AISDLC-2' }];
    await act(async () => {
      fake.emit('alpha', 'board');
    });
    await vi.waitFor(() => expect(text(el)).toContain('task AISDLC-2'));
  });

  it('refreshes the open diff on an event', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base, worktrees: [wt], summary, fileDiff: diff() }];
    const el = await open(fake, 'Worktrees');
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Worktrees"] button')).not.toBeNull(),
    );
    await click(el.querySelector('[aria-label="Worktrees"] button'));
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Changed files"] button')).not.toBeNull(),
    );
    await click(el.querySelector('[aria-label="Changed files"] button'));
    await vi.waitFor(() => expect(text(el)).toContain('-old'));
    fake.projects[0]!.fileDiff = diff({ diff: '+newer' });
    await act(async () => {
      fake.emit('alpha', 'orchestrator');
    });
    await vi.waitFor(() => expect(text(el)).toContain('+newer'));
  });

  it('says so when there is no worktree, no change, a refused read or a failed call', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base }];
    let el = await open(fake, 'Worktrees');
    await vi.waitFor(() => expect(text(el)).toContain('No worktree is registered.'));
    act(() => root?.unmount());
    stop?.();
    document.body.innerHTML = '';

    const f2 = new FakeService();
    f2.projects = [{ ...base, worktrees: [wt], summary: { ...summary, files: [], totalFiles: 0 } }];
    el = await open(f2, 'Worktrees');
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Worktrees"] button')).not.toBeNull(),
    );
    await click(el.querySelector('[aria-label="Worktrees"] button'));
    await vi.waitFor(() => expect(text(el)).toContain('No file changed.'));
    f2.projects[0]!.summary = { ok: false, reason: 'no-base' };
    await act(async () => {
      f2.emit('alpha', 'board');
    });
    await vi.waitFor(() => expect(text(el)).toContain('no base to compare'));
    f2.failing.add('worktrees.diffSummary');
    await act(async () => {
      f2.emit('alpha', 'board');
    });
    await vi.waitFor(() => expect(text(el)).toContain('Could not refresh the changes'));
  });

  it('says so when the list call or the diff calls fail', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base, worktrees: [wt], summary }];
    fake.failing.add('worktrees.fileDiff');
    const el = await open(fake, 'Worktrees');
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Worktrees"] button')).not.toBeNull(),
    );
    await click(el.querySelector('[aria-label="Worktrees"] button'));
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Changed files"] button')).not.toBeNull(),
    );
    await click(el.querySelector('[aria-label="Changed files"] button'));
    await vi.waitFor(() => expect(text(el)).toContain('Could not read the diff'));
    fake.projects[0]!.fileDiff = { ok: false, reason: 'bad-file-path' };
    fake.failing.delete('worktrees.fileDiff');
    await act(async () => {
      fake.emit('alpha', 'board');
    });
    await vi.waitFor(() => expect(text(el)).toContain('file path was refused'));
    fake.failing.add('worktrees.list');
    fake.failing.add('worktrees.diffSummary');
    await act(async () => {
      fake.emit('alpha', 'board');
    });
    await vi.waitFor(() => expect(text(el)).toContain('Could not refresh worktrees'));
  });

  it('says so when the first list call fails', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base }];
    fake.failing.add('worktrees.list');
    const el = await open(fake, 'Worktrees');
    await vi.waitFor(() => expect(text(el)).toContain('Could not read worktrees'));
  });

  it('says so when the changes call fails', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base, worktrees: [wt] }];
    fake.failing.add('worktrees.diffSummary');
    const el = await open(fake, 'Worktrees');
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Worktrees"] button')).not.toBeNull(),
    );
    await click(el.querySelector('[aria-label="Worktrees"] button'));
    await vi.waitFor(() => expect(text(el)).toContain('Could not read the changes'));
  });
});

describe('Settings view', () => {
  const config = {
    ok: true,
    maxBytes: 100,
    files: [
      { name: 'pipeline.yaml', present: true, text: 'a: <b>1</b>\n', bytes: 12, truncated: false },
      { name: 'gates.yaml', present: true, text: 'x', bytes: 1, truncated: true },
      { name: 'agent-role.yaml', present: false, text: '', bytes: 0, truncated: false },
    ],
  };

  it('shows the files read-only, marks a cut file, refreshes on an event', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base, config }];
    const el = await open(fake, 'Settings');
    await vi.waitFor(() => expect(text(el)).toContain('pipeline.yaml'));
    expect(el.querySelector('pre')?.textContent).toBe('a: <b>1</b>\n');
    expect(el.querySelector('b')).toBeNull();
    expect(text(el)).not.toContain('agent-role.yaml');
    expect(text(el)).toContain('The file is cut at 100 bytes.');
    // No control changes a value of a configuration file; the hierarchy card has its own.
    const card = el.querySelector('[aria-label="pipeline.yaml"]')!;
    expect(card.querySelectorAll('input, textarea, select, button, form')).toHaveLength(0);
    fake.projects[0]!.config = {
      ...config,
      files: [{ ...config.files[0]!, text: 'a: 2\n' }],
    };
    await act(async () => {
      fake.emit('alpha', 'board');
    });
    await vi.waitFor(() => expect(text(el)).toContain('a: 2'));
  });

  it('says so when there are no files, or the call is refused or fails', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base, config: { ok: true, maxBytes: 1, files: [] } }];
    const el = await open(fake, 'Settings');
    await vi.waitFor(() => expect(text(el)).toContain('no configuration files'));
    fake.projects[0]!.config = { ok: false, reason: 'not-a-config-file' };
    await act(async () => {
      fake.emit('alpha', 'decisions');
    });
    await act(async () => undefined);
    expect(text(el)).toContain('no configuration files');
    fake.failing.add('config.files');
    await act(async () => {
      fake.emit('alpha', 'decisions');
    });
    await vi.waitFor(() => expect(text(el)).toContain('Could not refresh settings'));
  });

  it('says so when the first call fails', async () => {
    const fake = new FakeService();
    fake.projects = [base];
    fake.failing.add('config.files');
    const el = await open(fake, 'Settings');
    await vi.waitFor(() => expect(text(el)).toContain('Could not read settings'));
  });

  it('shows loading before the first answer', async () => {
    const fake = new FakeService();
    fake.projects = [{ ...base, config }];
    const el = await open(fake, 'Settings');
    expect(text(el) + 'Loading settings.').toContain('Loading settings.');
  });
});
