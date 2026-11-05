import { t } from '../i18n';
import type { AssetLibrary } from '../assets/library';
import type { Layer, MapDoc } from '../model/types';
import { filterMarkersForPlayer } from '../model/visibility';

export interface Credit {
  author: string;
  source: string;
  license: string;
  assetIds: string[];
}

export interface CreditOptions {
  /** Include assets used by GM-visible objects and layers. */
  includeGm: boolean;
}

/** Layers that are visible to players, or all layers when GM content is included. */
function layerAssetIds(layer: Layer, includeGm: boolean, out: Set<string>): void {
  if (!includeGm && layer.visibility === 'gm') return;
  for (const o of layer.objects ?? []) {
    if (includeGm || o.visibility === 'player') out.add(o.assetId);
  }
  for (const cell of Object.values(layer.cells ?? {})) {
    if ('assetId' in cell.fill) out.add(cell.fill.assetId);
  }
}

/** Every asset id referenced on the map (all levels): objects, asset floor fills, marker icons. */
export function collectAssetIds(map: MapDoc, includeGm: boolean): string[] {
  const ids = new Set<string>();
  for (const level of map.levels)
    for (const layer of level.layers) layerAssetIds(layer, includeGm, ids);
  // Marker icons may be library asset ids; built-in icon names are skipped later (not in library).
  const markers = includeGm
    ? map.markers
    : filterMarkersForPlayer(
        map.markers,
        map.levels.flatMap((l) => l.layers),
      );
  for (const m of markers) if (m.icon) ids.add(m.icon);
  return [...ids].sort();
}

/** Credits grouped by (author, source, license). Assets missing from the library are skipped. */
export function collectCredits(
  map: MapDoc,
  library: AssetLibrary,
  options: CreditOptions,
): Credit[] {
  const groups = new Map<string, Credit>();
  for (const id of collectAssetIds(map, options.includeGm)) {
    const asset = library.assets.get(id);
    if (!asset) continue;
    const key = JSON.stringify([asset.license, asset.author, asset.source]);
    const group = groups.get(key);
    if (group) group.assetIds.push(id);
    else
      groups.set(key, {
        author: asset.author,
        source: asset.source,
        license: asset.license,
        assetIds: [id],
      });
  }
  return [...groups.values()].sort(
    (a, b) =>
      a.license.localeCompare(b.license) ||
      a.author.localeCompare(b.author) ||
      a.source.localeCompare(b.source),
  );
}

const normalize = (license: string) => license.toUpperCase().replace(/[\s_]+/g, '-');

/** True for any CC BY-NC variant (BY-NC-SA, BY-NC-ND included). */
export function isNonCommercial(license: string): boolean {
  return /(^|-)BY-NC(-|$)/.test(normalize(license));
}

/** Creative Commons deed URL for a license string, or undefined when it is not a CC license. */
export function licenseUrl(license: string): string | undefined {
  const n = normalize(license).replace(/^CC(?=BY)/, 'CC-');
  const zero = /^CC0(?:-(\d+(?:\.\d+)?))?$/.exec(n);
  if (zero) return `https://creativecommons.org/publicdomain/zero/${zero[1] ?? '1.0'}/`;
  const by = /^CC-(BY(?:-(?:NC|SA|ND))*)(?:-(\d+(?:\.\d+)?))?$/.exec(n);
  if (by) return `https://creativecommons.org/licenses/${by[1].toLowerCase()}/${by[2] ?? '4.0'}/`;
  return undefined;
}

export function hasNonCommercial(credits: Credit[]): boolean {
  return credits.some((c) => isNonCommercial(c.license));
}

const isUrl = (s: string) => /^https?:\/\//i.test(s);

/** Markdown credits, grouped by license then author, with links to licenses and sources. */
export function formatCredits(credits: Credit[]): string {
  const lines: string[] = [`## ${t('credits.heading')}`];
  const byLicense = new Map<string, Credit[]>();
  for (const c of credits) byLicense.set(c.license, [...(byLicense.get(c.license) ?? []), c]);
  for (const [license, list] of byLicense) {
    const url = licenseUrl(license);
    lines.push('', `### ${url ? `[${license}](${url})` : license}`, '');
    const byAuthor = new Map<string, Credit[]>();
    for (const c of list) byAuthor.set(c.author, [...(byAuthor.get(c.author) ?? []), c]);
    for (const [author, items] of byAuthor) {
      const sources = [...new Set(items.map((i) => i.source).filter(Boolean))].map((s) =>
        isUrl(s) ? `<${s}>` : s,
      );
      lines.push(`- ${author}${sources.length ? `: ${sources.join(', ')}` : ''}`);
    }
  }
  if (hasNonCommercial(credits)) lines.push('', t('credits.ncNotice'));
  return lines.join('\n') + '\n';
}
