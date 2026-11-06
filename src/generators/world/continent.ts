import { Delaunay } from 'd3-delaunay';
import type { Marker } from '../../model/types';
import {
  WORLD_UNITS_PER_CELL,
  decodeTerrain,
  encodeTerrain,
  type PlainWorld,
  type TerrainData,
} from '../../model/world';
import { createRng } from '../rng';
import { placePoints } from './lattice';
import type { Point } from './types';
import { calculateVoronoi } from './voronoi';

/**
 * Continent crop (ticket 51): a region of a world map becomes a continent map whose cells are a
 * finer Voronoi mesh over the same ground. World facts stay where they are: heights are
 * interpolated, biome / state / province / culture come from the world cell a continent cell lies
 * in, and rivers, coasts, borders, roads, labels, burgs and points of interest are copied (clipped
 * to the region). Pure and seeded. Continent coordinates: the centre of the region's bounding box
 * is the origin and one world cell is `scale` continent cells wide, with scale = sqrt(density).
 */

type Pt = [number, number];

/** Default number of continent cells per world cell. */
export const DEFAULT_CONTINENT_DENSITY = 16;
export const CONTINENT_DENSITY_RANGE = { min: 4, max: 36 } as const;
/** Rivers at least this wide (world map width, cells) are major rivers and are copied. */
export const MAJOR_RIVER_WIDTH = 0.08;

/** A burg or point of interest of the world map, as the crop needs it. */
export type CropMarker = Pick<
  Marker,
  | 'burg'
  | 'size'
  | 'poi'
  | 'icon'
  | 'target'
  | 'note'
  | 'visibility'
  | 'linkArea'
  | 'sizeOverride'
  | 'levelId'
> & { pos: Pt; name: string };

export interface CropSource {
  terrain: TerrainData;
  coasts: PlainWorld['coasts'];
  lakes: PlainWorld['lakes'];
  rivers: PlainWorld['rivers'];
  borders: PlainWorld['borders'];
  roads: PlainWorld['roads'];
  labels: PlainWorld['labels'];
  markers: CropMarker[];
}

export interface ContinentOptions {
  region: Pt[];
  /** Continent cells per world cell. */
  density?: number;
  seed: string;
}

export interface ContinentResult {
  world: PlainWorld;
  /** Burg and point of interest markers (no ids yet). */
  markers: Omit<Marker, 'id'>[];
  /** Continent cells per world cell, per axis. */
  scale: number;
  /** Region bounding box centre in world coordinates: the continent origin. */
  origin: Pt;
  /** World cells whose centre lies in the region. */
  worldCells: number;
  /** Size of one continent cell in world-map miles. */
  cellMiles: number;
}

// ---- geometry ----

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

/** Parameters t (0..1) along a->b at which it crosses an edge of the polygon. */
function crossings(a: Pt, b: Pt, poly: Pt[]): number[] {
  const out: number[] = [];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  for (let i = 0; i < poly.length; i++) {
    const c = poly[i];
    const d = poly[(i + 1) % poly.length];
    const ex = d[0] - c[0];
    const ey = d[1] - c[1];
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / den;
    const u = ((c[0] - a[0]) * dy - (c[1] - a[1]) * dx) / den;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) out.push(t);
  }
  return out.sort((x, y) => x - y);
}

/**
 * The parts of a polyline inside a polygon; cut points lie on the polygon's edge. A closed
 * polyline that lies wholly inside is returned as it is (`closed`); otherwise it is cut open.
 */
export function clipPolyline(
  points: Pt[],
  poly: Pt[],
  closed = false,
): { points: Pt[]; closed: boolean }[] {
  const pts = closed && points.length > 2 ? [...points, points[0]] : points;
  const pieces: Pt[][] = [];
  let cur: Pt[] | null = null;
  let allInside = true;
  const lerp = (a: Pt, b: Pt, t: number): Pt => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
  ];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const ts = [0, ...crossings(a, b, poly), 1];
    for (let k = 0; k + 1 < ts.length; k++) {
      const p = lerp(a, b, ts[k]);
      const q = lerp(a, b, ts[k + 1]);
      const inside = pointInPolygon(lerp(a, b, (ts[k] + ts[k + 1]) / 2), poly);
      if (!inside) {
        allInside = false;
        if (cur && cur.length > 1) pieces.push(cur);
        cur = null;
        continue;
      }
      if (!cur) cur = [p];
      cur.push(q);
    }
  }
  if (cur && cur.length > 1) pieces.push(cur);
  if (closed && allInside && pieces.length === 1)
    return [{ points: pieces[0].slice(0, -1), closed: true }];
  return pieces
    .map((p) => ({ points: dedupe(p), closed: false }))
    .filter((p) => p.points.length >= 2);
}

