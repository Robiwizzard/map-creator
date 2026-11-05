import { t } from '../i18n';
import type { AssetCategory, AssetEntry } from '../assets/manifest';
import { cellCenter, isHex, pointToCell, type Point } from '../editor/grid';
import type { Command } from './commands';
import { targetLayer } from './layers';
import { loadMap } from './mapActions';
import { ProjectError, type ProjectSession } from './projectIO';
import type { Grid, Layer, LayerType, MapDoc, MapKind, MapObject, Visibility } from './types';

/** The footprint data an object needs from its asset. */
export type ObjectAsset = Pick<AssetEntry, 'footprint' | 'variants'>;

export const MIN_OBJECT_SCALE = 0.1;
export const MAX_OBJECT_SCALE = 10;
/** Shift+R rotates by this many degrees. */
export const FREE_ROTATE_STEP = 15;

/**
 * Layer type an asset is placed into: `objects` on battlemaps, `symbols` on other scales.
 * (Object-category assets have no `objects` layer off battlemaps, so they also go to symbols.)
 */
export function placementLayerType(category: AssetCategory, kind: MapKind): LayerType {
  void category;
  return kind === 'battlemap' ? 'objects' : 'symbols';
}

/** Object size in cells (footprint x scale), before rotation. */
export function objectSize(asset: Pick<AssetEntry, 'footprint'> | undefined, scale: number): Point {
  const fp = asset?.footprint ?? [1, 1];
  return [fp[0] * scale, fp[1] * scale];
}

/** Image file (relative to the asset directory) for an object's variant. */
export function variantFile(asset: Pick<AssetEntry, 'file' | 'variants'>, variant = 0): string {
  return variant > 0 && asset.variants[variant - 1] ? asset.variants[variant - 1] : asset.file;
}

/** Next variant index, wrapping back to the base image. */
export function nextVariant(asset: Pick<AssetEntry, 'variants'>, variant = 0): number {
  return (variant + 1) % (asset.variants.length + 1);
}

const normDeg = (d: number): number => ((d % 360) + 360) % 360;

/** Size on the map after rotation, for snapping (quarter turns swap width and height). */
function turnedSize(size: Point, rotation: number): Point {
  const r = normDeg(rotation);
  const quarter = Math.abs(r - 90) < 1e-6 || Math.abs(r - 270) < 1e-6;
  return quarter ? [size[1], size[0]] : size;
}

/**
 * Where an object's centre goes for a cursor point. Free placement keeps the point. With snap
 * on: square grids snap the footprint's top-left corner to a grid vertex, hex grids snap the
 * centre to a cell centre, gridless maps do not snap.
 */
export function snapObjectPos(
  point: Point,
  size: Point,
  rotation: number,
  grid: Grid,
  snap: boolean,
): Point {
  if (!snap || grid.type === 'none') return point;
  if (isHex(grid)) return cellCenter(pointToCell(point, grid), grid);
  const [w, h] = turnedSize(size, rotation);
  return [Math.round(point[0] - w / 2) + w / 2, Math.round(point[1] - h / 2) + h / 2];
}

function newId(taken: Set<string>): string {
  let id: string;
  do id = `obj-${Math.random().toString(36).slice(2, 9)}`;
  while (taken.has(id));
  return id;
}

function allObjectIds(doc: MapDoc): Set<string> {
  return new Set(
    doc.levels.flatMap((lv) => lv.layers.flatMap((l) => (l.objects ?? []).map((o) => o.id))),
  );
}

function levelOf(doc: MapDoc, levelId?: string) {
  const level = levelId ? doc.levels.find((l) => l.id === levelId) : doc.levels[0];
  if (!level) throw new ProjectError(t('levels.error.missing'));
  return level;
}

/** Replace the objects of the given layers (layer commands replace layer objects: look up afresh). */
function setLayerObjects(
  session: ProjectSession,
  doc: MapDoc,
  levelId: string,
  data: Map<string, MapObject[]>,
) {
  const level = doc.levels.find((l) => l.id === levelId);
  if (!level) return;
  level.layers = level.layers.map((l) => {
    const objs = data.get(l.id);
    if (!objs) return l;
    return { ...l, objects: objs.length ? objs : undefined };
  });
  session.markDirty(doc.id);
}

/**
 * Build a command that rewrites the objects of every layer on the level that holds one of `ids`
 * (plus `extraLayerId`). Throws when an id is not found on the level, so a command never
 * records an empty change.
 */
function objectsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; extraLayerId?: string },
  label: string,
  change: (layer: Layer, objects: MapObject[]) => MapObject[],
): Command {
  const level = levelOf(doc, opts.levelId);
  const wanted = new Set(opts.ids);
  const found = new Set<string>();
  const before = new Map<string, MapObject[]>();
  const after = new Map<string, MapObject[]>();
  for (const layer of level.layers) {
    const objs = layer.objects ?? [];
    for (const o of objs) if (wanted.has(o.id)) found.add(o.id);
    if (!objs.some((o) => wanted.has(o.id)) && layer.id !== opts.extraLayerId) continue;
    before.set(layer.id, objs);
    after.set(layer.id, change(layer, objs));
  }
  if (found.size !== wanted.size || (!opts.extraLayerId && wanted.size === 0))
    throw new ProjectError(t('objects.error.missing'));
  return {
    label,
    do: () => setLayerObjects(session, doc, level.id, after),
    undo: () => setLayerObjects(session, doc, level.id, before),
  };
}

export interface PlaceOptions {
  levelId?: string;
  layerId: string;
  assetId: string;
  pos: Point;
  rotation?: number;
  scale?: number;
  flip?: { x: boolean; y: boolean };
  visibility?: Visibility;
}

