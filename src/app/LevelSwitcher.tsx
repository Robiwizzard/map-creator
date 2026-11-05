import { t } from '../i18n';
import type { Level } from '../model/types';

interface Props {
  /** Bottom to top. */
  levels: Level[];
  activeId: string;
  showBelow: boolean;
  onActive: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, toIndex: number) => void;
  onShowBelow: (on: boolean) => void;
}

/** Level tabs, top level first. Shown for battlemaps only. */
export function LevelSwitcher(p: Props) {
  const rows = p.levels.map((level, index) => ({ level, index })).reverse();
  const active = p.levels.findIndex((l) => l.id === p.activeId);
  return (
    <fieldset className="grid-settings level-switcher">
      <legend>{t('levels.title')}</legend>
      <button onClick={p.onAdd}>{t('levels.add')}</button>
      <ul className="layer-list" role="tablist">
        {rows.map(({ level }) => (
          <li key={level.id}>
            <button
              role="tab"
              className="layer-name"
              aria-selected={level.id === p.activeId}
              aria-pressed={level.id === p.activeId}
              title={t('levels.active')}
              onClick={() => p.onActive(level.id)}
            >
              {level.name}
            </button>
          </li>
        ))}
      </ul>
      <div>
        <button onClick={() => p.onRename(p.activeId)}>{t('levels.rename')}</button>
        <button
          aria-label={t('levels.up')}
          disabled={active < 0 || active === p.levels.length - 1}
          onClick={() => p.onMove(p.activeId, active + 1)}
        >
          ↑
        </button>
        <button
          aria-label={t('levels.down')}
          disabled={active <= 0}
          onClick={() => p.onMove(p.activeId, active - 1)}
        >
          ↓
        </button>
        <button
          aria-label={t('levels.delete')}
          disabled={p.levels.length <= 1}
          onClick={() => p.onDelete(p.activeId)}
        >
          ×
        </button>
      </div>
      <label>
        <input
          type="checkbox"
          checked={p.showBelow}
          disabled={active <= 0}
          onChange={(e) => p.onShowBelow(e.target.checked)}
        />
        {t('levels.showBelow')}
      </label>
    </fieldset>
  );
}
