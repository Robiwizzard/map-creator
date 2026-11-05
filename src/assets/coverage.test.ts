import { describe, expect, it } from 'vitest';
import { computeCoverage, formatCoverageReport, parseCoverageConfig } from './coverage';
import type { PackedEntry } from './coverage';
import type { AssetCategory } from './manifest';

const e = (
  pack: string,
  id: string,
  category: AssetCategory,
  tags: string[],
  biomes: string[] = ['any'],
): PackedEntry => ({
  pack,
  entry: {
    id,
    file: `${id}.png`,
    category,
    tags,
    biomes,
    cultures: ['generic'],
    footprint: [1, 1],
    pxPerCell: 70,
    variants: [],
    license: 'CC0-1.0',
    author: 'test',
    source: '',
  },
});

const config = parseCoverageConfig(
  JSON.stringify({
    placeholderPacks: ['fake'],
    sections: [
      {
        id: 'b',
        title: 'Biomes',
        rows: [
          {
            id: 'desert',
            label: 'Desert',
            checks: [
              { label: 'Ground', categories: ['floor'], biome: 'desert', min: 1 },
              { label: 'Props', categories: ['nature'], biome: 'desert', min: 2, max: 3 },
              {
                label: 'Symbol',
                categories: ['symbol'],
                tagsAny: ['dune'],
                tagsNone: ['resource'],
                min: 1,
              },
            ],
          },
          {
            id: 'swamp',
            label: 'Swamp',
            checks: [{ label: 'Ground', categories: ['floor'], biome: 'swamp', min: 1 }],
          },
        ],
      },
    ],
  }),
);

const lib: PackedEntry[] = [
  e('real', 'sand', 'floor', ['sand'], ['desert']),
  e('fake', 'cactus', 'nature', ['cactus'], ['desert']),
  e('real', 'rock', 'nature', ['rock'], ['desert']),
  e('real', 'any-rock', 'nature', ['rock'], ['any']),
  e('real', 'dune-res', 'symbol', ['dune', 'resource']),
  e('fake', 'mud', 'floor', ['mud'], ['swamp']),
];

describe('coverage calculation', () => {
  const [section] = computeCoverage(config, lib);
  const desert = section.rows[0];
  const swamp = section.rows[1];

  it('counts matches by category and biome ("any" does not count)', () => {
    expect(desert.checks[0]).toMatchObject({ count: 1, real: 1, ok: true });
    expect(desert.checks[1]).toMatchObject({ count: 2, real: 1, ok: true, max: 3 });
  });

  it('honours tagsNone and marks a row MISSING when a check falls short', () => {
    expect(desert.checks[2]).toMatchObject({ count: 0, ok: false });
    expect(desert.ok).toBe(false);
    expect(desert.art).toBe('none');
  });

  it('flags rows met only by placeholder packs', () => {
    expect(swamp).toMatchObject({ ok: true, art: 'placeholder' });
    expect(swamp.checks[0]).toMatchObject({ count: 1, real: 0 });
  });

  it('prints OK / MISSING per row', () => {
    const md = formatCoverageReport([section]);
    expect(md).toMatch(/\| Desert \|.*\| MISSING \| - \|/);
    expect(md).toMatch(/\| Swamp \|.*\| OK \| placeholder \|/);
    expect(md).toContain('1 of 2 rows OK');
  });

  it('rejects a malformed config', () => {
    expect(() => parseCoverageConfig('{')).toThrow();
    expect(() => parseCoverageConfig('{"sections":[{"id":"x"}]}')).toThrow();
  });
});
