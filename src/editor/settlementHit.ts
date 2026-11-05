import {
  type Landmark,
  type SettlementContent,
  type SettlementItem,
  itemPoints,
} from '../model/settlement';
import { distanceToPolyline, pointInPolygon } from '../model/settlementGeometry';
import type { Point } from './grid';

type Pt = [number, number];
export type SettlementSet = Required<SettlementContent>;

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * The settlement item under `p`, topmost first (labels, landmarks, gates, walls, streets,
 * lots, blocks, rivers, water, wards). `px` is one screen pixel in cells.
 */
export function settlementHit(p: Point, s: SettlementSet, px: number): string | null {
  const tol = 8 * px;
  for (let i = s.labels.length - 1; i >= 0; i--) {
    const l = s.labels[i];
    const reach = Math.max(tol, (l.size * Math.max(1, l.text.length)) / 3);
    if (Math.hypot(p[0] - l.pos[0], p[1] - l.pos[1]) <= reach) return l.id;
  }
  for (let i = s.landmarks.length - 1; i >= 0; i--) {
    const l: Landmark = s.landmarks[i];
    if (l.pos && Math.hypot(p[0] - l.pos[0], p[1] - l.pos[1]) <= Math.max(tol, 0.4)) return l.id;
    if (l.points && l.points.length >= 3) {
      // The outline encloses everything: only its edge counts as a hit.
      if (l.type === 'outline') {
        if (distanceToPolyline(p, l.points, true) <= tol) return l.id;
      } else if (pointInPolygon(p, l.points)) return l.id;
    }
  }
  const wallsById = new Map(s.walls.map((w) => [w.id, w]));
  for (const g of s.gates) {
    if (!wallsById.has(g.wallId)) continue;
    if (Math.hypot(p[0] - g.pos[0], p[1] - g.pos[1]) <= Math.max(tol, 0.5)) return g.id;
  }
  for (let i = s.walls.length - 1; i >= 0; i--) {
    const w = s.walls[i];
    if (w.towers.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol)) return w.id;
    if (distanceToPolyline(p, w.points, w.closed) <= tol) return w.id;
  }
  for (let i = s.streets.length - 1; i >= 0; i--) {
    const st = s.streets[i];
    if (distanceToPolyline(p, st.points) <= Math.max(st.width / 2, tol)) return st.id;
  }
  for (let i = s.lots.length - 1; i >= 0; i--)
    if (pointInPolygon(p, s.lots[i].points)) return s.lots[i].id;
  for (let i = s.blocks.length - 1; i >= 0; i--)
    if (pointInPolygon(p, s.blocks[i].points)) return s.blocks[i].id;
  for (let i = s.rivers.length - 1; i >= 0; i--) {
    const r = s.rivers[i];
    if (distanceToPolyline(p, r.points) <= Math.max(r.width / 2, tol)) return r.id;
  }
  for (let i = s.waterBodies.length - 1; i >= 0; i--)
    if (pointInPolygon(p, s.waterBodies[i].points)) return s.waterBodies[i].id;
  for (let i = s.wards.length - 1; i >= 0; i--)
    if (pointInPolygon(p, s.wards[i].points)) return s.wards[i].id;
  return null;
}

/** Ids of the items with a point (vertex, tower, anchor) inside the box. */
export function settlementBoxHits(box: Box, s: SettlementSet): string[] {
  const inside = (q: Pt) =>
    q[0] >= box.minX && q[0] <= box.maxX && q[1] >= box.minY && q[1] <= box.maxY;
  const out: string[] = [];
  const keys = Object.keys(s) as (keyof SettlementSet)[];
  for (const k of keys)
    for (const item of s[k] as SettlementItem[])
      if (itemPoints(item).some(inside)) out.push((item as { id: string }).id);
  return out;
}

/** Vertices of a single selected item that can be dragged. */
export function vertexHandles(item: SettlementItem | undefined): Pt[] {
  return ((item as { points?: Pt[] } | undefined)?.points ?? []) as Pt[];
}

/** The vertex of `points` within `radius` of `p`, if any. */
export function nearestHandle(points: Pt[], p: Point, radius: number): number {
  let best = -1;
  let bestD = radius;
  points.forEach((q, i) => {
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}
