import { decodeTerrain, type DecodedTerrain, type PlainWorld } from '../../model/world';
import type { Rng } from '../rng';
import { pointInPolygon } from './continent';

/**
 * Local features of a continent (ticket 53): villages and hamlets joined by minor roads, ruins,
 * caves, camps, forest clearings and forest tree clusters. Pure and seeded: the placement reads
 * the continent's terrain (heights, biomes) and its copied world roads, rivers and lakes.
 * Continent coordinates; `scale` units per world cell.
 */

type Pt = [number, number];

export type FeatureKind = 'village' | 'ruins' | 'cave' | 'camp' | 'clearing';
export type VillageSize = 'hamlet' | 'village' | 'town';

export interface LocalFeature {
  kind: FeatureKind;
  pos: Pt;
  biome: string;
  /** Villages only. */
  size?: VillageSize;
}

export interface FeatureCounts {
  villages: number;
  ruins: number;
  caves: number;
  camps: number;
  clearings: number;
}

export interface FeatureSource {
  terrain: PlainWorld['terrain'];
  lakes: PlainWorld['lakes'];
  rivers: PlainWorld['rivers'];
  roads: PlainWorld['roads'];
  /** Positions of markers already on the map: features keep clear of them. */
  taken: Pt[];
}

export interface FeaturesResult {
  features: LocalFeature[];
  /** New minor roads (trails); they end on world road vertices or on each other. */
  minorRoads: Pt[][];
  /** Centres of forest cells that get a tree cluster. */
  forestSpots: { pos: Pt; biome: string }[];
}

/** Rivers at least this wide block minor roads (narrower streams are fords). */
export const RIVER_BLOCK_WIDTH = 0.1;
/** Land at this height or above is hills/mountain country: no villages, camps or ruins on peaks. */
const PEAK_HEIGHT = 80;
const FOREST_BIOMES = ['temperate-forest', 'jungle'];

const KIND_BIOMES: Record<FeatureKind, string[]> = {
  village: ['grassland', 'temperate-forest', 'jungle', 'desert', 'tundra-snow'],
  ruins: ['grassland', 'temperate-forest', 'hills-mountains', 'desert', 'swamp', 'jungle'],
  cave: ['hills-mountains', 'volcanic'],
  camp: ['grassland', 'temperate-forest', 'hills-mountains', 'desert', 'tundra-snow', 'jungle'],
  clearing: FOREST_BIOMES,
};
/** Road cost by biome: roads avoid rough ground. */
const ROUGH: Record<string, number> = {
  'hills-mountains': 1.8,
  volcanic: 2.5,
  swamp: 1.7,
  jungle: 1.4,
  desert: 1.2,
  'temperate-forest': 1.15,
  'tundra-snow': 1.3,
};

const cross = (a: Pt, b: Pt, c: Pt) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
export function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Bucket grid over points / segments for local queries. */
class Buckets<T> {
  private map = new Map<number, T[]>();
  constructor(
    private size: number,
    private minX: number,
    private minY: number,
    private cols: number,
  ) {}
  private key(ix: number, iy: number) {
    return iy * this.cols + ix;
  }
  private ix = (x: number) =>
    Math.max(0, Math.min(this.cols - 1, Math.floor((x - this.minX) / this.size)));
  private iy = (y: number) => Math.max(0, Math.floor((y - this.minY) / this.size));
  add(item: T, x0: number, y0: number, x1: number, y1: number): void {
    for (let iy = this.iy(Math.min(y0, y1)); iy <= this.iy(Math.max(y0, y1)); iy++)
      for (let ix = this.ix(Math.min(x0, x1)); ix <= this.ix(Math.max(x0, x1)); ix++) {
        const k = this.key(ix, iy);
        const l = this.map.get(k);
        if (l) l.push(item);
        else this.map.set(k, [item]);
      }
  }
  query(x0: number, y0: number, x1: number, y1: number): Set<T> {
    const out = new Set<T>();
    for (let iy = this.iy(Math.min(y0, y1)); iy <= this.iy(Math.max(y0, y1)); iy++)
      for (let ix = this.ix(Math.min(x0, x1)); ix <= this.ix(Math.max(x0, x1)); ix++)
        for (const v of this.map.get(this.key(ix, iy)) ?? []) out.add(v);
    return out;
  }
}

