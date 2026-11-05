import { t } from '../i18n';
import { cellCenter, cellCorners, isHex, pointToCell, HEX_NEIGHBOURS } from '../editor/grid';
import type { Bounds, Cell, Point } from '../editor/grid';
import { cellKey, parseCellKey, strokeCells, type BrushSize } from '../editor/floor';
import { openingGeometry, segmentCount, segmentEnds } from '../model/walls';
import type { Grid, Level, Opening, OpeningKind, Wall } from '../model/types';
import { inRegion, pointInPoly, type Poly } from './occupancy';

/**
 * A selected room or area, described by geometry first (grid independent) so furnishing works
 * the same on square, hex and gridless maps. `cells` is a convenience for grid maps only; it is
 * empty when the grid type is `none`.
 */
export type EdgeKind = 'wall' | 'door' | 'none';

export interface BoundaryEdge {
  from: Point;
  to: Point;
  kind: EdgeKind;
  /** Wall this edge lies on (walls and doors only). */
  wallId?: string;
  /** The opening in this edge (doors and windows). */
  openingId?: string;
}

export interface AreaOpening {
  id: string;
  wallId: string;
  kind: OpeningKind;
  width: number;
  center: Point;
  from: Point;
  to: Point;
  /** Unit vector along the wall. */
  dir: Point;
  /** Unit vector pointing into the area. */
  inward: Point;
}

export type AreaSource = 'room' | 'rect' | 'polygon' | 'wand' | 'stroke';

export interface Area {
  source: AreaSource;
  /** Outer floor outline in grid-cell units. */
  polygon: Poly;
  /** Inner outlines (pillars, islands) that are not part of the area. */
  holes: Poly[];
  /** Cell keys ("a,b") whose centre is in the area. Empty on gridless maps. */
  cells: string[];
  /** Outline pieces (outer first, then holes), split where doors and windows are. */
  boundaryEdges: BoundaryEdge[];
  openings: AreaOpening[];
  bbox: Bounds;
}

export class AreaError extends Error {
  constructor(
    readonly code: 'not-closed' | 'no-floor' | 'degenerate',
    message: string,
  ) {
    super(message);
    this.name = 'AreaError';
  }
}

const EPS = 1e-9;

// ---------- geometry helpers ----------

export function polygonArea(poly: Poly): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

function boundsOf(poly: Poly): Bounds {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
}

/** Drop vertices that lie on the line between their neighbours. */
function simplify(poly: Poly): Poly {
  const out: Poly = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[(i + poly.length - 1) % poly.length];
    const c = poly[i];
    const n = poly[(i + 1) % poly.length];
    const cross = (c[0] - p[0]) * (n[1] - c[1]) - (c[1] - p[1]) * (n[0] - c[0]);
    if (Math.abs(cross) > 1e-9) out.push(c);
  }
  return out.length >= 3 ? out : poly;
}

/** True when `pt` is in the area: inside the outline and outside every hole. */
export function areaContains(area: Pick<Area, 'polygon' | 'holes'>, pt: Point): boolean {
  return inRegion(pt, area);
}

function cellsIn(area: Pick<Area, 'polygon' | 'holes'>, grid: Grid): string[] {
  if (grid.type === 'none') return [];
  const b = boundsOf(area.polygon);
  const corners = [
    pointToCell([b.minX, b.minY], grid),
    pointToCell([b.maxX, b.minY], grid),
    pointToCell([b.minX, b.maxY], grid),
    pointToCell([b.maxX, b.maxY], grid),
  ];
  const pad = isHex(grid) ? 2 : 1;
  const aLo = Math.min(...corners.map((c) => c.a)) - pad;
  const aHi = Math.max(...corners.map((c) => c.a)) + pad;
  const bLo = Math.min(...corners.map((c) => c.b)) - pad;
  const bHi = Math.max(...corners.map((c) => c.b)) + pad;
  const out: string[] = [];
  for (let a = aLo; a <= aHi; a++) {
    for (let r = bLo; r <= bHi; r++) {
      if (areaContains(area, cellCenter({ a, b: r }, grid))) out.push(cellKey({ a, b: r }));
    }
  }
  return out;
}

// ---------- room detection (planar faces of the wall graph) ----------

