import { t } from '../i18n';
import { BRUSH_SIZES, type BrushSize } from '../editor/floor';
import { FLOOR_PALETTE } from '../model/floor';

export type FloorMode = 'off' | 'brush' | 'rect' | 'erase';

interface Props {
  mode: FloorMode;
  size: BrushSize;
  colorId: string;
  onMode: (mode: FloorMode) => void;
  onSize: (size: BrushSize) => void;
  onColor: (id: string) => void;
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
            aria-pressed={p.colorId === c.id}
            aria-label={t('floor.color', { name: t(`floor.color.${c.id}`) })}
            title={t(`floor.color.${c.id}`)}
            onClick={() => p.onColor(c.id)}
          />
        ))}
      </div>
    </fieldset>
  );
}
