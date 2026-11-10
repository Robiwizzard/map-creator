import { describe, expect, it } from 'vitest';
import { createRng } from '../rng.ts';
import {
  NAME_BOUNDS,
  NAME_KINDS,
  NameRegistry,
  bigramDistance,
  getCulture,
  listCultureIds,
  nameFor,
  parseCulture,
  registerCulture,
  sampleSyllables,
  syllablesFrom,
  trainMarkov,
  sampleMarkov,
  type NameCulture,
  type NameKind,
} from './index.ts';

const SEEDS = ['alpha', 'bravo', 'charlie', 'delta', 'echo'];
const SAMPLE = 300;

function sample(kind: NameKind, culture: string | NameCulture, seed: string, n = SAMPLE): string[] {
  const rng = createRng(seed);
  return Array.from({ length: n }, () => nameFor(kind, culture, rng));
}

describe('shipped cultures', () => {
  it('has at least 5 valid cultures with recorded method and enough names', () => {
    const ids = listCultureIds();
    expect(ids.length).toBeGreaterThanOrEqual(5);
    for (const id of ids) {
      const c = getCulture(id);
      expect(c.method.length).toBeGreaterThan(40);
      expect(c.person.length).toBeGreaterThanOrEqual(40);
      expect(c.place.length).toBeGreaterThanOrEqual(40);
      expect(c.river.length).toBeGreaterThanOrEqual(15);
    }
  });

  it('parseCulture rejects bad data', () => {
    const good = { ...getCulture(listCultureIds()[0]) };
    expect(() => parseCulture({ ...good, id: 'Bad Id' })).toThrow(/id/);
    expect(() => parseCulture({ ...good, place: ['a', 'b'] })).toThrow(/at least 5/);
    expect(() => parseCulture({ ...good, person: [...good.person, '12!'] })).toThrow(/invalid/);
    expect(() => parseCulture(null)).toThrow();
  });
});

