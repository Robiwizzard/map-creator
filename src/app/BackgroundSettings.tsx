import { useState } from 'react';
import { t } from '../i18n';
import type { Background } from '../model/types';

interface Props {
  background?: Background;
  onImport: () => void;
  onScale: (widthCells: number) => void;
}

/** Map settings: import a background image and set its width in cells (aspect ratio is kept). */
export function BackgroundSettings({ background, onImport, onScale }: Props) {
  const [width, setWidth] = useState(String(background?.widthCells ?? ''));
  const [prev, setPrev] = useState(background);
  if (prev !== background) {
    setPrev(background);
    setWidth(String(background?.widthCells ?? ''));
  }
  const commit = () => {
    const n = Number(width);
    if (background && Number.isFinite(n) && n > 0) {
      if (n !== background.widthCells) onScale(n);
    } else setWidth(String(background?.widthCells ?? ''));
  };
  return (
    <fieldset className="grid-settings">
      <legend>{t('background.settings')}</legend>
      <button onClick={onImport}>{t('background.import')}</button>
      {background && (
        <label>
          {t('background.width')}
          <input
            type="number"
            min="0"
            step="any"
            value={width}
            onChange={(e) => setWidth(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
          />
        </label>
      )}
    </fieldset>
  );
}
