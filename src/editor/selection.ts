import type { GmNote, Light, MapObject, Marker, Opening, Wall } from '../model/types';
import { nearestOnWall, openingGeometry } from '../model/walls';
import { objectSize, type ObjectAsset } from '../model/objects';
import type { Point } from './grid';
import { settlementBoxHits, settlementHit, type SettlementSet } from './settlementHit';

/**
 * The single selection model: objects, walls, openings, lights, markers, GM notes and settlement
 * items (street, lot, settlement wall, ... one kind: the id says which).
 */
export type SelectionKind =
  'object' | 'wall' | 'opening' | 'marker' | 'light' | 'note' | 'settlement';
export interface SelectionItem {
  kind: SelectionKind;
  id: string;
}
export type Selection = SelectionItem[];

export const hasItem = (sel: Selection, item: SelectionItem): boolean =>
  sel.some((s) => s.kind === item.kind && s.id === item.id);

export const idsOfKind = (sel: Selection, kind: SelectionKind): string[] =>
  sel.filter((s) => s.kind === kind).map((s) => s.id);

/** Click: replace the selection with the hit (or clear it); shift-click toggles the hit. */
export function applyClick(
  sel: Selection,
  hit: SelectionItem | null,
  additive: boolean,
): Selection {
  if (!hit) return additive ? sel : [];
  if (!additive) return [hit];
  return hasItem(sel, hit)
    ? sel.filter((s) => s.kind !== hit.kind || s.id !== hit.id)
    : [...sel, hit];
}

/** Box select: replace the selection with the hits, or add them when shift is held. */
export function applyBox(sel: Selection, hits: Selection, additive: boolean): Selection {
  if (!additive) return hits;
  return [...sel, ...hits.filter((h) => !hasItem(sel, h))];
}

