import { useEffect, useMemo, useState } from 'react';
import { t } from '../i18n';
import { ASSET_CATEGORIES, type ManifestWarning } from '../assets/manifest';
import type { AssetLibrary, LibraryAsset } from '../assets/library';
import {
  EMPTY_FILTER,
  assetPack,
  facetValues,
  filterAssets,
  type BrowseFilter,
} from '../assets/browse';
import type { ProjectStore } from '../model/projectStore';

const NO_ALT = '';
const SEARCH = 'search';

interface Props {
  library: AssetLibrary | null;
  store?: ProjectStore;
  /** Asset chosen for click placement; omit to disable picking. */
  pickedId?: string | null;
  onPick?: (id: string) => void;
  /** Called when the picked asset is hidden by the commercial-safe toggle or the filters. */
  onClearPick?: () => void;
  /** Persisted commercial-safe-only toggle (stored per project). */
  commercialSafeOnly?: boolean;
  onCommercialSafeChange?: (value: boolean) => void;
}

type FacetKey = 'categories' | 'tags' | 'biomes' | 'cultures' | 'packs';
const FACETS: { key: FacetKey; pick: (a: LibraryAsset) => string[] }[] = [
  { key: 'categories', pick: (a) => [a.category] },
  { key: 'tags', pick: (a) => a.tags },
  { key: 'biomes', pick: (a) => a.biomes },
  { key: 'cultures', pick: (a) => a.cultures },
  { key: 'packs', pick: (a) => [assetPack(a)] },
];

/** Drag payload type: the asset id of a library entry dragged onto the map. */
export const ASSET_DRAG_TYPE = 'application/x-map-asset';

export function warningText(w: ManifestWarning): string {
  const params = { manifest: w.manifest, id: w.id ?? '', field: w.field ?? '' };
  if (w.code === 'invalid')
    return t(w.id ? 'assets.warn.invalidField' : 'assets.warn.invalid', params);
  return t(`assets.warn.${w.code}`, params);
}

function Thumb({ asset, store }: { asset: LibraryAsset; store?: ProjectStore }) {
  const [url, setUrl] = useState<string | undefined>(asset.url);
  useEffect(() => {
    if (asset.url || !store) return;
    let revoked: string | undefined;
    let cancelled = false;
    store
      .readBinary(`${asset.dir}/${asset.file}`)
      .then((data) => {
        if (cancelled) return;
        revoked = URL.createObjectURL(new Blob([data as BlobPart]));
        setUrl(revoked);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [asset, store]);
  return url ? (
    <img src={url} alt={NO_ALT} width={48} height={48} />
  ) : (
    <span className="asset-thumb-empty" />
  );
}

/** Simple asset library panel: grouped by category, text search on id and tags. */
export function AssetLibraryPanel({
  library,
  store,
  pickedId,
  onPick,
  onClearPick,
  commercialSafeOnly = false,
  onCommercialSafeChange,
}: Props) {
  const [filter, setFilter] = useState<BrowseFilter>(EMPTY_FILTER);
  const query = filter.query;
  const all = useMemo(() => (library ? [...library.assets.values()] : []), [library]);
  const facets = useMemo(
    () => FACETS.map((f) => ({ key: f.key, values: facetValues(all, f.pick) })),
    [all],
  );
  const shown = useMemo(
    () => filterAssets(all, { ...filter, commercialSafeOnly }),
    [all, filter, commercialSafeOnly],
  );
  useEffect(() => {
    if (pickedId && !shown.some((a) => a.id === pickedId)) onClearPick?.();
  }, [pickedId, shown, onClearPick]);
  const toggle = (key: FacetKey, v: string) =>
    setFilter((f) => ({
      ...f,
      [key]: f[key].includes(v) ? f[key].filter((x) => x !== v) : [...f[key], v],
    }));
  return (
    <fieldset className="grid-settings asset-panel">
      <legend>{t('assets.title')}</legend>
      <input
        type={SEARCH}
        value={query}
        placeholder={t('assets.search')}
        aria-label={t('assets.search')}
        onChange={(e) => setFilter((f) => ({ ...f, query: e.target.value }))}
      />
      <label>
        <input
          type="checkbox"
          checked={commercialSafeOnly}
          onChange={(e) => onCommercialSafeChange?.(e.target.checked)}
        />{' '}
        {t('assets.commercialSafe')}
      </label>
      {facets.map(
        ({ key, values }) =>
          values.length > 0 && (
            <details key={key} className="asset-facet">
              <summary>
                {t(`assets.filter.${key}`)}
                {filter[key].length > 0 ? ` (${filter[key].length})` : ''}
              </summary>
              {values.map((v) => (
                <label key={v}>
                  <input
                    type="checkbox"
                    checked={filter[key].includes(v)}
                    onChange={() => toggle(key, v)}
                  />{' '}
                  {v}
                </label>
              ))}
            </details>
          ),
      )}
      {library && library.warnings.length > 0 && (
        <details className="asset-warnings" open>
          <summary>{t('assets.warnings', { count: library.warnings.length })}</summary>
          <ul>
            {library.warnings.map((w, i) => (
              <li key={i}>{warningText(w)}</li>
            ))}
          </ul>
        </details>
      )}
      {shown.length === 0 && <small>{t('assets.empty')}</small>}
      {ASSET_CATEGORIES.map((cat) => {
        const items = shown.filter((a) => a.category === cat);
        if (items.length === 0) return null;
        return (
          <section key={cat}>
            <h4>{t(`assets.category.${cat}`)}</h4>
            <ul className="asset-grid">
              {items.map((a) => (
                <li
                  key={a.id}
                  title={`${a.id}\n${a.license} - ${a.author}\n${a.source}`}
                  draggable={cat !== 'floor'}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(ASSET_DRAG_TYPE, a.id);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                >
                  {onPick && cat !== 'floor' ? (
                    <button
                      className="asset-pick"
                      aria-pressed={pickedId === a.id}
                      aria-label={t('assets.pick', { id: a.id })}
                      onClick={() => onPick(a.id)}
                    >
                      <Thumb asset={a} store={a.origin === 'project' ? store : undefined} />
                    </button>
                  ) : (
                    <Thumb asset={a} store={a.origin === 'project' ? store : undefined} />
                  )}
                  <small>{a.id.split('/').pop()}</small>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </fieldset>
  );
}
