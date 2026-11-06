// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/society/population-generator.ts (rankCells, COAST_SCORES), biome habitability table from
// src/model/physical/biomes-generator.ts, harbor count from src/model/physical/features-generator.ts
// (markupPack/defineHaven), commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function over WorldBiomeData on the one world grid; no goods bonus; lakes always count
// as freshwater; cell area comes from the Voronoi polygon here.
import { clamp } from './random';
import { SEA_LEVEL, type WorldBiomeData, type WorldGrid } from './types';

/** Azgaar biome habitability (percent), indexed by Azgaar biome id. */
export const BIOME_HABITABILITY = [0, 4, 10, 22, 30, 50, 100, 80, 90, 12, 4, 0, 12];
/** Azgaar biome movement cost, indexed by Azgaar biome id. */
export const BIOME_COST = [10, 200, 150, 60, 50, 70, 70, 80, 90, 200, 1000, 5000, 150];

const COAST_ESTUARY = 15;
const COAST_OCEAN = 5;
const COAST_SAFE_HARBOR = 20;
const COAST_FRESHWATER = 30;

/** Area of every Voronoi cell (shoelace over its vertices). */
export function cellAreas(grid: WorldGrid): Float32Array {
  const area = new Float32Array(grid.points.length);
  const p = grid.vertices.p;
  for (let cell = 0; cell < area.length; cell++) {
    const ring = grid.cells.v[cell];
    let sum = 0;
    for (let k = 0; k < ring.length; k++) {
      const [x1, y1] = p[ring[k]];
      const [x2, y2] = p[ring[(k + 1) % ring.length]];
      sum += x1 * y2 - x2 * y1;
    }
    area[cell] = Math.abs(sum) / 2;
  }
  return area;
}

/** Number of water neighbours of each land cell that touches water. */
export function harborCounts(data: WorldBiomeData): Uint8Array {
  const { heights, grid } = data;
  const harbor = new Uint8Array(heights.length);
  for (let cell = 0; cell < heights.length; cell++) {
    if (heights[cell] < SEA_LEVEL) continue;
    harbor[cell] = grid.cells.c[cell].filter((nb) => heights[nb] < SEA_LEVEL).length;
  }
  return harbor;
}

export interface PopulationRanking {
  area: Float32Array;
  harbor: Uint8Array;
  suitability: Int16Array;
  population: Float32Array;
}

const median = (values: number[]): number => {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** Settling suitability and rural population per cell (Azgaar's rankCells). */
export function rankCells(data: WorldBiomeData): PopulationRanking {
  const { heights, fmgBiome, flux, confluence, riverIds, distance, haven, featureIds, features } =
    data;
  const n = heights.length;
  const area = cellAreas(data.grid);
  const harbor = harborCounts(data);
  const suitability = new Int16Array(n);
  const population = new Float32Array(n);

  const meanFlux = median(Array.from(flux).filter((f) => f));
  let maxFluxCell = 0;
  let maxConf = 0;
  for (let i = 0; i < n; i++) {
    if (flux[i] > maxFluxCell) maxFluxCell = flux[i];
    if (confluence[i] > maxConf) maxConf = confluence[i];
  }
  const maxFlux = maxFluxCell + maxConf;
  const meanArea = area.reduce((a, b) => a + b, 0) / n;

  for (let i = 0; i < n; i++) {
    if (heights[i] < SEA_LEVEL) continue;
    let score = BIOME_HABITABILITY[fmgBiome[i]];
    if (!score) continue;

    if (meanFlux && maxFlux > meanFlux) {
      score += clamp((flux[i] + confluence[i] - meanFlux) / (maxFlux - meanFlux), 0, 1) * 250;
    }
    score -= (heights[i] - 50) / 5;

    if (distance[i] === 1) {
      if (riverIds[i]) score += COAST_ESTUARY;
      const feature = features[featureIds[haven[i]]];
      if (feature.type === 'lake') score += COAST_FRESHWATER;
      else {
        score += COAST_OCEAN;
        if (harbor[i] === 1) score += COAST_SAFE_HARBOR;
      }
    }

    suitability[i] = score / 5;
    population[i] = suitability[i] > 0 ? (suitability[i] * area[i]) / meanArea : 0;
  }
  return { area, harbor, suitability, population };
}
