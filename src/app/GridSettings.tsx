import { useState } from 'react';
import { t } from '../i18n';
import type { Grid, GridType } from '../model/types';

const TYPES: GridType[] = ['square', 'hex-flat', 'hex-pointy', 'none'];

interface Props {
  grid: Grid;
  onChange: (grid: Grid) => void;
}

/** Map settings: grid type, cell size, unit and overlay visibility. Edits go through a command. */
export function GridSettings({ grid, onChange }: Props) {
  const [size, setSize] = useState(String(grid.size));
  const [unit, setUnit] = useState(grid.unit);
  const [prev, setPrev] = useState(grid);
  if (prev !== grid) {
    // Grid changed from outside (undo/redo, map switch): resync the text fields.
    setPrev(grid);
    setSize(String(grid.size));
    setUnit(grid.unit);
  }

  const commitSize = () => {
    const n = Number(size);
    if (Number.isFinite(n) && n > 0) {
      if (n !== grid.size) onChange({ ...grid, size: n });
    } else setSize(String(grid.size));
  };
  const commitUnit = () => {
    const u = unit.trim();
    if (u && u !== grid.unit) onChange({ ...grid, unit: u });
    else setUnit(grid.unit);
  };
  const enter = (fn: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') fn();
  };

  return (
    <fieldset className="grid-settings">
      <legend>{t('grid.settings')}</legend>
      <label>
        {t('grid.type')}
        <select
          value={grid.type}
          onChange={(e) => onChange({ ...grid, type: e.target.value as GridType })}
        >
          {TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`grid.type.${type}`)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('grid.size')}
        <input
          type="number"
          min="0"
          step="any"
          value={size}
          onChange={(e) => setSize(e.target.value)}
          onBlur={commitSize}
          onKeyDown={enter(commitSize)}
        />
      </label>
      <label>
        {t('grid.unit')}
        <input
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
          onBlur={commitUnit}
          onKeyDown={enter(commitUnit)}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={grid.overlay !== false}
          onChange={(e) => onChange({ ...grid, overlay: e.target.checked })}
        />
        {t('grid.overlay')}
      </label>
      <label>
        <input
          type="checkbox"
          checked={grid.exportGrid === true}
          onChange={(e) => onChange({ ...grid, exportGrid: e.target.checked })}
        />
        {t('grid.exportGrid')}
      </label>
    </fieldset>
  );
}
