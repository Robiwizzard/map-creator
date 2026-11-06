import { t } from '../i18n';
import { composeCommands, type Command } from './commands';
import { lotMarkersCommand } from './lotMarkers';
import { targetLayer } from './layers';
import { ENTERABLE_LOT_TYPES } from './lotTypes';
import { loadMap } from './mapActions';
import { ProjectError, type ProjectSession } from './projectIO';
import {
  DEFAULT_STREET_WIDTH,
  LAYER_FOR_KEY,
  SETTLEMENT_KEYS,
  findSettlementItem,
  type Gate,
  type LandmarkType,
  type SettlementContent,
  type SettlementItem,
  type SettlementKey,
  type SettlementWall,
  type StreetClass,
  type WardType,
} from './settlement';
import {
  distanceToPolyline,
  pointInPolygon,
  polygonCentroid,
  snapToWalls,
  splitPolygon,
} from './settlementGeometry';
import type { Layer, LayerType, MapDoc, Visibility } from './types';

/**
 * Settlement editing commands (ticket 38). Every command rewrites the settlement content of
 * all layers it touches in one pass and finds each layer at run time, so layer commands that
 * replace layer objects cannot leave it with stale data. Settlement walls are separate from
 * battlemap walls (walls.ts, battlemaps only).
 */

type Pt = [number, number];
type AnyItem = SettlementItem & {
  id: string;
  visibility: Visibility;
  points?: Pt[];
  towers?: Pt[];
  pos?: Pt;
};

export const DEFAULT_RIVER_WIDTH = 1.5;
export const DEFAULT_LABEL_SIZE = 1;
/** How far from a wall a gate click still snaps to it, in cells. */
export const GATE_SNAP_DISTANCE = 3;

const PREFIX: Record<SettlementKey, string> = {
  walls: 'swall',
  gates: 'gate',
  streets: 'street',
  blocks: 'block',
  wards: 'ward',
  lots: 'lot',
  landmarks: 'landmark',
  rivers: 'river',
  waterBodies: 'water',
  labels: 'label',
  coasts: 'coast',
  borders: 'border',
  roads: 'road',
};

function levelOf(doc: MapDoc, levelId?: string) {
  const level = levelId ? doc.levels.find((l) => l.id === levelId) : doc.levels[0];
  if (!level) throw new ProjectError(t('levels.error.missing'));
  return level;
}

const items = (s: SettlementContent | undefined, k: SettlementKey): AnyItem[] =>
  (s?.[k] ?? []) as AnyItem[];

function allIds(doc: MapDoc): Set<string> {
  const ids = new Set<string>();
  for (const lv of doc.levels)
    for (const l of lv.layers)
      for (const k of SETTLEMENT_KEYS) for (const i of items(l.settlement, k)) ids.add(i.id);
  return ids;
}

