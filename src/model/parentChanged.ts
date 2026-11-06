import { cellCorners, type Bounds } from '../editor/grid';
import { itemPoints, SETTLEMENT_KEYS, type SettlementItem } from './settlement';
import type { ProjectSession } from './projectIO';
import { decodeTerrain, terrainSignature, type TerrainData } from './world';
import type { MapDoc, Marker } from './types';

/**
 * Parent-changed badge (spec 2.3 `parentChangedAt`). Instead of every command reporting its
 * bounds by hand, a map's History wraps each do / undo / redo and diffs the parent doc before
 * and after: the bounds of every item that was added, removed or changed are the command's
 * affected bounds. So no command can forget to report them, and new commands are covered.
 * Anything that is not a spatial item (grid, background) counts as "affects everything": a
 * missed edit is worse than an extra badge. Undo and redo count as edits too (they change the
 * parent); nothing here ever clears the flag, only Dismiss does. Setting the flag is not an
 * undoable step and never touches the child's content.
 */

/** Cells around a linking marker that count as its linked area when nothing else is known. */
export const DEFAULT_LINK_RADIUS = 2;

type Pt = [number, number];
const EVERYTHING: Bounds = { minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity };

interface Entry {
  sig: string;
  rect: Bounds;
  /** Terrain entries keep the terrain, so the changed rect can be narrowed to the edited cells. */
  terrain?: TerrainData;
  /** Polyline items keep their points and everything else, so a reshaped outline is measured by what moved. */
  line?: { points: Pt[]; rest: string; pad: number };
}
interface Link {
  target: string;
  sig: string;
}
interface Snapshot {
  global: string;
  items: Map<string, Entry>;
  links: Map<string, Link>;
}

function rectOf(points: Pt[], pad: number): Bounds {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return {
    minX: Math.min(...xs) - pad,
    minY: Math.min(...ys) - pad,
    maxX: Math.max(...xs) + pad,
    maxY: Math.max(...ys) + pad,
  };
}

const around = (p: Pt, r: number): Bounds => rectOf([p], r);
const isFinite4 = (r: Bounds) =>
  Number.isFinite(r.minX) &&
  Number.isFinite(r.maxX) &&
  Number.isFinite(r.minY) &&
  Number.isFinite(r.maxY);

const targetOf = (m: Marker): string | null => (m.target ? m.target.split('#')[0] : null);
const linkSig = (m: Marker) => JSON.stringify([m.pos, m.levelId, m.target, m.linkArea]);

/** Streets and rivers draw wider than their centre line: pad by half the width (at least 1). */
function settlementPad(item: SettlementItem): number {
  const w = (item as { width?: number }).width;
  return typeof w === 'number' ? Math.max(1, w / 2) : 1;
}

