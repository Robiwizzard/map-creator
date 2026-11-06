// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/physical/features-generator.ts (markupPack, markup), and getHeight / defineShoreline from
// src/model/physical/lakes.ts, commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function returning a new WorldData; works on the one world grid (no separate
// "pack" graph); the lake shoreline is the set of land cells next to the lake instead of a traced
// vertex ring; no polygon areas, feature names or subtypes.
import { SEA_LEVEL, type WorldData, type WorldFeature, type WorldFeaturesData } from './types';

const DEEPER_LAND = 3;
const LANDLOCKED = 2;
const LAND_COAST = 1;
const UNMARKED = 0;
const WATER_COAST = -1;
const DEEP_WATER = -2;
const LAKE_ELEVATION_DELTA = 0.1;

/** Spread a distance value outwards from already marked cells. */
function markup(
  distance: Int8Array,
  neighbors: number[][],
  start: number,
  increment: number,
  limit = 127,
): void {
  for (let d = start, marked = Infinity; marked > 0 && d !== limit; d += increment) {
    marked = 0;
    const prev = d - increment;
    for (let cell = 0; cell < neighbors.length; cell++) {
      if (distance[cell] !== prev) continue;
      for (const nb of neighbors[cell]) {
        if (distance[nb] !== UNMARKED) continue;
        distance[nb] = d;
        marked++;
      }
    }
  }
}

function placeholderFeature(): WorldFeature {
  return {
    i: 0,
    type: 'ocean',
    land: false,
    border: false,
    cells: 0,
    firstCell: 0,
    shoreline: [],
    height: 0,
    temp: 0,
    flux: 0,
    evaporation: 0,
  };
}

/**
 * Mark the oceans, lakes and islands and compute the coast distance field.
 * Water touching the map edge is ocean, enclosed water is a lake.
 */
export function markupFeatures(data: WorldData): WorldFeaturesData {
  const { grid, heights } = data;
  const { c: neighbors, b: border } = grid.cells;
  const n = heights.length;
  const distance = new Int8Array(n);
  const featureIds = new Uint16Array(n);
  const haven = new Uint32Array(n);
  const features: WorldFeature[] = [placeholderFeature()];
  const isLand = (cell: number): boolean => heights[cell] >= SEA_LEVEL;

  const defineHaven = (cell: number): void => {
    let best = 0;
    let bestDist = Infinity;
    const [x, y] = grid.points[cell];
    for (const nb of neighbors[cell]) {
      if (isLand(nb)) continue;
      const [nx, ny] = grid.points[nb];
      const d = (x - nx) ** 2 + (y - ny) ** 2;
      if (d < bestDist) {
        bestDist = d;
        best = nb;
      }
    }
    haven[cell] = best;
  };

  const queue = [0];
  for (let featureId = 1; queue[0] !== -1; featureId++) {
    const firstCell = queue[0];
    featureIds[firstCell] = featureId;
    const land = isLand(firstCell);
    let touchesBorder = Boolean(border[firstCell]);
    let total = 1;

    while (queue.length) {
      const cell = queue.pop() as number;
      if (border[cell]) touchesBorder = true;
      for (const nb of neighbors[cell]) {
        const nbLand = isLand(nb);
        if (land && !nbLand) {
          distance[cell] = LAND_COAST;
          distance[nb] = WATER_COAST;
          if (!haven[cell]) defineHaven(cell);
        } else if (land && nbLand) {
          if (distance[nb] === UNMARKED && distance[cell] === LAND_COAST) distance[nb] = LANDLOCKED;
          else if (distance[cell] === UNMARKED && distance[nb] === LAND_COAST)
            distance[cell] = LANDLOCKED;
        }
        if (!featureIds[nb] && land === nbLand) {
          queue.push(nb);
          featureIds[nb] = featureId;
          total++;
        }
      }
    }

    features.push({
      ...placeholderFeature(),
      i: featureId,
      type: land ? 'island' : touchesBorder ? 'ocean' : 'lake',
      land,
      border: touchesBorder,
      cells: total,
      firstCell,
    });
    queue[0] = featureIds.indexOf(UNMARKED);
  }

  markup(distance, neighbors, DEEPER_LAND, 1);
  markup(distance, neighbors, DEEP_WATER, -1, -10);

  for (const f of features) {
    if (f.type !== 'lake' || f.i === 0) continue;
    f.shoreline = lakeShoreline(f.i, featureIds, neighbors, heights);
    f.height = lakeHeight(f.shoreline, heights);
  }

  return { ...data, featureIds, distance, haven, features };
}

/** Land cells that touch the lake. */
function lakeShoreline(
  featureId: number,
  featureIds: Uint16Array,
  neighbors: number[][],
  heights: Uint8Array,
): number[] {
  const shore = new Set<number>();
  for (let cell = 0; cell < featureIds.length; cell++) {
    if (featureIds[cell] !== featureId) continue;
    for (const nb of neighbors[cell]) if (heights[nb] >= SEA_LEVEL) shore.add(nb);
  }
  return [...shore];
}

/** A lake lies just below its lowest shore cell. */
function lakeHeight(shoreline: number[], heights: Uint8Array): number {
  if (!shoreline.length) return SEA_LEVEL;
  let min = Infinity;
  for (const c of shoreline) min = Math.min(min, heights[c]);
  return Math.round((min - LAKE_ELEVATION_DELTA) * 100) / 100;
}
