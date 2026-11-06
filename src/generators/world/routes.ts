// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/economy/routes-generator.ts (generateMainRoads, generateTrails, generateSeaRoutes,
// calculateUrquhartEdges, getLandPathCost, getWaterPathCost, getRouteSegments, mergeRoutes,
// addConnections, getConnectivityRate) and findPath from src/utils/path-utils.ts, commit
// 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function on the one world grid; a route is a chain of adjacent cells (no curves,
// meandering, names, river travel or locks); sea routes run only over water between ports, entering
// and leaving a port through its haven cell; the triangulation comes from d3-delaunay.
import { Delaunay } from 'd3-delaunay';
import { BIOME_HABITABILITY } from './population';
import { MinQueue } from './random';
import {
  SEA_LEVEL,
  type RouteGroup,
  type WorldBiomeData,
  type WorldBurg,
  type WorldRoute,
} from './types';

const MIN_PASSABLE_SEA_TEMP = -4;
const SEA_TYPE_MODIFIERS: Record<string, number> = { '-1': 1, '-2': 1.8, '-3': 4, '-4': 6 };
const FAR_OCEAN_MODIFIER = 8;
const ROUTE_RATES: Record<RouteGroup, number> = { roads: 0.2, trails: 0.1, searoutes: 0.2 };

/** Urquhart graph: the Delaunay triangulation without the longest edge of each triangle. */
function urquhartEdges(points: [number, number][]): [number, number][] {
  if (points.length < 2) return [];
  if (points.length === 2) return [[0, 1]];
  const dist2 = (a: number, b: number): number =>
    (points[a][0] - points[b][0]) ** 2 + (points[a][1] - points[b][1]) ** 2;
  const { halfedges, triangles } = Delaunay.from(points);
  const n = triangles.length;
  const removed = new Uint8Array(n);
  for (let e = 0; e < n; e += 3) {
    const p0 = triangles[e];
    const p1 = triangles[e + 1];
    const p2 = triangles[e + 2];
    const p01 = dist2(p0, p1);
    const p12 = dist2(p1, p2);
    const p20 = dist2(p2, p0);
    removed[
      p20 > p01 && p20 > p12
        ? Math.max(e + 2, halfedges[e + 2])
        : p12 > p01 && p12 > p20
          ? Math.max(e + 1, halfedges[e + 1])
          : Math.max(e, halfedges[e])
    ] = 1;
  }
  const edges: [number, number][] = [];
  for (let e = 0; e < n; e++) {
    if (e > halfedges[e] && !removed[e]) {
      edges.push([triangles[e], triangles[e % 3 === 2 ? e - 2 : e + 1]]);
    }
  }
  return edges;
}

interface RawRoute {
  feature: number;
  cells: number[];
  merged?: boolean;
}

