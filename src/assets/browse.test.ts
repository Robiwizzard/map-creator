import { describe, expect, it } from 'vitest';
import { EMPTY_FILTER, filterAssets, isCommercialSafe } from './browse';
import type { LibraryAsset } from './library';

const mk = (id: string, license: string, extra: Partial<LibraryAsset> = {}): LibraryAsset => ({
  id,
  file: 'x.png',
  category: 'object',
  tags: [],
  biomes: [],
  cultures: [],
  footprint: [1, 1],
  pxPerCell: 64,
  variants: [],
  license,
  author: 'Ann',
  source: '',
  origin: 'shipped',
  dir: 'content/pack',
  ...extra,
});

describe('isCommercialSafe', () => {
  it.each([
    ['CC0-1.0', undefined, true],
    ['CC-BY-3.0', undefined, true],
    ['CC-BY-4.0', undefined, true],
    ['public-domain', undefined, true],
    ['written-permission', true, true],
    ['written-permission', false, false],
    ['written-permission', undefined, false],
    ['CC-BY-NC-4.0', undefined, false],
    ['CC-BY-NC-4.0', true, false],
    ['user-supplied', true, false],
  ])('%s commercialUse=%s -> %s', (license, commercialUse, want) => {
    expect(isCommercialSafe({ license, commercialUse })).toBe(want);
  });
});

describe('filterAssets', () => {
  const lib = [
    mk('p/tree', 'CC0-1.0', { tags: ['tree'], biomes: ['forest'] }),
    mk('p/nc-tree', 'CC-BY-NC-4.0', { tags: ['tree'] }),
    mk('p/rock', 'public-domain', { tags: ['rock'], author: 'Bob' }),
    mk('q/perm', 'written-permission', { tags: ['tree'], commercialUse: true, dir: 'content/q' }),
  ];
  it('combines search, tags and commercial-safe', () => {
    const f = { ...EMPTY_FILTER, query: 'tree', tags: ['tree'], commercialSafeOnly: true };
    expect(filterAssets(lib, f).map((a) => a.id)).toEqual(['p/tree', 'q/perm']);
  });
  it('never returns CC-BY-NC with the filter on', () => {
    const r = filterAssets(lib, { ...EMPTY_FILTER, commercialSafeOnly: true });
    expect(r.some((a) => a.license.startsWith('CC-BY-NC'))).toBe(false);
    expect(filterAssets(lib, EMPTY_FILTER)).toHaveLength(4);
  });
  it('searches author and pack, filters biome and pack', () => {
    expect(filterAssets(lib, { ...EMPTY_FILTER, query: 'bob' }).map((a) => a.id)).toEqual([
      'p/rock',
    ]);
    expect(filterAssets(lib, { ...EMPTY_FILTER, packs: ['content/q'] })).toHaveLength(1);
    expect(filterAssets(lib, { ...EMPTY_FILTER, biomes: ['forest'] })).toHaveLength(1);
  });
});
