import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { buildReviewsCli } from '../cli/reviews.js';
import { REVIEW_FANOUT_CAP } from '../workflow/graph.js';
import {
  ADDED_REVIEWER_LIMIT,
  loadReviewerRegistry,
  REVIEWERS_CONFIG_PATH,
} from './reviewer-registry.js';

const DEFINITION = '.claude/agents/doc-reviewer.md';

let root: string;
let output: string;
let savedOut: typeof process.stdout.write;
let savedErr: typeof process.stderr.write;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'reviewer-registry-'));
  git('init', '-q');
  output = '';
  savedOut = process.stdout.write;
  savedErr = process.stderr.write;
  const capture = ((chunk: unknown) => {
    output += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  process.stdout.write = capture;
  process.stderr.write = capture;
});

afterEach(() => {
  process.stdout.write = savedOut;
  process.stderr.write = savedErr;
  process.exitCode = 0;
  removeFixtureDir(root);
});

function git(...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd: root,
    stdio: 'pipe',
  });
}

function write(path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function commit(): void {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '--no-verify', '-m', 'fixture');
}

function entry(id = 'doc-reviewer', path = DEFINITION, extra = ''): string {
  return `  - id: ${id}\n    agentDefinition: ${path}\n    description: checks docs\n${extra}`;
}

function config(...entries: string[]): void {
  write(REVIEWERS_CONFIG_PATH, `adopterReviewers:\n${entries.join('')}`);
  write(DEFINITION, 'Review the docs.\n');
}

async function checkConfig(...args: string[]): Promise<number> {
  process.exitCode = 0;
  await buildReviewsCli(['check-config', '--repo-root', root, ...args]).parseAsync();
  return Number(process.exitCode ?? 0);
}

/** Faults from the checkout and from the committed tree, which must agree on failing. */
async function faults(): Promise<string> {
  commit();
  const checkout = loadReviewerRegistry({ workDir: root });
  const committed = loadReviewerRegistry({ workDir: root, ref: 'HEAD' });
  expect(checkout.ok).toBe(false);
  expect(committed.ok).toBe(false);
  expect(await checkConfig()).toBe(1);
  expect(await checkConfig('--ref', 'HEAD')).toBe(1);
  return output;
}

