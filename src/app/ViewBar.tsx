import { t } from '../i18n';
import type { Level, MapRef } from '../model/types';

interface Props {
  crumbs: MapRef[];
  playerView: boolean;
  onOpen(id: string): void;
  onBack(): void;
  onPlayerView(on: boolean): void;
  /** Levels of the open battlemap, bottom to top. The picker shows when there are two or more. */
  levels?: Level[];
  activeLevelId?: string;
  onLevel?(id: string): void;
}

/** View-mode bar: breadcrumbs, back-to-parent, read-only level picker, GM/Player toggle. */
export function ViewBar({
  crumbs,
  playerView,
  onOpen,
  onBack,
  onPlayerView,
  levels,
  activeLevelId,
  onLevel,
}: Props) {
  const current = crumbs[crumbs.length - 1];
  return (
    <div className="view-bar">
      <button onClick={onBack} disabled={!current?.parent}>
        {t('view.back')}
      </button>
      <nav aria-label={t('view.breadcrumbs')}>
        <ol className="breadcrumbs">
          {crumbs.map((c, i) => (
            <li key={c.id}>
              {i > 0 && <span aria-hidden="true"> / </span>}
              <button
                onClick={() => onOpen(c.id)}
                aria-current={i === crumbs.length - 1 ? 'page' : undefined}
              >
                {c.name}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      {levels && levels.length > 1 && onLevel && (
        <label className="view-level">
          {t('view.level')}
          <select value={activeLevelId} onChange={(e) => onLevel(e.target.value)}>
            {[...levels].reverse().map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <button onClick={() => onPlayerView(!playerView)} aria-pressed={playerView}>
        {playerView ? t('view.playerView') : t('view.gmView')}
      </button>
    </div>
  );
}
