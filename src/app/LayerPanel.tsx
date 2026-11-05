import { t } from '../i18n';
import type { Layer, Visibility } from '../model/types';

interface Props {
  layers: Layer[];
  activeId?: string;
  onActive: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, toIndex: number) => void;
  onVisible: (id: string, visible: boolean) => void;
  onVisibility: (id: string, visibility: Visibility) => void;
}

/** Layer list, top layer first. Base layers are fixed; custom layers can be renamed, moved, deleted. */
export function LayerPanel(p: Props) {
  const rows = p.layers.map((layer, index) => ({ layer, index })).reverse();
  return (
    <fieldset className="grid-settings layer-panel">
      <legend>{t('layers.title')}</legend>
      <button onClick={p.onAdd}>{t('layers.add')}</button>
      <ul className="layer-list">
        {rows.map(({ layer, index }) => (
          <li key={layer.id}>
            <input
              type="checkbox"
              checked={layer.visible}
              aria-label={t('layers.visible', { name: layer.name })}
              onChange={(e) => p.onVisible(layer.id, e.target.checked)}
            />
            <button
              className="layer-name"
              aria-pressed={layer.id === p.activeId}
              title={t('layers.active')}
              onClick={() => p.onActive(layer.id)}
              onDoubleClick={() => {
                if (layer.base) return;
                const name = window.prompt(t('layers.rename'), layer.name);
                if (name?.trim()) p.onRename(layer.id, name.trim());
              }}
            >
              {layer.name}
            </button>
            <select
              value={layer.visibility}
              aria-label={t('layers.visibility', { name: layer.name })}
              onChange={(e) => p.onVisibility(layer.id, e.target.value as Visibility)}
            >
              <option value="player">{t('layers.player')}</option>
              <option value="gm">{t('layers.gm')}</option>
            </select>
            {!layer.base && (
              <>
                <button
                  aria-label={t('layers.up')}
                  disabled={index === p.layers.length - 1}
                  onClick={() => p.onMove(layer.id, index + 1)}
                >
                  ↑
                </button>
                <button
                  aria-label={t('layers.down')}
                  disabled={index === 0}
                  onClick={() => p.onMove(layer.id, index - 1)}
                >
                  ↓
                </button>
                <button aria-label={t('layers.delete')} onClick={() => p.onDelete(layer.id)}>
                  ×
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
