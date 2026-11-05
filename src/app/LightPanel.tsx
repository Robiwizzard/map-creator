import { t } from '../i18n';
import type { LightPatch } from '../model/lights';
import type { Light, Visibility } from '../model/types';

interface Props {
  placing: boolean;
  /** Selected lights. */
  selected: Light[];
  onPlacing: (on: boolean) => void;
  onPatch: (patch: LightPatch) => void;
}

/** Light tool toggle plus the properties of the selected lights. Select them with the Objects select tool. */
export function LightPanel(p: Props) {
  const first = p.selected[0];
  const mixed = (pick: (l: Light) => unknown) => p.selected.some((l) => pick(l) !== pick(first));
  return (
    <fieldset className="grid-settings floor-panel object-panel">
      <legend>{t('lights.title')}</legend>
      <div className="floor-row">
        <button aria-pressed={!p.placing} onClick={() => p.onPlacing(false)}>
          {t('lights.tool.off')}
        </button>
        <button aria-pressed={p.placing} onClick={() => p.onPlacing(true)}>
          {t('lights.tool.place')}
        </button>
      </div>
      {p.placing && <small>{t('lights.placing')}</small>}
      {first && (
        <div className="object-props">
          <strong>{t('lights.props.title', { count: p.selected.length })}</strong>
          <label>
            {t('lights.props.visibility')}
            <select
              value={mixed((l) => l.visibility) ? '' : first.visibility}
              onChange={(e) => p.onPatch({ visibility: e.target.value as Visibility })}
            >
              {mixed((l) => l.visibility) && <option value="" disabled />}
              <option value="player">{t('objects.props.visibility.player')}</option>
              <option value="gm">{t('objects.props.visibility.gm')}</option>
            </select>
          </label>
          <label>
            {t('lights.props.radius')}
            <input
              type="number"
              step={0.5}
              min={0.5}
              key={`r-${first.id}-${first.radius}`}
              defaultValue={first.radius}
              onBlur={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v > 0 && v !== first.radius) p.onPatch({ radius: v });
              }}
            />
          </label>
          <label>
            {t('lights.props.intensity')}
            <input
              type="number"
              step={0.1}
              min={0}
              max={1}
              key={`i-${first.id}-${first.intensity}`}
              defaultValue={first.intensity}
              onBlur={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v !== first.intensity) p.onPatch({ intensity: v });
              }}
            />
          </label>
          <label>
            {t('lights.props.color')}
            <input
              type="color"
              key={`c-${first.id}-${first.color}`}
              defaultValue={first.color}
              onBlur={(e) => {
                if (e.target.value !== first.color) p.onPatch({ color: e.target.value });
              }}
            />
          </label>
        </div>
      )}
    </fieldset>
  );
}
