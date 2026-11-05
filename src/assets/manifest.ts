export const ASSET_CATEGORIES = [
  'floor',
  'wall',
  'object',
  'nature',
  'symbol',
  'decoration',
] as const;
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];

/** One asset manifest entry (spec §2.4). */
export interface AssetEntry {
  id: string;
  file: string;
  category: AssetCategory;
  tags: string[];
  biomes: string[];
  cultures: string[];
  /** Size in grid cells. */
  footprint: [number, number];
  pxPerCell: number;
  variants: string[];
  license: string;
  author: string;
  source: string;
  /** Required for license "written-permission": file name in docs/licenses/permissions/. */
  permissionRef?: string;
  /** Whether commercial use is permitted (written-permission entries). */
  commercialUse?: boolean;
  notes?: string;
}

export type ManifestWarningCode = 'invalid' | 'missingLicense' | 'missingAuthor' | 'duplicateId';

export interface ManifestWarning {
  code: ManifestWarningCode;
  /** Manifest the entry came from (display path). */
  manifest: string;
  /** Entry id when known. */
  id?: string;
  /** Field name for 'invalid'. */
  field?: string;
}

export interface ManifestParseResult {
  entries: AssetEntry[];
  warnings: ManifestWarning[];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** Validate one raw entry. Returns the entry or a warning. */
export function validateEntry(
  raw: unknown,
  manifest: string,
): { entry: AssetEntry } | { warning: ManifestWarning } {
  if (!isObj(raw)) return { warning: { code: 'invalid', manifest } };
  const id = str(raw.id);
  if (!id) return { warning: { code: 'invalid', manifest, field: 'id' } };
  const license = str(raw.license);
  if (!license) return { warning: { code: 'missingLicense', manifest, id } };
  const author = str(raw.author);
  if (!author) return { warning: { code: 'missingAuthor', manifest, id } };
  const file = str(raw.file);
  if (!file) return { warning: { code: 'invalid', manifest, id, field: 'file' } };
  const category = raw.category;
  if (!ASSET_CATEGORIES.includes(category as AssetCategory))
    return { warning: { code: 'invalid', manifest, id, field: 'category' } };
  const fp = raw.footprint;
  const footprint: [number, number] =
    Array.isArray(fp) &&
    fp.length === 2 &&
    fp.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0)
      ? [fp[0] as number, fp[1] as number]
      : [1, 1];
  const px = raw.pxPerCell;
  if (typeof px !== 'number' || !Number.isFinite(px) || px <= 0)
    return { warning: { code: 'invalid', manifest, id, field: 'pxPerCell' } };
  return {
    entry: {
      id,
      file,
      category: category as AssetCategory,
      tags: strList(raw.tags),
      biomes: strList(raw.biomes),
      cultures: strList(raw.cultures),
      footprint,
      pxPerCell: px,
      variants: strList(raw.variants),
      license,
      author,
      source: typeof raw.source === 'string' ? raw.source : '',
      ...(str(raw.permissionRef) ? { permissionRef: str(raw.permissionRef) } : {}),
      ...(typeof raw.commercialUse === 'boolean' ? { commercialUse: raw.commercialUse } : {}),
      ...(str(raw.notes) ? { notes: str(raw.notes) } : {}),
    },
  };
}

/** Parse manifest.json text: either an array of entries or `{ "assets": [...] }`. */
export function parseManifest(text: string, manifest: string): ManifestParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { entries: [], warnings: [{ code: 'invalid', manifest }] };
  }
  const list = Array.isArray(data) ? data : isObj(data) ? data.assets : undefined;
  if (!Array.isArray(list)) return { entries: [], warnings: [{ code: 'invalid', manifest }] };
  const entries: AssetEntry[] = [];
  const warnings: ManifestWarning[] = [];
  for (const raw of list) {
    const r = validateEntry(raw, manifest);
    if ('entry' in r) entries.push(r.entry);
    else warnings.push(r.warning);
  }
  return { entries, warnings };
}
