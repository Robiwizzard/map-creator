import type { AssetEntry } from './manifest';
import type { LibraryAsset } from './library';

const SAFE_LICENSES = new Set(['CC0-1.0', 'CC-BY-3.0', 'CC-BY-4.0', 'public-domain']);

/** Commercial-safe: open licenses, or written permission flagged commercialUse. NC and user-supplied never. */
export function isCommercialSafe(entry: Pick<AssetEntry, 'license' | 'commercialUse'>): boolean {
  if (SAFE_LICENSES.has(entry.license)) return true;
  return entry.license === 'written-permission' && entry.commercialUse === true;
}

export interface BrowseFilter {
  query: string;
  categories: string[];
  tags: string[];
  biomes: string[];
  cultures: string[];
  packs: string[];
  commercialSafeOnly: boolean;
}

export const EMPTY_FILTER: BrowseFilter = {
  query: '',
  categories: [],
  tags: [],
  biomes: [],
  cultures: [],
  packs: [],
  commercialSafeOnly: false,
};

/** Pack (source) of an asset: the folder of its manifest. */
export const assetPack = (a: Pick<LibraryAsset, 'dir'>): string => a.dir;

const anyOf = (selected: string[], have: string[]) =>
  selected.length === 0 || selected.some((s) => have.includes(s));

/** Combine full-text search (id, tags, author, pack) with multi-select filters. */
export function filterAssets(assets: LibraryAsset[], f: BrowseFilter): LibraryAsset[] {
  const q = f.query.trim().toLowerCase();
  return assets.filter((a) => {
    if (f.commercialSafeOnly && !isCommercialSafe(a)) return false;
    if (f.categories.length && !f.categories.includes(a.category)) return false;
    if (!anyOf(f.tags, a.tags) || !anyOf(f.biomes, a.biomes) || !anyOf(f.cultures, a.cultures))
      return false;
    if (f.packs.length && !f.packs.includes(assetPack(a))) return false;
    if (!q) return true;
    return [a.id, a.author, assetPack(a), ...a.tags].some((s) => s.toLowerCase().includes(q));
  });
}

/** Sorted distinct values for a filter facet. */
export function facetValues(assets: LibraryAsset[], pick: (a: LibraryAsset) => string[]): string[] {
  return [...new Set(assets.flatMap(pick))].sort();
}
