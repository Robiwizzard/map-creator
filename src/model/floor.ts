import { t } from '../i18n';
import type { Command } from './commands';
import { targetLayer } from './layers';
import { loadMap } from './mapActions';
import { ProjectError, type ProjectSession } from './projectIO';
import type { FloorCells, FloorFill, MapDoc } from './types';

/** Small built-in palette used until the asset library (ticket 11) supplies floor assets. */
export const FLOOR_PALETTE: { id: string; color: string }[] = [
  { id: 'stone', color: '#8d8a84' },
  { id: 'wood', color: '#9a6b3f' },
  { id: 'dirt', color: '#7a5c3a' },
  { id: 'grass', color: '#6d8f4e' },
  { id: 'sand', color: '#d6c28a' },
  { id: 'water', color: '#4f7fa8' },
  { id: 'snow', color: '#e8eef2' },
  { id: 'dark', color: '#3a3733' },
];

/** Fallback colour for a fill (asset fills render as grey until assets can be drawn). */
export function fillColor(fill: FloorFill): string {
  return 'color' in fill ? fill.color : '#9a9a9a';
}

/**
 * Paint (`fill` given) or erase (`fill` null) the given cells of a floor layer. One call is
 * one undoable stroke.
 */
export function paintFloorCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; layerId: string; cells: Iterable<string>; fill: FloorFill | null },
): Command {
  const level = opts.levelId ? doc.levels.find((l) => l.id === opts.levelId) : doc.levels[0];
  const layer = level?.layers.find((l) => l.id === opts.layerId);
  if (!level || !layer) throw new ProjectError(t('layers.error.missing'));
  if (layer.type !== 'floor' && layer.type !== 'custom') {
    throw new ProjectError(t('floor.error.layer'));
  }
  const before: FloorCells = layer.cells ?? {};
  const after: FloorCells = { ...before };
  for (const key of opts.cells) {
    if (opts.fill) after[key] = { fill: { ...opts.fill } };
    else delete after[key];
  }
  const set = (cells: FloorCells) => {
    // Look the layer up afresh: layer commands replace layer objects.
    level.layers = level.layers.map((l) => {
      if (l.id !== opts.layerId) return l;
      if (!Object.keys(cells).length) return { ...l, cells: undefined };
      return { ...l, cells };
    });
    session.markDirty(doc.id);
  };
  return {
    label: t(opts.fill ? 'history.paintFloor' : 'history.eraseFloor'),
    do: () => set(after),
    undo: () => set(before),
  };
}

/** Paint or erase a stroke on the floor layer the tool should write into, and save. */
export async function paintFloorInSession(
  session: ProjectSession,
  mapId: string,
  opts: {
    levelId?: string;
    activeLayerId?: string;
    cells: Iterable<string>;
    fill: FloorFill | null;
  },
): Promise<void> {
  const doc = await loadMap(session, mapId);
  const level = opts.levelId ? doc.levels.find((l) => l.id === opts.levelId) : doc.levels[0];
  if (!level) throw new ProjectError(t('levels.error.missing'));
  const layer = targetLayer(level, opts.activeLayerId, 'floor');
  const cmd = paintFloorCommand(session, doc, {
    levelId: level.id,
    layerId: layer.id,
    cells: opts.cells,
    fill: opts.fill,
  });
  session.historyFor(mapId).execute(cmd);
  await session.save();
}
