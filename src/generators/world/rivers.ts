// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/physical/river-generator.ts (generate/drainWater/flowDown/defineRivers,
// calculateConfluenceFlux, alterHeights, resolveDepressions, getOffset/getSourceWidth/getWidth,
// getParent/getBasin) and src/model/physical/lakes.ts (defineClimateData, detectCloseLakes,
// cleanupLakeData), commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function over WorldClimateData on the one world grid (no separate "pack" graph);
// no river downcutting, meandering, names, types or locked rivers; river length is measured through
// the cell centres; the seeded data replaces Math.random (the river step uses none); a river that
// ends on land (it joined a tiny river that was dropped) is continued down its flow path to the
// water, and the depression filling keeps its partial result instead of discarding it; the flux
// threshold can be tuned (continent refinement, ticket 52).
import { DEFAULT_CLIMATE, type WorldClimateOptions } from './options';
import {
  SEA_LEVEL,
  type WorldClimateData,
  type WorldFeature,
  type WorldRiver,
  type WorldRiversData,
} from './types';

export const MIN_FLUX_TO_FORM_RIVER = 30;

const FLUX_FACTOR = 500;
const MAX_FLUX_WIDTH = 1;
const LENGTH_FACTOR = 200;
const LENGTH_STEP_WIDTH = 1 / LENGTH_FACTOR;
const LENGTH_PROGRESSION = [1, 1, 2, 3, 5, 8, 13, 21, 34].map((n) => n / LENGTH_FACTOR);

/** Lake plus the working state the generator needs; stripped before the result is returned. */
interface LakeWork extends WorldFeature {
  closed?: boolean;
  outCell?: number;
  river?: number;
  enteringFlux?: number;
}

const round = (v: number, d = 0): number => {
  const m = 10 ** d;
  return Math.round(v * m) / m;
};

