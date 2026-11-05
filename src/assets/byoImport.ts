import type { ProjectStore } from '../model/projectStore';
import { readImageSize } from '../model/background';
import { parseManifest, validateEntry, type AssetCategory, type AssetEntry } from './manifest';

export const DEFAULT_PX_PER_CELL = 70;

/** License id for personal-use art. Never commercial-safe (README answered question 5). */
export const USER_SUPPLIED_LICENSE = 'user-supplied';

/** Common SPDX ids offered in the import dialog, plus `user-supplied`. */
export const COMMON_LICENSES = [
  USER_SUPPLIED_LICENSE,
  'CC0-1.0',
  'CC-BY-4.0',
  'CC-BY-SA-4.0',
  'CC-BY-NC-4.0',
  'CC-BY-NC-SA-4.0',
  'MIT',
  'Apache-2.0',
  'LicenseRef-Public-Domain',
] as const;

export interface ImageFileInfo {
  name: string;
  width: number;
  height: number;
}

export interface PackOptions {
  pack: string;
  pxPerCell: number;
  license: string;
  author: string;
}

/** File name without its extension. */
export function fileStem(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

/** Lower-case word tokens of a file stem (splits on punctuation and camelCase, drops numbers). */
export function tokenize(stem: string): string[] {
  const words = stem
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !/^\d+$/.test(w));
  return [...new Set(words)];
}

const CATEGORY_HINTS: [AssetCategory, RegExp][] = [
  ['floor', /floor|tile|ground|terrain/],
  ['wall', /wall/],
  ['nature', /nature|tree|plant|rock|forest|foliage|bush/],
  ['symbol', /symbol|icon/],
  ['decoration', /decor|rug|banner/],
];

/** Guess an asset category from a folder (pack) name; defaults to `object`. */
export function guessCategory(folder: string): AssetCategory {
  const f = folder.toLowerCase();
  return CATEGORY_HINTS.find(([, re]) => re.test(f))?.[0] ?? 'object';
}

/** Cells covered by `px` pixels, rounded up, at least 1. */
export function cellsFor(px: number, pxPerCell: number): number {
  return Math.max(1, Math.ceil(px / pxPerCell - 1e-9));
}

/** Safe folder name for a pack. */
export function packSlug(pack: string): string {
  return pack
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Auto-generate manifest entries, one per image, sorted by file name. */
export function generateManifest(files: ImageFileInfo[], opts: PackOptions): AssetEntry[] {
  const slug = packSlug(opts.pack);
  const category = guessCategory(opts.pack);
  return [...files]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((f) => ({
      id: `user/${slug}/${fileStem(f.name)}`,
      file: f.name,
      category,
      tags: tokenize(fileStem(f.name)),
      biomes: ['any'],
      cultures: ['generic'],
      footprint: [cellsFor(f.width, opts.pxPerCell), cellsFor(f.height, opts.pxPerCell)],
      pxPerCell: opts.pxPerCell,
      variants: [],
      license: opts.license.trim(),
      author: opts.author.trim(),
      source: '',
    }));
}

export interface PackFile {
  name: string;
  data: Uint8Array;
}

/** Thrown when importing into a pack folder that already has a manifest (never overwritten). */
export class PackExistsError extends Error {
  constructor(slug: string) {
    super(`Pack "${slug}" already exists. Choose another pack name.`);
    this.name = 'PackExistsError';
  }
}

const isPng = (name: string) => /\.png$/i.test(name);

/**
 * Copy PNGs into `assets/<pack>/` and write `manifest.json`. Returns the pack directory.
 * Requires a license and author; BYO files never go into `content/`.
 */
export async function importPack(
  store: ProjectStore,
  files: PackFile[],
  opts: PackOptions,
): Promise<{ dir: string; entries: AssetEntry[] }> {
  const slug = packSlug(opts.pack);
  if (!slug) throw new Error('Pack name is required.');
  if (!opts.license.trim()) throw new Error('License is required.');
  if (!opts.author.trim()) throw new Error('Author is required.');
  if (!Number.isFinite(opts.pxPerCell) || opts.pxPerCell <= 0)
    throw new Error('Pixels per cell must be positive.');
  const infos: ImageFileInfo[] = [];
  const pngs = files.filter((f) => isPng(f.name));
  for (const f of pngs) {
    const size = readImageSize(f.data);
    if (size) infos.push({ name: f.name, ...size });
  }
  if (infos.length === 0) throw new Error('No PNG files found.');
  const dir = `assets/${slug}`;
  if (await store.exists(`${dir}/manifest.json`)) throw new PackExistsError(slug);
  await store.mkdir(dir);
  for (const f of pngs) {
    if (infos.some((i) => i.name === f.name)) await store.writeBinary(`${dir}/${f.name}`, f.data);
  }
  const entries = generateManifest(infos, { ...opts, pack: slug });
  await saveManifest(store, dir, entries);
  return { dir, entries };
}

/** Write entries back to `<dir>/manifest.json`. Rejects entries that would fail validation. */
export async function saveManifest(
  store: ProjectStore,
  dir: string,
  entries: AssetEntry[],
): Promise<void> {
  for (const e of entries) {
    const r = validateEntry(e, `${dir}/manifest.json`);
    if ('warning' in r)
      throw new Error(`Entry ${e.id || '?'}: ${r.warning.field ?? r.warning.code} is invalid.`);
  }
  await store.writeText(`${dir}/manifest.json`, JSON.stringify({ assets: entries }, null, 2));
}

/** Read a pack's manifest entries for editing. */
export async function loadPackEntries(store: ProjectStore, dir: string): Promise<AssetEntry[]> {
  const path = `${dir}/manifest.json`;
  return parseManifest(await store.readText(path), path).entries;
}
