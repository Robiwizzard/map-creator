import {
  WORLD_UNITS_PER_CELL,
  encodeTerrain,
  type PlainBurg,
  type PlainWorld,
} from '../../model/world';
import { WORLD_BIOMES } from './biomes';
import { SEA_LEVEL, type Point, type WorldSocietyData } from './types';

/**
 * World generator output -> this app's plain world data (ticket 48): terrain arrays, coast,
 * lake, river, border and road polylines, labels and burgs, all in grid-cell units with the
 * world centred on the origin. Pure; the ids are made when the data is written to the map.
 */

type Seg = [number, number];

/**
 * Chain segments (pairs of vertex ids) into paths. With `directed`, every segment is walked
 * only forwards and loops come back as closed paths; otherwise segments are walked either way.
 */
export function chainSegments(
  segs: Seg[],
  directed: boolean,
): { path: number[]; closed: boolean }[] {
  const adj = new Map<number, number[]>();
  const link = (a: number, i: number) => {
    const list = adj.get(a);
    if (list) list.push(i);
    else adj.set(a, [i]);
  };
  const indeg = new Map<number, number>();
  segs.forEach(([a, b], i) => {
    link(a, i);
    if (!directed) link(b, i);
    indeg.set(b, (indeg.get(b) ?? 0) + 1);
  });
  const used = new Array<boolean>(segs.length).fill(false);
  const out: { path: number[]; closed: boolean }[] = [];
  const walk = (start: number) => {
    const path = [start];
    let cur = start;
    for (;;) {
      const i = adj.get(cur)?.find((k) => !used[k]);
      if (i === undefined) break;
      used[i] = true;
      const [a, b] = segs[i];
      cur = a === cur ? b : a;
      path.push(cur);
    }
    out.push({ path, closed: path.length > 2 && path[0] === path[path.length - 1] });
  };
  // Paths with loose ends first, so open lines are not cut in the middle.
  for (const [v, list] of adj) {
    const open = directed ? !indeg.has(v) : list.length % 2 === 1;
    if (open) while (list.some((k) => !used[k])) walk(v);
  }
  for (const [v, list] of adj) while (list.some((k) => !used[k])) walk(v);
  return out;
}

/** Cells grouped by what `key` says; only edges between two real cells are looked at. */
function edgeSegments(
  data: WorldSocietyData,
  want: (a: number, b: number) => boolean | 'ab' | 'ba',
): Seg[] {
  const { cells, vertices } = data.grid;
  const segs: Seg[] = [];
  const n = data.heights.length;
  for (let a = 0; a < n; a++) {
    for (const b of cells.c[a]) {
      if (b <= a || b >= n) continue;
      const w = want(a, b);
      if (!w) continue;
      // The two vertices both cells share.
      const shared = cells.v[a].filter((v) => vertices.c[v].includes(b));
      if (shared.length !== 2) continue;
      const [p, q] = shared;
      const from = w === 'ba' ? b : a;
      // Orient the segment so that cell `from` lies on its left (y points down, so a positive
      // cross product means the centre is on the right of the screen-space walking direction).
      const pp = vertices.p[p];
      const qq = vertices.p[q];
      const c = data.grid.points[from];
      const cross = (qq[0] - pp[0]) * (c[1] - pp[1]) - (qq[1] - pp[1]) * (c[0] - pp[0]);
      segs.push(directedLeft(cross, p, q));
    }
  }
  return segs;
}

// With y pointing down, a centre with a negative cross product is on the left of p -> q.
const directedLeft = (cross: number, p: number, q: number): Seg => (cross < 0 ? [p, q] : [q, p]);

/** Two decimals; never -0 (it would not survive a JSON round trip). */
const round = (v: number) => Math.round(v * 100) / 100 + 0;

