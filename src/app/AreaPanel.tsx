import { t } from '../i18n';
import type { Area } from '../generators/area';
import type { AreaMode } from '../render/MapCanvas';

export type AreaPanelMode = 'off' | AreaMode;

interface Props {
  mode: AreaPanelMode;
  area: Area | null;
  gridless: boolean;
  /** Shown when the last pick failed (for example "room not closed"). */
  error: string | null;
  onMode: (mode: AreaPanelMode) => void;
  onClear: () => void;
}

const MODES: AreaPanelMode[] = ['off', 'room', 'rect', 'polygon', 'wand', 'stroke'];

/** Select a room (from closed walls) or draw an area for local generators. */
export function AreaPanel(p: Props) {
  const summary = p.area
    ? t(p.gridless ? 'areas.summaryGridless' : 'areas.summary', {
        cells: p.area.cells.length,
        edges: p.area.boundaryEdges.length,
        openings: p.area.openings.length,
      })
    : null;
  return (
    <fieldset className="grid-settings floor-panel area-panel">
      <legend>{t('areas.title')}</legend>
      <div className="floor-row">
        {MODES.map((m) => (
          <button key={m} aria-pressed={p.mode === m} onClick={() => p.onMode(m)}>
            {t(`areas.tool.${m}`)}
          </button>
        ))}
      </div>
      {p.mode === 'polygon' && <p>{t('areas.hint.polygon')}</p>}
      {p.error && <p role="alert">{p.error}</p>}
      {summary && <p role="status">{summary}</p>}
      {p.area && <button onClick={p.onClear}>{t('areas.clear')}</button>}
    </fieldset>
  );
}