class Heap {
  private a: [number, number][] = [];
  get size() {
    return this.a.length;
  }
  push(cost: number, node: number) {
    const a = this.a;
    a.push([cost, node]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): [number, number] {
    const a = this.a;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/** Cell graph of a terrain: neighbours by shared Voronoi edge, land flags, nearest-cell lookup. */
export function buildCellGraph(terrain: PlainWorld['terrain'], lakes: PlainWorld['lakes']) {
  const d: DecodedTerrain = decodeTerrain(terrain);
  const n = d.count;
  const edgeOwner = new Map<number, number>();
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (let c = 0; c < n; c++) {
    const s = d.starts[c];
    const e = d.starts[c + 1];
    for (let j = s; j < e; j++) {
      const a = d.ring[j];
      const b = d.ring[j + 1 < e ? j + 1 : s];
      const key = Math.min(a, b) * 1048576 + Math.max(a, b);
      const o = edgeOwner.get(key);
      if (o === undefined) edgeOwner.set(key, c);
      else if (o !== c) {
        adj[c].push(o);
        adj[o].push(c);
      }
    }
  }
  const [bx0, by0, bx1, by1] = terrain.bounds;
  const size = Math.max(1e-6, Math.sqrt(((bx1 - bx0) * (by1 - by0)) / Math.max(1, n)) * 2);
  const cols = Math.max(1, Math.ceil((bx1 - bx0) / size) + 1);
  const buckets = new Buckets<number>(size, bx0, by0, cols);
  for (let c = 0; c < n; c++)
    buckets.add(c, d.centers[2 * c], d.centers[2 * c + 1], d.centers[2 * c], d.centers[2 * c + 1]);
  const centre = (c: number): Pt => [d.centers[2 * c], d.centers[2 * c + 1]];
  const nearest = (p: Pt): number => {
    let best = -1;
    let bd = Infinity;
    for (let r = size; r <= size * 64; r *= 2) {
      for (const c of buckets.query(p[0] - r, p[1] - r, p[0] + r, p[1] + r)) {
        const dd = (d.centers[2 * c] - p[0]) ** 2 + (d.centers[2 * c + 1] - p[1]) ** 2;
        if (dd < bd) [bd, best] = [dd, c];
      }
      if (best >= 0 && Math.sqrt(bd) <= r) break;
    }
    return best;
  };
  const lakeBoxes = lakes.map((l) => ({
    pts: l.points as Pt[],
    minX: Math.min(...l.points.map((p) => p[0])),
    maxX: Math.max(...l.points.map((p) => p[0])),
    minY: Math.min(...l.points.map((p) => p[1])),
    maxY: Math.max(...l.points.map((p) => p[1])),
  }));
  const land = new Uint8Array(n);
  for (let c = 0; c < n; c++) {
    if (d.heights[c] < terrain.seaLevel) continue;
    const p = centre(c);
    const inLake = lakeBoxes.some(
      (b) =>
        p[0] >= b.minX &&
        p[0] <= b.maxX &&
        p[1] >= b.minY &&
        p[1] <= b.maxY &&
        pointInPolygon(p, b.pts),
    );
    if (!inLake) land[c] = 1;
  }
  return { d, n, adj, land, centre, nearest, size, bounds: terrain.bounds };
}

export function placeFeatures(
  src: FeatureSource,
  opts: { scale: number; rng: Rng; counts: FeatureCounts; forests: number },
): FeaturesResult {
  const { scale, rng, counts } = opts;
  const g = buildCellGraph(src.terrain, src.lakes);
  const { d, n, adj, land, centre } = g;
  const biomeOf = (c: number) => src.terrain.biomeNames[d.biomes[c]] ?? '';

  // Wide rivers block roads; edges between neighbouring cell centres are tested lazily.
  const [bx0, by0, bx1] = src.terrain.bounds;
  const bsize = Math.max(g.size, 1e-6);
  const cols = Math.max(1, Math.ceil((bx1 - bx0) / bsize) + 1);
  const segs = new Buckets<[Pt, Pt]>(bsize, bx0, by0, cols);
  for (const r of src.rivers) {
    if (r.width < RIVER_BLOCK_WIDTH) continue;
    for (let i = 0; i + 1 < r.points.length; i++) {
      const a = r.points[i] as Pt;
      const b = r.points[i + 1] as Pt;
      segs.add([a, b], a[0], a[1], b[0], b[1]);
    }
  }
  const blocked = (a: Pt, b: Pt): boolean => {
    for (const [c, e] of segs.query(a[0], a[1], b[0], b[1]))
      if (segmentsCross(a, b, c, e)) return true;
    return false;
  };
  const edgeOk = new Map<number, boolean>();
  const passable = (a: number, b: number): boolean => {
    if (!land[a] || !land[b]) return false;
    const key = Math.min(a, b) * 4194304 + Math.max(a, b);
    let v = edgeOk.get(key);
    if (v === undefined) {
      v = !blocked(centre(a), centre(b));
      edgeOk.set(key, v);
    }
    return v;
  };

  // Network: the cells that hold a usable world road vertex (reachable from the cell centre).
  const roadPoints = new Map<number, Pt[]>();
  for (const r of src.roads) {
    if (r.group === 'searoutes') continue;
    for (const p of r.points as Pt[]) {
      const c = g.nearest(p);
      if (c < 0 || !land[c] || blocked(centre(c), p)) continue;
      const l = roadPoints.get(c) ?? [];
      l.push(p);
      roadPoints.set(c, l);
    }
  }
  const worldRoadCells = roadPoints.size;

  // Connected land components (wide rivers and water split them).
  const comp = new Int32Array(n).fill(-1);
  const compSize: number[] = [];
  for (let s = 0; s < n; s++) {
    if (!land[s] || comp[s] >= 0) continue;
    const id = compSize.length;
    let count = 0;
    const stack = [s];
    comp[s] = id;
    while (stack.length) {
      const c = stack.pop()!;
      count++;
      for (const o of adj[c])
        if (comp[o] < 0 && passable(c, o)) {
          comp[o] = id;
          stack.push(o);
        }
    }
    compSize.push(count);
  }
  const reach = new Set<number>();
  if (worldRoadCells > 0) for (const c of roadPoints.keys()) reach.add(comp[c]);
  else if (compSize.length) reach.add(compSize.indexOf(Math.max(...compSize)));

  // Candidates per kind, shuffled; spacing against every placed feature and existing marker.
  const features: LocalFeature[] = [];
  const kept: Pt[] = [...src.taken];
  const clear = (p: Pt, gap: number) =>
    kept.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) >= gap);
  const place = (kind: FeatureKind, want: number, gap: number) => {
    const ok = KIND_BIOMES[kind];
    const cand: number[] = [];
    for (let c = 0; c < n; c++) {
      if (!land[c] || !ok.includes(biomeOf(c))) continue;
      if (kind !== 'cave' && d.heights[c] >= PEAK_HEIGHT) continue;
      if (kind === 'village' && !reach.has(comp[c])) continue;
      cand.push(c);
    }
    let got = 0;
    for (const c of rng.shuffle(cand)) {
      if (got >= want) break;
      const p = centre(c);
      if (!clear(p, gap)) continue;
      kept.push(p);
      const f: LocalFeature = { kind, pos: p, biome: biomeOf(c) };
      if (kind === 'village') {
        const roll = rng.next();
        f.size = roll < 0.45 ? 'hamlet' : roll < 0.9 ? 'village' : 'town';
      }
      features.push(f);
      got++;
    }
  };
  place('village', counts.villages, scale * 1.2);
  place('cave', counts.caves, scale * 0.8);
  place('ruins', counts.ruins, scale * 0.8);
  place('camp', counts.camps, scale * 0.8);
  place('clearing', counts.clearings, scale * 0.8);

  // Minor roads: each village joins the network (world road vertices, earlier minor roads).
  const net = new Map<number, Pt[]>();
  for (const [c, pts] of roadPoints) net.set(c, [...pts]);
  const minorRoads: Pt[][] = [];
  const cellOf = (p: Pt) => g.nearest(p);
  for (const v of features.filter((f) => f.kind === 'village')) {
    const start = cellOf(v.pos);
    if (net.size === 0) {
      net.set(start, [centre(start)]);
      continue;
    }
    const dist = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const heap = new Heap();
    dist[start] = 0;
    heap.push(0, start);
    let goal = -1;
    while (heap.size) {
      const [dc, c] = heap.pop();
      if (dc > dist[c]) continue;
      if (net.has(c)) {
        goal = c;
        break;
      }
      for (const o of adj[c]) {
        if (!passable(c, o)) continue;
        const a = centre(c);
        const b = centre(o);
        const rough = ROUGH[biomeOf(o)] ?? 1;
        const climb = 1 + Math.abs(d.heights[o] - d.heights[c]) / 20;
        const nd = dc + Math.hypot(a[0] - b[0], a[1] - b[1]) * rough * climb;
        if (nd < dist[o]) {
          dist[o] = nd;
          prev[o] = c;
          heap.push(nd, o);
        }
      }
    }
    if (goal < 0) continue;
    const path: number[] = [];
    for (let c = goal; c >= 0; c = prev[c]) path.push(c);
    path.reverse(); // start ... goal
    const pts: Pt[] = path.map(centre);
    // End on a network point of the goal cell: a road vertex or the centre of a minor road cell.
    const end = net.get(goal)!;
    const last = pts[pts.length - 1];
    let best = end[0];
    for (const q of end)
      if (
        Math.hypot(q[0] - last[0], q[1] - last[1]) <
        Math.hypot(best[0] - last[0], best[1] - last[1])
      )
        best = q;
    if (best[0] !== last[0] || best[1] !== last[1]) pts.push(best);
    if (pts.length >= 2) minorRoads.push(pts);
    for (const c of path) if (!net.has(c)) net.set(c, [centre(c)]);
  }

  // Forest tree clusters on forest cells.
  const forestCells: number[] = [];
  for (let c = 0; c < n; c++)
    if (land[c] && FOREST_BIOMES.includes(biomeOf(c)) && d.heights[c] < PEAK_HEIGHT)
      forestCells.push(c);
  const forestSpots = rng
    .shuffle(forestCells)
    .slice(0, Math.max(0, Math.floor(opts.forests)))
    .map((c) => ({ pos: centre(c), biome: biomeOf(c) }));

  return { features, minorRoads, forestSpots };
}
