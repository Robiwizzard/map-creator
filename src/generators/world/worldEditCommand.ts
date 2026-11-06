import { t } from '../../i18n';
import type { Command } from '../../model/commands';
import { loadMap } from '../../model/mapActions';
import type { ProjectSession } from '../../model/projectIO';
import type { Layer, MapDoc } from '../../model/types';
import type { TerrainData } from '../../model/world';
import {
  applyTerrainEdit,
  applyWaterChanges,
  editWater,
  type TerrainEdit,
  type WaterChange,
  type WaterKey,
  type WaterLists,
} from './worldEdit';

const WATER_LAYER = 'water';
const WATER_KEYS: WaterKey[] = ['coasts', 'rivers', 'waterBodies'];

function newId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * One terrain stroke (a brush drag or a coastline vertex drag) as one undoable step. The command
 * owns the terrain layer's `terrain` and the coast, lake and river lists of the water layer, and
 * nothing else: it finds both layers at run time, replaces the terrain object (never edits it in
 * place) and changes only the water items the stroke reached. Undo puts back the terrain object
 * that was there and reverts those items one by one, so edits made to other items in between are
 * not overwritten. Burgs, borders, roads, labels and markers are never touched.
 */
export function terrainEditCommand(
  target: { session: ProjectSession; doc: MapDoc; levelId: string },
  edit: TerrainEdit,
): Command {
  const { session, doc, levelId } = target;
  let prev: TerrainData | undefined;
  let next: TerrainData | undefined;
  let changes: WaterChange[] = [];
  const level = () => {
    const l = doc.levels.find((x) => x.id === levelId);
    if (!l) throw new Error(t('levels.error.missing'));
    return l;
  };
  const terrainLayer = (layers: Layer[]) => layers.find((l) => l.base && l.type === 'terrain');
  const write = (fn: (l: Layer) => Layer) => {
    const lv = level();
    lv.layers = lv.layers.map((l) => fn(l));
    session.markDirty(doc.id);
  };
  return {
    label: t('history.editTerrain'),
    do: () => {
      const lv = level();
      const layer = terrainLayer(lv.layers);
      if (!layer?.terrain) throw new Error(t('layers.error.missing'));
      const water = lv.layers.find((l) => l.id === WATER_LAYER);
      // Redo of the same state reuses the first result (and the ids it made).
      if (prev !== layer.terrain || !next) {
        prev = layer.terrain;
        const done = applyTerrainEdit(prev, edit);
        next = done.terrain;
        changes = editWater(
          prev,
          next,
          done.changed,
          (water?.settlement ?? {}) as WaterLists,
          newId,
        );
      }
      const after = next;
      const applied = changes;
      write((l) => {
        if (l.id === layer.id) return { ...l, terrain: after };
        if (l.id === WATER_LAYER && applied.length) {
          const lists = applyWaterChanges((l.settlement ?? {}) as WaterLists, applied, false);
          return {
            ...l,
            settlement: { ...l.settlement, ...pick(lists, applied) } as Layer['settlement'],
          };
        }
        return l;
      });
    },
    undo: () => {
      const before = prev;
      if (!before) return;
      const applied = changes;
      const layerId = terrainLayer(level().layers)?.id;
      write((l) => {
        if (l.id === layerId) return { ...l, terrain: before };
        if (l.id === WATER_LAYER && applied.length) {
          const lists = applyWaterChanges((l.settlement ?? {}) as WaterLists, applied, true);
          return {
            ...l,
            settlement: { ...l.settlement, ...pick(lists, applied) } as Layer['settlement'],
          };
        }
        return l;
      });
    },
  };
}

/** Only the lists a stroke changed, so the other lists keep their identity. */
function pick(lists: WaterLists, changes: WaterChange[]): WaterLists {
  const out: WaterLists = {};
  for (const k of WATER_KEYS) if (changes.some((c) => c.key === k)) out[k] = lists[k];
  return out;
}

/** Run a terrain edit on a map through its history and save (the UI path). */
export async function runTerrainEditInSession(
  session: ProjectSession,
  mapId: string,
  levelId: string,
  edit: TerrainEdit,
): Promise<Command> {
  const doc = await loadMap(session, mapId);
  const cmd = terrainEditCommand({ session, doc, levelId }, edit);
  session.historyFor(mapId).execute(cmd);
  await session.save();
  return cmd;
}