interface Piece {
  a: Point;
  b: Point;
  wallId: string;
  segment: number;
  /** Position of a and b along the original segment (0..1). */
  t0: number;
  t1: number;
}

const nodeKey = (p: Point): string => `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)}`;

interface Seg {
  a: Point;
  b: Point;
  wallId: string;
  segment: number;
}

/** Parameters (0..1) along `s` where `o` touches or crosses it. */
function splitParams(s: Seg, o: Seg): number[] {
  const dx = s.b[0] - s.a[0];
  const dy = s.b[1] - s.a[1];
  const ex = o.b[0] - o.a[0];
  const ey = o.b[1] - o.a[1];
  const den = dx * ey - dy * ex;
  const len2 = dx * dx + dy * dy;
  const wx = o.a[0] - s.a[0];
  const wy = o.a[1] - s.a[1];
  if (Math.abs(den) < EPS * Math.sqrt(len2 * (ex * ex + ey * ey))) {
    // Parallel: collinear overlap contributes the other segment's end points.
    if (Math.abs(wx * dy - wy * dx) > 1e-7 * Math.sqrt(len2)) return [];
    return [o.a, o.b]
      .map((p) => ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / len2)
      .filter((u) => u > 1e-9 && u < 1 - 1e-9);
  }
  const u = (wx * ey - wy * ex) / den;
  const v = (wx * dy - wy * dx) / den;
  const tol = 1e-9;
  if (u < -tol || u > 1 + tol || v < -tol || v > 1 + tol) return [];
  return u > 1e-9 && u < 1 - 1e-9 ? [u] : [];
}

function wallPieces(walls: Wall[]): Piece[] {
  const segs: Seg[] = [];
  for (const w of walls) {
    for (let i = 0; i < segmentCount(w); i++) {
      const [a, b] = segmentEnds(w, i);
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-9)
        segs.push({ a, b, wallId: w.id, segment: i });
    }
  }
  const pieces: Piece[] = [];
  const seen = new Set<string>();
  for (const s of segs) {
    const params = [0, 1];
    for (const o of segs) if (o !== s) params.push(...splitParams(s, o));
    params.sort((x, y) => x - y);
    const at = (u: number): Point => [
      s.a[0] + (s.b[0] - s.a[0]) * u,
      s.a[1] + (s.b[1] - s.a[1]) * u,
    ];
    for (let i = 0; i + 1 < params.length; i++) {
      if (params[i + 1] - params[i] < 1e-9) continue;
      const a = at(params[i]);
      const b = at(params[i + 1]);
      const ka = nodeKey(a);
      const kb = nodeKey(b);
      if (ka === kb) continue;
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      if (seen.has(key)) continue; // two walls on top of each other: keep one
      seen.add(key);
      pieces.push({ a, b, wallId: s.wallId, segment: s.segment, t0: params[i], t1: params[i + 1] });
    }
  }
  return pieces;
}

interface DirEdge {
  from: string;
  to: string;
  piece: Piece;
  /** True when travelling piece.a -> piece.b. */
  forward: boolean;
  angle: number;
}

interface Cycle {
  edges: DirEdge[];
  points: Poly;
  area: number;
}

