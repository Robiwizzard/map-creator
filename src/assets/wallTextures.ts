import type { AssetEntry } from './manifest';

/** Assets a wall can use as its texture style (category "wall"), sorted by id. */
export function wallTextureAssets<T extends AssetEntry>(assets: Iterable<T>): T[] {
  return [...assets].filter((a) => a.category === 'wall').sort((a, b) => a.id.localeCompare(b.id));
}
