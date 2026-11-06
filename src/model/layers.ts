import { t } from '../i18n';
import type { Command } from './commands';
import { loadMap } from './mapActions';
import { settlementItemCount } from './settlement';
import { terrainItemCount } from './world';
import { ProjectError, type ProjectSession } from './projectIO';
import type { Layer, LayerType, Level, MapDoc, MapKind, Visibility } from './types';

const BATTLEMAP_LAYERS: LayerType[] = [
  'floor',
  'walls',
  'objects',
  'lights',
  'markers',
  'gm-notes',
];
const SETTLEMENT_LAYERS: LayerType[] = [
  'background',
  'water',
  'streets',
  'blocks',
  'walls',
  'landmarks',
  'symbols',
  'labels',
  'markers',
  'gm-notes',
];
const WORLD_LAYERS: LayerType[] = [
  'background',
  'terrain',
  'water',
  'borders',
  'roads',
  'symbols',
  'labels',
  'markers',
  'gm-notes',
];
const SCALE_LAYERS: LayerType[] = ['background', 'symbols', 'labels', 'markers', 'gm-notes'];

function baseLayer(type: LayerType): Layer {
  return {
    id: type,
    name: t(`layers.name.${type}`),
    type,
    base: true,
    visible: true,
    visibility: type === 'gm-notes' ? 'gm' : 'player',
  };
}

/** Fixed base layers for a new map of this kind, bottom to top. */
export function baseLayers(kind: MapKind): Layer[] {
  const types =
    kind === 'battlemap'
      ? BATTLEMAP_LAYERS
      : kind === 'settlement'
        ? SETTLEMENT_LAYERS
        : kind === 'world' || kind === 'continent'
          ? WORLD_LAYERS
          : SCALE_LAYERS;
  return types.map(baseLayer);
}

/** Maps saved before the settlement or world layers existed: insert them at their place in the stack. */
function addMissingBaseLayers(level: Level, kind: MapKind): void {
  const order = baseLayers(kind);
  for (const [i, base] of order.entries()) {
    if (level.layers.some((l) => l.base && l.type === base.type)) continue;
    // Insert after the nearest preceding base layer that exists, else at the bottom.
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = level.layers.findIndex((l) => l.base && l.type === order[j].type);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    level.layers.splice(at, 0, base);
  }
}

/** Fill in base layers and defaults on maps saved before layers existed. */
export function ensureLayers(doc: MapDoc): MapDoc {
  for (const level of doc.levels ?? []) {
    if (!level.layers?.length) {
      level.layers = baseLayers(doc.kind);
      continue;
    }
    if (doc.kind === 'settlement' || doc.kind === 'world' || doc.kind === 'continent')
      addMissingBaseLayers(level, doc.kind);
    for (const l of level.layers) {
      l.visible ??= true;
      l.base ??= false;
      l.type ??= 'custom';
    }
  }
  return doc;
}

function levelOf(doc: MapDoc, levelId?: string): Level {
  const level = levelId ? doc.levels.find((l) => l.id === levelId) : doc.levels[0];
  if (!level) throw new ProjectError(t('layers.error.missing'));
  return level;
}

function layerOf(level: Level, layerId: string): Layer {
  const layer = level.layers.find((l) => l.id === layerId);
  if (!layer) throw new ProjectError(t('layers.error.missing'));
  return layer;
}

function customLayerOf(level: Level, layerId: string): Layer {
  const layer = layerOf(level, layerId);
  if (layer.base) throw new ProjectError(t('layers.error.base'));
  return layer;
}

/**
 * Layer a tool should write into: the active layer if it is custom (custom layers hold any
 * item) or of the tool's own type, otherwise the base layer of that type.
 */
export function targetLayer(
  level: Level,
  activeId: string | undefined,
  toolType: LayerType,
): Layer {
  const active = level.layers.find((l) => l.id === activeId);
  if (active && (active.type === 'custom' || active.type === toolType)) return active;
  const base = level.layers.find((l) => l.base && l.type === toolType);
  if (!base) throw new ProjectError(t('layers.error.missing'));
  return base;
}

/** Number of items (painted cells, walls, openings, objects, lights, GM notes) stored in a layer; searches all levels without levelId. */
export function layerItemCount(doc: MapDoc, layerId: string, levelId?: string): number {
  const levels = levelId ? doc.levels.filter((l) => l.id === levelId) : doc.levels;
  let count = 0;
  for (const level of levels) {
    const layer = level.layers.find((l) => l.id === layerId);
    if (layer)
      count +=
        Object.keys(layer.cells ?? {}).length +
        (layer.walls?.length ?? 0) +
        (layer.openings?.length ?? 0) +
        (layer.objects?.length ?? 0) +
        (layer.lights?.length ?? 0) +
        (layer.notes?.length ?? 0) +
        settlementItemCount(layer) +
        terrainItemCount(layer);
  }
  return count;
}