/** All face boundaries of the wall graph. Dead-end wall pieces are ignored (they enclose nothing). */
function faces(pieces: Piece[]): Cycle[] {
  const pos = new Map<string, Point>();
  let live = pieces.filter((p) => {
    pos.set(nodeKey(p.a), p.a);
    pos.set(nodeKey(p.b), p.b);
    return true;
  });
  for (;;) {
    const degree = new Map<string, number>();
    for (const p of live)
      for (const k of [nodeKey(p.a), nodeKey(p.b)]) degree.set(k, (degree.get(k) ?? 0) + 1);
    const next = live.filter((p) => degree.get(nodeKey(p.a))! > 1 && degree.get(nodeKey(p.b))! > 1);
    if (next.length === live.length) break;
    live = next;
  }
  const out = new Map<string, DirEdge[]>();
  const all: DirEdge[] = [];
  for (const piece of live) {
    const ka = nodeKey(piece.a);
    const kb = nodeKey(piece.b);
    const f: DirEdge = {
      from: ka,
      to: kb,
      piece,
      forward: true,
      angle: Math.atan2(piece.b[1] - piece.a[1], piece.b[0] - piece.a[0]),
    };
    const r: DirEdge = {
      from: kb,
      to: ka,
      piece,
      forward: false,
      angle: Math.atan2(piece.a[1] - piece.b[1], piece.a[0] - piece.b[0]),
    };
    for (const e of [f, r]) {
      all.push(e);
      const list = out.get(e.from);
      if (list) list.push(e);
      else out.set(e.from, [e]);
    }
  }
  for (const list of out.values()) list.sort((x, y) => x.angle - y.angle);
  const twin = (e: DirEdge): DirEdge =>
    out.get(e.to)!.find((x) => x.to === e.from && x.piece === e.piece)!;
  const used = new Set<DirEdge>();
  const cycles: Cycle[] = [];
  for (const start of all) {
    if (used.has(start)) continue;
    const edges: DirEdge[] = [];
    let e = start;
    while (!used.has(e)) {
      used.add(e);
      edges.push(e);
      // Sharpest left turn: the edge just before the reverse edge in counter-clockwise order.
      const list = out.get(e.to)!;
      const i = list.indexOf(twin(e));
      e = list[(i + list.length - 1) % list.length];
    }
    const points = edges.map((x) => pos.get(x.from)!);
    cycles.push({ edges, points, area: polygonArea(points) });
  }
  return cycles;
}

function openingList(walls: Wall[], openings: Opening[]) {
  const byId = new Map(walls.map((w) => [w.id, w]));
  return openings.flatMap((o) => {
    const wall = byId.get(o.wallId);
    return wall ? [{ o, wall }] : [];
  });
}

const isDoor = (k: OpeningKind) => k !== 'window';

/** Boundary edges and openings along one cycle (region on the left of travel). */
function describeCycle(
  cycle: Cycle,
  walls: Wall[],
  openings: Opening[],
  outEdges: BoundaryEdge[],
  outOpenings: Map<string, AreaOpening>,
) {
  const wallById = new Map(walls.map((w) => [w.id, w]));
  const ops = openingList(walls, openings);
  for (const e of cycle.edges) {
    const { piece } = e;
    const wall = wallById.get(piece.wallId)!;
    const [sa, sb] = segmentEnds(wall, piece.segment);
    const len = Math.hypot(sb[0] - sa[0], sb[1] - sa[1]);
    const at = (u: number): Point => [sa[0] + (sb[0] - sa[0]) * u, sa[1] + (sb[1] - sa[1]) * u];
    const gaps = ops
      .filter((x) => x.o.wallId === piece.wallId && x.o.segment === piece.segment)
      .map(({ o }) => ({
        o,
        g0: Math.max(piece.t0, o.t - o.width / 2 / len),
        g1: Math.min(piece.t1, o.t + o.width / 2 / len),
      }))
      .filter((g) => g.g1 - g.g0 > 1e-9)
      .sort((x, y) => x.g0 - y.g0);
    const parts: { u0: number; u1: number; o?: Opening }[] = [];
    let cur = piece.t0;
    for (const g of gaps) {
      if (g.g0 > cur + 1e-9) parts.push({ u0: cur, u1: g.g0 });
      parts.push({ u0: Math.max(cur, g.g0), u1: g.g1, o: g.o });
      cur = Math.max(cur, g.g1);
    }
    if (cur < piece.t1 - 1e-9) parts.push({ u0: cur, u1: piece.t1 });
    const ordered = e.forward ? parts : [...parts].reverse();
    for (const part of ordered) {
      const p0 = at(e.forward ? part.u0 : part.u1);
      const p1 = at(e.forward ? part.u1 : part.u0);
      outEdges.push({
        from: p0,
        to: p1,
        kind: part.o && isDoor(part.o.kind) ? 'door' : 'wall',
        wallId: wall.id,
        ...(part.o ? { openingId: part.o.id } : {}),
      });
      if (part.o && !outOpenings.has(part.o.id)) {
        const g = openingGeometry(wall, part.o);
        const dx = p1[0] - p0[0];
        const dy = p1[1] - p0[1];
        const l = Math.hypot(dx, dy) || 1;
        outOpenings.set(part.o.id, {
          id: part.o.id,
          wallId: wall.id,
          kind: part.o.kind,
          width: part.o.width,
          center: at(part.o.t),
          from: g.from,
          to: g.to,
          dir: g.dir,
          inward: [-dy / l, dx / l],
        });
      }
    }
  }
}

