import {
  decodeTerrain,
  encodeArray,
  type DecodedTerrain,
  type TerrainData,
} from '../../model/world';
import { chainSegments } from './worldModel';

/**
 * World terrain editing (ticket 49): the heightmap brushes, the coastline edits and the local
 * recompute that follows a stroke. Pure: nothing here touches a map. A stroke produces a new
 * `TerrainData` object (the decode and render caches are keyed per object, and the decoded arrays
 * are shared, so they are never changed in place). Only the heights and the biomes of the touched
 * cells change; states, provinces and cultures stay as accepted. Vectors are brought up to date
 * by `editWater`, which only replaces what the stroke reached.
 */

type Pt = [number, number];

export type BrushOp = 'raise' | 'lower' | 'smooth' | 'flatten' | 'land' | 'sea';
export const BRUSH_OPS: readonly BrushOp[] = ['raise', 'lower', 'smooth', 'flatten', 'land', 'sea'];

export interface Brush {
  op: BrushOp;
  /** Brush radius in cells. */
  radius: number;
  /** Height points per dab at the centre (raise / lower); a tenth of the blend rate for smooth / flatten. */
  strength: number;
}

/** One undoable edit: a brush stroke (the dabs along the drag) or a dragged coastline vertex. */
export type TerrainEdit =
  { kind: 'brush'; brush: Brush; dabs: Pt[] } | { kind: 'vertex'; from: Pt; to: Pt };

/** How far above / below the sea level "make land" / "make sea" put a cell. */
const LAND_MARGIN = 2;
const SEA_MARGIN = 3;
/** A vertex drag shorter than this (in cells) changes nothing. */
const MIN_VERTEX_DRAG = 0.15;
/** A dragged coast vertex must be this close (cells) to a Voronoi vertex. */
const VERTEX_REACH = 0.75;

const round2 = (v: number) => Math.round(v * 100) / 100 + 0;
const clampHeight = (h: number) => Math.max(0, Math.min(100, Math.round(h)));

// --- Topology --------------------------------------------------------------------------------

interface Edge {
  p: number;
  q: number;
  a: number;
  b: number;
}
interface Topology {
  n: number;
  neighbors: number[][];
  /** Edges between two cells, and the same by `a * n + b`. */
  edges: Edge[];
  edgeOf: Map<number, Edge>;
  /** Cells on the map border (they own an edge no other cell shares). */
  border: Uint8Array;
  vertexCells: number[][];
}

const topologyCache = new Map<string, Topology>();

function topologyOf(t: TerrainData, d: DecodedTerrain): Topology {
  const hit = topologyCache.get(t.ring);
  if (hit && hit.n === d.count) return hit;
  const n = d.count;
  const nv = d.vertices.length / 2;
  const first = new Map<number, number>();
  const lonely = new Map<number, number>();
  const edges: Edge[] = [];
  const edgeOf = new Map<number, Edge>();
  const border = new Uint8Array(n);
  const neighbors: number[][] = Array.from({ length: n }, () => []);
  const vertexCells: number[][] = Array.from({ length: nv }, () => []);
  for (let c = 0; c < n; c++) {
    const from = d.starts[c];
    const to = d.starts[c + 1];
    for (let k = from; k < to; k++) {
      const v = d.ring[k];
      const w = d.ring[k + 1 < to ? k + 1 : from];
      vertexCells[v].push(c);
      const key = Math.min(v, w) * nv + Math.max(v, w);
      const other = first.get(key);
      if (other === undefined) {
        first.set(key, c);
        lonely.set(key, c);
      } else {
        lonely.delete(key);
        const a = Math.min(c, other);
        const b = Math.max(c, other);
        const e = { p: v, q: w, a, b };
        edges.push(e);
        edgeOf.set(a * n + b, e);
        neighbors[a].push(b);
        neighbors[b].push(a);
      }
    }
  }
  for (const c of lonely.values()) border[c] = 1;
  const topo: Topology = { n, neighbors, edges, edgeOf, border, vertexCells };
  topologyCache.set(t.ring, topo);
  while (topologyCache.size > 2) topologyCache.delete(topologyCache.keys().next().value as string);
  return topo;
}

// --- Biomes ----------------------------------------------------------------------------------

const RELIEF_OR_SEA = new Set(['coast-sea', 'hills-mountains', 'volcanic']);
/** Same thresholds as the generator's biome step (biomes.ts). */
const HILLS_MIN = 60;
const VOLCANIC_MIN = 90;