describe('nameFor', () => {
  it('is deterministic: same seed, same names; different seed, different names', () => {
    for (const culture of listCultureIds()) {
      for (const kind of NAME_KINDS) {
        const a = sample(kind, culture, 'seed-1', 30);
        expect(sample(kind, culture, 'seed-1', 30)).toEqual(a);
        expect(sample(kind, culture, 'seed-2', 30)).not.toEqual(a);
      }
    }
  });

  it('keeps every name inside the length bounds, for every kind, culture and seed', () => {
    for (const culture of listCultureIds()) {
      for (const kind of NAME_KINDS) {
        const [min, max] = NAME_BOUNDS[kind];
        for (const seed of SEEDS) {
          for (const n of sample(kind, culture, seed, 60)) {
            expect(n.length, `${culture}/${kind}: ${n}`).toBeGreaterThanOrEqual(min);
            expect(n.length, `${culture}/${kind}: ${n}`).toBeLessThanOrEqual(max);
            expect(n[0]).toBe(n[0].toUpperCase());
          }
        }
      }
    }
  });

  it('honours custom length bounds', () => {
    const rng = createRng('b');
    for (let i = 0; i < 100; i++) {
      const n = nameFor('settlement', 'nordic', rng, { minLength: 7, maxLength: 8 });
      expect(n.length).toBeGreaterThanOrEqual(7);
      expect(n.length).toBeLessThanOrEqual(8);
    }
  });

  it('never repeats a name within a registry, even past the combination space', () => {
    for (const culture of listCultureIds()) {
      for (const kind of NAME_KINDS) {
        const registry = new NameRegistry();
        const rng = createRng(`unique-${culture}-${kind}`);
        // 700 taverns and shops overrun the pattern space, which forces the numbered fallback.
        const names = Array.from({ length: 700 }, () => nameFor(kind, culture, rng, { registry }));
        expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
        expect(registry.size).toBe(names.length);
      }
    }
  });

  it('a registry shared between kinds also blocks cross-kind duplicates', () => {
    const registry = new NameRegistry(['Ravnsby']);
    expect(registry.has('RAVNSBY')).toBe(true);
    const rng = createRng('x');
    const names = Array.from({ length: 200 }, () =>
      nameFor('settlement', 'nordic', rng, { registry }),
    );
    expect(names).not.toContain('Ravnsby');
  });

  it('does not copy the training list by default, and does when allowed', () => {
    for (const culture of listCultureIds()) {
      const c = getCulture(culture);
      const known = new Set([...c.person, ...c.place, ...c.river].map((n) => n.toLowerCase()));
      for (const seed of SEEDS) {
        for (const kind of ['settlement', 'river', 'person', 'region'] as const) {
          for (const n of sample(kind, culture, seed, 100)) {
            expect(known.has(n.toLowerCase()), `${culture}: ${n}`).toBe(false);
          }
        }
      }
    }
    // With copies allowed, a tiny list reproduces its entries, so the switch is real.
    const tiny: NameCulture = {
      ...getCulture('nordic'),
      id: 'tiny',
      place: ['Aaaaa', 'Bbbbb', 'Ccccc', 'Ddddd', 'Eeeee'],
    };
    const rng = createRng('copy');
    const out = Array.from({ length: 50 }, () =>
      nameFor('settlement', tiny, rng, { allowTrainingCopies: true }),
    );
    expect(out.some((n) => tiny.place.includes(n))).toBe(true);
    const rng2 = createRng('copy');
    const out2 = Array.from({ length: 50 }, () => nameFor('settlement', tiny, rng2));
    expect(out2.some((n) => tiny.place.includes(n))).toBe(false);
  });

  it('works with order 3 and rejects other orders', () => {
    const rng = createRng('o3');
    for (let i = 0; i < 50; i++) {
      const n = nameFor('region', 'celtic', rng, { order: 3 });
      expect(n.length).toBeGreaterThanOrEqual(NAME_BOUNDS.region[0]);
    }
    expect(() => trainMarkov(['abc'], 4)).toThrow();
  });

  it('tavern and shop names use patterns', () => {
    for (const n of sample('tavern', 'latin', 'p', 100)) {
      expect(n).toMatch(/^The [A-Z][a-z]+ [A-Z][a-z]+$|^The \w+ and \w+$|^[A-Za-z]+'s Rest$/);
    }
    for (const n of sample('shop', 'latin', 'p', 100)) {
      expect(n).toMatch(/^The [A-Z][a-z]+ [A-Z][a-z]+$|^[A-Za-z]+'s [A-Z][a-z]+$/);
    }
  });

  it('takes a custom culture object or a registered id (custom lists)', () => {
    const custom = parseCulture({
      ...getCulture('slavic'),
      id: 'my-culture',
      name: 'Mine',
    });
    registerCulture(custom);
    expect(listCultureIds()).toContain('my-culture');
    expect(sample('person', 'my-culture', 's', 10)).toEqual(sample('person', custom, 's', 10));
    expect(() => nameFor('person', 'nope', createRng('s'))).toThrow(/Unknown name culture/);
  });
});

describe('Markov and syllable parts', () => {
  it('the chain only produces letters seen in training and returns null past maxLen', () => {
    const model = trainMarkov(['abab', 'baba'], 2);
    const rng = createRng('m');
    for (let i = 0; i < 50; i++) {
      const w = sampleMarkov(model, rng, 40);
      if (w !== null) expect(w).toMatch(/^[ab]*$/);
    }
    expect(sampleMarkov(trainMarkov(['ababababab'], 2), createRng('m'), 3)).toBeNull();
  });

  it('syllable fallback builds names from the list syllables', () => {
    const set = syllablesFrom(['Ravnsby', 'Kirkwall', 'Thoresby']);
    expect(set.start).toContain('ra');
    const rng = createRng('syl');
    for (let i = 0; i < 20; i++) expect(sampleSyllables(set, rng).length).toBeGreaterThan(2);
    expect(sampleSyllables({ start: [], mid: [], end: [] }, rng)).toBe('');
  });
});

describe('cultures differ measurably (letter-bigram distance)', () => {
  // Jensen-Shannon distance on bigram distributions of 300 settlement names per culture.
  // Measured: same culture, different seeds is up to 0.20; different cultures is 0.60 to 0.80.
  const THRESHOLD = 0.4;
  const ids = listCultureIds();

  it('every pair of shipped cultures is further apart than the threshold, for several seeds', () => {
    for (const seed of SEEDS) {
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const d = bigramDistance(
            sample('settlement', ids[i], seed),
            sample('settlement', ids[j], `${seed}-b`),
          );
          expect(d, `${ids[i]} vs ${ids[j]} (${seed})`).toBeGreaterThan(THRESHOLD);
        }
      }
    }
  });

  it('the metric fails when both "cultures" are the same list', () => {
    for (const id of ids) {
      for (const seed of SEEDS) {
        const d = bigramDistance(
          sample('settlement', id, seed),
          sample('settlement', id, `${seed}-b`),
        );
        expect(d, id).toBeLessThan(THRESHOLD);
      }
    }
    // The same pair check, run on a culture compared with a renamed copy of itself, does not pass the threshold.
    const twin: NameCulture = { ...getCulture(ids[0]), id: 'twin' };
    const d = bigramDistance(sample('settlement', ids[0], 'q'), sample('settlement', twin, 'q2'));
    expect(d > THRESHOLD).toBe(false);
  });
});