function smallestFaceAt(pt: Point, cycles: Cycle[]): Cycle | undefined {
  let best: Cycle | undefined;
  for (const c of cycles) {
    if (c.area <= 1e-9 || !pointInPoly(pt, c.points)) continue;
    if (!best || c.area < best.area) best = c;
  }
  return best;
}

/** Walls and openings of a level, for room detection (hidden layers count too). */
function levelWalls(level: Level): { walls: Wall[]; openings: Opening[] } {
  return {
    walls: level.layers.flatMap((l) => l.walls ?? []),
    openings: level.layers.flatMap((l) => l.openings ?? []),
  };
}

/**
 * The room around `point`: the region bounded by wall centre lines. Doors and windows count as
 * walls for enclosure and are reported as openings. Throws a "room not closed" error when the
 * point is not inside any closed loop of walls.
 */
export function selectRoom(level: Level, grid: Grid, point: Point): Area {
  const { walls, openings } = levelWalls(level);
  const cycles = faces(wallPieces(walls));
  const face = smallestFaceAt(point, cycles);
  if (!face) throw new AreaError('not-closed', t('areas.error.notClosed'));
  // Islands (disconnected wall groups inside the room) are holes.
  const holes = cycles.filter((c) => {
    if (c.area >= -1e-9 || c === face) return false;
    const a = c.points[0];
    const b = c.points[1 % c.points.length];
    const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const probe: Point = [mid[0] - ((b[1] - a[1]) / l) * 1e-5, mid[1] + ((b[0] - a[0]) / l) * 1e-5];
    return smallestFaceAt(probe, cycles) === face;
  });
  const boundaryEdges: BoundaryEdge[] = [];
  const found = new Map<string, AreaOpening>();
  for (const c of [face, ...holes]) describeCycle(c, walls, openings, boundaryEdges, found);
  const polygon = simplify(face.points);
  const holePolys = holes.map((h) => simplify(h.points));
  const base = { polygon, holes: holePolys };
  return {
    source: 'room',
    ...base,
    cells: cellsIn(base, grid),
    boundaryEdges,
    openings: [...found.values()],
    bbox: boundsOf(polygon),
  };
}

// ---------- drawn areas ----------

function edgesOf(poly: Poly): BoundaryEdge[] {
  return poly.map((p, i) => ({ from: p, to: poly[(i + 1) % poly.length], kind: 'none' as const }));
}

function drawnArea(source: AreaSource, polygon: Poly, holes: Poly[], grid: Grid): Area {
  const base = { polygon, holes };
  return {
    source,
    ...base,
    cells: cellsIn(base, grid),
    boundaryEdges: [polygon, ...holes].flatMap(edgesOf),
    openings: [],
    bbox: boundsOf(polygon),
  };
}

/** A rectangle drawn between two points. Edges have no wall. */
export function rectArea(from: Point, to: Point, grid: Grid): Area {
  const minX = Math.min(from[0], to[0]);
  const maxX = Math.max(from[0], to[0]);
  const minY = Math.min(from[1], to[1]);
  const maxY = Math.max(from[1], to[1]);
  if (maxX - minX < 1e-6 || maxY - minY < 1e-6)
    throw new AreaError('degenerate', t('areas.error.tooSmall'));
  return drawnArea(
    'rect',
    [
      [minX, minY],
      [maxX, minY],
      [maxX, maxY],
      [minX, maxY],
    ],
    [],
    grid,
  );
}

/** A polygon drawn point by point (needs three points and some area). */
export function polygonAreaFrom(points: Point[], grid: Grid): Area {
  if (points.length < 3 || Math.abs(polygonArea(points)) < 1e-6)
    throw new AreaError('degenerate', t('areas.error.tooSmall'));
  const poly: Poly = points.map((p): Point => [p[0], p[1]]);
  // Keep the outline counter-clockwise like every other area.
  if (polygonArea(poly) < 0) poly.reverse();
  return drawnArea('polygon', poly, [], grid);
}

