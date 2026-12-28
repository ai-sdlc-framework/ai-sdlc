import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { collectDiskReport } from './disk-report.js';
import {
  claudeSettingsFile,
  readTranscriptLimitGb,
  readTranscriptSize,
  readTranscriptStatus,
  refreshTranscriptSize,
  TRANSCRIPT_GB,
  transcriptSizeFile,
  transcriptStateDir,
  transcriptsDir,
} from './transcripts.js';
import { setTranscriptSettings } from './transcripts-write.js';

const NOW = new Date('2026-12-27T12:00:00.000Z');
const DAY = 86_400_000;
const homes: string[] = [];
afterEach(() => {
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true });
});

function home(settings?: string): string {
  const h = mkdtempSync(join(tmpdir(), 'transcripts-'));
  homes.push(h);
  if (settings !== undefined) {
    mkdirSync(join(h, '.claude'), { recursive: true });
    writeFileSync(claudeSettingsFile(h), settings);
  }
  return h;
}

function put(h: string, rel: string, ageDays: number): string {
  const file = join(transcriptsDir(h), rel);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, 'x'.repeat(8000));
  const at = new Date(NOW.getTime() - ageDays * DAY);
  utimesSync(file, at, at);
  return file;
}

const allocated = (file: string) => lstatSync(file).blocks * 512;
const settingsText = (h: string) => readFileSync(claudeSettingsFile(h), 'utf8');

function filled(h: string): string[] {
  const files = [
    put(h, 'proj/a.jsonl', 1),
    put(h, 'proj/b.jsonl', 40),
    put(h, 'proj/b/tool-results/out.txt', 40),
  ];
  put(h, 'proj/memory/note.md', 400);
  return files;
}

describe('transcript figures', () => {
  it('measures size, oldest transcript, growth and ages without the memory notes', async () => {
    const h = home('{}');
    const [recent, old, out] = filled(h);
    symlinkSync(transcriptsDir(h), join(transcriptsDir(h), 'proj', 'loop'));
    expect(await refreshTranscriptSize(h, NOW)).toBe(true);
    const size = readTranscriptSize(h)!;
    expect(size.files).toBe(3);
    expect(size.oldestAt).toBe(new Date(NOW.getTime() - 40 * DAY).toISOString());
    expect(size.growthBytesPerDay).toBe(Math.round(allocated(recent!) / 7));
    expect(size.ages).toEqual([
      [1, 1, allocated(recent!)],
      [40, 2, allocated(old!) + allocated(out!)],
    ]);
    expect(size.bytes).toBeGreaterThan(3 * allocated(recent!));
    const status = readTranscriptStatus(h);
    expect(status).toMatchObject({ days: 30, daysIsDefault: true, limitGb: 60 });
    expect(status.expectedBytes).toBe(size.growthBytesPerDay * 30);
  });

  it('measures at most once an hour', async () => {
    const h = home();
    put(h, 'proj/a.jsonl', 1);
    expect(await refreshTranscriptSize(h, NOW)).toBe(true);
    put(h, 'proj/c.jsonl', 1);
    expect(await refreshTranscriptSize(h, new Date(NOW.getTime() + 59 * 60_000))).toBe(false);
    expect(readTranscriptSize(h)!.files).toBe(1);
    expect(await refreshTranscriptSize(h, new Date(NOW.getTime() + 60 * 60_000))).toBe(true);
    expect(readTranscriptSize(h)!.files).toBe(2);
  });

  it('averages a young folder over its own age, and holds nothing without a folder', async () => {
    const h = home();
    expect(readTranscriptSize(h)).toMatchObject({ bytes: 0, files: 0 });
    expect(await refreshTranscriptSize(h, NOW)).toBe(false);
    const file = put(h, 'proj/a.jsonl', 2);
    expect(readTranscriptSize(h)).toBeUndefined();
    expect(readTranscriptStatus(h).bytes).toBeNull();
    await refreshTranscriptSize(h, NOW);
    expect(readTranscriptSize(h)!.growthBytesPerDay).toBe(Math.round(allocated(file) / 2));
  });

  it('says what it cannot read', () => {
    expect(readTranscriptStatus(home('{"a":')).settingsError).toContain('not valid JSON');
    expect(readTranscriptStatus(home('[1]')).days).toBeNull();
    expect(readTranscriptStatus(home('{"cleanupPeriodDays":"9"}')).settingsError).toContain(
      'not a number',
    );
  });
});

