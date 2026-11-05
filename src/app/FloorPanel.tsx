import { t } from '../i18n';
import { BRUSH_SIZES, type BrushSize } from '../editor/floor';
import { FLOOR_PALETTE } from '../model/floor';
import type { FloorFill } from '../model/types';
import type { LibraryAsset } from '../assets/library';

export type FloorMode = 'off' | 'brush' | 'rect' | 'erase';

interface Props {
  mode: FloorMode;
  size: BrushSize;
  fill: FloorFill;
  /** Library assets with `category: floor`, offered as fills. */
  floorAssets: LibraryAsset[];
  onMode: (mode: FloorMode) => void;
  onSize: (size: BrushSize) => void;
  onFill: (fill: FloorFill) => void;
}

const MODES: FloorMode[] = ['off', 'brush', 'rect', 'erase'];

/** Floor painting tool: mode, brush size and the built-in colour palette. Battlemaps only. */
export function FloorPanel(p: Props) {
  return (
    <fieldset className="grid-settings floor-panel">
      <legend>{t('floor.title')}</legend>
      <div className="floor-row">
        {MODES.map((m) => (
          <button key={m} aria-pressed={p.mode === m} onClick={() => p.onMode(m)}>
            {t(`floor.tool.${m}`)}
          </button>
        ))}
      </div>
      <div className="floor-row">
        {BRUSH_SIZES.map((n) => (
          <button
            key={n}
            aria-pressed={p.size === n}
            aria-label={t('floor.size', { n })}
            disabled={p.mode !== 'brush' && p.mode !== 'erase'}
            onClick={() => p.onSize(n)}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="floor-row">
        {FLOOR_PALETTE.map((c) => (
          <button
            key={c.id}
            className="floor-swatch"
            style={{ background: c.color }}
            aria-pressed={'color' in p.fill && p.fill.color === c.color}
            aria-label={t('floor.color', { name: t(`floor.color.${c.id}`) })}
            title={t(`floor.color.${c.id}`)}
            onClick={() => p.onFill({ color: c.color })}
          />
        ))}
      </div>
      {p.floorAssets.length > 0 && (
        <div className="floor-row" role="group" aria-label={t('floor.fill.asset')}>
          {p.floorAssets.map((a) => (
            <button
              key={a.id}
              aria-pressed={'assetId' in p.fill && p.fill.assetId === a.id}
              aria-label={t('floor.fill.assetPick', { id: a.id })}
              title={a.id}
              onClick={() => p.onFill({ assetId: a.id })}
            >
              {a.id.split('/').pop()}
            </button>
          ))}
        </div>
      )}
    </fieldset>
  );
}
