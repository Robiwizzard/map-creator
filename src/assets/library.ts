import type { ProjectStore } from '../model/projectStore';
import { parseManifest, type AssetEntry, type ManifestWarning } from './manifest';

export type AssetOrigin = 'shipped' | 'project';

/** An asset entry plus where its image lives. */
export interface LibraryAsset extends AssetEntry {
  origin: AssetOrigin;
  /** Directory of the manifest that declared it (e.g. "assets/my-pack"). */
  dir: string;
  /** Resolved image URL for shipped assets; project assets load via the store. */
  url?: string;
  /** Resolves any file in the asset's directory (variants) to a URL, for shipped assets. */
  resolveUrl?: (file: string) => string | undefined;
}

export interface AssetLibrary {
  assets: Map<string, LibraryAsset>;
  warnings: ManifestWarning[];
}

export interface ManifestSource {
  origin: AssetOrigin;
  /** Path of the manifest file, for display. */
  path: string;
  /** Directory containing the manifest. */
  dir: string;
  text: string;
  /** Optional resolver from a file name in `dir` to an image URL. */
  resolveUrl?: (file: string) => string | undefined;
}

/** Build the in-memory library. First entry per id wins; later duplicates warn. */
export function buildLibrary(sources: ManifestSource[]): AssetLibrary {
  const assets = new Map<string, LibraryAsset>();
  const warnings: ManifestWarning[] = [];
  for (const src of sources) {
    const res = parseManifest(src.text, src.path);
    warnings.push(...res.warnings);
    for (const e of res.entries) {
      if (assets.has(e.id)) {
        warnings.push({ code: 'duplicateId', manifest: src.path, id: e.id });
        continue;
      }
      assets.set(e.id, {
        ...e,
        origin: src.origin,
        dir: src.dir,
        url: src.resolveUrl?.(e.file),
        resolveUrl: src.resolveUrl,
      });
    }
  }
  return { assets, warnings };
}

/** Collect every manifest.json under `<project>/assets/` (any depth). */
export async function projectManifestSources(store: ProjectStore): Promise<ManifestSource[]> {
  const out: ManifestSource[] = [];
  async function walk(dir: string): Promise<void> {
    if ((await store.list(dir).catch(() => [] as string[])).includes('manifest.json')) {
      out.push({
        origin: 'project',
        path: `${dir}/manifest.json`,
        dir,
        text: await store.readText(`${dir}/manifest.json`),
      });
    }
    for (const sub of (await store.listDirs(dir)).sort()) await walk(`${dir}/${sub}`);
  }
  await walk('assets');
  return out;
}

/** Shipped manifests bundled from `content/` (Vite glob). */
export function shippedManifestSources(): ManifestSource[] {
  const manifests = import.meta.glob('../../content/**/manifest.json', {
    eager: true,
    query: '?raw',
    import: 'default',
  }) as Record<string, string>;
  const images = import.meta.glob('../../content/**/*.{png,jpg,jpeg,webp,svg}', {
    eager: true,
    query: '?url',
    import: 'default',
  }) as Record<string, string>;
  return Object.keys(manifests)
    .sort()
    .map((key) => {
      const dir = key.slice(0, key.lastIndexOf('/'));
      const display = dir.replace(/^(\.\.\/)+/, '');
      return {
        origin: 'shipped' as const,
        path: `${display}/manifest.json`,
        dir: display,
        text: manifests[key],
        resolveUrl: (file: string) => images[`${dir}/${file}`],
      };
    });
}

/** Load shipped content plus, when a store is given, the project's own assets. */
export async function loadAssetLibrary(store?: ProjectStore): Promise<AssetLibrary> {
  const sources = shippedManifestSources();
  if (store) sources.push(...(await projectManifestSources(store)));
  return buildLibrary(sources);
}

/** Plain text filter on id and tags. */
export function searchAssets(assets: LibraryAsset[], query: string): LibraryAsset[] {
  const q = query.trim().toLowerCase();
  if (!q) return assets;
  return assets.filter(
    (a) => a.id.toLowerCase().includes(q) || a.tags.some((tag) => tag.toLowerCase().includes(q)),
  );
}