/** Rivers, water flux and lake outflow. `heights` become the depression-filled surface (as Azgaar). */
export function generateRivers(
  data: WorldClimateData,
  options: WorldClimateOptions = DEFAULT_CLIMATE,
  /** `minFlux`: flux a cell needs to carry a river (default: the world's). The continent refinement lowers it. */
  tuning: { minFlux?: number } = {},
): WorldRiversData {
  const minFlux = tuning.minFlux ?? MIN_FLUX_TO_FORM_RIVER;
  const { grid, heights, featureIds, distance, haven, temp, prec } = data;
  const { c: neighbors, b: border } = grid.cells;
  const n = heights.length;
  const features: LakeWork[] = data.features.map((f) => ({
    ...f,
    shoreline: f.shoreline.slice(),
    inlets: f.inlets?.slice(),
  }));
  const lakes = features.filter((f) => f.type === 'lake' && f.i !== 0);

  const flux = new Uint16Array(n);
  const riverCellIds = new Uint16Array(n);
  const conf = new Uint16Array(n);
  const flowNext = new Int32Array(n).fill(-1);
  let riverNext = 1;

  const h = alterHeights(heights, distance, neighbors);
  detectCloseLakes(lakes, features, featureIds, neighbors, h, options.lakeElevationLimit);
  resolveDepressions(h, heights, lakes, features, featureIds, neighbors, border, options);
  fillRemainingDepressions(h, neighbors, border);

  const riversData = new Map<number, number[]>();
  const riverParents = new Map<number, number>();
  const addCellToRiver = (cell: number, river: number): void => {
    const list = riversData.get(river);
    if (list) list.push(cell);
    else riversData.set(river, [cell]);
  };

  const flowDown = (toCell: number, fromFlux: number, river: number): void => {
    const toFlux = flux[toCell] - conf[toCell];
    const toRiver = riverCellIds[toCell];

    if (toRiver) {
      if (fromFlux > toFlux) {
        conf[toCell] += flux[toCell];
        if (h[toCell] >= SEA_LEVEL) riverParents.set(toRiver, river);
        riverCellIds[toCell] = river;
      } else {
        conf[toCell] += fromFlux;
        if (h[toCell] >= SEA_LEVEL) riverParents.set(river, toRiver);
      }
    } else riverCellIds[toCell] = river;

    if (h[toCell] < SEA_LEVEL) {
      const body = features[featureIds[toCell]];
      if (body.type === 'lake') {
        if (!body.river || fromFlux > (body.enteringFlux as number)) {
          body.river = river;
          body.enteringFlux = fromFlux;
        }
        body.flux += fromFlux;
        if (!body.inlets) body.inlets = [river];
        else body.inlets.push(river);
      }
    } else {
      flux[toCell] += fromFlux;
    }
    addCellToRiver(toCell, river);
  };

  // lake climate: flux from rain on the shore, temperature, evaporation, and the outlet cell
  const lakeOutCells = new Uint16Array(n);
  for (const lake of lakes) {
    lake.flux = lake.shoreline.reduce((acc, c) => acc + prec[c], 0);
    lake.temp =
      lake.cells < 6
        ? temp[lake.firstCell]
        : round(lake.shoreline.reduce((acc, c) => acc + temp[c], 0) / lake.shoreline.length, 1);
    const meters = (lake.height - 18) ** options.heightExponent;
    const evaporation = ((700 * (lake.temp + 0.006 * meters)) / 50 + 75) / (80 - lake.temp); // Penman-based, [1-11]
    lake.evaporation = round(evaporation * lake.cells);
    if (lake.closed || !lake.shoreline.length) continue;
    lake.outCell = lake.shoreline.reduce((m, c) => (h[c] < h[m] ? c : m));
    lakeOutCells[lake.outCell] = lake.i;
  }

  // drain water from the highest land cell to the lowest
  const cellsNumberModifier = (n / 10000) ** 0.25;
  const land: number[] = [];
  for (let i = 0; i < n; i++) if (h[i] >= SEA_LEVEL) land.push(i);
  land.sort((a, b) => h[b] - h[a]);

  for (const i of land) {
    flux[i] += prec[i] / cellsNumberModifier;

    // a lake that is not in a deep depression and gains more than it evaporates has an outlet here
    const outLakes = lakeOutCells[i]
      ? lakes.filter(
          (f) =>
            i === f.outCell &&
            f.flux > f.evaporation &&
            neighbors[i].some((c) => featureIds[c] !== f.i && h[c] < h[i]), // the outlet must drain on
        )
      : [];
    for (const lake of outLakes) {
      const lakeCell = neighbors[i].find((c) => h[c] < SEA_LEVEL && featureIds[c] === lake.i);
      if (lakeCell === undefined) continue;
      flux[lakeCell] += Math.max(lake.flux - lake.evaporation, 0);

      if (riverCellIds[lakeCell] !== lake.river) {
        const sameRiver = neighbors[lakeCell].some((c) => riverCellIds[c] === lake.river);
        if (sameRiver) {
          riverCellIds[lakeCell] = lake.river as number;
          addCellToRiver(lakeCell, lake.river as number);
        } else {
          riverCellIds[lakeCell] = riverNext;
          addCellToRiver(lakeCell, riverNext);
          riverNext++;
        }
      }
      lake.outlet = riverCellIds[lakeCell];
      flowDown(i, flux[lakeCell], lake.outlet);
    }

    // tributaries of the lake belong to the outlet's basin
    const outlet = outLakes[0]?.outlet;
    for (const lake of outLakes) {
      if (!Array.isArray(lake.inlets)) continue;
      for (const inlet of lake.inlets) riverParents.set(inlet, outlet as number);
    }

    // near-border cell: pour water out of the map
    if (border[i] && riverCellIds[i]) {
      addCellToRiver(-1, riverCellIds[i]);
      continue;
    }

    // downhill cell (not in the source lake)
    let min: number | undefined;
    if (lakeOutCells[i]) {
      const ids = outLakes.map((l) => l.i);
      min = neighbors[i].filter((c) => !ids.includes(featureIds[c])).sort((a, b) => h[a] - h[b])[0];
    } else if (haven[i]) {
      min = haven[i];
    } else {
      min = neighbors[i].reduce((m, c) => (h[c] < h[m] ? c : m));
    }
    if (min === undefined || h[i] <= h[min]) continue; // depressed cell

    flowNext[i] = min; // also for small flux: a river that ends here is continued along it
    if (flux[i] < minFlux) {
      if (h[min] >= SEA_LEVEL) flux[min] += flux[i];
      continue;
    }

    if (!riverCellIds[i]) {
      riverCellIds[i] = riverNext;
      addCellToRiver(i, riverNext);
      riverNext++;
    }
    flowDown(min, flux[i], riverCellIds[i]);
  }

  // turn the collected cell lists into rivers
  riverCellIds.fill(0);
  conf.fill(0);
  const defaultWidthFactor = round(1 / (n / 10000) ** 0.25, 2);
  const mainStemWidthFactor = defaultWidthFactor * 1.2;
  const kept: { id: number; cells: number[] }[] = [];
  const keys = [...riversData.keys()].sort((a, b) => a - b);
  for (const id of keys) {
    const cells = riversData.get(id) as number[];
    if (cells.length < 3) continue; // tiny rivers
    for (const cell of cells) {
      if (cell < 0 || h[cell] < SEA_LEVEL) continue;
      if (riverCellIds[cell]) conf[cell] = 1;
      else riverCellIds[cell] = id;
    }
    kept.push({ id, cells });
  }

  continueRiversToWater(kept, flowNext, h, border);
  for (const { id, cells } of kept) {
    for (const cell of cells)
      if (cell >= 0 && h[cell] >= SEA_LEVEL && !riverCellIds[cell]) riverCellIds[cell] = id;
  }

  const rivers: WorldRiver[] = kept.map(({ id, cells }) => {
    const source = cells[0];
    // last land cell of the river
    let mouth = cells.length - 1;
    while (mouth > 0 && (cells[mouth] < 0 || h[cells[mouth]] < SEA_LEVEL)) mouth--;
    mouth = cells[mouth];
    const parent = riverParents.get(id) ?? 0;
    const widthFactor = !parent || parent === id ? mainStemWidthFactor : defaultWidthFactor;
    const discharge = flux[mouth];
    const sourceWidth = round(Math.min(flux[source] ** 0.9 / FLUX_FACTOR, MAX_FLUX_WIDTH), 2);
    const width = round(
      (riverOffset(discharge, cells.length, widthFactor, sourceWidth) / 1.5) ** 1.8,
      2,
    );
    return {
      i: id,
      cells,
      source,
      mouth,
      parent,
      basin: id,
      length: pathLength(cells, grid.points),
      discharge,
      width,
      sourceWidth,
      widthFactor,
    };
  });
  const byId = new Map(rivers.map((r) => [r.i, r]));
  for (const river of rivers) {
    const p = river.parent;
    river.parent = p && p !== river.i && byId.has(p) ? p : river.i;
  }
  for (const river of rivers) river.basin = basinOf(river.i, byId);

  // confluence flux: the flux joining at a confluence besides the largest branch
  for (let i = 0; i < n; i++) {
    if (!conf[i]) continue;
    const influx = neighbors[i]
      .filter((c) => riverCellIds[c] && h[c] > h[i])
      .map((c) => flux[c])
      .sort((a, b) => b - a);
    conf[i] = influx.reduce((acc, f, idx) => (idx ? acc + f : acc), 0);
  }

  // drop lake working state, keep links to the rivers that exist
  const known = new Set(rivers.map((r) => r.i));
  const outFeatures: WorldFeature[] = features.map((f) => {
    const { closed, outCell, river, enteringFlux, ...rest } = f;
    void closed;
    void outCell;
    void river;
    void enteringFlux;
    if (f.type !== 'lake') return rest;
    const inlets = rest.inlets?.filter((r) => known.has(r));
    const out: WorldFeature = { ...rest, height: round(rest.height, 3) };
    if (inlets?.length) out.inlets = inlets;
    else delete out.inlets;
    if (rest.outlet && known.has(rest.outlet)) out.outlet = rest.outlet;
    else delete out.outlet;
    return out;
  });

  return {
    ...data,
    features: outFeatures,
    flux,
    riverIds: riverCellIds,
    confluence: conf,
    rivers,
    // as in Azgaar (allowErosion): the filled surface becomes the heights, so rivers never climb them
    heights: Uint8Array.from(h),
    flowHeights: Float64Array.from(h),
  };
}

