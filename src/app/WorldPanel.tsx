import { t } from '../i18n';
import { WORLD_RADIUS_RANGE, WORLD_STRENGTH_RANGE, WORLD_TOOL_MODES } from '../editor/worldTools';
import type { WorldPanelMode } from './useWorldEditor';

interface Props {
  mode: WorldPanelMode;
  radius: number;
  strength: number;
  onMode: (mode: WorldPanelMode) => void;
  onRadius: (v: number) => void;
  onStrength: (v: number) => void;
}

/** World terrain tools: heightmap brushes, land / sea brushes and the coastline vertex editor. */
export function WorldPanel(p: Props) {
  const brush = p.mode !== 'off' && p.mode !== 'coast';
  return (
    <fieldset className="grid-settings floor-panel world-panel">
      <legend>{t('world.edit.title')}</legend>
      <div className="floor-row">
        {(['off', ...WORLD_TOOL_MODES] as WorldPanelMode[]).map((m) => (
          <button key={m} aria-pressed={p.mode === m} onClick={() => p.onMode(m)}>
            {t(`world.edit.tool.${m}`)}
          </button>
        ))}
      </div>
      {brush && (
        <>
          <label className="floor-row">
            {t('world.edit.radius')}
            <input
              type="range"
              {...WORLD_RADIUS_RANGE}
              value={p.radius}
              onChange={(e) => p.onRadius(Number(e.target.value))}
            />
            <span>{p.radius}</span>
          </label>
          {p.mode !== 'land' && p.mode !== 'sea' && (
            <label className="floor-row">
              {t('world.edit.strength')}
              <input
                type="range"
                {...WORLD_STRENGTH_RANGE}
                value={p.strength}
                onChange={(e) => p.onStrength(Number(e.target.value))}
              />
              <span>{p.strength}</span>
            </label>
          )}
        </>
      )}
      {p.mode === 'coast' && <small>{t('world.edit.coastHint')}</small>}
    </fieldset>
  );
}
