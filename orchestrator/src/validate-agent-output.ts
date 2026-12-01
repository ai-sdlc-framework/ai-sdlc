/**
 * Post-agent output validation — enforces guardrails before push.
 *
 * Pure validation module with no side effects (fully testable).
 */

import { execFile } from 'node:child_process';
import { cleanGitEnv } from './runtime/git-env.js';

export interface ValidationContext {
  filesChanged: string[];
  workDir: string;
  constraints: {
    /** Warning-level file-count guideline; undefined means no limit (AISDLC-1478). */
    maxFilesPerChange?: number;
    requireTests: boolean;
    blockedPaths: string[];
  };
  guardrails: {
    maxLinesPerPR?: number;
  };
}

export interface ValidationViolation {
  rule: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface ValidationResult {
  passed: boolean;
  violations: ValidationViolation[];
}

/**
 * Match a file path against a blocked-path pattern.
 * Supports simple glob suffixes: `foo/**` matches anything under `foo/`.
 */
function matchesBlockedPath(filePath: string, pattern: string): boolean {
  const base = pattern.replace(/\/?\*\*$/, '');
  return filePath === base || filePath.startsWith(base.endsWith('/') ? base : `${base}/`);
}

/**
 * Parse total changed lines from `git diff --stat` output.
 * The last line looks like: ` 3 files changed, 40 insertions(+), 12 deletions(-)`
 */
function parseDiffStatLines(diffStat: string): number {
  const match = diffStat.match(/(\d+)\s+insertions?\(\+\)(?:,\s*(\d+)\s+deletions?\(-\))?/);
  if (!match) {
    // Try deletions-only format: `1 file changed, 5 deletions(-)`
    const delOnly = diffStat.match(/(\d+)\s+deletions?\(-\)/);
    return delOnly ? Number(delOnly[1]) : 0;
  }
  return Number(match[1]) + (match[2] ? Number(match[2]) : 0);
}

/**
 * Validate agent output against guardrails and constraints.
 */
export async function validateAgentOutput(ctx: ValidationContext): Promise<ValidationResult> {
  const violations: ValidationViolation[] = [];

  // 1. Blocked paths
  for (const file of ctx.filesChanged) {
    for (const pattern of ctx.constraints.blockedPaths) {
      if (matchesBlockedPath(file, pattern)) {
        violations.push({
          rule: 'blocked-path',
          message: `File \`${file}\` matches blocked path \`${pattern}\` — this change will be rejected. Remove modifications to this file.`,
          severity: 'error',
        });
      }
    }
  }

  // 2. File count (warning-level guideline, only when the operator set one)
  const maxFiles = ctx.constraints.maxFilesPerChange;
  if (maxFiles !== undefined && ctx.filesChanged.length > maxFiles) {
    violations.push({
      rule: 'max-files',
      message: `Changed ${ctx.filesChanged.length} files (guideline ${maxFiles}). Split this change into smaller PRs.`,
      severity: 'warning',
    });
  }

  // 3. Max lines per PR
  if (ctx.guardrails.maxLinesPerPR !== undefined) {
    // cleanGitEnv() prevents leaked GIT_DIR from binding this call to a
    // parent process's git repo (AISDLC-72).
    // Diff against the merge base so a multi-commit branch is measured in full.
    const gitOut = (args: string[]): Promise<string> =>
      new Promise<string>((resolve, reject) => {
        execFile('git', args, { cwd: ctx.workDir, env: cleanGitEnv() }, (err, out) =>
          err ? reject(err) : resolve(out),
        );
      });
    let base = 'HEAD~1';
    for (const ref of ['origin/main', 'main']) {
      try {
        base = (await gitOut(['merge-base', 'HEAD', ref])).trim() || base;
        break;
      } catch {
        // ref absent: try the next, else keep HEAD~1
      }
    }
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(
        'git',
        ['diff', '--stat', base],
        { cwd: ctx.workDir, env: cleanGitEnv() },
        (err, out) => {
          if (err) reject(err);
          else resolve(out);
        },
      );
    });
    const totalLines = parseDiffStatLines(stdout);
    if (totalLines > ctx.guardrails.maxLinesPerPR) {
      violations.push({
        rule: 'max-lines',
        message: `Changed ${totalLines} lines (max ${ctx.guardrails.maxLinesPerPR}). Consider breaking this into smaller incremental changes.`,
        severity: 'warning',
      });
    }
  }

  // 4. Require tests
  if (ctx.constraints.requireTests) {
    const hasTestFile = ctx.filesChanged.some((f) => /\.test\./.test(f) || /\.spec\./.test(f));
    if (!hasTestFile) {
      violations.push({
        rule: 'require-tests',
        message: 'No test file found in changed files. Add or update tests to cover your changes.',
        severity: 'error',
      });
    }
  }

  // AISDLC-1478: the file-count guideline is advisory. It is reported but never fails
  // validation, so prompts can truthfully call it "not enforced". Every other rule
  // keeps its existing blocking behaviour.
  return { passed: violations.every((v) => v.rule === 'max-files'), violations };
}