/** The biome a cell has at a new height. Sea and relief follow the height alone. */
function biomeAt(
  t: TerrainData,
  d: DecodedTerrain,
  topo: Topology,
  cell: number,
  height: number,
): number {
  const index = (name: string, fallback: number) => {
    const i = t.biomeNames.indexOf(name);
    return i >= 0 ? i : fallback;
  };
  const current = d.biomes[cell];
  const old = t.biomeNames[current] ?? '';
  if (height < t.seaLevel) return index('coast-sea', current);
  if (height >= VOLCANIC_MIN) return index('volcanic', current);
  if (height >= HILLS_MIN)
    return old === 'tundra-snow' ? current : index('hills-mountains', current);
  if (!RELIEF_OR_SEA.has(old)) return current;
  // Back from sea or relief to ordinary land: the commonest ordinary biome around.
  const votes = new Map<number, number>();
  for (const nb of topo.neighbors[cell]) {
    const name = t.biomeNames[d.biomes[nb]] ?? '';
    if (!name || RELIEF_OR_SEA.has(name)) continue;
    votes.set(d.biomes[nb], (votes.get(d.biomes[nb]) ?? 0) + 1);
  }
  let best = -1;
  let bestVotes = 0;
  for (const [b, v] of votes)
    if (v > bestVotes || (v === bestVotes && b < best)) [best, bestVotes] = [b, v];
  return best >= 0 ? best : index('grassland', current);
}

// --- Editor ----------------------------------------------------------------------------------

/**
 * Applies brush dabs and coastline drags to a working copy of a terrain's heights. The same class
 * serves the live preview (dab by dab) and the command (replaying the recorded dabs), so the two
 * cannot disagree.
 */
export class TerrainEditor {
  readonly heights: Uint8Array;
  private readonly d: DecodedTerrain;
  private readonly topo: Topology;
  private flatLevel: number | null = null;

  constructor(readonly terrain: TerrainData) {
    this.d = decodeTerrain(terrain);
    this.topo = topologyOf(terrain, this.d);
    this.heights = this.d.heights.slice();
  }

