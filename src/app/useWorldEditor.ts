import { useEffect, useState } from 'react';
import {
  DEFAULT_WORLD_SETTINGS,
  isFeatureMode,
  type WorldTool,
  type WorldToolMode,
} from '../editor/worldTools';
import type { Selection } from '../editor/selection';
import { t } from '../i18n';
import type { TerrainEdit } from '../generators/world/worldEdit';
import { runTerrainEditInSession } from '../generators/world/worldEditCommand';
import {
  assignRegionCommand,
  renameRegionCommand,
  type RegionKind,
} from '../generators/world/worldFeatureEdit';
import { placeBurgCommand, placePoiCommand } from '../generators/world/worldMarkerEdit';
import { CONTINENT_DENSITY_RANGE, DEFAULT_CONTINENT_DENSITY } from '../generators/world/continent';
import { createContinentFromRegion } from '../generators/world/continentCommand';
import type { SettlementSize } from '../generators/settlement/settlementStructure';
import type { ProjectSession } from '../model/projectIO';
import { runSettlementInSession } from '../model/settlementEdit';
import type { MapDoc, PoiType } from '../model/types';

interface Ctx {
  activeId: string | null;
  doc: MapDoc | undefined;
  levelId: string | undefined;
  /** The map has terrain to edit. */
  hasTerrain: boolean;
  run: (fn: (session: ProjectSession) => Promise<void>) => Promise<void>;
  setSelection: (s: Selection) => void;
  /** Turn every other tool off (a world tool was picked). */
  deactivateOthers: () => void;
}

export type WorldPanelMode = 'off' | WorldToolMode;

/**
 * World editor state and handlers: the picked tool, brush size and strength, the region being
 * painted, the settlement or point of interest being placed, and committing each edit.
 */
export function useWorldEditor(ctx: Ctx) {
  const [mode, setMode] = useState<WorldPanelMode>('off');
  const [radius, setRadius] = useState<number>(DEFAULT_WORLD_SETTINGS.radius);
  const [strength, setStrength] = useState<number>(DEFAULT_WORLD_SETTINGS.strength);
  const [regionKind, setRegionKind] = useState<RegionKind>('state');
  const [regionId, setRegionId] = useState(0);
  const [burgName, setBurgName] = useState('');
  const [burgSize, setBurgSize] = useState<SettlementSize>('town');
  const [poiType, setPoiType] = useState<PoiType>('ruins');
  const [poiName, setPoiName] = useState('');
  const [region, setRegion] = useState<[number, number][] | null>(null);
  const [continentName, setContinentName] = useState('');
  const [density, setDensity] = useState<number>(DEFAULT_CONTINENT_DENSITY);
  const active = ctx.doc?.kind === 'world' && ctx.hasTerrain && mode !== 'off';
  const tool: WorldTool | null = active
    ? { mode: mode as WorldToolMode, radius, strength, hasRegion: !!region }
    : null;

  // A region belongs to the world it was dragged on: another map must not be cropped with it.
  useEffect(() => {
    setRegion(null);
  }, [ctx.activeId]);

  const onEdit = (edit: TerrainEdit) => {
    const { activeId, levelId } = ctx;
    if (!activeId || !levelId) return;
    void ctx.run(async (s) => {
      await runTerrainEditInSession(s, activeId, levelId, edit);
    });
  };

  const onRegion = (dabs: [number, number][]) => {
    const { activeId, levelId } = ctx;
    if (!activeId || !levelId) return;
    void ctx.run(async (s) => {
      await runSettlementInSession(s, activeId, (d) =>
        assignRegionCommand(
          { session: s, doc: d, levelId },
          { kind: regionKind, regionId, radius, dabs },
        ),
      );
    });
  };

  const onRename = (kind: RegionKind, id: number, name: string) => {
    const { activeId, levelId } = ctx;
    if (!activeId || !levelId || !name.trim()) return;
    void ctx.run(async (s) => {
      await runSettlementInSession(s, activeId, (d) =>
        renameRegionCommand({ session: s, doc: d, levelId }, { kind, id, name }),
      );
    });
  };

  const onPlace = (pos: [number, number]) => {
    const { activeId, levelId } = ctx;
    if (!activeId || !levelId) return;
    void ctx.run(async (s) => {
      if (mode === 'burg') {
        const cmd = await runSettlementInSession(s, activeId, (d) =>
          placeBurgCommand(s, d, {
            levelId,
            name: burgName.trim() || t('world.edit.defaultBurg'),
            size: burgSize,
            pos,
          }),
        );
        ctx.setSelection([{ kind: 'marker', id: cmd.markerId }]);
      } else if (mode === 'poi') {
        const cmd = await runSettlementInSession(s, activeId, (d) =>
          placePoiCommand(s, d, { type: poiType, name: poiName, pos }),
        );
        ctx.setSelection([{ kind: 'marker', id: cmd.markerId }]);
      }
    });
  };

  const onCreateContinent = () => {
    const { activeId } = ctx;
    if (!activeId || !region) return;
    const d = Math.min(
      CONTINENT_DENSITY_RANGE.max,
      Math.max(CONTINENT_DENSITY_RANGE.min, Math.round(density) || DEFAULT_CONTINENT_DENSITY),
    );
    void ctx.run(async (s) => {
      await createContinentFromRegion(s, activeId, {
        region,
        density: d,
        name: continentName,
      });
      setRegion(null);
    });
  };

  return {
    tool,
    region,
    continentName,
    density,
    onRegionSelect: setRegion,
    onContinentName: setContinentName,
    onDensity: setDensity,
    onCreateContinent,
    mode,
    radius,
    strength,
    regionKind,
    regionId,
    burgName,
    burgSize,
    poiType,
    poiName,
    onMode: (m: WorldPanelMode) => {
      if (m !== 'off') ctx.deactivateOthers();
      setRegion(null);
      setMode(m);
    },
    onRadius: setRadius,
    onStrength: setStrength,
    onRegionKind: (k: RegionKind) => {
      setRegionKind(k);
      setRegionId(0);
    },
    onRegionId: setRegionId,
    onBurgName: setBurgName,
    onBurgSize: setBurgSize,
    onPoiType: setPoiType,
    onPoiName: setPoiName,
    /** Leave the tool (another tool or View mode took over). */
    reset: () => {
      setRegion(null);
      setMode('off');
    },
    onEdit,
    onRegion,
    onRename,
    onPlace,
    featureActive: active && isFeatureMode(mode as WorldToolMode),
  };
}
