import { t } from '../i18n';
import { OPENING_KINDS } from '../model/walls';
import type { OpeningKind } from '../model/types';

export type WallMode = 'off' | 'wall' | 'select' | 'opening';

interface Props {
  mode: WallMode;
  closed: boolean;
  kind: OpeningKind;
  hasSelection: boolean;
  /** Wall-texture styles to choose from (category "wall" assets). */
  textures: { id: string; name: string }[];
  /** Style for new walls (wall mode) or of the selected wall (select mode); '' is plain. */
  textureId: string;
  onTexture: (textureId: string) => void;
  onMode: (mode: WallMode) => void;
  onClosed: (closed: boolean) => void;
  onKind: (kind: OpeningKind) => void;
  onDelete: () => void;
}

const MODES: WallMode[] = ['off', 'wall', 'select', 'opening'];

/** Wall tool: draw polylines, select/move vertices, place doors and windows. Battlemaps only. */
export function WallPanel(p: Props) {
  return (
    <fieldset className="grid-settings floor-panel wall-panel">
      <legend>{t('walls.title')}</legend>
      <div className="floor-row">
        {MODES.map((m) => (
          <button key={m} aria-pressed={p.mode === m} onClick={() => p.onMode(m)}>
            {t(`walls.tool.${m}`)}
          </button>
        ))}
      </div>
      {p.mode === 'wall' && (
        <>
          <div className="floor-row">
            <label>
              <input
                type="checkbox"
                checked={p.closed}
                onChange={(e) => p.onClosed(e.target.checked)}
              />
              {t('walls.closed')}
            </label>
          </div>
          <small>{t('walls.hint')}</small>
        </>
      )}
      {(p.mode === 'wall' || (p.mode === 'select' && p.hasSelection)) && (
        <label className="floor-row">
          {t('walls.texture')}
          <select value={p.textureId} onChange={(e) => p.onTexture(e.target.value)}>
            <option value="">{t('walls.texture.plain')}</option>
            {p.textures.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {p.mode === 'opening' && (
        <div className="floor-row">
          {OPENING_KINDS.map((k) => (
            <button key={k} aria-pressed={p.kind === k} onClick={() => p.onKind(k)}>
              {t(`walls.opening.${k}`)}
            </button>
          ))}
        </div>
      )}
      {p.mode === 'select' && (
        <button disabled={!p.hasSelection} onClick={p.onDelete}>
          {t('walls.delete')}
        </button>
      )}
    </fieldset>
  );
}
