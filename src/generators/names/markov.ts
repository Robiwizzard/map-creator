import type { Rng } from '../rng.ts';

const START = '^';
const END = '$';

/** Character-level Markov chain: for each context (last 1..order characters) a table of next-character counts. */
export interface MarkovModel {
  order: number;
  /** context -> next char ('$' = end) -> count. */
  table: Map<string, Map<string, number>>;
}

export function trainMarkov(list: readonly string[], order = 2): MarkovModel {
  if (order !== 2 && order !== 3) throw new Error(`Markov order must be 2 or 3, got ${order}`);
  const table = new Map<string, Map<string, number>>();
  const bump = (ctx: string, ch: string): void => {
    let row = table.get(ctx);
    if (!row) table.set(ctx, (row = new Map()));
    row.set(ch, (row.get(ch) ?? 0) + 1);
  };
  for (const raw of list) {
    const name = raw.trim().toLowerCase();
    if (!name) continue;
    const chars = START.repeat(order) + name + END;
    for (let i = order; i < chars.length; i++) {
      // Record every context length from 1..order so generation can back off.
      for (let k = 1; k <= order; k++) bump(chars.slice(i - k, i), chars[i]);
    }
  }
  return { order, table };
}

/** Draw one raw (lowercase) string from the model, or null when it runs past `maxLen`. */
export function sampleMarkov(model: MarkovModel, rng: Rng, maxLen: number): string | null {
  let out = START.repeat(model.order);
  let len = 0;
  for (;;) {
    let row: Map<string, number> | undefined;
    for (let k = model.order; k >= 1 && !row; k--) row = model.table.get(out.slice(-k));
    if (!row) return null;
    let total = 0;
    for (const c of row.values()) total += c;
    let r = rng.next() * total;
    let pick = END;
    for (const [ch, c] of row) {
      r -= c;
      if (r < 0) {
        pick = ch;
        break;
      }
    }
    if (pick === END) return out.slice(model.order);
    out += pick;
    len++;
    if (len > maxLen) return null;
  }
}

/** Capitalise the first letter and any letter after a space, hyphen or apostrophe. */
export function titleCase(s: string): string {
  return s.replace(/(^|[\s'-])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase());
}