function snapshot(doc: MapDoc): Snapshot {
  const items = new Map<string, Entry>();
  const links = new Map<string, Link>();
  for (const lv of doc.levels) {
    for (const ly of lv.layers) {
      const base = `${lv.id}/${ly.id}`;
      const vis = ly.visibility;
      for (const [k, c] of Object.entries(ly.cells ?? {})) {
        const [a, b] = k.split(',').map(Number);
        items.set(`${base}/cell/${k}`, {
          sig: JSON.stringify([c, vis]),
          rect: rectOf(cellCorners({ a, b }, doc.grid) as Pt[], 0),
        });
      }
      // Terrain is one entry with a short hash of its editable arrays: stringifying a 10k-cell
      // terrain per edit would make every edit cost as much as the world is big.
      if (ly.terrain)
        items.set(`${base}/terrain`, {
          sig: `${terrainSignature(ly.terrain)}|${vis}`,
          rect: EVERYTHING,
          terrain: ly.terrain,
        });
      const wallRect = new Map<string, Bounds>();
      for (const w of ly.walls ?? []) {
        const rect = rectOf(w.points as Pt[], w.thickness || 1);
        wallRect.set(w.id, rect);
        items.set(`${base}/wall/${w.id}`, { sig: JSON.stringify([w, vis]), rect });
      }
      for (const o of ly.openings ?? [])
        items.set(`${base}/opening/${o.id}`, {
          sig: JSON.stringify([o, vis]),
          rect: wallRect.get(o.wallId) ?? EVERYTHING,
        });
      for (const o of ly.objects ?? []) {
        const rect = o.building?.footprint?.length
          ? rectOf(o.building.footprint as Pt[], 1)
          : around(o.pos, Math.max(1, o.scale) * 2);
        items.set(`${base}/object/${o.id}`, { sig: JSON.stringify([o, vis]), rect });
      }
      for (const l of ly.lights ?? [])
        items.set(`${base}/light/${l.id}`, {
          sig: JSON.stringify([l, vis]),
          rect: around(l.pos, l.radius),
        });
      for (const k of SETTLEMENT_KEYS)
        for (const item of (ly.settlement?.[k] ?? []) as (SettlementItem & { id: string })[]) {
          const pts = itemPoints(item);
          const pad = settlementPad(item);
          const points = (item as { points?: Pt[] }).points;
          items.set(`${base}/settlement/${k}/${item.id}`, {
            sig: JSON.stringify([item, vis]),
            rect: pts.length ? rectOf(pts, pad) : EVERYTHING,
            line:
              Array.isArray(points) && points.length
                ? { points, rest: JSON.stringify([{ ...item, points: null }, vis]), pad }
                : undefined,
          });
        }
      for (const n of ly.notes ?? [])
        items.set(`${base}/note/${n.id}`, {
          sig: JSON.stringify([n, vis]),
          rect: around(n.pos, 1),
        });
    }
  }
  for (const m of doc.markers) {
    const target = targetOf(m);
    // A linking marker only counts when it moves or is relinked, not when its label changes.
    items.set(`marker/${m.id}`, {
      sig: target ? linkSig(m) : JSON.stringify(m),
      rect: around(m.pos, 1),
    });
    if (target) links.set(m.id, { target, sig: linkSig(m) });
  }
  return { global: JSON.stringify([doc.grid, doc.background]), items, links };
}

/**
 * Bounds of the cells that differ between two terrains of the same grid (heights, biomes,
 * states, provinces, cultures). EVERYTHING when the grids differ or nothing can be told apart.
 */
export function terrainChangeRect(a: TerrainData, b: TerrainData): Bounds {
  if (a.count !== b.count || a.ring !== b.ring || a.vertices !== b.vertices) return EVERYTHING;
  const da = decodeTerrain(a);
  const db = decodeTerrain(b);
  const rect: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (let c = 0; c < da.count; c++) {
    if (
      da.heights[c] === db.heights[c] &&
      da.biomes[c] === db.biomes[c] &&
      da.states[c] === db.states[c] &&
      da.provinces[c] === db.provinces[c] &&
      da.cultures[c] === db.cultures[c]
    )
      continue;
    for (let k = da.starts[c]; k < da.starts[c + 1]; k++) {
      const x = da.vertices[2 * da.ring[k]];
      const y = da.vertices[2 * da.ring[k] + 1];
      rect.minX = Math.min(rect.minX, x);
      rect.maxX = Math.max(rect.maxX, x);
      rect.minY = Math.min(rect.minY, y);
      rect.maxY = Math.max(rect.maxY, y);
    }
  }
  return isFinite4(rect) ? rect : EVERYTHING;
}

const ptKey = (p: Pt) => `${p[0]},${p[1]}`;

/**
 * Bounds of a polyline item that was reshaped: the points that moved, old and new, plus their
 * neighbours (the segments joining a moved point to its neighbours changed too). Anything else
 * that differs (width, kind, visibility, nothing moved) falls back to both whole rects.
 */
function lineChangeRects(e: Entry, n: Entry): Bounds[] {
  if (!e.line || !n.line || e.line.rest !== n.line.rest) return [e.rect, n.rect];
  const keep = new Set(e.line.points.map(ptKey));
  const now = new Set(n.line.points.map(ptKey));
  const moved: Pt[] = [];
  const collect = (pts: Pt[], other: Set<string>) => {
    pts.forEach((p, i) => {
      if (other.has(ptKey(p))) return;
      moved.push(p, pts[(i + pts.length - 1) % pts.length], pts[(i + 1) % pts.length]);
    });
  };
  collect(e.line.points, now);
  collect(n.line.points, keep);
  return moved.length ? [rectOf(moved, Math.max(e.line.pad, n.line.pad))] : [e.rect, n.rect];
}

