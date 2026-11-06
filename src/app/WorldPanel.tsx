import { useState } from 'react';
import { t } from '../i18n';
import {
  FEATURE_TOOL_MODES,
  TERRAIN_TOOL_MODES,
  WORLD_RADIUS_RANGE,
  WORLD_STRENGTH_RANGE,
} from '../editor/worldTools';
import { SETTLEMENT_SIZES } from '../generators/settlement/settlementStructure';
import { CONTINENT_DENSITY_RANGE } from '../generators/world/continent';
import { POI_TYPES } from '../generators/world/worldMarkerEdit';
import type { WorldRegion } from '../model/world';
import type { PoiType } from '../model/types';
import type { WorldPanelMode, useWorldEditor } from './useWorldEditor';

interface Props {
  editor: ReturnType<typeof useWorldEditor>;
  states: WorldRegion[];
  provinces: WorldRegion[];
}

/**
 * World tools: heightmap brushes, land / sea brushes and the coastline vertex editor (ticket 49),
 * the state / province brush with renaming, and placing settlements and points of interest
 * (ticket 50). Rivers and labels are drawn with the settlement tools shown next to this panel.
 */
export function WorldPanel({ editor: w, states, provinces }: Props) {
  const mode = w.mode;
  const brush =
    mode !== 'off' && mode !== 'coast' && mode !== 'burg' && mode !== 'poi' && mode !== 'region';
  const terrainBrush = brush && mode !== 'border';
  const regions = (w.regionKind === 'state' ? states : provinces).filter((r) => r.id > 0);
  const [renameText, setRenameText] = useState('');
  const current = regions.find((r) => r.id === w.regionId);
  return (
    <fieldset className="grid-settings floor-panel world-panel">
      <legend>{t('world.edit.title')}</legend>
      <div className="floor-row">
        {(['off', ...TERRAIN_TOOL_MODES, ...FEATURE_TOOL_MODES] as WorldPanelMode[]).map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => w.onMode(m)}>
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
              value={w.radius}
              onChange={(e) => w.onRadius(Number(e.target.value))}
            />
            <span>{w.radius}</span>
          </label>
          {terrainBrush && mode !== 'land' && mode !== 'sea' && (
            <label className="floor-row">
              {t('world.edit.strength')}
              <input
                type="range"
                {...WORLD_STRENGTH_RANGE}
                value={w.strength}
                onChange={(e) => w.onStrength(Number(e.target.value))}
              />
              <span>{w.strength}</span>
            </label>
          )}
        </>
      )}
      {mode === 'coast' && <small>{t('world.edit.coastHint')}</small>}
      {mode === 'border' && (
        <>
          <div className="floor-row">
            {(['state', 'province'] as const).map((k) => (
              <button
                key={k}
                aria-pressed={w.regionKind === k}
                onClick={() => {
                  w.onRegionKind(k);
                  setRenameText('');
                }}
              >
                {t(`world.edit.regionKind.${k}`)}
              </button>
            ))}
          </div>
          <label className="floor-row">
            {t('world.edit.region')}
            <select
              value={w.regionId}
              onChange={(e) => {
                w.onRegionId(Number(e.target.value));
                setRenameText('');
              }}
            >
              <option value={0}>{t('world.edit.regionNone')}</option>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          {current && (
            <div className="floor-row">
              <input
                type="text"
                key={`${w.regionKind}-${current.id}-${current.name}`}
                defaultValue={current.name}
                aria-label={t('world.edit.regionRename')}
                onChange={(e) => setRenameText(e.target.value)}
              />
              <button
                disabled={!renameText.trim() || renameText.trim() === current.name}
                onClick={() => {
                  w.onRename(w.regionKind, current.id, renameText);
                  setRenameText('');
                }}
              >
                {t('world.edit.regionRename')}
              </button>
            </div>
          )}
          <small>{t('world.edit.regionHint')}</small>
        </>
      )}
      {mode === 'burg' && (
        <>
          <label className="floor-row">
            {t('world.edit.burgName')}
            <input type="text" value={w.burgName} onChange={(e) => w.onBurgName(e.target.value)} />
          </label>
          <label className="floor-row">
            {t('world.edit.burgSize')}
            <select
              value={w.burgSize}
              onChange={(e) => w.onBurgSize(e.target.value as (typeof SETTLEMENT_SIZES)[number])}
            >
              {SETTLEMENT_SIZES.map((v) => (
                <option key={v} value={v}>
                  {t(`generators.settlement.size.${v}`)}
                </option>
              ))}
            </select>
          </label>
          <small>{t('world.edit.burgHint')}</small>
        </>
      )}
      {mode === 'poi' && (
        <>
          <label className="floor-row">
            {t('world.edit.poiType')}
            <select value={w.poiType} onChange={(e) => w.onPoiType(e.target.value as PoiType)}>
              {POI_TYPES.map((v) => (
                <option key={v} value={v}>
                  {t(`world.poi.${v}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="floor-row">
            {t('world.edit.burgName')}
            <input type="text" value={w.poiName} onChange={(e) => w.onPoiName(e.target.value)} />
          </label>
          <small>{t('world.edit.poiHint')}</small>
        </>
      )}
      {mode === 'region' && (
        <>
          <label className="floor-row">
            {t('world.edit.continentName')}
            <input
              type="text"
              value={w.continentName}
              onChange={(e) => w.onContinentName(e.target.value)}
            />
          </label>
          <label className="floor-row">
            {t('world.edit.continentDensity')}
            <input
              type="number"
              {...CONTINENT_DENSITY_RANGE}
              value={w.density}
              onChange={(e) => w.onDensity(Number(e.target.value))}
            />
          </label>
          <div className="floor-row">
            <button disabled={!w.region} onClick={w.onCreateContinent}>
              {t('world.edit.createContinent')}
            </button>
          </div>
          <small>{t('world.edit.selectHint')}</small>
        </>
      )}
    </fieldset>
  );
}