describe('loadReviewerRegistry', () => {
  it('gives no entries for an absent file and check-config exits 0', async () => {
    commit();
    expect(loadReviewerRegistry({ workDir: root })).toEqual({ ok: true, reviewers: [] });
    expect(loadReviewerRegistry({ workDir: root, ref: 'HEAD' })).toEqual({
      ok: true,
      reviewers: [],
    });
    expect(await checkConfig()).toBe(0);
    expect(await checkConfig('--ref', 'HEAD')).toBe(0);
    expect(output).toContain('runs do not use this file yet');
  });

  it('loads an entry from a git ref and ignores working-tree changes', async () => {
    config(entry());
    commit();
    write(DEFINITION, 'changed\n');
    write(REVIEWERS_CONFIG_PATH, 'not: valid');
    expect(loadReviewerRegistry({ workDir: root, ref: 'HEAD' })).toEqual({
      ok: true,
      reviewers: [
        {
          id: 'doc-reviewer',
          agentDefinition: DEFINITION,
          description: 'checks docs',
          gating: true,
          definition: 'Review the docs.\n',
        },
      ],
    });
    expect(await checkConfig('--ref', 'HEAD')).toBe(0);
    expect(output).toContain('doc-reviewer (gating)');
  });

  it('reads an advisory entry from the checkout', async () => {
    config(entry('doc-reviewer', `./${DEFINITION}`, '    gating: false\n'));
    const result = loadReviewerRegistry({ workDir: root });
    expect(result.ok && result.reviewers[0]).toMatchObject({
      agentDefinition: DEFINITION,
      gating: false,
    });
    expect(await checkConfig()).toBe(0);
    expect(output).toContain('(advisory)');
  });

  it('refuses a parse error', async () => {
    write(REVIEWERS_CONFIG_PATH, 'adopterReviewers: [');
    expect(await faults()).toContain('parse error');
  });

  it.each([
    ['', 'parse error'],
    ['{}', "required property 'adopterReviewers'"],
    ['adopterReviewers: nope', 'must be array'],
    ['adopterReviewers: [null]', 'must be object'],
    ['adopterReviewers: []\nmaxReviewers: 3', "unknown field 'maxReviewers'"],
  ])('refuses the document %j', async (text, message) => {
    write(REVIEWERS_CONFIG_PATH, text);
    expect(await faults()).toContain(message);
  });

  it('refuses unknown fields and says classifierKey and fanOutWeight are not built', async () => {
    config(entry('doc-reviewer', DEFINITION, '    classifierKey: docs\n    fanOutWeight: x\n'));
    const out = await faults();
    expect(out).toContain("unknown field 'classifierKey' (it is not built)");
    expect(out).toContain("unknown field 'fanOutWeight' (it is not built)");
  });

  it('refuses a duplicate id and lists every fault', async () => {
    config(entry(), entry());
    const out = await faults();
    expect(out).toContain("duplicate id 'doc-reviewer'");
    expect(out).toContain('cap of 4');
  });

  it.each([
    'code-reviewer',
    'test-reviewer-docs',
    'security-reviewer2',
    'correctness-reviewer',
    'staged-review',
    'review-planner',
    'security',
  ])('refuses the reserved id %s', async (id) => {
    config(entry(id));
    expect(await faults()).toContain(`id '${id}' is reserved`);
  });

  it('refuses an id with other characters', async () => {
    config(entry('Doc_Reviewer'));
    expect(await faults()).toContain('must match pattern');
  });

  it('refuses a missing definition', async () => {
    config(entry('doc-reviewer', 'agents/nope.md'));
    expect(await faults()).toContain("'agents/nope.md' does not exist");
  });

  it('refuses an empty definition', async () => {
    config(entry());
    write(DEFINITION, '  \n');
    expect(await faults()).toContain('is empty');
  });

  it('refuses a directory as a definition', async () => {
    config(entry('doc-reviewer', '.claude/agents'));
    expect(await faults()).toContain("'.claude/agents' is not a");
  });

  it.each(['.claude/agents/', `${DEFINITION}/`])(
    'refuses the path %s with a trailing slash under both readers',
    async (path) => {
      config(entry('doc-reviewer', path));
      const out = await faults();
      const message = `'${path}' is not a file path inside the repository`;
      expect(out.split(message)).toHaveLength(3);
    },
  );

  it.each(['../outside.md', '/etc/hosts', 'a/../../outside.md', '.git/config', '.'])(
    'refuses the path %s',
    async (path) => {
      config(entry('doc-reviewer', `'${path}'`));
      expect(await faults()).toContain('is not a file path inside the repository');
    },
  );

  it('refuses a definition that is a symbolic link', async () => {
    config(entry('doc-reviewer', 'link.md'));
    symlinkSync('/etc/hosts', join(root, 'link.md'));
    expect(await faults()).toContain("'link.md'");
  });

  it('refuses a config directory that is a symbolic link', async () => {
    write('real/reviewers.yaml', 'adopterReviewers: []\n');
    symlinkSync('real', join(root, '.ai-sdlc'));
    expect(await faults()).toContain(REVIEWERS_CONFIG_PATH);
  });

  it('refuses two entries, names the cap, and derives the limit from it', async () => {
    expect(ADDED_REVIEWER_LIMIT).toBe(REVIEW_FANOUT_CAP - 3);
    config(entry());
    expect(loadReviewerRegistry({ workDir: root }).ok).toBe(true);
    config(entry(), entry('a11y-reviewer'));
    expect(await faults()).toContain(
      `2 added reviewers declared; at most 1 fits the review fan-out cap of ${REVIEW_FANOUT_CAP}`,
    );
  });

  it('treats an unknown ref as an error, not an empty list', async () => {
    commit();
    const result = loadReviewerRegistry({ workDir: root, ref: 'origin/nope' });
    expect(result.ok).toBe(false);
    expect(await checkConfig('--ref', 'origin/nope')).toBe(1);
    expect(output).toContain("cannot read git ref 'origin/nope'");
  });

  it('treats an unreadable object as an error, not an empty list', () => {
    config(entry());
    commit();
    const blob = execFileSync('git', ['rev-parse', `HEAD:${REVIEWERS_CONFIG_PATH}`], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
    removeFixtureDir(join(root, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
    const result = loadReviewerRegistry({ workDir: root, ref: 'HEAD' });
    expect(result.ok === false && result.errors[0]).toContain('git error');
  });

  it('reports a checkout read error', () => {
    const result = loadReviewerRegistry({ workDir: join(root, 'x'.repeat(5000)) });
    expect(result.ok).toBe(false);
  });
});

describe('check-config without --repo-root', () => {
  it('fails outside a git repository', async () => {
    const cwd = process.cwd();
    const plain = mkdtempSync(join(tmpdir(), 'reviewer-registry-plain-'));
    try {
      process.chdir(plain);
      process.exitCode = 0;
      await buildReviewsCli(['check-config']).parseAsync();
      expect(process.exitCode).toBe(1);
      process.chdir(root);
      process.exitCode = 0;
      await buildReviewsCli(['check-config']).parseAsync();
      expect(process.exitCode).toBe(0);
    } finally {
      process.chdir(cwd);
      removeFixtureDir(plain);
    }
  });
});