  /** Cell whose centre is nearest to a point. */
  cellAt(x: number, y: number): number {
    const c = this.d.centers;
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < this.d.count; i++) {
      const dd = (c[2 * i] - x) ** 2 + (c[2 * i + 1] - y) ** 2;
      if (dd < bd) [bd, best] = [dd, i];
    }
    return best;
  }

  dab(brush: Brush, x: number, y: number): void {
    const { centers } = this.d;
    const r = Math.max(0.1, brush.radius);
    const weights = new Map<number, number>();
    for (let i = 0; i < this.d.count; i++) {
      const dist = Math.hypot(centers[2 * i] - x, centers[2 * i + 1] - y);
      if (dist <= r) weights.set(i, 1 - (dist / r) ** 2);
    }
    // A small brush still reaches the cell under it.
    const under = this.cellAt(x, y);
    if (!weights.has(under)) weights.set(under, 1);
    const sea = this.terrain.seaLevel;
    const rate = Math.min(1, brush.strength / 10);
    if (brush.op === 'flatten' && this.flatLevel === null) this.flatLevel = this.heights[under];
    // Every cell reads the heights from before this dab, so the result does not depend on order.
    const next = new Map<number, number>();
    for (const [c, w] of weights) {
      const h = this.heights[c];
      switch (brush.op) {
        case 'raise':
          next.set(c, clampHeight(h + brush.strength * w));
          break;
        case 'lower':
          next.set(c, clampHeight(h - brush.strength * w));
          break;
        case 'smooth': {
          const around = this.topo.neighbors[c];
          if (!around.length) break;
          const avg = (around.reduce((s, nb) => s + this.heights[nb], 0) + h) / (around.length + 1);
          next.set(c, clampHeight(h + (avg - h) * rate * w));
          break;
        }
        case 'flatten':
          next.set(c, clampHeight(h + ((this.flatLevel ?? h) - h) * rate * w));
          break;
        case 'land':
          next.set(c, Math.max(h, sea + LAND_MARGIN));
          break;
        case 'sea':
          next.set(c, Math.min(h, Math.max(0, sea - SEA_MARGIN)));
          break;
      }
    }
    for (const [c, h] of next) this.heights[c] = h;
  }

  /** Drag a coastline vertex from `from` to `to`: the cells it moves over switch to the other side of the sea level. */
  vertexEdit(from: Pt, to: Pt): void {
    if (Math.hypot(to[0] - from[0], to[1] - from[1]) < MIN_VERTEX_DRAG) return;
    const v = this.nearestVertex(from);
    if (v < 0) return;
    const sea = this.terrain.seaLevel;
    const around = this.topo.vertexCells[v];
    const dist = (c: number, p: Pt) =>
      Math.hypot(this.d.centers[2 * c] - p[0], this.d.centers[2 * c + 1] - p[1]);
    // The cell the vertex was dragged into decides which way the coast moves.
    const winner = [...around].sort((a, b) => dist(a, to) - dist(b, to))[0];
    if (winner === undefined) return;
    const winnerLand = this.heights[winner] >= sea;
    for (const c of around) {
      if (this.heights[c] >= sea !== winnerLand || dist(c, to) >= dist(c, from)) continue;
      this.heights[c] = winnerLand
        ? Math.min(this.heights[c], Math.max(0, sea - SEA_MARGIN))
        : Math.max(this.heights[c], sea + LAND_MARGIN);
    }
  }

  private nearestVertex(p: Pt): number {
    const vs = this.d.vertices;
    let best = -1;
    let bd = VERTEX_REACH ** 2;
    for (let i = 0; i < vs.length / 2; i++) {
      const dd = (vs[2 * i] - p[0]) ** 2 + (vs[2 * i + 1] - p[1]) ** 2;
      if (dd < bd) [bd, best] = [dd, i];
    }
    return best;
  }

  apply(edit: TerrainEdit): this {
    if (edit.kind === 'vertex') this.vertexEdit(edit.from, edit.to);
    else for (const [x, y] of edit.dabs) this.dab(edit.brush, x, y);
    return this;
  }

  /** Cells whose height differs from the terrain the editor started from. */
  changed(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.d.count; i++) if (this.heights[i] !== this.d.heights[i]) out.push(i);
    return out;
  }

  /** The recomputed biome (an index into `biomeNames`) of a cell at its edited height. */
  biomeOf(cell: number): number {
    return biomeAt(this.terrain, this.d, this.topo, cell, this.heights[cell]);
  }

  /** The edited terrain: a new object with the heights and the changed cells' biomes replaced. */
  result(): TerrainData {
    const changed = this.changed();
    if (!changed.length) return this.terrain;
    const biomes = this.d.biomes.slice();
    for (const c of changed) biomes[c] = this.biomeOf(c);
    return { ...this.terrain, heights: encodeArray(this.heights), biomes: encodeArray(biomes) };
  }
}

/** The terrain after an edit, and the cells whose height changed. */
export function applyTerrainEdit(
  terrain: TerrainData,
  edit: TerrainEdit,
): { terrain: TerrainData; changed: number[] } {
  const ed = new TerrainEditor(terrain).apply(edit);
  return { terrain: ed.result(), changed: ed.changed() };
}

// --- Vectors ---------------------------------------------------------------------------------

type Item = { id: string; points: Pt[]; closed?: boolean; kind?: string } & Record<string, unknown>;
export type WaterKey = 'coasts' | 'rivers' | 'waterBodies';

/** What a stroke did to one list of the water layer: enough to apply it and to undo it exactly. */
export interface WaterChange {
  key: WaterKey;
  removed: { index: number; item: Item }[];
  replaced: { id: string; before: Item; after: Item }[];
  added: Item[];
}

export interface WaterLists {
  coasts?: Item[];
  rivers?: Item[];
  waterBodies?: Item[];
}

/** Ocean = water connected to the map border. */
function oceanMask(t: TerrainData, topo: Topology, heights: Uint8Array): Uint8Array {
  const ocean = new Uint8Array(topo.n);
  const stack: number[] = [];
  for (let c = 0; c < topo.n; c++)
    if (topo.border[c] && heights[c] < t.seaLevel) {
      ocean[c] = 1;
      stack.push(c);
    }
  while (stack.length) {
    const c = stack.pop()!;
    for (const nb of topo.neighbors[c])
      if (!ocean[nb] && heights[nb] < t.seaLevel) {
        ocean[nb] = 1;
        stack.push(nb);
      }
  }
  return ocean;
}

/** The edge as a segment with `from` (a cell) on its left, as the world converter draws them. */
function orient(d: DecodedTerrain, e: Edge, from: number): [number, number] {
  const [px, py] = [d.vertices[2 * e.p], d.vertices[2 * e.p + 1]];
  const [qx, qy] = [d.vertices[2 * e.q], d.vertices[2 * e.q + 1]];
  const cross = (qx - px) * (d.centers[2 * from + 1] - py) - (qy - py) * (d.centers[2 * from] - px);
  return cross < 0 ? [e.p, e.q] : [e.q, e.p];
}