/** Roads between capitals, trails between all burgs of a landmass, and sea routes between ports. */
export function generateRoutes(
  data: WorldBiomeData,
  burgs: readonly WorldBurg[],
  burgIds: Uint16Array,
): WorldRoute[] {
  const { grid, heights, fmgBiome, distance, haven, featureIds, temp } = data;
  const neighbors = grid.cells.c;
  const points = grid.points;
  const connections = new Set<number>();
  const n = heights.length;
  const linkKey = (a: number, b: number): number => a * n + b;
  const connected = (a: number, b: number): boolean => connections.has(linkKey(a, b));

  const addConnections = (segment: number[]): void => {
    for (let k = 0; k + 1 < segment.length; k++) {
      connections.add(linkKey(segment[k], segment[k + 1]));
      connections.add(linkKey(segment[k + 1], segment[k]));
    }
  };

  const d2 = (a: number, b: number): number =>
    (points[a][0] - points[b][0]) ** 2 + (points[a][1] - points[b][1]) ** 2;

  const landCost = (current: number, next: number): number => {
    if (heights[next] < SEA_LEVEL) return Infinity;
    const habitability = BIOME_HABITABILITY[fmgBiome[next]];
    if (!habitability) return Infinity;
    const habitabilityModifier = 1 + Math.max(100 - habitability, 0) / 1000;
    const heightModifier = 1 + Math.max(heights[next] - 25, 25) / 25;
    const connectionModifier = connected(current, next) ? 0.5 : 1;
    const burgModifier = burgIds[next] ? 1 : 3;
    return (
      d2(current, next) * habitabilityModifier * heightModifier * connectionModifier * burgModifier
    );
  };

  const waterCost = (current: number, next: number): number => {
    if (heights[next] >= SEA_LEVEL) return Infinity;
    if (heights[current] >= SEA_LEVEL && haven[current] !== next) return Infinity; // leave a port through its haven
    if (temp[next] < MIN_PASSABLE_SEA_TEMP) return Infinity;
    const connectionModifier = connected(current, next) ? 0.5 : 1;
    const typeModifier = SEA_TYPE_MODIFIERS[distance[next]] ?? FAR_OCEAN_MODIFIER;
    return d2(current, next) * typeModifier * connectionModifier;
  };

  const findPath = (
    start: number,
    isExit: (next: number, current: number) => boolean,
    getCost: (current: number, next: number) => number,
  ): number[] | null => {
    const from = new Map<number, number>();
    const cost = new Map<number, number>();
    const queue = new MinQueue<number>();
    queue.push(start, 0);
    while (queue.length) {
      const currentCost = queue.peekKey();
      const current = queue.pop();
      if (currentCost > (cost.get(current) ?? 0)) continue;
      for (const next of neighbors[current]) {
        if (isExit(next, current)) {
          from.set(next, current);
          const path = [next];
          while (path[0] !== start) path.unshift(from.get(path[0]) as number);
          return path;
        }
        const nextCost = getCost(current, next);
        if (nextCost === Infinity) continue;
        const total = currentCost + nextCost;
        if (total >= (cost.get(next) ?? Infinity)) continue;
        from.set(next, current);
        cost.set(next, total);
        queue.push(next, total);
      }
    }
    return null;
  };

  const segmentsOf = (path: number[]): number[][] => {
    const segments: number[][] = [];
    let segment: number[] = [];
    for (let k = 0; k < path.length; k++) {
      const cell = path[k];
      const next = path[k + 1];
      if (next !== undefined && connected(cell, next)) {
        if (segment.length) {
          segment.push(cell); // stepped into an existing segment
          segments.push(segment);
          segment = [];
        }
        continue;
      }
      segment.push(cell);
    }
    if (segment.length > 1) segments.push(segment);
    return segments;
  };

  const connect = (group: WorldBurg[], feature: number, water: boolean, out: RawRoute[]): void => {
    const edges = urquhartEdges(group.map((b): [number, number] => [b.x, b.y]));
    for (const [from, to] of edges) {
      const start = group[from].cell;
      const exit = group[to].cell;
      const path = water
        ? findPath(
            start,
            (next, current) =>
              next === exit && heights[current] < SEA_LEVEL && current === haven[exit],
            waterCost,
          )
        : findPath(start, (next) => next === exit, landCost);
      if (!path) continue;
      for (const cells of segmentsOf(path)) {
        addConnections(cells);
        out.push({ feature, cells });
      }
    }
  };

  const live = burgs.filter((b) => b.i);
  const group = (pick: (b: WorldBurg) => number, filter: (b: WorldBurg) => boolean) => {
    const map = new Map<number, WorldBurg[]>();
    for (const b of live.filter(filter)) {
      const key = pick(b);
      map.set(key, [...(map.get(key) ?? []), b]);
    }
    return map;
  };
  const landOf = (b: WorldBurg): number => featureIds[b.cell];

  const seaRaw: RawRoute[] = [];
  for (const [feature, ports] of group(
    (b) => b.portWater,
    (b) => b.port,
  )) {
    connect(ports, feature, true, seaRaw);
  }
  const roadRaw: RawRoute[] = [];
  for (const [feature, capitals] of group(landOf, (b) => b.capital)) {
    connect(capitals, feature, false, roadRaw);
  }
  const trailRaw: RawRoute[] = [];
  for (const [feature, all] of group(landOf, () => true)) {
    connect(all, feature, false, trailRaw);
  }

  const routes: WorldRoute[] = [];
  const emit = (raw: RawRoute[], routeGroup: RouteGroup): void => {
    for (const r of mergeRoutes(raw)) {
      if (r.merged) continue;
      routes.push({ i: routes.length, group: routeGroup, feature: r.feature, cells: r.cells });
    }
  };
  emit(roadRaw, 'roads');
  emit(trailRaw, 'trails');
  emit(seaRaw, 'searoutes');
  return routes;
}

/** Join routes that end where the next one starts. */
function mergeRoutes(routes: RawRoute[]): RawRoute[] {
  let merges = 0;
  for (let i = 0; i < routes.length; i++) {
    const a = routes[i];
    if (a.merged) continue;
    for (let j = i + 1; j < routes.length; j++) {
      const b = routes[j];
      if (b.merged) continue;
      if (b.cells[0] === a.cells[a.cells.length - 1]) {
        merges++;
        a.cells = a.cells.concat(b.cells.slice(1));
        b.merged = true;
      }
    }
  }
  return merges > 1 ? mergeRoutes(routes) : routes;
}

/** Azgaar's connectivity rate of a cell: 0.8 plus 0.2/0.1 for each road/trail/sea link; 0 with none. */
export function routeConnectivity(routes: readonly WorldRoute[], cellCount: number): Float32Array {
  const links: Map<number, number>[] = new Array(cellCount);
  const link = (a: number, b: number, rate: number): void => {
    (links[a] ??= new Map()).set(b, rate);
  };
  for (const route of routes) {
    const rate = ROUTE_RATES[route.group];
    for (let k = 0; k + 1 < route.cells.length; k++) {
      link(route.cells[k], route.cells[k + 1], rate);
      link(route.cells[k + 1], route.cells[k], rate);
    }
  }
  const out = new Float32Array(cellCount);
  for (let cell = 0; cell < cellCount; cell++) {
    const m = links[cell];
    if (!m) continue;
    let sum = 0.8;
    for (const rate of m.values()) sum += rate;
    out[cell] = sum;
  }
  return out;
}