/** Bounds of every item that differs between two snapshots. */
function changedBounds(before: Snapshot, after: Snapshot): Bounds[] {
  if (before.global !== after.global) return [EVERYTHING];
  const out: Bounds[] = [];
  for (const [k, e] of before.items) {
    const n = after.items.get(k);
    if (!n) out.push(e.rect);
    else if (n.sig === e.sig) continue;
    else if (e.terrain && n.terrain) out.push(terrainChangeRect(e.terrain, n.terrain));
    else if (e.line && n.line) out.push(...lineChangeRects(e, n));
    else out.push(e.rect, n.rect);
  }
  // Items that are new; those on both sides were measured above.
  for (const [k, n] of after.items) if (!before.items.has(k)) out.push(n.rect);
  return out;
}

const rectsOverlap = (a: Bounds, b: Bounds) =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

function side(a: Pt, b: Pt, c: Pt): number {
  return Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
}
const segsCross = (p: Pt, q: Pt, r: Pt, s: Pt) =>
  side(p, q, r) !== side(p, q, s) && side(r, s, p) !== side(r, s, q);

function pointInPoly(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

/** Does the rectangle touch the polygon (overlap, containment either way, or an edge crossing)? */
export function rectIntersectsPolygon(r: Bounds, poly: Pt[]): boolean {
  if (poly.length < 3) return false;
  if (!isFinite4(r)) return true;
  if (!rectsOverlap(r, rectOf(poly, 0))) return false;
  if (poly.some((p) => p[0] >= r.minX && p[0] <= r.maxX && p[1] >= r.minY && p[1] <= r.maxY))
    return true;
  const corners: Pt[] = [
    [r.minX, r.minY],
    [r.maxX, r.minY],
    [r.maxX, r.maxY],
    [r.minX, r.maxY],
  ];
  if (corners.some((c) => pointInPoly(c, poly))) return true;
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < poly.length; j++)
      if (segsCross(corners[i], corners[(i + 1) % 4], poly[j], poly[(j + 1) % poly.length]))
        return true;
  return false;
}

function rectIntersectsCircle(r: Bounds, c: Pt, radius: number): boolean {
  if (!isFinite4(r)) return true;
  const dx = Math.max(r.minX - c[0], 0, c[0] - r.maxX);
  const dy = Math.max(r.minY - c[1], 0, c[1] - r.maxY);
  return dx * dx + dy * dy <= radius * radius;
}

function lazyFootprint(m: Marker): Pt[] | null {
  const fp = (m.lazy?.params as { footprint?: unknown } | undefined)?.footprint;
  if (!Array.isArray(fp) || fp.length < 3) return null;
  return fp.map((p): Pt => [Number(p[0]), Number(p[1])]);
}

/** The linked area of a marker: `linkArea`, else the lazy footprint, else a 2-cell circle. */
export function markerHits(m: Marker, rects: Bounds[]): boolean {
  const poly = m.linkArea && m.linkArea.length >= 3 ? (m.linkArea as Pt[]) : lazyFootprint(m);
  return rects.some((r) =>
    poly ? rectIntersectsPolygon(r, poly) : rectIntersectsCircle(r, m.pos, DEFAULT_LINK_RADIUS),
  );
}

/**
 * Run one command step (`run`) on `doc` and return the ids of the child maps whose linked area it
 * touched, or whose linking marker it moved, relinked or deleted. Only children (maps whose
 * parent is `doc`) reached by a marker link are considered.
 */
export function affectedChildren(session: ProjectSession, doc: MapDoc, run: () => void): string[] {
  const childIds = new Set(
    session.project.maps.filter((m) => m.parent === doc.id).map((m) => m.id),
  );
  if (!childIds.size || !doc.markers.some((m) => m.target)) {
    run();
    return [];
  }
  const before = snapshot(doc);
  const markersBefore = new Map(doc.markers.map((m) => [m.id, m]));
  run();
  const after = snapshot(doc);
  const flagged = new Set<string>();
  for (const [id, link] of before.links) {
    if (after.links.get(id)?.sig !== link.sig && childIds.has(link.target))
      flagged.add(link.target);
  }
  const rects = changedBounds(before, after);
  if (rects.length) {
    const markersAfter = new Map(doc.markers.map((m) => [m.id, m]));
    for (const [id, link] of [...before.links, ...after.links]) {
      if (!childIds.has(link.target) || flagged.has(link.target)) continue;
      const m = markersBefore.get(id) ?? markersAfter.get(id);
      if (m && markerHits(m, rects)) flagged.add(link.target);
    }
  }
  return [...flagged];
}