/** A tiny river dropped from the list can leave another river ending on land: follow the flow on. */
function continueRiversToWater(
  rivers: { id: number; cells: number[] }[],
  flowNext: Int32Array,
  h: ArrayLike<number>,
  border: Uint8Array,
): void {
  // cells each river passes through before its last entry
  const passes = new Map<number, Set<number>>();
  for (const r of rivers) {
    for (let k = 0; k < r.cells.length - 1; k++) {
      const set = passes.get(r.cells[k]) ?? new Set<number>();
      set.add(r.id);
      passes.set(r.cells[k], set);
    }
  }
  const joinsOther = (cell: number, id: number): boolean => {
    const set = passes.get(cell);
    return !!set && [...set].some((x) => x !== id);
  };
  for (const r of rivers) {
    for (let guard = 0; guard < 1000; guard++) {
      const last = r.cells[r.cells.length - 1];
      if (last < 0 || h[last] < SEA_LEVEL) break;
      if (joinsOther(last, r.id)) break;
      if (border[last]) {
        r.cells.push(-1);
        break;
      }
      const next = flowNext[last];
      if (next < 0) break;
      r.cells.push(next);
    }
  }
}

function basinOf(id: number, byId: Map<number, WorldRiver>): number {
  const seen = new Set<number>();
  let current = id;
  while (!seen.has(current)) {
    seen.add(current);
    const parent = byId.get(current)?.parent ?? current;
    if (parent === current) return current;
    current = parent;
  }
  return current;
}

