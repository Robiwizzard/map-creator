import { t } from '../i18n';
import type { MapRef } from '../model/types';

interface Props {
  crumbs: MapRef[];
  playerView: boolean;
  onOpen(id: string): void;
  onBack(): void;
  onPlayerView(on: boolean): void;
}

/** View-mode bar: breadcrumbs from the root map, back-to-parent, GM/Player toggle. */
export function ViewBar({ crumbs, playerView, onOpen, onBack, onPlayerView }: Props) {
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
      <button onClick={() => onPlayerView(!playerView)} aria-pressed={playerView}>
        {playerView ? t('view.playerView') : t('view.gmView')}
      </button>
    </div>
  );
}