describe('setTranscriptSettings', () => {
  const before = {
    model: 'opus',
    env: { A: '1' },
    cleanupPeriodDays: 30,
    hooks: { PreToolUse: [{ matcher: 'Bash' }] },
    enabledPlugins: { 'a@b': true },
  };

  it('changes only cleanupPeriodDays', () => {
    const h = home(JSON.stringify(before));
    expect(setTranscriptSettings(h, { cleanupPeriodDays: 180 }, 'operator:t', NOW)).toEqual({
      ok: true,
    });
    const after = JSON.parse(settingsText(h));
    expect(after).toEqual({ ...before, cleanupPeriodDays: 180 });
    expect(Object.keys(after)).toEqual(Object.keys(before));
    expect(readFileSync(join(transcriptStateDir(h), 'changes.jsonl'), 'utf8')).toContain(
      '"by":"operator:t","cleanupPeriodDays":180',
    );
    expect(readdirSync(join(h, '.claude'))).toEqual(['settings.json']);
  });

  it('creates an absent file and keeps a symlinked one a symlink', () => {
    const h = home();
    expect(setTranscriptSettings(h, { cleanupPeriodDays: 90 }, 'op').ok).toBe(true);
    expect(JSON.parse(settingsText(h))).toEqual({ cleanupPeriodDays: 90 });

    const linked = home();
    mkdirSync(join(linked, '.claude'));
    writeFileSync(join(linked, 'real.json'), '{"keep":1}');
    symlinkSync(join(linked, 'real.json'), claudeSettingsFile(linked));
    setTranscriptSettings(linked, { cleanupPeriodDays: 90 }, 'op');
    expect(lstatSync(claudeSettingsFile(linked)).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(join(linked, 'real.json'), 'utf8'))).toEqual({
      keep: 1,
      cleanupPeriodDays: 90,
    });
  });

  it.each([0, -5, 6, 1.5, 366, '90', Number.NaN])('refuses %s days', (bad) => {
    const h = home(JSON.stringify(before));
    const r = setTranscriptSettings(h, { cleanupPeriodDays: bad as number }, 'op');
    expect(r.ok).toBe(false);
    expect(settingsText(h)).toBe(JSON.stringify(before));
  });

  it('refuses a bad limit and an empty change', () => {
    const h = home();
    expect(setTranscriptSettings(h, { limitGb: 0 }, 'op').ok).toBe(false);
    expect(setTranscriptSettings(h, {}, 'op').ok).toBe(false);
    expect(readTranscriptLimitGb(h)).toBe(60);
  });

  it('leaves invalid JSON as it is', () => {
    const h = home('{ not json');
    expect(setTranscriptSettings(h, { cleanupPeriodDays: 90 }, 'op')).toMatchObject({ ok: false });
    expect(settingsText(h)).toBe('{ not json');
  });

  it('names the files and bytes a lower number deletes before it saves', async () => {
    const h = home('{"cleanupPeriodDays":90}');
    put(h, 'proj/a.jsonl', 1);
    expect(setTranscriptSettings(h, { cleanupPeriodDays: 30 }, 'op')).toMatchObject({
      ok: false,
      reason: expect.stringContaining('not measured yet'),
    });
    rmSync(transcriptsDir(h), { recursive: true });
    const [, old, out] = filled(h);
    await refreshTranscriptSize(h, NOW);
    expect(setTranscriptSettings(h, { cleanupPeriodDays: 30 }, 'op')).toMatchObject({
      ok: false,
      confirm: { files: 2, bytes: allocated(old!) + allocated(out!) },
    });
    expect(settingsText(h)).toBe('{"cleanupPeriodDays":90}');
    expect(setTranscriptSettings(h, { cleanupPeriodDays: 30, confirmLower: true }, 'op')).toEqual({
      ok: true,
    });
    expect(JSON.parse(settingsText(h)).cleanupPeriodDays).toBe(30);
    // The write deletes nothing; Claude Code does, later.
    expect(existsSync(old!)).toBe(true);
  });
});

describe('the size limit', () => {
  it('is reported against the disk and deletes nothing when reached', async () => {
    const h = home();
    const files = filled(h);
    expect(setTranscriptSettings(h, { limitGb: 1 }, 'op').ok).toBe(true);
    expect(readTranscriptLimitGb(h)).toBe(1);
    await refreshTranscriptSize(h, NOW);
    const report = () =>
      collectDiskReport({
        repoRoot: h,
        boardDir: join(h, 'board'),
        home: h,
        psOutput: '',
        now: NOW,
      }).metrics.find((m) => m.key === 'transcriptBytes')!;
    expect(report()).toMatchObject({
      limit: TRANSCRIPT_GB,
      value: readTranscriptSize(h)!.bytes,
      scope: 'machine',
    });
    // A stored figure far over the limit: still only a figure.
    writeFileSync(
      transcriptSizeFile(h),
      JSON.stringify({ ...readTranscriptSize(h), bytes: 5 * TRANSCRIPT_GB }),
    );
    expect(report().value).toBe(5 * TRANSCRIPT_GB);
    expect(await refreshTranscriptSize(h, NOW)).toBe(false);
    for (const f of files) expect(existsSync(f)).toBe(true);
  });
});
