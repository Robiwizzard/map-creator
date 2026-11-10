import type { Rng } from '../rng.ts';

export interface SyllableSet {
  start: string[];
  mid: string[];
  end: string[];
}

const VOWELS = 'aeiouy';

/** Split a lowercase word into syllable-ish chunks: (consonants)(vowels), a trailing consonant cluster joins the last. */
export function splitSyllables(word: string): string[] {
  const parts = word.toLowerCase().match(/[^aeiouy]*[aeiouy]+|[^aeiouy]+$/g) ?? [];
  if (parts.length > 1 && !VOWELS.includes(parts[parts.length - 1].slice(-1))) {
    const tail = parts.pop() as string;
    parts[parts.length - 1] += tail;
  }
  return parts;
}

/** Build the fallback syllable inventory from a base list: first, inner and last syllables of each name. */
export function syllablesFrom(list: readonly string[]): SyllableSet {
  const set: SyllableSet = { start: [], mid: [], end: [] };
  for (const raw of list) {
    const s = splitSyllables(raw.trim());
    if (s.length === 0) continue;
    if (s.length === 1) {
      set.start.push(s[0]);
      set.end.push(s[0]);
      continue;
    }
    set.start.push(s[0]);
    set.end.push(s[s.length - 1]);
    for (let i = 1; i < s.length - 1; i++) set.mid.push(s[i]);
  }
  if (set.mid.length === 0) set.mid = [...set.start];
  return set;
}

/** Glue 2 to `maxSyllables` syllables (lowercase). Returns '' only for an empty set. */
export function sampleSyllables(set: SyllableSet, rng: Rng, maxSyllables = 3): string {
  if (set.start.length === 0 || set.end.length === 0) return '';
  const n = rng.int(2, Math.max(2, maxSyllables));
  let out = rng.pick(set.start);
  for (let i = 1; i < n - 1; i++) out += rng.pick(set.mid);
  return out + rng.pick(set.end);
}