/** Add one object to a layer. The layer must be an objects, symbols or custom layer. */
export function addObjectCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: PlaceOptions,
): Command & { objectId: string } {
  const level = levelOf(doc, opts.levelId);
  const layer = level.layers.find((l) => l.id === opts.layerId);
  if (!layer) throw new ProjectError(t('layers.error.missing'));
  if (layer.type !== 'objects' && layer.type !== 'symbols' && layer.type !== 'custom')
    throw new ProjectError(t('objects.error.layer'));
  const obj: MapObject = {
    id: newId(allObjectIds(doc)),
    assetId: opts.assetId,
    pos: [opts.pos[0], opts.pos[1]],
    rotation: opts.rotation ?? 0,
    scale: opts.scale ?? 1,
    flip: opts.flip ?? { x: false, y: false },
    visibility: opts.visibility ?? 'player',
    layerId: layer.id,
  };
  const cmd = objectsCommand(
    session,
    doc,
    { levelId: level.id, ids: [], extraLayerId: layer.id },
    t('history.addObject'),
    (_l, objs) => [...objs, obj],
  );
  return Object.assign(cmd, { objectId: obj.id });
}

/** Place an asset in the compatible layer of the active level, snapping if asked, and save. */
export async function placeObjectInSession(
  session: ProjectSession,
  mapId: string,
  opts: Omit<PlaceOptions, 'layerId'> & {
    category: AssetCategory;
    activeLayerId?: string;
    /** Footprint of the asset, for sizing and snapping. */
    asset?: ObjectAsset;
    snap?: boolean;
  },
): Promise<string> {
  const doc = await loadMap(session, mapId);
  const level = levelOf(doc, opts.levelId);
  const layer = targetLayer(level, opts.activeLayerId, placementLayerType(opts.category, doc.kind));
  const rotation = opts.rotation ?? 0;
  const scale = opts.scale ?? 1;
  const pos = snapObjectPos(
    opts.pos,
    objectSize(opts.asset, scale),
    rotation,
    doc.grid,
    opts.snap ?? false,
  );
  const cmd = addObjectCommand(session, doc, {
    levelId: level.id,
    layerId: layer.id,
    assetId: opts.assetId,
    pos,
    rotation,
    scale,
    flip: opts.flip,
    visibility: opts.visibility,
  });
  session.historyFor(mapId).execute(cmd);
  await session.save();
  return cmd.objectId;
}

/** Move objects by a delta in cells. One undoable command, whatever layers they sit in. */
export function moveObjectsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; delta: Point },
): Command {
  const ids = new Set(opts.ids);
  return objectsCommand(session, doc, opts, t('history.moveObjects'), (_l, objs) =>
    objs.map((o) =>
      ids.has(o.id) ? { ...o, pos: [o.pos[0] + opts.delta[0], o.pos[1] + opts.delta[1]] } : o,
    ),
  );
}

/** Rotate objects by `degrees` (clockwise) about their own centres. */
export function rotateObjectsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; degrees: number },
): Command {
  const ids = new Set(opts.ids);
  return objectsCommand(session, doc, opts, t('history.rotateObjects'), (_l, objs) =>
    objs.map((o) => (ids.has(o.id) ? { ...o, rotation: normDeg(o.rotation + opts.degrees) } : o)),
  );
}

export type ObjectPatch = Partial<
  Pick<MapObject, 'visibility' | 'rotation' | 'scale' | 'flip' | 'variant'>
>;

/** Set properties (visibility, rotation, scale, flip, variant) on objects. */
export function setObjectPropsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; patch: ObjectPatch },
): Command {
  const ids = new Set(opts.ids);
  const patch: ObjectPatch = { ...opts.patch };
  if (patch.rotation !== undefined) patch.rotation = normDeg(patch.rotation);
  if (patch.scale !== undefined)
    patch.scale = Math.min(MAX_OBJECT_SCALE, Math.max(MIN_OBJECT_SCALE, patch.scale));
  return objectsCommand(session, doc, opts, t('history.setObjectProps'), (_l, objs) =>
    objs.map((o) => (ids.has(o.id) ? { ...o, ...patch } : o)),
  );
}

export function deleteObjectsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[] },
): Command {
  const ids = new Set(opts.ids);
  return objectsCommand(session, doc, opts, t('history.deleteObjects'), (_l, objs) =>
    objs.filter((o) => !ids.has(o.id)),
  );
}

/** Copy objects (same layer, offset by `offset` cells). `newIds` lists the copies in order. */
export function duplicateObjectsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; offset?: Point },
): Command & { newIds: string[] } {
  const ids = new Set(opts.ids);
  const offset = opts.offset ?? [1, 1];
  const taken = allObjectIds(doc);
  const newIds: string[] = [];
  const cmd = objectsCommand(session, doc, opts, t('history.duplicateObjects'), (_l, objs) => [
    ...objs,
    ...objs
      .filter((o) => ids.has(o.id))
      .map((o) => {
        const id = newId(taken);
        taken.add(id);
        newIds.push(id);
        return {
          ...o,
          id,
          pos: [o.pos[0] + offset[0], o.pos[1] + offset[1]] as Point,
          flip: { ...o.flip },
        };
      }),
  ]);
  return Object.assign(cmd, { newIds });
}

/** All objects of the visible layers of a level, bottom to top. */
export function collectObjects(layers: Layer[] | undefined): MapObject[] {
  const out: MapObject[] = [];
  for (const l of layers ?? []) if (l.visible !== false) out.push(...(l.objects ?? []));
  return out;
}
