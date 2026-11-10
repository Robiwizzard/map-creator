import type { Rng } from '../rng.ts';
import { getCulture, type NameCulture } from './culture.ts';
import { sampleMarkov, titleCase, trainMarkov, type MarkovModel } from './markov.ts';
import { sampleSyllables, syllablesFrom, type SyllableSet } from './syllables.ts';

export type NameKind = 'region' | 'settlement' | 'river' | 'tavern' | 'shop' | 'person';
export const NAME_KINDS: readonly NameKind[] = [
  'region',
  'settlement',
  'river',
  'tavern',
  'shop',
  'person',
];

export interface NameOptions {
  /** Used-name set for the project; the result is added to it. Without one, no uniqueness is enforced. */
  registry?: NameRegistry;
  /** Markov order, 2 or 3. Default 2. */
  order?: 2 | 3;
  /** Override the per-kind length bounds (characters, spaces count). */
  minLength?: number;
  maxLength?: number;
  /** Allow names identical to a training-list entry. Default false. */
  allowTrainingCopies?: boolean;
}

/** Names already used in one project (case-insensitive). */
export class NameRegistry {
  private used = new Set<string>();
  constructor(initial: Iterable<string> = []) {
    for (const n of initial) this.add(n);
  }
  has(name: string): boolean {
    return this.used.has(name.toLowerCase());
  }
  add(name: string): void {
    this.used.add(name.toLowerCase());
  }
  get size(): number {
    return this.used.size;
  }
  /** Names in insertion order (lowercase), to store in a project. */
  toJSON(): string[] {
    return [...this.used];
  }
}

/** Default [min, max] length per kind. */
export const NAME_BOUNDS: Record<NameKind, [number, number]> = {
  region: [4, 14],
  settlement: [4, 12],
  river: [3, 12],
  person: [3, 12],
  tavern: [8, 36],
  shop: [8, 36],
};

const ADJECTIVES =
  'Red Golden Silver Black White Green Grey Crooked Laughing Sleeping Drunken Merry Rusty Broken Wandering Hungry Gilded Salty Jolly Weary Proud Lucky Silent Burning'.split(
    ' ',
  );
const TAVERN_NOUNS =
  'Stag Boar Raven Lantern Anchor Crown Griffin Barrel Hound Goose Dragon Lion Cauldron Horn Mermaid Oak Swan Wolf Fiddle Plough'.split(
    ' ',
  );
const SHOP_NOUNS =
  'Anvil Forge Loom Needle Scale Quill Kettle Cartwheel Chandlery Apothecary Bakery Smithy Tannery Cooperage Emporium Pantry Candle Bellows'.split(
    ' ',
  );

type ListKey = 'place' | 'person' | 'river';
interface Trained {
  markov: Record<ListKey, MarkovModel>;
  syllables: Record<ListKey, SyllableSet>;
  known: Set<string>;
}
const cache = new WeakMap<NameCulture, Map<number, Trained>>();

function trained(c: NameCulture, order: 2 | 3): Trained {
  let byOrder = cache.get(c);
  if (!byOrder) cache.set(c, (byOrder = new Map()));
  let t = byOrder.get(order);
  if (!t) {
    // Rivers have short lists, so their chain also learns from the place names.
    const riverData = [...c.river, ...c.place];
    t = {
      markov: {
        place: trainMarkov(c.place, order),
        person: trainMarkov(c.person, order),
        river: trainMarkov(riverData, order),
      },
      syllables: {
        place: syllablesFrom(c.place),
        person: syllablesFrom(c.person),
        river: syllablesFrom(riverData),
      },
      known: new Set([...c.person, ...c.place, ...c.river].map((n) => n.toLowerCase())),
    };
    byOrder.set(order, t);
  }
  return t;
}

const MAX_TRIES = 60;

/** One word from the Markov chain (syllable fallback when the chain keeps failing), within bounds. */
function word(
  c: NameCulture,
  list: ListKey,
  rng: Rng,
  min: number,
  max: number,
  order: 2 | 3,
  allowCopies: boolean,
  taken: (w: string) => boolean,
): string {
  const t = trained(c, order);
  const ok = (w: string | null): w is string =>
    w !== null &&
    w.length >= min &&
    w.length <= max &&
    (allowCopies || !t.known.has(w)) &&
    !taken(w);
  for (let i = 0; i < MAX_TRIES; i++) {
    const w = sampleMarkov(t.markov[list], rng, max);
    if (ok(w)) return titleCase(w);
  }
  for (let i = 0; i < MAX_TRIES; i++) {
    const w = sampleSyllables(t.syllables[list], rng, 3);
    if (ok(w)) return titleCase(w);
  }
  // Last resort (bounds nothing can meet): clamp a syllable name into range. The caller numbers repeats.
  const w = sampleSyllables(t.syllables[list], rng, 2).slice(0, max);
  return titleCase(w.length >= min ? w : w + 'a'.repeat(min - w.length));
}

/**
 * A culture-flavoured name. Seeded: the same rng state gives the same name. When `registry` is given the name is
 * unique in it (case-insensitive) and recorded there; if no unique name is found a number is appended.
 * `culture` is an id of a loaded culture or a culture object (custom lists).
 */
export function nameFor(
  kind: NameKind,
  culture: string | NameCulture,
  rng: Rng,
  opts: NameOptions = {},
): string {
  const c = typeof culture === 'string' ? getCulture(culture) : culture;
  const order = opts.order ?? 2;
  const [dMin, dMax] = NAME_BOUNDS[kind];
  const min = opts.minLength ?? dMin;
  const max = opts.maxLength ?? dMax;
  if (min > max) throw new Error(`minLength ${min} is above maxLength ${max}`);
  const allowCopies = opts.allowTrainingCopies ?? false;
  const reg = opts.registry;
  const taken = (w: string): boolean => (reg ? reg.has(w) : false);
  const personWord = (): string => word(c, 'person', rng, 3, 10, order, true, () => false);

  const build = (): string => {
    switch (kind) {
      case 'region':
      case 'settlement':
        return word(c, 'place', rng, min, max, order, allowCopies, taken);
      case 'river':
        return word(c, 'river', rng, min, max, order, allowCopies, taken);
      case 'person':
        return word(c, 'person', rng, min, max, order, allowCopies, taken);
      case 'tavern': {
        const p = rng.int(0, 2);
        if (p === 0) return `The ${rng.pick(ADJECTIVES)} ${rng.pick(TAVERN_NOUNS)}`;
        if (p === 1) return `The ${rng.pick(TAVERN_NOUNS)} and ${rng.pick(TAVERN_NOUNS)}`;
        return `${personWord()}'s Rest`;
      }
      case 'shop': {
        if (rng.chance(0.5)) return `The ${rng.pick(ADJECTIVES)} ${rng.pick(SHOP_NOUNS)}`;
        return `${personWord()}'s ${rng.pick(SHOP_NOUNS)}`;
      }
    }
  };

  const fits = (n: string): boolean => n.length >= min && n.length <= max;
  let name = build();
  for (let i = 0; i < MAX_TRIES && (taken(name) || !fits(name)); i++) name = build();
  if (reg) {
    // Pattern kinds can exhaust their combination space: number the repeat.
    for (let n = 2; reg.has(name); n++) name = `${name.replace(/ \d+$/, '')} ${n}`;
    reg.add(name);
  }
  return name;
}
