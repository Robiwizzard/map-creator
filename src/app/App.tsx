import { t } from '../i18n';
import { MapCanvas } from '../render/MapCanvas';

export function App() {
  return (
    <div className="shell">
      <header>{t('app.title')}</header>
      <main aria-label={t('app.canvasLabel')}>
        <MapCanvas />
      </main>
    </div>
  );
}