function newId(prefix: string, taken: Set<string>): string {
  let id: string;
  do id = `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
  while (taken.has(id));
  taken.add(id);
  return id;
}

/** Drop empty arrays; no content at all becomes undefined. */
function normalize(s: SettlementContent): SettlementContent | undefined {
  const out: SettlementContent = {};
  for (const k of SETTLEMENT_KEYS) if (s[k]?.length) (out as Record<string, unknown>)[k] = s[k];
  return Object.keys(out).length ? out : undefined;
}

function setLayerSettlement(
  session: ProjectSession,
  doc: MapDoc,
  levelId: string,
  data: Map<string, SettlementContent | undefined>,
) {
  const level = doc.levels.find((l) => l.id === levelId);
  if (!level) return;
  level.layers = level.layers.map((l) => {
    if (!data.has(l.id)) return l;
    const next = { ...l };
    const s = data.get(l.id);
    if (s) next.settlement = s;
    else delete next.settlement;
    return next;
  });
  session.markDirty(doc.id);
}

interface Scope {
  levelId?: string;
  /** Items that must exist (an id not found throws). */
  ids: string[];
  /** Also rewrite layers holding these ids (dependents), without requiring them. */
  touch?: string[];
  extraLayerId?: string;
}

function settlementCommand(
  session: ProjectSession,
  doc: MapDoc,
  scope: Scope,
  label: string,
  change: (layer: Layer, s: SettlementContent) => SettlementContent,
): Command {
  const level = levelOf(doc, scope.levelId);
  const wanted = new Set([...scope.ids, ...(scope.touch ?? [])]);
  const required = new Set(scope.ids);
  const found = new Set<string>();
  const before = new Map<string, SettlementContent | undefined>();
  const after = new Map<string, SettlementContent | undefined>();
  for (const layer of level.layers) {
    const own = SETTLEMENT_KEYS.flatMap((k) => items(layer.settlement, k));
    for (const i of own) if (required.has(i.id)) found.add(i.id);
    if (!own.some((i) => wanted.has(i.id)) && layer.id !== scope.extraLayerId) continue;
    before.set(layer.id, layer.settlement);
    after.set(layer.id, normalize(change(layer, layer.settlement ?? {})));
  }
  if (found.size !== required.size || (required.size === 0 && !scope.extraLayerId))
    throw new ProjectError(t('settlement.error.missing'));
  return {
    label,
    do: () => setLayerSettlement(session, doc, level.id, after),
    undo: () => setLayerSettlement(session, doc, level.id, before),
  };
}

/** Every item of the level, any layer, merged. */
function levelContent(doc: MapDoc, levelId?: string): Required<SettlementContent> {
  const out = Object.fromEntries(
    SETTLEMENT_KEYS.map((k) => [k, []]),
  ) as unknown as Required<SettlementContent>;
  for (const l of levelOf(doc, levelId).layers)
    for (const k of SETTLEMENT_KEYS) (out[k] as unknown[]).push(...(l.settlement?.[k] ?? []));
  return out;
}

const mapItems = (
  s: SettlementContent,
  fn: (k: SettlementKey, i: AnyItem) => AnyItem | null,
): SettlementContent => {
  const out: SettlementContent = {};
  for (const k of SETTLEMENT_KEYS) {
    if (!s[k]) continue;
    (out as Record<string, unknown>)[k] = items(s, k)
      .map((i) => fn(k, i))
      .filter((i) => i !== null);
  }
  return out;
};

const asGate = (i: AnyItem) => i as unknown as Gate;
const asItem = (g: Gate) => g as unknown as AnyItem;

// ---- add ----

export type NewSettlementItem =
  | { kind: 'wall'; points: Pt[]; closed?: boolean; towers?: boolean; visibility?: Visibility }
  | { kind: 'street'; points: Pt[]; class: StreetClass; width?: number }
  | { kind: 'block'; points: Pt[] }
  | { kind: 'lot'; points: Pt[]; buildingType: string; blockId?: string }
  | { kind: 'landmark'; type: LandmarkType; name?: string; pos?: Pt; points?: Pt[] }
  | { kind: 'river'; points: Pt[]; width?: number }
  | { kind: 'water'; waterKind: 'coast' | 'lake'; points: Pt[] }
  | { kind: 'label'; text: string; pos: Pt; angle?: number; size?: number };

const KEY_OF: Record<NewSettlementItem['kind'], SettlementKey> = {
  wall: 'walls',
  street: 'streets',
  block: 'blocks',
  lot: 'lots',
  landmark: 'landmarks',
  river: 'rivers',
  water: 'waterBodies',
  label: 'labels',
};

/** Base layer type a new item of this kind is drawn on. */
export const layerTypeFor = (kind: NewSettlementItem['kind']): LayerType =>
  LAYER_FOR_KEY[KEY_OF[kind]];

const copy = (pts: Pt[]): Pt[] => pts.map((p): Pt => [p[0], p[1]]);

/** The block that holds a lot outline: the one containing its centre, else any vertex. */
export function blockContaining(blocks: { id: string; points: Pt[] }[], lot: Pt[]): string | null {
  const c = polygonCentroid(lot);
  const hit =
    blocks.find((b) => pointInPolygon(c, b.points)) ??
    blocks.find((b) => lot.some((p) => pointInPolygon(p, b.points)));
  return hit?.id ?? null;
}

function build(
  doc: MapDoc,
  levelId: string | undefined,
  spec: NewSettlementItem,
): { key: SettlementKey; item: AnyItem } {
  const key = KEY_OF[spec.kind];
  const id = newId(PREFIX[key], allIds(doc));
  const vis: { visibility: Visibility } = { visibility: 'player' };
  const need = (pts: Pt[] | undefined, n: number) => {
    if (!pts || pts.length < n) throw new ProjectError(t('settlement.error.points', { count: n }));
  };
  let item: unknown;
  switch (spec.kind) {
    case 'wall': {
      need(spec.points, 2);
      const points = copy(spec.points);
      item = {
        id,
        points,
        closed: !!spec.closed && points.length > 2,
        towers: spec.towers ? copy(points) : [],
        visibility: spec.visibility ?? 'player',
      } satisfies SettlementWall;
      break;
    }
    case 'street':
      need(spec.points, 2);
      item = {
        id,
        points: copy(spec.points),
        width: spec.width ?? DEFAULT_STREET_WIDTH[spec.class],
        class: spec.class,
        ...vis,
      };
      break;
    case 'block':
      need(spec.points, 3);
      item = { id, points: copy(spec.points), ...vis };
      break;
    case 'lot': {
      need(spec.points, 3);
      const blockId =
        spec.blockId ?? blockContaining(levelContent(doc, levelId).blocks, spec.points);
      if (!blockId) throw new ProjectError(t('settlement.error.noBlock'));
      item = { id, points: copy(spec.points), buildingType: spec.buildingType, blockId, ...vis };
      break;
    }
    case 'landmark':
      if (!spec.pos) need(spec.points, 3);
      item = {
        id,
        type: spec.type,
        ...(spec.name ? { name: spec.name } : {}),
        ...(spec.pos ? { pos: [spec.pos[0], spec.pos[1]] as Pt } : {}),
        ...(spec.points ? { points: copy(spec.points) } : {}),
        ...vis,
      };
      break;
    case 'river':
      need(spec.points, 2);
      item = {
        id,
        points: copy(spec.points),
        width: spec.width ?? DEFAULT_RIVER_WIDTH,
        ...vis,
      };
      break;
    case 'water':
      need(spec.points, 3);
      item = { id, kind: spec.waterKind, points: copy(spec.points), ...vis };
      break;
    case 'label':
      if (!spec.text.trim()) throw new ProjectError(t('settlement.error.text'));
      item = {
        id,
        text: spec.text,
        pos: [spec.pos[0], spec.pos[1]] as Pt,
        angle: spec.angle ?? 0,
        size: spec.size ?? DEFAULT_LABEL_SIZE,
        ...vis,
      };
      break;
  }
  return { key, item: item as AnyItem };
}

/** The edit followed by a step that keeps the lazy building markers of the lots in line (ticket 42). */
function lotMarkers(
  session: ProjectSession,
  doc: MapDoc,
  levelId: string,
  edit: Command,
  syncIds: string[],
  removeIds: string[] = [],
): Command {
  if (!syncIds.length && !removeIds.length) return edit;
  return composeCommands(edit.label, [
    edit,
    lotMarkersCommand(session, doc, { levelId, syncIds, removeIds }),
  ]);
}

/** Add one item to the layer its kind belongs on (or the active custom layer). */
export function addSettlementItemCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; activeLayerId?: string; spec: NewSettlementItem },
): Command & { itemId: string } {
  const level = levelOf(doc, opts.levelId);
  const layer = targetLayer(level, opts.activeLayerId, layerTypeFor(opts.spec.kind));
  const { key, item } = build(doc, level.id, opts.spec);
  const cmd = settlementCommand(
    session,
    doc,
    { levelId: level.id, ids: [], extraLayerId: layer.id },
    t('history.addSettlement'),
    (_l, s) => ({ ...s, [key]: [...items(s, key), item] }),
  );
  const withMarker =
    key === 'lots' &&
    ENTERABLE_LOT_TYPES.includes((item as unknown as { buildingType: string }).buildingType)
      ? lotMarkers(session, doc, level.id, cmd, [item.id])
      : cmd;
  return Object.assign(withMarker, { itemId: item.id });
}

/** Nearest street within reach of a point, for linking a gate to its road. */
function roadNear(
  streets: { id: string; points: Pt[]; width: number }[],
  p: Pt,
): string | undefined {
  let best: { id: string; d: number } | undefined;
  for (const st of streets) {
    const d = distanceToPolyline(p, st.points);
    if (d <= Math.max(0.5, st.width) && (!best || d < best.d)) best = { id: st.id, d };
  }
  return best?.id;
}

/**
 * Place a gate on the wall segment nearest `point` (geometric, grid independent). The gate
 * lives on the layer that holds its wall and links to a street that meets it.
 */
export function addGateCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; point: Pt; maxDistance?: number; roadId?: string },
): Command & { gateId: string } {
  const level = levelOf(doc, opts.levelId);
  const all = levelContent(doc, level.id);
  const hit = snapToWalls(all.walls, opts.point, opts.maxDistance ?? GATE_SNAP_DISTANCE);
  if (!hit) throw new ProjectError(t('settlement.error.noWall'));
  const roadId = opts.roadId ?? roadNear(all.streets, hit.at);
  const gate: Gate = {
    id: newId(PREFIX.gates, allIds(doc)),
    wallId: hit.wallId,
    pos: hit.at,
    ...(roadId ? { roadId } : {}),
    visibility: 'player',
  };
  const wallLayer = level.layers.find((l) =>
    l.settlement?.walls?.some((w) => w.id === hit.wallId),
  )!;
  const cmd = settlementCommand(
    session,
    doc,
    { levelId: level.id, ids: [hit.wallId], extraLayerId: wallLayer.id },
    t('history.addGate'),
    (_l, s) => ({ ...s, gates: [...(s.gates ?? []), gate] }),
  );
  return Object.assign(cmd, { gateId: gate.id });
}

/**
 * Split the block (or, when the block already has lots, the lot) under the middle of the
 * drawn line in two with the line. Works for convex and concave outlines. The new lots go on
 * the layer that holds the block.
 */
export function splitBlockCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; line: [Pt, Pt]; buildingType: string; blockId?: string },
): Command & { lotIds: string[] } {
  const level = levelOf(doc, opts.levelId);
  const all = levelContent(doc, level.id);
  const [a, b] = opts.line;
  const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const block = opts.blockId
    ? all.blocks.find((x) => x.id === opts.blockId)
    : (all.blocks.find((x) => pointInPolygon(mid, x.points)) ??
      all.blocks.find((x) => splitPolygon(x.points, a, b)));
  if (!block) throw new ProjectError(t('settlement.error.noBlock'));
  const lots = all.lots.filter((l) => l.blockId === block.id);
  const target = lots.find((l) => pointInPolygon(mid, l.points));
  if (lots.length && !target) throw new ProjectError(t('settlement.error.noLot'));
  const parts = splitPolygon((target ?? block).points, a, b);
  if (!parts) throw new ProjectError(t('settlement.error.split'));
  const taken = allIds(doc);
  const newLots = parts.map((points) => ({
    id: newId(PREFIX.lots, taken),
    points,
    buildingType: target?.buildingType ?? opts.buildingType,
    blockId: block.id,
    visibility: (target?.visibility ?? 'player') as Visibility,
  }));
  const blockLayer = level.layers.find((l) =>
    l.settlement?.blocks?.some((x) => x.id === block.id),
  )!;
  const cmd = settlementCommand(
    session,
    doc,
    {
      levelId: level.id,
      ids: [block.id, ...(target ? [target.id] : [])],
      extraLayerId: blockLayer.id,
    },
    t('history.splitBlock'),
    (layer, s) => ({
      ...s,
      lots: [
        // The split lot is replaced wherever it lives; new lots go on the block's layer.
        ...(s.lots ?? []).filter((l) => l.id !== target?.id),
        ...(layer.id === blockLayer.id ? newLots : []),
      ],
    }),
  );
  const lotIds = newLots.map((l) => l.id);
  return Object.assign(lotMarkers(session, doc, level.id, cmd, lotIds, target ? [target.id] : []), {
    lotIds,
  });
}

// ---- move, vertices ----

const shift = (p: Pt, d: Pt): Pt => [p[0] + d[0], p[1] + d[1]];
const shiftItem = (i: AnyItem, d: Pt): AnyItem => ({
  ...i,
  ...(i.points ? { points: i.points.map((p) => shift(p, d)) } : {}),
  ...(i.towers ? { towers: i.towers.map((p) => shift(p, d)) } : {}),
  ...(i.pos ? { pos: shift(i.pos, d) } : {}),
});

/** Keep a gate on its wall: the nearest point of the wall to the gate's wanted position. */
function reSnap(g: Gate, wall: SettlementWall | undefined, want: Pt): Gate {
  const hit = wall && snapToWalls([wall], want);
  return hit ? { ...g, pos: hit.at } : g;
}

/**
 * Move items by a delta in cells. Gates follow their wall and lots follow their block unless
 * moved themselves; a gate moved alone slides to the nearest point of its wall.
 */
export function moveSettlementItemsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; delta: Pt },
): Command {
  const ids = new Set(opts.ids);
  const all = levelContent(doc, opts.levelId);
  const follow = new Set([
    ...all.gates.filter((g) => ids.has(g.wallId) && !ids.has(g.id)).map((g) => g.id),
    ...all.lots.filter((l) => ids.has(l.blockId) && !ids.has(l.id)).map((l) => l.id),
  ]);
  const walls = new Map(all.walls.map((w) => [w.id, w]));
  const moved = settlementCommand(
    session,
    doc,
    { levelId: opts.levelId, ids: opts.ids, touch: [...follow] },
    t('history.moveSettlement'),
    (_l, s) =>
      mapItems(s, (k, i) => {
        if (!ids.has(i.id) && !follow.has(i.id)) return i;
        if (k === 'gates' && ids.has(i.id) && !ids.has(asGate(i).wallId)) {
          const g = asGate(i);
          return asItem(reSnap(g, walls.get(g.wallId), shift(g.pos, opts.delta)));
        }
        return shiftItem(i, opts.delta);
      }),
  );
  const lotIds = all.lots.filter((l) => ids.has(l.id) || follow.has(l.id)).map((l) => l.id);
  return lotMarkers(session, doc, levelOf(doc, opts.levelId).id, moved, lotIds);
}

/** Move one vertex of a wall, street, block, lot, river, water body or area landmark. */
export function moveSettlementVertexCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; id: string; index: number; to: Pt },
): Command {
  const level = levelOf(doc, opts.levelId);
  const found = findSettlementItem(level.layers, opts.id);
  const pts = (found?.item as AnyItem | undefined)?.points;
  if (!found || !pts || opts.index < 0 || opts.index >= pts.length)
    throw new ProjectError(t('settlement.error.missing'));
  const old = pts[opts.index];
  const to: Pt = [opts.to[0], opts.to[1]];
  const newPoints = pts.map((p, n): Pt => (n === opts.index ? to : p));
  const wall = found.key === 'walls' ? (found.item as SettlementWall) : undefined;
  const gates = wall ? levelContent(doc, level.id).gates.filter((g) => g.wallId === wall.id) : [];
  const gateIds = new Set(gates.map((g) => g.id));
  const edit = settlementCommand(
    session,
    doc,
    { levelId: level.id, ids: [opts.id], touch: [...gateIds] },
    t('history.moveSettlementVertex'),
    (_l, s) =>
      mapItems(s, (k, i) => {
        if (i.id === opts.id) {
          const next: AnyItem = { ...i, points: newPoints };
          if (i.towers)
            next.towers = i.towers.map((p) =>
              Math.hypot(p[0] - old[0], p[1] - old[1]) < 1e-9 ? to : p,
            );
          return next;
        }
        if (k === 'gates' && gateIds.has(i.id) && wall) {
          const g = asGate(i);
          return asItem(reSnap(g, { ...wall, points: newPoints }, g.pos));
        }
        return i;
      }),
  );
  return found.key === 'lots' ? lotMarkers(session, doc, level.id, edit, [opts.id]) : edit;
}

// ---- properties ----

export interface SettlementPatch {
  visibility?: Visibility;
  buildingType?: string;
  class?: StreetClass;
  width?: number;
  text?: string;
  angle?: number;
  size?: number;
  type?: LandmarkType;
  name?: string;
  waterKind?: 'coast' | 'lake';
  wardType?: WardType;
  roadId?: string | null;
  /** Walls: towers at every vertex, or none. */
  towers?: boolean;
}

/** The patched item, or null when none of the patch applies to this kind of item. */
function applyPatch(k: SettlementKey, i: AnyItem, p: SettlementPatch): AnyItem | null {
  const next: Record<string, unknown> = { ...i };
  let changed = false;
  const set = (field: string, value: unknown) => {
    if (value === undefined) delete next[field];
    else next[field] = value;
    changed = true;
  };
  if (p.visibility !== undefined) set('visibility', p.visibility);
  if (k === 'lots' && p.buildingType !== undefined) set('buildingType', p.buildingType);
  if (k === 'streets' && p.class !== undefined) {
    set('class', p.class);
    if (p.width === undefined) set('width', DEFAULT_STREET_WIDTH[p.class]);
  }
  if ((k === 'streets' || k === 'rivers') && p.width !== undefined)
    set('width', Math.max(0.1, p.width));
  if (k === 'labels') {
    if (p.text !== undefined && p.text.trim()) set('text', p.text);
    if (p.angle !== undefined) set('angle', p.angle);
    if (p.size !== undefined) set('size', Math.max(0.1, p.size));
  }
  if (k === 'landmarks') {
    if (p.type !== undefined) set('type', p.type);
    if (p.name !== undefined) set('name', p.name || undefined);
  }
  if (k === 'wards' && p.wardType !== undefined) set('wardType', p.wardType);
  if (k === 'waterBodies' && p.waterKind !== undefined) set('kind', p.waterKind);
  if (k === 'gates' && p.roadId !== undefined) set('roadId', p.roadId || undefined);
  if (k === 'walls' && p.towers !== undefined) set('towers', p.towers ? copy(i.points ?? []) : []);
  return changed ? (next as unknown as AnyItem) : null;
}

/** Edit properties (lot building type, street class, label text, ...) of several items. */
export function setSettlementPropsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; patch: SettlementPatch },
): Command {
  const ids = new Set(opts.ids);
  let any = false;
  for (const l of levelOf(doc, opts.levelId).layers)
    for (const k of SETTLEMENT_KEYS)
      for (const i of items(l.settlement, k))
        if (ids.has(i.id) && applyPatch(k, i, opts.patch)) any = true;
  if (!any) throw new ProjectError(t('settlement.error.nothing'));
  const edit = settlementCommand(session, doc, opts, t('history.setSettlementProps'), (_l, s) =>
    mapItems(s, (k, i) => (ids.has(i.id) ? (applyPatch(k, i, opts.patch) ?? i) : i)),
  );
  // A changed building type adds, retypes or (when not yet generated) drops the lot's marker.
  return opts.patch.buildingType === undefined
    ? edit
    : lotMarkers(session, doc, levelOf(doc, opts.levelId).id, edit, opts.ids);
}

// ---- delete, duplicate ----

/**
 * Delete items. Gates of deleted walls and lots of deleted blocks go with them; a gate whose
 * street is deleted loses its `roadId`. One pass per layer, one undo step.
 */
export function deleteSettlementItemsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[] },
): Command {
  const all = levelContent(doc, opts.levelId);
  const gone = new Set(opts.ids);
  for (const g of all.gates) if (gone.has(g.wallId)) gone.add(g.id);
  for (const l of all.lots) if (gone.has(l.blockId)) gone.add(l.id);
  const unlink = new Set(
    all.gates.filter((g) => !gone.has(g.id) && g.roadId && gone.has(g.roadId)).map((g) => g.id),
  );
  const extra = [...gone].filter((id) => !opts.ids.includes(id));
  const edit = settlementCommand(
    session,
    doc,
    { levelId: opts.levelId, ids: opts.ids, touch: [...extra, ...unlink] },
    t('history.deleteSettlement'),
    (_l, s) =>
      mapItems(s, (k, i) => {
        if (gone.has(i.id)) return null;
        if (k === 'gates' && unlink.has(i.id)) {
          const g = { ...asGate(i) };
          delete g.roadId;
          return asItem(g);
        }
        return i;
      }),
  );
  const lotIds = all.lots.filter((l) => gone.has(l.id)).map((l) => l.id);
  return lotMarkers(session, doc, levelOf(doc, opts.levelId).id, edit, [], lotIds);
}

/** Items that `duplicateSettlementItemsCommand` can copy (a gate needs its own spot on a wall). */
export function isDuplicable(doc: MapDoc, levelId: string | undefined, id: string): boolean {
  const f = findSettlementItem(levelOf(doc, levelId).layers, id);
  return !!f && f.key !== 'gates';
}

/**
 * Copy items on their own layer, offset by `offset` cells. Walls bring their gates and blocks
 * their lots (re-linked to the copy) unless those are selected too. Gates alone are skipped.
 * `newIds` lists the copies of the requested items in order.
 */
export function duplicateSettlementItemsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; offset?: Pt },
): Command & { newIds: string[] } {
  const offset = opts.offset ?? [1, 1];
  const level = levelOf(doc, opts.levelId);
  const all = levelContent(doc, level.id);
  const requested = opts.ids.filter((id) => isDuplicable(doc, level.id, id));
  if (!requested.length) throw new ProjectError(t('settlement.error.nothing'));
  const ids = new Set(requested);
  const taken = allIds(doc);
  const idMap = new Map<string, string>();
  for (const l of level.layers)
    for (const k of SETTLEMENT_KEYS)
      for (const i of items(l.settlement, k))
        if (ids.has(i.id)) idMap.set(i.id, newId(PREFIX[k], taken));
  const brought: string[] = [];
  for (const g of all.gates)
    if (ids.has(g.wallId) && !ids.has(g.id)) {
      idMap.set(g.id, newId(PREFIX.gates, taken));
      brought.push(g.id);
    }
  for (const l of all.lots)
    if (ids.has(l.blockId) && !ids.has(l.id)) {
      idMap.set(l.id, newId(PREFIX.lots, taken));
      brought.push(l.id);
    }
  const cmd = settlementCommand(
    session,
    doc,
    { levelId: level.id, ids: requested, touch: brought },
    t('history.duplicateSettlement'),
    (_l, s) => {
      const out: SettlementContent = { ...s };
      for (const k of SETTLEMENT_KEYS) {
        const copies = items(s, k)
          .filter((i) => idMap.has(i.id))
          .map((i) => {
            const c = shiftItem(i, offset);
            c.id = idMap.get(i.id)!;
            const link = k === 'gates' ? 'wallId' : k === 'lots' ? 'blockId' : null;
            if (link) {
              const rec = c as unknown as Record<string, string>;
              rec[link] = idMap.get(rec[link]) ?? rec[link];
            }
            return c;
          });
        if (copies.length) (out as Record<string, unknown>)[k] = [...items(s, k), ...copies];
      }
      return out;
    },
  );
  return Object.assign(lotMarkers(session, doc, level.id, cmd, [...idMap.values()]), {
    newIds: requested.map((id) => idMap.get(id)!),
  });
}

// ---- session helper ----

/** Build a settlement command for a map, run it on the map's history, and save. */
export async function runSettlementInSession<R extends Command>(
  session: ProjectSession,
  mapId: string,
  build: (doc: MapDoc) => R,
): Promise<R> {
  const doc = await loadMap(session, mapId);
  const cmd = build(doc);
  session.historyFor(mapId).execute(cmd);
  await session.save();
  return cmd;
}