function snapshotCommand(
  session: ProjectSession,
  doc: MapDoc,
  level: Level,
  label: string,
  change: (layers: Layer[]) => Layer[],
): Command {
  const prev = level.layers.map((l) => ({ ...l }));
  const next = change(level.layers.map((l) => ({ ...l })));
  const apply = (layers: Layer[]) => {
    level.layers = layers.map((l) => ({ ...l }));
    session.markDirty(doc.id);
  };
  return { label, do: () => apply(next), undo: () => apply(prev) };
}

function nextCustomId(level: Level): string {
  let n = 1;
  while (level.layers.some((l) => l.id === `custom-${n}`)) n++;
  return `custom-${n}`;
}

/** Add a custom layer at `index` in the layer list (default: top). */
export function addLayerCommand(
  session: ProjectSession,
  doc: MapDoc,
  name: string,
  opts: { levelId?: string; index?: number } = {},
): Command & { layerId: string } {
  const level = levelOf(doc, opts.levelId);
  const layerId = nextCustomId(level);
  const layer: Layer = {
    id: layerId,
    name,
    type: 'custom',
    base: false,
    visible: true,
    visibility: 'player',
  };
  const cmd = snapshotCommand(session, doc, level, t('history.addLayer'), (layers) => {
    const at = Math.max(0, Math.min(opts.index ?? layers.length, layers.length));
    layers.splice(at, 0, layer);
    return layers;
  });
  return Object.assign(cmd, { layerId });
}

export function renameLayerCommand(
  session: ProjectSession,
  doc: MapDoc,
  layerId: string,
  name: string,
  levelId?: string,
): Command {
  const level = levelOf(doc, levelId);
  customLayerOf(level, layerId);
  return snapshotCommand(session, doc, level, t('history.renameLayer'), (layers) =>
    layers.map((l) => (l.id === layerId ? { ...l, name } : l)),
  );
}

export function deleteLayerCommand(
  session: ProjectSession,
  doc: MapDoc,
  layerId: string,
  levelId?: string,
): Command {
  const level = levelOf(doc, levelId);
  customLayerOf(level, layerId);
  return snapshotCommand(session, doc, level, t('history.deleteLayer'), (layers) =>
    layers.filter((l) => l.id !== layerId),
  );
}

/** Move a custom layer to `toIndex` in the layer list. Base layers keep their relative order. */
export function moveLayerCommand(
  session: ProjectSession,
  doc: MapDoc,
  layerId: string,
  toIndex: number,
  levelId?: string,
): Command {
  const level = levelOf(doc, levelId);
  customLayerOf(level, layerId);
  return snapshotCommand(session, doc, level, t('history.moveLayer'), (layers) => {
    const from = layers.findIndex((l) => l.id === layerId);
    const [layer] = layers.splice(from, 1);
    layers.splice(Math.max(0, Math.min(toIndex, layers.length)), 0, layer);
    return layers;
  });
}

export function setLayerVisibleCommand(
  session: ProjectSession,
  doc: MapDoc,
  layerId: string,
  visible: boolean,
  levelId?: string,
): Command {
  const level = levelOf(doc, levelId);
  layerOf(level, layerId);
  return snapshotCommand(session, doc, level, t('history.setLayerVisible'), (layers) =>
    layers.map((l) => (l.id === layerId ? { ...l, visible } : l)),
  );
}

export function setLayerVisibilityCommand(
  session: ProjectSession,
  doc: MapDoc,
  layerId: string,
  visibility: Visibility,
  levelId?: string,
): Command {
  const level = levelOf(doc, levelId);
  layerOf(level, layerId);
  return snapshotCommand(session, doc, level, t('history.setLayerVisibility'), (layers) =>
    layers.map((l) => (l.id === layerId ? { ...l, visibility } : l)),
  );
}

/** Run a layer command on a map's history and save. */
export async function runLayerCommand(
  session: ProjectSession,
  mapId: string,
  build: (doc: MapDoc) => Command,
): Promise<void> {
  const doc = await loadMap(session, mapId);
  session.historyFor(mapId).execute(build(doc));
  await session.save();
}

export async function addLayerInSession(
  session: ProjectSession,
  mapId: string,
  name: string,
  opts?: { levelId?: string; index?: number },
): Promise<string> {
  const doc = await loadMap(session, mapId);
  const cmd = addLayerCommand(session, doc, name, opts);
  session.historyFor(mapId).execute(cmd);
  await session.save();
  return cmd.layerId;
}