function polylines(d: DecodedTerrain, segs: [number, number][]) {
  const vertexPoint = (v: number): Pt => [round2(d.vertices[2 * v]), round2(d.vertices[2 * v + 1])];
  return chainSegments(segs, true).map(({ path, closed }) => ({
    points: (closed ? path.slice(0, -1) : path).map(vertexPoint),
    closed,
  }));
}

type Outline = { points: Pt[]; closed: boolean };

/** Land outlines next to the ocean, land on the left. */
function coastChains(d: DecodedTerrain, topo: Topology, sea: number, ocean: Uint8Array): Outline[] {
  const segs: [number, number][] = [];
  for (const e of topo.edges) {
    const la = d.heights[e.a] >= sea;
    const lb = d.heights[e.b] >= sea;
    if (la === lb || !ocean[la ? e.b : e.a]) continue;
    segs.push(orient(d, e, la ? e.a : e.b));
  }
  return polylines(d, segs).filter((p) => p.points.length >= 3);
}

/** Outlines of every enclosed body of water (not connected to the map border). */
function lakeChains(d: DecodedTerrain, topo: Topology, sea: number, ocean: Uint8Array): Outline[] {
  const seen = new Uint8Array(topo.n);
  const out: Outline[] = [];
  const inland = (c: number) => !ocean[c] && d.heights[c] < sea;
  for (let s = 0; s < topo.n; s++) {
    if (seen[s] || !inland(s)) continue;
    const body = new Set<number>([s]);
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const c = stack.pop()!;
      for (const nb of topo.neighbors[c])
        if (!seen[nb] && inland(nb)) {
          seen[nb] = 1;
          body.add(nb);
          stack.push(nb);
        }
    }
    const segs: [number, number][] = [];
    for (const c of body)
      for (const nb of topo.neighbors[c]) {
        if (body.has(nb)) continue;
        const e = topo.edgeOf.get(Math.min(c, nb) * topo.n + Math.max(c, nb));
        if (e) segs.push(orient(d, e, c));
      }
    for (const p of polylines(d, segs)) if (p.closed && p.points.length >= 3) out.push(p);
  }
  return out;
}

/** The same key whichever vertex a closed outline starts from (its direction still counts). */
function outlineKey(points: Pt[], closed: boolean): string {
  let pts = points;
  if (closed && points.length) {
    let m = 0;
    for (let i = 1; i < points.length; i++)
      if (
        points[i][0] < points[m][0] ||
        (points[i][0] === points[m][0] && points[i][1] < points[m][1])
      )
        m = i;
    pts = [...points.slice(m), ...points.slice(0, m)];
  }
  return `${closed ? 'c' : 'o'}${JSON.stringify(pts)}`;
}

const pointKey = (p: Pt) => `${round2(p[0])},${round2(p[1])}`;