function dedupe(pts: Pt[]): Pt[] {
  return pts.filter(
    (p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 1e-9,
  );
}

const round = (v: number) => Math.round(v * 100) / 100 + 0;
const polygonArea = (pts: number[]): number => {
  let a = 0;
  for (let i = 0, n = pts.length / 2; i < n; i++) {
    const j = (i + 1) % n;
    a += pts[2 * i] * pts[2 * j + 1] - pts[2 * j] * pts[2 * i + 1];
  }
  return Math.abs(a) / 2;
};

// ---- crop ----

export function cropContinent(src: CropSource, opts: ContinentOptions): ContinentResult {
  const density = Math.max(1, opts.density ?? DEFAULT_CONTINENT_DENSITY);
  const scale = Math.sqrt(density);
  const { region } = opts;
  const t = src.terrain;
  const d = decodeTerrain(t);
  const xs = region.map((p) => p[0]);
  const ys = region.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const origin: Pt = [(minX + maxX) / 2, (minY + maxY) / 2];
  const toCont = (p: Pt | number[]): Pt => [
    round((p[0] - origin[0]) * scale),
    round((p[1] - origin[1]) * scale),
  ];
  const [bx0, by0, bx1, by1] = t.bounds;
  const inWorld = (p: Pt) => p[0] >= bx0 && p[0] <= bx1 && p[1] >= by0 && p[1] <= by1;

  // World cells in the region, and their mean area (the target for the new cell size).
  let worldCells = 0;
  let areaSum = 0;
  for (let c = 0; c < d.count; c++) {
    if (!pointInPolygon([d.centers[2 * c], d.centers[2 * c + 1]], region)) continue;
    worldCells++;
    const pts: number[] = [];
    for (let k = d.starts[c]; k < d.starts[c + 1]; k++)
      pts.push(d.vertices[2 * d.ring[k]], d.vertices[2 * d.ring[k] + 1]);
    areaSum += polygonArea(pts);
  }
  if (worldCells === 0) throw new Error('region contains no world cells');
  const meanArea = areaSum / worldCells;

  // Mesh: a jittered lattice over the bounding box, in world-generator units (24 per world cell
  // times the scale, so the lattice code works at the magnitudes it was written for).
  const unit = WORLD_UNITS_PER_CELL;
  const wCells = (maxX - minX) * scale;
  const hCells = (maxY - minY) * scale;
  const width = Math.max(1, Math.round(wCells * unit));
  const height = Math.max(1, Math.round(hCells * unit));
  const target = density * worldCells;
  const fromUnits = (p: Point): Pt => [p[0] / unit - wCells / 2, p[1] / unit - hCells / 2];
  // Mesh points are already in continent units (centred): they only need rounding.
  const fromMesh = (p: Point): Pt => {
    const c = fromUnits(p);
    return [round(c[0]), round(c[1])];
  };
  const inRegion = (p: Pt): boolean => {
    const w: Pt = [origin[0] + p[0] / scale, origin[1] + p[1] / scale];
    return pointInPolygon(w, region) && inWorld(w);
  };

  // The lattice only roughly follows the density; tighten it until the target count is met.
  let spacing = Math.sqrt(meanArea) * unit * 0.98;
  let mesh!: {
    points: Point[];
    ring: number[][];
    vp: Point[];
    keep: number[];
  };
  for (let attempt = 0; attempt < 40; attempt++) {
    const rng = createRng(`${opts.seed}/continent/${attempt}`);
    const { points, boundary } = placePoints(width, height, spacing, rng.next);
    const keep: number[] = [];
    points.forEach((p, i) => {
      if (inRegion(fromUnits(p))) keep.push(i);
    });
    if (keep.length >= target || attempt === 39) {
      const { cells, vertices } = calculateVoronoi(points, boundary);
      mesh = { points, ring: cells.v, vp: vertices.p, keep };
      break;
    }
    spacing *= 0.97;
  }

  // Terrain: world fields sampled at each continent cell centre.
  const del = new Delaunay(d.centers);
  const n = mesh.keep.length;
  const centers = new Float32Array(n * 2);
  const heights = new Uint8Array(n);
  const biomes = new Uint8Array(n);
  const states = new Uint16Array(n);
  const provinces = new Uint16Array(n);
  const cultures = new Uint16Array(n);
  let near = 0;
  mesh.keep.forEach((src_i, i) => {
    const c = fromMesh(mesh.points[src_i]);
    centers[2 * i] = c[0];
    centers[2 * i + 1] = c[1];
    const wx = origin[0] + c[0] / scale;
    const wy = origin[1] + c[1] / scale;
    near = del.find(wx, wy, near);
    // Inverse-distance blend of the containing world cell and its Delaunay neighbours.
    let sum = 0;
    let weights = 0;
    for (const k of [near, ...del.neighbors(near)]) {
      const dist2 = (d.centers[2 * k] - wx) ** 2 + (d.centers[2 * k + 1] - wy) ** 2;
      const w = 1 / (dist2 + 1e-6);
      sum += w * d.heights[k];
      weights += w;
    }
    let h = Math.round(sum / weights);
    // Land stays land and sea stays sea, as in the world cell it lies in.
    if (d.heights[near] >= t.seaLevel) h = Math.max(h, t.seaLevel);
    else h = Math.min(h, t.seaLevel - 1);
    heights[i] = Math.max(0, Math.min(100, h));
    biomes[i] = d.biomes[near];
    states[i] = d.states[near];
    provinces[i] = d.provinces[near];
    cultures[i] = d.cultures[near];
  });

  // Cell outlines: only the vertices the kept cells use.
  const vertexIndex = new Map<number, number>();
  const verts: number[] = [];
  const starts = new Uint32Array(n + 1);
  const ringList: number[] = [];
  mesh.keep.forEach((src_i, i) => {
    for (const v of mesh.ring[src_i]) {
      let idx = vertexIndex.get(v);
      if (idx === undefined) {
        idx = verts.length / 2;
        vertexIndex.set(v, idx);
        const p = fromMesh(mesh.vp[v]);
        verts.push(p[0], p[1]);
      }
      ringList.push(idx);
    }
    starts[i + 1] = ringList.length;
  });
  const terrain = encodeTerrain({
    centers,
    heights,
    biomes,
    states,
    provinces,
    cultures,
    stateList: t.stateList,
    provinceList: t.provinceList,
    cultureList: t.cultureList,
    seaLevel: t.seaLevel,
    biomeNames: t.biomeNames,
    vertices: Float32Array.from(verts),
    starts,
    ring: Uint32Array.from(ringList),
  });

  // Vectors: clipped to the region, then moved to continent coordinates.
  const cut = (pts: Pt[], closed: boolean) =>
    clipPolyline(pts, region, closed).map((p) => ({
      points: p.points.map(toCont),
      closed: p.closed,
    }));
  const coasts = src.coasts.flatMap((c) => cut(c.points, c.closed));
  // A lake that straddles the region edge is left out (the terrain still shows its water).
  const lakes = src.lakes
    .filter((l) => l.points.every((p) => pointInPolygon(p, region)))
    .map((l) => ({ points: l.points.map(toCont) }));
  const rivers = src.rivers
    .filter((r) => r.width >= MAJOR_RIVER_WIDTH)
    .flatMap((r) =>
      cut(r.points, false).map((p) => ({
        points: p.points,
        // A river keeps its look relative to the bigger cells, not its true width.
        width: round(Math.min(0.5, r.width * scale * 0.4)),
      })),
    );
  const borders = src.borders.flatMap((b) =>
    cut(b.points, b.closed).map((p) => ({ kind: b.kind, points: p.points, closed: p.closed })),
  );
  const roads = src.roads.flatMap((r) =>
    cut(r.points, false).map((p) => ({ group: r.group, points: p.points })),
  );
  const labels = src.labels
    .filter((l) => pointInPolygon(l.pos, region))
    .map((l) => ({ ...l, pos: toCont(l.pos), size: round(l.size * scale) }));

  // Burgs and points of interest inside the region, with their links.
  const markers: Omit<Marker, 'id'>[] = src.markers
    .filter((m) => pointInPolygon(m.pos, region))
    .map((m) => {
      const out: Omit<Marker, 'id'> = {
        pos: toCont(m.pos),
        label: m.name,
        icon: m.icon,
        // A copied link is a plain link to the same child map (the lazy flow does not own it).
        target: m.target ?? null,
        note: m.note ?? null,
        visibility: m.visibility,
      };
      if (m.burg !== undefined) out.burg = m.burg;
      if (m.size) out.size = m.size;
      if (m.poi) out.poi = m.poi;
      if (m.sizeOverride) out.sizeOverride = m.sizeOverride;
      if (m.levelId) out.levelId = m.levelId;
      if (m.linkArea) out.linkArea = m.linkArea.map(toCont);
      return out;
    });

  return {
    world: { terrain, coasts, lakes, rivers, borders, roads, labels, burgs: [] },
    markers,
    scale,
    origin,
    worldCells,
    cellMiles: 24 / scale,
  };
}