function riverOffset(
  fluxValue: number,
  pointIndex: number,
  widthFactor: number,
  startingWidth: number,
): number {
  if (pointIndex === 0) return startingWidth;
  const fluxWidth = Math.min(fluxValue ** 0.7 / FLUX_FACTOR, MAX_FLUX_WIDTH);
  const lengthWidth =
    pointIndex * LENGTH_STEP_WIDTH +
    (LENGTH_PROGRESSION[pointIndex] ?? (LENGTH_PROGRESSION.at(-1) as number));
  return widthFactor * (lengthWidth + fluxWidth) + startingWidth;
}

function pathLength(cells: number[], points: [number, number][]): number {
  let length = 0;
  for (let k = 1; k < cells.length; k++) {
    if (cells[k] < 0 || cells[k - 1] < 0) continue;
    const [x0, y0] = points[cells[k - 1]];
    const [x1, y1] = points[cells[k]];
    length += Math.hypot(x1 - x0, y1 - y0);
  }
  return round(length, 2);
}

/** Heights with a tiny slope towards the coast, so flat land drains to the sea. */
function alterHeights(
  heights: Uint8Array,
  distance: Int8Array,
  neighbors: number[][],
): Float64Array {
  const out = new Float64Array(heights.length);
  for (let i = 0; i < heights.length; i++) {
    const hi = heights[i];
    if (hi < SEA_LEVEL || distance[i] < 1) {
      out[i] = hi;
      continue;
    }
    const nb = neighbors[i];
    const mean = nb.reduce((acc, c) => acc + distance[c], 0) / nb.length;
    out[i] = hi + distance[i] / 100 + mean / 10000;
  }
  return out;
}

/**
 * Safety net after the iterative filling (which can stall or run away on open lakes): a priority
 * flood from all water and edge cells that leaves every other land cell with a strictly lower
 * neighbour, so flow always reaches water or the map edge.
 */