export function convertWorld(data: WorldSocietyData): PlainWorld {
  const { grid, heights } = data;
  const n = heights.length;
  const ox = grid.width / 2;
  const oy = grid.height / 2;
  const toCell = (p: Point | number[]): [number, number] => [
    round((p[0] - ox) / WORLD_UNITS_PER_CELL),
    round((p[1] - oy) / WORLD_UNITS_PER_CELL),
  ];
  const vertexPoint = (v: number) => toCell(grid.vertices.p[v]);
  const land = (c: number) => heights[c] >= SEA_LEVEL;
  const featureOf = (c: number) => data.features[data.featureIds[c]];

  // Terrain arrays.
  const centers = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const [x, y] = toCell(grid.points[i]);
    centers[2 * i] = x;
    centers[2 * i + 1] = y;
  }
  const vertices = new Float32Array(grid.vertices.p.length * 2);
  grid.vertices.p.forEach((p, i) => {
    const [x, y] = toCell(p);
    vertices[2 * i] = x;
    vertices[2 * i + 1] = y;
  });
  const starts = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) starts[i + 1] = starts[i] + grid.cells.v[i].length;
  const ring = new Uint32Array(starts[n]);
  for (let i = 0; i < n; i++) ring.set(grid.cells.v[i], starts[i]);
  const terrain = encodeTerrain({
    centers,
    heights: Uint8Array.from(heights),
    biomes: Uint8Array.from(data.biome),
    states: Uint16Array.from(data.stateIds),
    provinces: Uint16Array.from(data.provinceIds),
    cultures: Uint16Array.from(data.cultureIds),
    stateList: data.states.map((s) => ({ id: s.i, name: s.name })),
    provinceList: data.provinces.map((p) => ({ id: p.i, name: p.name, state: p.state })),
    cultureList: data.cultures.map((c) => ({ id: c.i, name: c.name })),
    seaLevel: SEA_LEVEL,
    biomeNames: [...WORLD_BIOMES],
    vertices,
    starts,
    ring,
  });

  const polylines = (segs: Seg[], directed: boolean) =>
    chainSegments(segs, directed).map(({ path, closed }) => ({
      points: (closed ? path.slice(0, -1) : path).map(vertexPoint),
      closed,
    }));

  // Coasts: land next to an ocean (lakes are drawn as lakes), land on the left.
  const coastSegs = edgeSegments(data, (a, b) => {
    if (land(a) === land(b)) return false;
    const water = land(a) ? b : a;
    if (featureOf(water)?.type !== 'ocean') return false;
    return land(a) ? 'ab' : 'ba';
  });
  const coasts = polylines(coastSegs, true).filter((p) => p.points.length >= 3);

  // Lakes: the outline of each lake body.
  const lakes: PlainWorld['lakes'] = [];
  for (const f of data.features) {
    if (!f || f.type !== 'lake') continue;
    const segs = edgeSegments(data, (a, b) => {
      const ia = data.featureIds[a] === f.i;
      const ib = data.featureIds[b] === f.i;
      return ia === ib ? false : ia ? 'ab' : 'ba';
    });
    for (const p of polylines(segs, true))
      if (p.closed && p.points.length >= 3) lakes.push({ points: p.points });
  }

  // Rivers: through the cell centres, ending at the water, confluence or map edge they flow into.
  const rivers: PlainWorld['rivers'] = [];
  for (const r of data.rivers) {
    const pts = r.cells.filter((c) => c >= 0 && c < n).map((c) => toCell(grid.points[c]));
    if (pts.length < 2) continue;
    // Generator widths run from about 0.01 (a brook) to 1 (a great river); the ink width is
    // 0.04 to 0.2 of a cell on a square-root scale.
    const mean = Math.min(1, Math.max(0, (r.width + r.sourceWidth) / 2));
    const width = 0.04 + 0.16 * Math.sqrt(mean);
    rivers.push({ points: pts, width: round(width) });
  }

  // Borders: between states, and between provinces of one state.
  const stateIds = data.stateIds;
  const provinceIds = data.provinceIds;
  const stateSegs = edgeSegments(
    data,
    (a, b) =>
      land(a) && land(b) && stateIds[a] !== stateIds[b] && (stateIds[a] > 0 || stateIds[b] > 0),
  );
  const provinceSegs = edgeSegments(
    data,
    (a, b) =>
      land(a) &&
      land(b) &&
      stateIds[a] === stateIds[b] &&
      stateIds[a] > 0 &&
      provinceIds[a] !== provinceIds[b] &&
      (provinceIds[a] > 0 || provinceIds[b] > 0),
  );
  const borders: PlainWorld['borders'] = [
    ...polylines(stateSegs, false).map((p) => ({
      kind: 'state' as const,
      points: p.points,
      closed: p.closed,
    })),
    ...polylines(provinceSegs, false).map((p) => ({
      kind: 'province' as const,
      points: p.points,
      closed: p.closed,
    })),
  ].filter((b) => b.points.length >= 2);

  const roads: PlainWorld['roads'] = data.routes
    .filter((r) => r.cells.length >= 2)
    .map((r) => ({ group: r.group, points: r.cells.map((c) => toCell(grid.points[c])) }));

  const labels: PlainWorld['labels'] = data.labels.map((l) => ({
    text: l.text,
    pos: toCell([l.x, l.y]),
    angle: 0,
    size: l.kind === 'state' ? 1.1 : l.kind === 'province' ? 0.7 : 0.8,
  }));

  const burgs: PlainBurg[] = data.burgs
    .filter((b) => b.i > 0 && b.name)
    .map((b) => ({
      burg: b.i,
      name: b.name,
      pos: toCell([b.x, b.y]),
      size: b.size,
      capital: b.capital,
      port: b.port,
    }));

  return { terrain, coasts, lakes, rivers, borders, roads, labels, burgs };
}
