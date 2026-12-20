/**
 * Splits a decision's stored draft at the rubric's steps (skill `decision-rubric`): a line that
 * starts with a step name, numbered or bold, opens a row. A draft without them is all intro.
 */

const STEP =
  /^(?:\d+\.\s+)?(\*\*)?((?:Requirement|Problem|Evidence|Options|Recommendation|Counter-argument|What would reject|Reject-all|What it costs|Costs?|Trace|Silent failure|Domain review|Pick|Check)\b[^.:*]{0,60})[.:]/;

export interface RubricSections {
  intro: string;
  rows: { label: string; text: string }[];
}

export function rubricSections(draft: string): RubricSections {
  const intro: string[] = [];
  const rows: { label: string; lines: string[] }[] = [];
  let fenced = false;
  for (const line of draft.replace(/\r\n?/g, '\n').split('\n')) {
    const m = fenced ? null : STEP.exec(line);
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (m) {
      let rest = line.slice(m[0].length);
      // The bold that opened before the step name closes at the first `**` of the rest.
      if (m[1]) rest = rest.replace('**', '');
      rows.push({ label: m[2]!.trim(), lines: [rest.trim()] });
    } else (rows.at(-1)?.lines ?? intro).push(line);
  }
  return {
    intro: intro.join('\n').trim(),
    rows: rows.map((r) => ({ label: r.label, text: r.lines.join('\n').trim() })),
  };
}
