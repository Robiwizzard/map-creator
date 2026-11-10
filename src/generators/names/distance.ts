/** Letter-bigram distribution of a set of names (lowercase letters only, word edges as '^' and '$'). */
export function bigramDistribution(names: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  let total = 0;
  for (const raw of names) {
    const w = `^${raw.toLowerCase().replace(/[^\p{L}]/gu, '')}$`;
    for (let i = 0; i + 1 < w.length; i++) {
      const bg = w.slice(i, i + 2);
      counts.set(bg, (counts.get(bg) ?? 0) + 1);
      total++;
    }
  }
  if (total === 0) return counts;
  for (const [k, v] of counts) counts.set(k, v / total);
  return counts;
}

/** Jensen-Shannon distance (root of the base-2 divergence) between two bigram distributions: 0 = identical, 1 = disjoint. */
export function bigramDistance(a: readonly string[], b: readonly string[]): number {
  const p = bigramDistribution(a);
  const q = bigramDistribution(b);
  let jsd = 0;
  for (const k of new Set([...p.keys(), ...q.keys()])) {
    const pi = p.get(k) ?? 0;
    const qi = q.get(k) ?? 0;
    const m = (pi + qi) / 2;
    if (pi > 0) jsd += 0.5 * pi * Math.log2(pi / m);
    if (qi > 0) jsd += 0.5 * qi * Math.log2(qi / m);
  }
  return Math.sqrt(Math.max(0, jsd));
}