/** A small binary min-heap of [cost, cell]. */
class Heap {
  private a: [number, number][] = [];
  get size() {
    return this.a.length;
  }
  push(x: [number, number]) {
    const a = this.a;
    a.push(x);
    for (let i = a.length - 1; i > 0;) {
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
      for (let i = 0; ;) {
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

/**
 * Route from `start` to water, the map edge or another river by the cheapest way (climbing costs
 * extra, so it runs downhill where it can). Cells in `avoid` are not entered. Returns the cells
 * from `start` to the end, or null when there is no way.
 */
function routeRiver(
  topo: Topology,
  heights: Uint8Array,
  sea: number,
  start: number,
  stopAt: Set<number>,
  avoid: Set<number>,
): number[] | null {
  const dist = new Float64Array(topo.n).fill(Infinity);
  const prev = new Int32Array(topo.n).fill(-1);
  const heap = new Heap();
  dist[start] = 0;
  heap.push([0, start]);
  const isEnd = (c: number) =>
    c !== start && (heights[c] < sea || topo.border[c] === 1 || stopAt.has(c));
  while (heap.size) {
    const [cost, c] = heap.pop();
    if (cost > dist[c]) continue;
    if (isEnd(c) || (c === start && topo.border[c] === 1)) {
      const path = [c];
      for (let p = prev[c]; p >= 0; p = prev[p]) path.push(p);
      return path.reverse();
    }
    for (const nb of topo.neighbors[c]) {
      if (avoid.has(nb)) continue;
      const step = 1 + 6 * Math.max(0, heights[nb] - heights[c]);
      if (cost + step < dist[nb]) {
        dist[nb] = cost + step;
        prev[nb] = c;
        heap.push([cost + step, nb]);
      }
    }
  }
  return null;
}

/**
 * Bring the coasts, lakes and rivers up to date after the `changed` cells of `before` were edited
 * into `after`. Only what the stroke reached is replaced: outlines that touch an edited cell, and
 * rivers that run through one (re-routed from their last untouched cell, keeping id and width).
 * Everything else is left alone and does not appear in the result.
 */
export function editWater(
  before: TerrainData,
  after: TerrainData,
  changed: number[],
  water: WaterLists,
  newId: (prefix: string) => string,
): WaterChange[] {
  if (!changed.length) return [];
  const db = decodeTerrain(before);
  const da = decodeTerrain(after);
  const topo = topologyOf(after, da);
  const sea = after.seaLevel;
  const oceanB = oceanMask(before, topo, db.heights);
  const oceanA = oceanMask(after, topo, da.heights);

  // Cells whose surroundings may have new outlines: the edited ones and any that joined or left the ocean.
  const dirtyCells = new Set(changed);
  for (let c = 0; c < topo.n; c++) if (oceanB[c] !== oceanA[c]) dirtyCells.add(c);
  const dirtyVerts = new Set<string>();
  for (const c of dirtyCells)
    for (let k = da.starts[c]; k < da.starts[c + 1]; k++)
      dirtyVerts.add(pointKey([da.vertices[2 * da.ring[k]], da.vertices[2 * da.ring[k] + 1]]));
  const touches = (points: Pt[]) => points.some((p) => dirtyVerts.has(pointKey(p)));

  const out: WaterChange[] = [];

  const outlines = (
    key: 'coasts' | 'waterBodies',
    want: Outline[],
    isMine: (it: Item) => boolean,
    make: (p: Outline) => Item,
  ) => {
    const items = (water[key] ?? []) as Item[];
    const have = new Set<string>();
    for (const it of items) if (isMine(it)) have.add(outlineKey(it.points, !!it.closed));
    const wanted = new Set(want.map((w) => outlineKey(w.points, w.closed)));
    const change: WaterChange = { key, removed: [], replaced: [], added: [] };
    const gone: { index: number; item: Item }[] = [];
    items.forEach((it, index) => {
      if (isMine(it) && !wanted.has(outlineKey(it.points, !!it.closed)) && touches(it.points))
        gone.push({ index, item: it });
    });
    // An outline that was reshaped keeps its id: pair each new outline with the old one it shares most points with.
    for (const w of want) {
      if (have.has(outlineKey(w.points, w.closed)) || !touches(w.points)) continue;
      const mine = new Set(w.points.map(pointKey));
      let best = -1;
      let bestShared = 0;
      gone.forEach((g, i) => {
        const shared = g.item.points.filter((p) => mine.has(pointKey(p))).length;
        if (shared > bestShared) [best, bestShared] = [i, shared];
      });
      if (best < 0) {
        change.added.push(make(w));
        continue;
      }
      const [g] = gone.splice(best, 1);
      change.replaced.push({
        id: g.item.id,
        before: g.item,
        after: { ...g.item, points: w.points, closed: w.closed },
      });
    }
    change.removed.push(...gone);
    if (change.removed.length || change.added.length || change.replaced.length) out.push(change);
  };

  outlines(
    'coasts',
    coastChains(da, topo, sea, oceanA),
    () => true,
    (p) => ({ id: newId('coast'), points: p.points, closed: p.closed, visibility: 'player' }),
  );
  outlines(
    'waterBodies',
    lakeChains(da, topo, sea, oceanA),
    (it) => it.kind === 'lake',
    (p) => ({ id: newId('lake'), kind: 'lake', points: p.points, visibility: 'player' }),
  );

  // Rivers run through cell centres: find each river's cells by them.
  const rivers = (water.rivers ?? []) as Item[];
  const cellOf = new Map<string, number>();
  for (let c = 0; c < da.count; c++)
    cellOf.set(pointKey([da.centers[2 * c], da.centers[2 * c + 1]]), c);
  const riverCells = rivers.map((r) => r.points.map((p) => cellOf.get(pointKey(p)) ?? -1));
  const edited = new Set(changed);
  const hit = riverCells.map((cells) => !cells.includes(-1) && cells.some((c) => edited.has(c)));
  const otherRiverCells = new Set<number>();
  riverCells.forEach((cells, i) => {
    if (!hit[i]) for (const c of cells) otherRiverCells.add(c);
  });
  const rc: WaterChange = { key: 'rivers', removed: [], replaced: [], added: [] };
  const centre = (c: number): Pt => [round2(da.centers[2 * c]), round2(da.centers[2 * c + 1])];
  // Each river's cells after the edit (null: removed).
  const now: (number[] | null)[] = riverCells.map((cells) => cells);
  rivers.forEach((_river, index) => {
    if (!hit[index]) return;
    const cells = riverCells[index];
    const k = cells.findIndex((c) => edited.has(c));
    let lastK = k;
    cells.forEach((c, i) => {
      if (edited.has(c)) lastK = i;
    });
    const prefix = cells.slice(0, Math.max(0, k - 1));
    const start = cells[Math.max(0, k - 1)];
    if (da.heights[start] < sea) {
      now[index] = null;
      return;
    }
    // The old course below the edit: a route that reaches it joins it and keeps the rest.
    const tail = new Map<number, number>();
    cells.forEach((c, i) => {
      if (i > lastK && !edited.has(c)) tail.set(c, i);
    });
    const stop = new Set([...otherRiverCells, ...tail.keys()]);
    const route = routeRiver(topo, da.heights, sea, start, stop, new Set(prefix));
    let path = [...prefix, ...(route ?? [start])];
    const joined = route ? tail.get(route[route.length - 1]) : undefined;
    if (joined !== undefined) path = [...path, ...cells.slice(joined + 1)];
    now[index] = path.length < 2 ? null : path;
  });
  // A river whose end is no longer water, the map edge or another river (its trunk was moved or
  // dropped) is carried on from its end.
  const cellsOn = (except: number) => {
    const s = new Set<number>();
    now.forEach((cells, i) => {
      if (cells && i !== except && !cells.includes(-1)) for (const c of cells) s.add(c);
    });
    return s;
  };
  now.forEach((cells, index) => {
    if (!cells || cells.includes(-1)) return;
    const end = cells[cells.length - 1];
    if (da.heights[end] < sea || topo.border[end] === 1 || cellsOn(index).has(end)) return;
    const body = cells.slice(0, -1);
    const route = routeRiver(topo, da.heights, sea, end, cellsOn(index), new Set(body));
    if (route) now[index] = [...body, ...route];
  });
  rivers.forEach((river, index) => {
    const cells = now[index];
    if (!cells) {
      if (hit[index]) rc.removed.push({ index, item: river });
      return;
    }
    if (!hit[index] && cells === riverCells[index]) return;
    const points = cells.map(centre);
    if (JSON.stringify(points) !== JSON.stringify(river.points))
      rc.replaced.push({ id: river.id, before: river, after: { ...river, points } });
  });
  if (rc.removed.length || rc.replaced.length) out.push(rc);
  return out;
}

/** Apply (or, with `undo`, revert) the changes to the water lists; items they do not name stay as they are. */
export function applyWaterChanges(
  water: WaterLists,
  changes: WaterChange[],
  undo: boolean,
): WaterLists {
  const next: WaterLists = { ...water };
  for (const ch of changes) {
    let list = [...((next[ch.key] ?? []) as Item[])];
    if (!undo) {
      const gone = new Set(ch.removed.map((r) => r.item.id));
      const swap = new Map(ch.replaced.map((r) => [r.id, r.after]));
      list = list.filter((it) => !gone.has(it.id)).map((it) => swap.get(it.id) ?? it);
      list.push(...ch.added);
    } else {
      const added = new Set(ch.added.map((a) => a.id));
      const swap = new Map(ch.replaced.map((r) => [r.id, r.before]));
      list = list.filter((it) => !added.has(it.id)).map((it) => swap.get(it.id) ?? it);
      for (const r of [...ch.removed].sort((a, b) => a.index - b.index))
        list.splice(Math.min(r.index, list.length), 0, r.item);
    }
    next[ch.key] = list;
  }
  return next;
}

/** The coast vertex nearest to `p` within `radius`, for the vertex-edit mode. */
export function nearestCoastVertex(coasts: { points: Pt[] }[], p: Pt, radius: number): Pt | null {
  let best: Pt | null = null;
  let bd = radius * radius;
  for (const c of coasts)
    for (const q of c.points) {
      const dd = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
      if (dd < bd) [bd, best] = [dd, q];
    }
  return best;
}