/** Corners of an object's rotated rectangle (flip does not change the outline). */
export function objectCorners(obj: MapObject, asset: ObjectAsset | undefined): Point[] {
  const [w, h] = objectSize(asset, obj.scale);
  const rad = (obj.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return (
    [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ] as Point[]
  ).map(([x, y]): Point => [obj.pos[0] + x * cos - y * sin, obj.pos[1] + x * sin + y * cos]);
}

export function pointInObject(p: Point, obj: MapObject, asset: ObjectAsset | undefined): boolean {
  const [w, h] = objectSize(asset, obj.scale);
  const rad = (-obj.rotation * Math.PI) / 180;
  const dx = p[0] - obj.pos[0];
  const dy = p[1] - obj.pos[1];
  const x = dx * Math.cos(rad) - dy * Math.sin(rad);
  const y = dx * Math.sin(rad) + dy * Math.cos(rad);
  return Math.abs(x) <= w / 2 && Math.abs(y) <= h / 2;
}

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const boxOf = (a: Point, b: Point): Box => ({
  minX: Math.min(a[0], b[0]),
  minY: Math.min(a[1], b[1]),
  maxX: Math.max(a[0], b[0]),
  maxY: Math.max(a[1], b[1]),
});

/** Objects whose bounding box touches the box. */
export function objectsInBox(
  box: Box,
  objects: MapObject[],
  assets: (id: string) => ObjectAsset | undefined,
): MapObject[] {
  return objects.filter((o) => {
    const c = objectCorners(o, assets(o.assetId));
    const xs = c.map((p) => p[0]);
    const ys = c.map((p) => p[1]);
    return (
      Math.max(...xs) >= box.minX &&
      Math.min(...xs) <= box.maxX &&
      Math.max(...ys) >= box.minY &&
      Math.min(...ys) <= box.maxY
    );
  });
}

export interface HitData {
  objects: MapObject[];
  walls: Wall[];
  openings: Opening[];
  /** Lights, bottom to top (optional: omitted on callers that predate lights). */
  lights?: Light[];
  /** Map markers and GM notes (optional: omitted on callers that predate ticket 15). */
  markers?: Marker[];
  notes?: GmNote[];
  /** Settlement items of the visible layers (settlement maps). */
  settlement?: SettlementSet;
  assets: (id: string) => ObjectAsset | undefined;
  /** One screen pixel in cells, for tolerances. */
  px: number;
}

/** Lights are picked by their centre handle, a few screen pixels wide (at least 0.25 cells). */
export const lightHitRadius = (px: number): number => Math.max(0.25, 8 * px);

/** Markers and GM notes are picked by their anchor icon. */
export const markerHitRadius = (px: number): number => Math.max(0.3, 10 * px);

/** What a click at `p` hits: lights first (small handles), then topmost object, then openings, then walls. */
export function hitTest(p: Point, d: HitData): SelectionItem | null {
  const markers = d.markers ?? [];
  for (let i = markers.length - 1; i >= 0; i--) {
    if (Math.hypot(p[0] - markers[i].pos[0], p[1] - markers[i].pos[1]) <= markerHitRadius(d.px))
      return { kind: 'marker', id: markers[i].id };
  }
  const notes = d.notes ?? [];
  for (let i = notes.length - 1; i >= 0; i--) {
    if (Math.hypot(p[0] - notes[i].pos[0], p[1] - notes[i].pos[1]) <= markerHitRadius(d.px))
      return { kind: 'note', id: notes[i].id };
  }
  const lights = d.lights ?? [];
  for (let i = lights.length - 1; i >= 0; i--) {
    if (Math.hypot(p[0] - lights[i].pos[0], p[1] - lights[i].pos[1]) <= lightHitRadius(d.px))
      return { kind: 'light', id: lights[i].id };
  }
  for (let i = d.objects.length - 1; i >= 0; i--) {
    const o = d.objects[i];
    if (pointInObject(p, o, d.assets(o.assetId))) return { kind: 'object', id: o.id };
  }
  const wallsById = new Map(d.walls.map((w) => [w.id, w]));
  for (const o of d.openings) {
    const w = wallsById.get(o.wallId);
    if (!w) continue;
    const { from, to } = openingGeometry(w, o);
    const cx = (from[0] + to[0]) / 2;
    const cy = (from[1] + to[1]) / 2;
    if (Math.hypot(p[0] - cx, p[1] - cy) <= Math.max(o.width / 2, 8 * d.px))
      return { kind: 'opening', id: o.id };
  }
  const hit = nearestOnWall(d.walls, p, 8 * d.px);
  if (hit) return { kind: 'wall', id: hit.wallId };
  const sid = d.settlement && settlementHit(p, d.settlement, d.px);
  return sid ? { kind: 'settlement', id: sid } : null;
}

/** Everything inside a box: objects by bounding box, walls with a vertex inside. */
export function boxHits(box: Box, d: Omit<HitData, 'px'>): Selection {
  const inside = (q: Point) =>
    q[0] >= box.minX && q[0] <= box.maxX && q[1] >= box.minY && q[1] <= box.maxY;
  return [
    ...(d.markers ?? [])
      .filter((m) => inside(m.pos))
      .map((m): SelectionItem => ({ kind: 'marker', id: m.id })),
    ...(d.notes ?? [])
      .filter((n) => inside(n.pos))
      .map((n): SelectionItem => ({ kind: 'note', id: n.id })),
    ...(d.lights ?? [])
      .filter((l) => inside(l.pos))
      .map((l): SelectionItem => ({ kind: 'light', id: l.id })),
    ...objectsInBox(box, d.objects, d.assets).map((o): SelectionItem => ({
      kind: 'object',
      id: o.id,
    })),
    ...d.walls
      .filter((w) => w.points.some(inside))
      .map((w): SelectionItem => ({ kind: 'wall', id: w.id })),
    ...(d.settlement ? settlementBoxHits(box, d.settlement) : []).map((id): SelectionItem => ({
      kind: 'settlement',
      id,
    })),
  ];
}