function fillRemainingDepressions(
  h: Float64Array,
  neighbors: number[][],
  border: Uint8Array,
): void {
  const EPS = 0.001;
  const heap: number[] = []; // cell ids ordered by h
  const less = (a: number, b: number): boolean => h[a] < h[b] || (h[a] === h[b] && a < b);
  const push = (cell: number): void => {
    let k = heap.push(cell) - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (!less(heap[k], heap[p])) break;
      [heap[k], heap[p]] = [heap[p], heap[k]];
      k = p;
    }
  };
  const pop = (): number => {
    const top = heap[0];
    const last = heap.pop() as number;
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && less(heap[l], heap[m])) m = l;
        if (r < heap.length && less(heap[r], heap[m])) m = r;
        if (m === k) break;
        [heap[k], heap[m]] = [heap[m], heap[k]];
        k = m;
      }
    }
    return top;
  };
  const seen = new Uint8Array(h.length);
  for (let i = 0; i < h.length; i++) {
    if (h[i] < SEA_LEVEL || border[i]) {
      seen[i] = 1;
      push(i);
    }
  }
  while (heap.length) {
    const cell = pop();
    for (const nb of neighbors[cell]) {
      if (seen[nb]) continue;
      seen[nb] = 1;
      if (h[nb] <= h[cell]) h[nb] = h[cell] + EPS;
      push(nb);
    }
  }
}

/** Lakes that sit in a deep depression have no outlet: flood-fill from the lowest shore cell. */
function detectCloseLakes(
  lakes: LakeWork[],
  features: LakeWork[],
  featureIds: Uint16Array,
  neighbors: number[][],
  h: ArrayLike<number>,
  elevationLimit: number,
): void {
  for (const lake of lakes) {
    delete lake.closed;
    const maxElevation = lake.height + elevationLimit;
    if (maxElevation > 99 || !lake.shoreline.length) {
      lake.closed = false;
      continue;
    }
    let isDeep = true;
    const lowest = lake.shoreline.reduce((m, c) => (h[c] < h[m] ? c : m));
    const queue = [lowest];
    const checked = new Set<number>([lowest]);
    while (queue.length && isDeep) {
      const cell = queue.pop() as number;
      for (const nb of neighbors[cell]) {
        if (checked.has(nb)) continue;
        if (h[nb] >= maxElevation) continue;
        if (h[nb] < SEA_LEVEL) {
          const other = features[featureIds[nb]];
          if (other.type === 'ocean' || lake.height > other.height) isDeep = false;
        }
        checked.add(nb);
        queue.push(nb);
      }
    }
    lake.closed = isDeep;
  }
}

/** Depression filling: raise cells and lakes that have no lower neighbour so every land cell drains. */
function resolveDepressions(
  h: Float64Array,
  rawHeights: Uint8Array,
  lakes: LakeWork[],
  features: LakeWork[],
  featureIds: Uint16Array,
  neighbors: number[][],
  border: Uint8Array,
  options: WorldClimateOptions,
): void {
  const maxIterations = options.resolveDepressionsSteps;
  const checkLakeMaxIteration = maxIterations * 0.85;
  const elevateLakeMaxIteration = maxIterations * 0.75;
  const height = (i: number): number => features[featureIds[i]].height || h[i];

  const land: number[] = [];
  for (let i = 0; i < h.length; i++) if (h[i] >= SEA_LEVEL && !border[i]) land.push(i);
  land.sort((a, b) => h[a] - h[b]);

  const progress: number[] = [];
  let depressions = Infinity;
  let prev: number | null = null;
  for (let iteration = 0; depressions && iteration < maxIterations; iteration++) {
    if (progress.length > 5 && progress.reduce((a, b) => a + b, 0) > 0) break; // not converging

    depressions = 0;

    if (iteration < checkLakeMaxIteration) {
      for (const lake of lakes) {
        if (lake.closed || !lake.shoreline.length) continue;
        const minHeight = Math.min(...lake.shoreline.map((s) => h[s]));
        if (minHeight >= 100 || lake.height > minHeight) continue;

        if (iteration > elevateLakeMaxIteration) {
          for (const s of lake.shoreline) h[s] = rawHeights[s];
          lake.height = Math.min(...lake.shoreline.map((s) => h[s])) - 1;
          lake.closed = true;
          continue;
        }
        depressions++;
        lake.height = minHeight + 0.2;
      }
    }

    for (const i of land) {
      let minHeight = Infinity;
      for (const c of neighbors[i]) minHeight = Math.min(minHeight, height(c));
      if (minHeight >= 100 || h[i] > minHeight) continue;
      depressions++;
      h[i] = minHeight + 0.1;
    }

    if (prev !== null) progress.push(depressions - prev);
    prev = depressions;
  }
}
