import type { Border } from '../../model/world';
import { decodeTerrain, type TerrainData } from '../../model/world';
import { chainSegments } from './worldModel';

type Pt = [number, number];
export type PlainBorder = Pick<Border, 'kind' | 'points' | 'closed'>;

/**
 * State and province borders of a terrain, derived from the per-cell states and provinces the
 * same way `convertWorld` does: a border runs along every edge between two land cells of
 * different states (or, inside one state, of different provinces). Pure.
 */
export function deriveBorders(t: TerrainData): PlainBorder[] {
  const d = decodeTerrain(t);
  // Edge (vertex pair) -> the cells on its sides.
  const edges = new Map<string, { a: number; b: number; cells: number[] }>();
  for (let c = 0; c < d.count; c++) {
    const from = d.starts[c];
    const to = d.starts[c + 1];
    for (let k = from; k < to; k++) {
      const p = d.ring[k];
      const q = d.ring[k + 1 < to ? k + 1 : from];
      const key = p < q ? `${p}:${q}` : `${q}:${p}`;
      const e = edges.get(key);
      if (e) e.cells.push(c);
      else edges.set(key, { a: p, b: q, cells: [c] });
    }
  }
  const land = (c: number) => d.heights[c] >= t.seaLevel;
  const stateSegs: [number, number][] = [];
  const provinceSegs: [number, number][] = [];
  for (const { a, b, cells } of edges.values()) {
    if (cells.length !== 2) continue;
    const [x, y] = cells;
    if (!land(x) || !land(y)) continue;
    if (d.states[x] !== d.states[y]) {
      if (d.states[x] > 0 || d.states[y] > 0) stateSegs.push([a, b]);
    } else if (
      d.states[x] > 0 &&
      d.provinces[x] !== d.provinces[y] &&
      (d.provinces[x] > 0 || d.provinces[y] > 0)
    )
      provinceSegs.push([a, b]);
  }
  // Two decimals like the generated borders (the stored vertices are float32); never -0.
  const round = (v: number) => Math.round(v * 100) / 100 + 0;
  const point = (v: number): Pt => [round(d.vertices[2 * v]), round(d.vertices[2 * v + 1])];
  const lines = (segs: [number, number][], kind: Border['kind']): PlainBorder[] =>
    chainSegments(segs, false)
      .map(({ path, closed }) => ({
        kind,
        points: (closed ? path.slice(0, -1) : path).map(point),
        closed,
      }))
      .filter((b) => b.points.length >= 2);
  return [...lines(stateSegs, 'state'), ...lines(provinceSegs, 'province')];
}

/** The edges of an outline as order-free strings. */
function edgesOf(b: PlainBorder): string[] {
  const n = b.points.length;
  const edges: string[] = [];
  for (let i = 0; i + 1 < n + (b.closed ? 1 : 0); i++) {
    const p = b.points[i].join(',');
    const q = b.points[(i + 1) % n].join(',');
    edges.push(p < q ? `${p}|${q}` : `${q}|${p}`);
  }
  return edges;
}

/** Kind plus the set of edges, so the same outline matches whichever way round or from whichever vertex it starts. */
const keyOf = (b: PlainBorder): string => `${b.kind}:${edgesOf(b).sort().join(';')}`;

/**
 * Which existing borders stay, which go, and which are new. Outlines that match by kind and
 * edges keep their identity (and anything the user set on them, like visibility). Where borders
 * meet in a junction, the same edges can be chained into different polylines; if the borders left
 * over on both sides cover the same edges of a kind, nothing changed there either.
 */
export function diffBorders<T extends PlainBorder>(
  existing: T[],
  next: PlainBorder[],
): { remove: T[]; add: PlainBorder[] } {
  const want = new Map<string, number>();
  for (const b of next) want.set(keyOf(b), (want.get(keyOf(b)) ?? 0) + 1);
  let remove: T[] = [];
  for (const b of existing) {
    const k = keyOf(b);
    const n = want.get(k) ?? 0;
    if (n > 0) want.set(k, n - 1);
    else remove.push(b);
  }
  let add: PlainBorder[] = [];
  for (const b of next) {
    const k = keyOf(b);
    const n = want.get(k) ?? 0;
    if (n > 0) {
      want.set(k, n - 1);
      add.push(b);
    }
  }
  for (const kind of ['state', 'province'] as const) {
    const a = new Set(remove.filter((b) => b.kind === kind).flatMap(edgesOf));
    const b = new Set(add.filter((x) => x.kind === kind).flatMap(edgesOf));
    if (a.size === b.size && [...a].every((e) => b.has(e))) {
      remove = remove.filter((x) => x.kind !== kind);
      add = add.filter((x) => x.kind !== kind);
    }
  }
  return { remove, add };
}
