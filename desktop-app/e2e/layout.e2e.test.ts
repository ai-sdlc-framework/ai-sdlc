/**
 * Every view in a browser (AISDLC-1854): each menu entry, and one item of it where the view has
 * one, at three window sizes. Layout faults are measured, and a screenshot is saved per stop.
 */
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROJECT, SESSION } from '../scripts/typing-sandbox.mjs';
import { startApp, type App } from './__test-helpers/app.js';
import { measure, settled, type KnownException } from './__test-helpers/layout.js';
import { EMPTY_PROJECT, seed } from './__test-helpers/seed.js';

const SIZES = [
  { width: 1200, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];
/** AISDLC-1855: a review captures only the views its change affects. Unset or empty means all. */
const ONLY = (process.env.AI_SDLC_LAYOUT_VIEWS ?? '').split(',').filter(Boolean);
const wanted = (entry: string) => ONLY.length === 0 || ONLY.includes(entry);
const SHOTS = fileURLToPath(new URL('../e2e-screenshots', import.meta.url));

/** Faults that stay for now. Each names one view and one element (a CSS selector), with why. */
const EXCEPTIONS: KnownException[] = [];

/** Opens one more stop from the view, or from the stop before it. */
interface Stop {
  name: string;
  open: (page: Page) => Promise<unknown>;
}

const click = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name }).first().click();

/**
 * The stops inside each view of the project with content. Every menu entry must be listed, with an
 * empty list when the view has no item to open.
 */
const DETAILS: Record<string, Stop[]> = {
  Decisions: [
    {
      name: 'detail',
      open: (p) =>
        p.getByRole('list', { name: 'Open decisions list' }).locator('button').first().click(),
    },
  ],
  Plans: [
    {
      name: 'detail',
      open: async (p) => {
        await p.getByRole('list', { name: 'RFCs' }).getByRole('button').first().click();
        await p.getByRole('list', { name: 'Tasks' }).waitFor();
      },
    },
    { name: 'reader', open: (p) => click(p, 'Read the full plan') },
  ],
  Tasks: [
    { name: 'detail', open: (p) => click(p, /^AISDLC-4:/) },
    { name: 'backlog', open: (p) => click(p, 'Backlog tasks by state') },
  ],
  Knowledge: [
    {
      name: 'entry',
      open: async (p) => {
        await click(p, /^Systems/);
        await click(p, /^fact/);
        await click(p, /^n2-/);
      },
    },
  ],
  Memories: [{ name: 'detail', open: (p) => click(p, /^unbroken/) }],
  Sessions: [
    {
      name: 'terminal',
      open: async (p) => {
        await click(p, `Attach ${SESSION}`);
        await p.getByText('attached', { exact: true }).waitFor();
      },
    },
  ],
  Runs: [
    {
      name: 'conversation',
      open: async (p) => {
        await click(p, 'AISDLC-3, attempt 2');
        // The live state of the running attempt repeats the last entry, so name the list.
        await p
          .getByRole('list', { name: 'Conversation' })
          .getByText('Read dispatch/board.ts')
          .waitFor();
      },
    },
    {
      name: 'call',
      open: async (p) => {
        await click(p, /^More of the/);
        await p.getByRole('region', { name: 'Output' }).waitFor();
      },
    },
    {
      name: 'logs',
      open: async (p) => {
        await click(p, 'Logs');
        await p.getByRole('list', { name: 'Log records' }).waitFor();
      },
    },
  ],
  Worktrees: [
    { name: 'changes', open: (p) => click(p, /worktrees\/aisdlc-1$/) },
    { name: 'diff', open: (p) => click(p, /^unbroken.*\.txt$/) },
  ],
  Extensions: [
    {
      name: 'detail',
      open: async (p) => {
        // The seeded agent: the other rows are whatever this machine has installed.
        await p.getByRole('searchbox', { name: 'Filter by name or source' }).fill('unbrokenun');
        await click(p, /^unbroken/);
        await p.getByText('Loaded by').waitFor();
      },
    },
  ],
  Settings: [],
  Resources: [],
};

let app: App;
let main: Page;
const faults: string[] = [];
const used = new Set<KnownException>();
/** `<project> <entry>` of each view that was opened and measured. */
const visited: string[] = [];
let entries: string[] = [];

beforeAll(async () => {
  await rm(SHOTS, { recursive: true, force: true });
  await mkdir(SHOTS, { recursive: true });
  app = await startApp(SIZES[0]!);
  main = app.page;
  await seed(app.sandbox);
  await main.reload();
});

afterAll(async () => {
  await app?.close();
});

/** Measures and photographs what is open now, at every size. */
async function stop(project: string, entry: string, name: string): Promise<void> {
  const excused = EXCEPTIONS.filter((e) => e.view === entry);
  for (const size of SIZES) {
    await main.setViewportSize(size);
    await settled(main);
    const at = `${size.width}x${size.height}`;
    await main.screenshot({ path: join(SHOTS, `${project}-${entry}-${name}-${at}.png`) });
    const seen = await measure(
      main,
      excused.map((e) => e.element),
    );
    for (const e of excused) if (seen.used.includes(e.element)) used.add(e);
    faults.push(...seen.faults.map((f) => `${entry} (${project}, ${name}) at ${at}: ${f}`));
  }
}

async function views(project: string, details: Record<string, Stop[]>): Promise<void> {
  await main.setViewportSize(SIZES[2]!);
  await main
    .getByRole('button', { name: new RegExp(`^${project}`) })
    .first()
    .click();
  const menu = main.locator(
    `[aria-label="Menu of ${project}"] > ul > li > button > span:first-child`,
  );
  await menu.first().waitFor();
  // The app's own menu, so a new view is opened without a change here.
  entries = await menu.allTextContents();
  for (const [i, entry] of entries.entries()) {
    if (!wanted(entry)) continue;
    await menu.nth(i).click();
    await settled(main);
    await stop(project, entry, 'view');
    visited.push(`${project} ${entry}`);
    for (const detail of details[entry] ?? []) {
      await main.setViewportSize(SIZES[2]!);
      await settled(main);
      await detail.open(main);
      await stop(project, entry, detail.name);
    }
  }
}

describe('every view stays in its boxes', () => {
  it('has a stop for every menu entry, and opens each in a project with content', async () => {
    await views(PROJECT, DETAILS);
    expect(entries.filter((e) => !(e in DETAILS))).toEqual([]);
    expect(Object.keys(DETAILS).filter((e) => !entries.includes(e))).toEqual([]);
    expect(visited).toEqual(entries.filter(wanted).map((e) => `${PROJECT} ${e}`));
  }, 600_000);

  it('opens each menu entry in an empty project', async () => {
    visited.length = 0;
    await views(EMPTY_PROJECT, {});
    expect(visited).toEqual(entries.filter(wanted).map((e) => `${EMPTY_PROJECT} ${e}`));
  }, 600_000);

  it('finds no layout fault and no page error', () => {
    expect(faults).toEqual([]);
    expect(app.errors).toEqual([]);
    // An exception that excuses nothing is removed from the list.
    expect(EXCEPTIONS.filter((e) => wanted(e.view) && !used.has(e))).toEqual([]);
  });
});
