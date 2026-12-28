/**
 * The stages of a verification command (AISDLC-1828). `a && b` stops at the first failure, and so
 * does `pnpm -r` without `--no-bail`, so a red run does not show that what follows it passed. A
 * parked task is released from a red main only when every stage was run on its own.
 *
 * @module steps/command-stages
 */

export type Scripts = Readonly<Record<string, string>>;

export interface StageInput {
  /** `scripts` of each `package.json`, keyed by its directory; `''` is the repository root. */
  packages: ReadonlyMap<string, Scripts>;
  /** How the package manager runs a local binary, such as `pnpm exec`. */
  exec: string;
}

const RECURSIVE = /^pnpm (?:-r|--recursive)(?: --no-bail)?(?: run)? ([\w:-]+)$/;
const ONE_PACKAGE = /^pnpm --filter \.\/(\S+)(?: run)? ([\w:-]+)$/;
const SCRIPT_RUN = /^(?:pnpm|npm|yarn)(?: run)? ([\w:-]+)$/;
/** Commands a script's stage can start with and run outside the script. */
const ON_PATH = /^(?:pnpm|npm|yarn|node|bash|sh) /;

/** Only `&&` leaves a part unrun after a failure; `;` runs both. */
const chains = (script: string | undefined): boolean => /&&/.test(script ?? '');

/**
 * The commands that together run all of `command`, none hiding behind another's failure.
 * `undefined` when that cannot be arranged.
 */
export function commandStages(
  command: string,
  input: StageInput,
  inScript = false,
  depth = 0,
): string[] | undefined {
  if (depth > 5) return undefined;
  const text = command.trim();
  if (text.includes('&&')) {
    // Quoting, grouping and shell state do not survive a split.
    if (/[;|()<>'"`$\n]/.test(text)) return undefined;
    const out: string[] = [];
    for (const part of text.split('&&')) {
      if (/^\s*(?:cd|export|set|source|\.)\s/.test(part)) return undefined;
      const stages = commandStages(part, input, inScript, depth + 1);
      if (!stages) return undefined;
      out.push(...stages);
    }
    return out;
  }
  if (/[;|\n]/.test(text)) return undefined;
  const all = RECURSIVE.exec(text)?.[1];
  if (all) {
    const hidden = [...input.packages].some(([dir, s]) => dir !== '' && chains(s[all]));
    return hidden ? undefined : [`pnpm -r --no-bail ${all}`];
  }
  const one = ONE_PACKAGE.exec(text);
  if (one) return chains(input.packages.get(one[1]!)?.[one[2]!]) ? undefined : [text];
  const name = SCRIPT_RUN.exec(text)?.[1];
  const script = name ? input.packages.get('')?.[name]?.trim() : undefined;
  if (script !== undefined) {
    const plain = !chains(script) && !RECURSIVE.test(script) && !SCRIPT_RUN.test(script);
    return plain ? [text] : commandStages(script, input, true, depth + 1);
  }
  return [inScript && !ON_PATH.test(text) ? `${input.exec} ${text}` : text];
}
