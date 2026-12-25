// AISDLC-1753: the hooks side of the stored tier notices. The file and its line shapes are owned by
// `pipeline-cli/src/decisions/tier-notices.ts`; a module has no fs, so it goes through `process.run`.
import { resolveBoardDir, safe } from './executor.ts';

type Any = any;
type Run = (a: { command: string; args: string[] }) => Promise<Any>;

/** Most notices shown in one turn; the rest stay unread for the next. */
export const NOTICES_PER_TURN = 20;

/**
 * argv: board, heard text, tier to list. Marks read every unread notice whose text is in the heard text,
 * then prints `[{at,text}]` of the remaining unread notices of the tier.
 */
export const TIER_NOTICE_SCRIPT =
  "const fs=require('fs'),p=require('path');const [b,heard,tier]=process.argv.slice(1);const f=p.join(b,'handoff/tier-notices.jsonl');let raw='';try{raw=fs.readFileSync(f,'utf8')}catch(e){}const m=new Map();for(const l of raw.split('\\n')){try{const e=JSON.parse(l);if(e.type==='notice')m.set(e.id,e);else if(e.type==='read')m.delete(e.id)}catch(x){}}const rest=[];let out='';for(const n of m.values()){if(heard&&heard.includes(n.text))out+=JSON.stringify({type:'read',id:n.id,at:new Date().toISOString()})+'\\n';else if(n.tier===tier)rest.push({at:n.at,text:n.text})}if(out)fs.appendFileSync(f,out);console.log(JSON.stringify(rest))";

/**
 * Acknowledge the notices `heard` carries and return the unread ones of `tier` (none when `tier` is
 * empty). Never throws; an unreachable board reads as no notices, which leaves them unread.
 */
export async function tierNotices(
  run: Run | undefined,
  where: { boardDir?: string; projectDir?: string },
  heard: string,
  tier: 'design' | '',
): Promise<Array<{ at: string; text: string }>> {
  if (!run) return [];
  const board = await resolveBoardDir(run, where.boardDir, where.projectDir);
  if (!board) return [];
  const r = await safe(() =>
    run({ command: 'node', args: ['-e', TIER_NOTICE_SCRIPT, board, heard, tier] }),
  );
  try {
    const v = JSON.parse(String(((r.value ?? {}) as Any).stdout ?? ''));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
