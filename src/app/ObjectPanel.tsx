import { t } from '../i18n';
import type { LibraryAsset } from '../assets/library';
import { nextVariant, type ObjectPatch } from '../model/objects';
import type { MapObject, Visibility } from '../model/types';

export type ObjectMode = 'off' | 'place' | 'select';
const MODES: ObjectMode[] = ['off', 'place', 'select'];

interface Props {
  mode: ObjectMode;
  pickedId: string | null;
  /** Selected objects (not walls). */
  selected: MapObject[];
  assets: Map<string, LibraryAsset> | undefined;
  onMode: (mode: ObjectMode) => void;
  onPatch: (patch: ObjectPatch) => void;
}

/** Object tool modes plus the properties of the selection (visibility, rotation, scale, variant). */
export function ObjectPanel(p: Props) {
  const first = p.selected[0];
  const asset = first ? p.assets?.get(first.assetId) : undefined;
  const mixed = (pick: (o: MapObject) => unknown) =>
    p.selected.some((o) => pick(o) !== pick(first));
  return (
    <fieldset className="grid-settings floor-panel object-panel">
      <legend>{t('objects.title')}</legend>
      <div className="floor-row">
        {MODES.map((m) => (
          <button key={m} aria-pressed={p.mode === m} onClick={() => p.onMode(m)}>
            {t(`objects.tool.${m}`)}
          </button>
        ))}
      </div>
      {p.mode === 'place' && (
        <small>
          {p.pickedId ? t('objects.placing', { id: p.pickedId }) : t('objects.pickAsset')}
        </small>
      )}
      {first && (
        <div className="object-props">
          <strong>{t('objects.props.title', { count: p.selected.length })}</strong>
          {!asset && (
            <small role="alert">{t('objects.props.missingAsset', { id: first.assetId })}</small>
          )}
          <label>
            {t('objects.props.visibility')}
            <select
              value={mixed((o) => o.visibility) ? '' : first.visibility}
              onChange={(e) => p.onPatch({ visibility: e.target.value as Visibility })}
            >
              {mixed((o) => o.visibility) && <option value="" disabled />}
              <option value="player">{t('objects.props.visibility.player')}</option>
              <option value="gm">{t('objects.props.visibility.gm')}</option>
            </select>
          </label>
          <label>
            {t('objects.props.rotation')}
            <input
              type="number"
              step={15}
              key={`r-${first.id}-${first.rotation}`}
              defaultValue={Math.round(first.rotation * 100) / 100}
              onBlur={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v !== first.rotation) p.onPatch({ rotation: v });
              }}
            />
          </label>
          <label>
            {t('objects.props.scale')}
            <input
              type="number"
              step={0.25}
              min={0.1}
              key={`s-${first.id}-${first.scale}`}
              defaultValue={first.scale}
              onBlur={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v > 0 && v !== first.scale) p.onPatch({ scale: v });
              }}
            />
          </label>
          {p.selected.length === 1 && asset && asset.variants.length > 0 && (
            <button onClick={() => p.onPatch({ variant: nextVariant(asset, first.variant ?? 0) })}>
              {t('objects.props.variant')}
            </button>
          )}
        </div>
      )}
    </fieldset>
  );
}