function neighbours(cell: Cell, grid: Grid): Cell[] {
  if (isHex(grid)) return HEX_NEIGHBOURS.map((d) => ({ a: cell.a + d.a, b: cell.b + d.b }));
  return [
    { a: cell.a + 1, b: cell.b },
    { a: cell.a - 1, b: cell.b },
    { a: cell.a, b: cell.b + 1 },
    { a: cell.a, b: cell.b - 1 },
  ];
}

/** Outlines (outer loops counter-clockwise, holes clockwise) of a set of cells. */
function outlineOf(keys: Set<string>, grid: Grid): { outer: Poly; holes: Poly[] } {
  const edges = new Map<string, { from: Point; to: Point }>();
  for (const k of keys) {
    const c = cellCorners(parseCellKey(k), grid);
    for (let i = 0; i < c.length; i++) {
      const from = c[i];
      const to = c[(i + 1) % c.length];
      const rev = `${nodeKey(to)}|${nodeKey(from)}`;
      if (edges.has(rev))
        edges.delete(rev); // shared by two cells: not on the outline
      else edges.set(`${nodeKey(from)}|${nodeKey(to)}`, { from, to });
    }
  }
  const byStart = new Map<string, { from: Point; to: Point }[]>();
  for (const e of edges.values()) {
    const list = byStart.get(nodeKey(e.from));
    if (list) list.push(e);
    else byStart.set(nodeKey(e.from), [e]);
  }
  const loops: Poly[] = [];
  const taken = new Set<{ from: Point; to: Point }>();
  for (const first of edges.values()) {
    if (taken.has(first)) continue;
    const loop: Poly = [];
    let e: { from: Point; to: Point } | undefined = first;
    while (e && !taken.has(e)) {
      taken.add(e);
      loop.push(e.from);
      e = byStart.get(nodeKey(e.to))?.find((x) => !taken.has(x));
    }
    if (loop.length >= 3) loops.push(simplify(loop));
  }
  const outers = loops
    .filter((l) => polygonArea(l) > 0)
    .sort((a, b) => polygonArea(b) - polygonArea(a));
  return { outer: outers[0], holes: loops.filter((l) => polygonArea(l) < 0) };
}

/** Magic wand: the connected run of painted floor cells around `point`. */
export function wandArea(level: Level, grid: Grid, point: Point): Area {
  if (grid.type === 'none') throw new AreaError('no-floor', t('areas.error.noFloor'));
  const painted = new Set<string>();
  for (const l of level.layers) {
    if (l.type !== 'floor' && l.type !== 'custom') continue;
    for (const k of Object.keys(l.cells ?? {})) painted.add(k);
  }
  const start = cellKey(pointToCell(point, grid));
  if (!painted.has(start)) throw new AreaError('no-floor', t('areas.error.noFloor'));
  const region = new Set<string>([start]);
  const queue = [start];
  while (queue.length) {
    const cur = queue.pop()!;
    for (const n of neighbours(parseCellKey(cur), grid)) {
      const k = cellKey(n);
      if (painted.has(k) && !region.has(k)) {
        region.add(k);
        queue.push(k);
      }
    }
  }
  const { outer, holes } = outlineOf(region, grid);
  const area = drawnArea('wand', outer, holes, grid);
  // The cell set is exactly the painted run, whatever the centre test says at the edges.
  return { ...area, cells: [...region] };
}

/**
 * A freehand brush stroke. On grid maps the brush cells (as in floor painting) are the area; on
 * gridless maps there are no cells to stamp, so the stroke is read as a lasso outline instead.
 */
export function strokeArea(points: Point[], size: BrushSize, grid: Grid): Area {
  if (grid.type === 'none') {
    const a = polygonAreaFrom(points, grid);
    return { ...a, source: 'stroke' };
  }
  const region = strokeCells(points, size, grid);
  if (region.size === 0) throw new AreaError('degenerate', t('areas.error.tooSmall'));
  const { outer, holes } = outlineOf(region, grid);
  const area = drawnArea('stroke', outer, holes, grid);
  return { ...area, cells: [...region] };
}
