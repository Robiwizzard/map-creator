import azgaarLicense from '../generators/world/LICENSE-AZGAAR.txt?raw';
import d3DelaunayLicense from '../generators/world/LICENSE-D3-DELAUNAY.txt?raw';
import delaunatorLicense from '../generators/world/LICENSE-DELAUNATOR.txt?raw';
import type { AssetLibrary, LibraryAsset } from './library';

/** One shipped pack (manifest folder) under an author and license. */
export interface CreditsPack {
  /** Manifest folder, e.g. "content/game-icons". */
  pack: string;
  /** Distinct, non-empty source links or names of the pack's assets. */
  sources: string[];
  assetIds: string[];
}

export interface CreditsLicenseGroup {
  license: string;
  packs: CreditsPack[];
  assetCount: number;
}

export interface CreditsAuthorGroup {
  author: string;
  licenses: CreditsLicenseGroup[];
  assetCount: number;
}

/** A third-party code notice. */
export interface CodeNotice {
  name: string;
  license: string;
  text: string;
}

/** Third-party code notices shown on the credits screen. */
export const CODE_NOTICES: CodeNotice[] = [
  {
    name: 'Azgaar Fantasy Map Generator',
    license: 'MIT',
    text: azgaarLicense,
  },
  {
    name: 'd3-delaunay',
    license: 'ISC',
    text: d3DelaunayLicense,
  },
  {
    name: 'delaunator',
    license: 'ISC',
    text: delaunatorLicense,
  },
];

/** Every shipped asset, grouped by author, then license, then pack. Built from manifests at runtime. */
export function buildCreditsScreen(library: AssetLibrary): CreditsAuthorGroup[] {
  const tree = new Map<string, Map<string, Map<string, LibraryAsset[]>>>();
  for (const a of library.assets.values()) {
    if (a.origin !== 'shipped') continue;
    const licenses = tree.get(a.author) ?? new Map();
    const packs = licenses.get(a.license) ?? new Map();
    packs.set(a.dir, [...(packs.get(a.dir) ?? []), a]);
    licenses.set(a.license, packs);
    tree.set(a.author, licenses);
  }
  return [...tree]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([author, licenses]) => {
      const licenseGroups = [...licenses]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([license, packs]) => {
          const packList = [...packs]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([pack, assets]) => ({
              pack,
              sources: [...new Set(assets.map((x) => x.source).filter(Boolean))].sort(),
              assetIds: assets.map((x) => x.id).sort(),
            }));
          return {
            license,
            packs: packList,
            assetCount: packList.reduce((n, p) => n + p.assetIds.length, 0),
          };
        });
      return {
        author,
        licenses: licenseGroups,
        assetCount: licenseGroups.reduce((n, l) => n + l.assetCount, 0),
      };
    });
}
