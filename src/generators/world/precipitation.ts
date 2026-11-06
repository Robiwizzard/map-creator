// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/physical/precipitation-generator.ts (compute, getWinds), commit
// 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function over WorldFeaturesData plus temperatures with explicit climate options;
// the seeded Rng replaces Math.random/Alea; square lattice only (a step is one spacing).
import { createRng } from '../rng';
import { DEFAULT_CLIMATE, type WorldClimateOptions } from './options';
import { SEA_LEVEL, type WorldFeaturesData } from './types';

type WindBand = [number, number, number]; // [firstCellId, latitudeModifier, windTier]

// precipitation modifier per 5 degree latitude band (wet near the equator and at 50-60, dry at 20-30 and the poles)
const LATITUDE_MODIFIER = [4, 2, 2, 2, 1, 1, 2, 2, 2, 2, 3, 3, 2, 2, 1, 1, 1, 0.5];
const MAX_PASSABLE_ELEVATION = 85;

const minmax = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);
const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const bandOf = (lat: number): number => Math.min(Math.max(((Math.abs(lat) - 1) / 5) | 0, 0), 17);

/** Winds enter the map from its sides and drop humidity as they pass over the cells. */
export function generatePrecipitation(
  data: WorldFeaturesData,
  temp: Int8Array,
  options: WorldClimateOptions = DEFAULT_CLIMATE,
): Uint8Array {
  const { grid, heights: h } = data;
  const { cellsX, cellsY, cellsDesired } = grid;
  const n = h.length;
  const prec = new Uint8Array(n);
  const rng = createRng(`${grid.seed}/precipitation`);

  const modifier = (cellsDesired / 10000) ** 0.25 * (options.precipitation / 100);

  const getPrecipitation = (
    humidity: number,
    i: number,
    step: number,
    stepLength: number,
  ): number => {
    const normalLoss = Math.max(humidity / (10 * modifier), 1) * stepLength;
    const diff = Math.max(h[i + step] - h[i], 0);
    const mod = (h[i + step] / 70) ** 2;
    return minmax(normalLoss + diff * mod, stepLength, humidity);
  };

  const passWind = (
    sources: (number | WindBand)[],
    initialMaxPrec: number,
    step: number,
    steps: number,
    stepLength: number,
  ): void => {
    let maxPrec = initialMaxPrec;
    for (const source of sources) {
      let first: number;
      if (Array.isArray(source)) {
        if (!source[0]) continue; // Azgaar's quirk: a band starting at cell 0 is skipped
        maxPrec = Math.min(initialMaxPrec * source[1], 255);
        first = source[0];
      } else first = source;

      let humidity = maxPrec - h[first];
      if (humidity <= 0) continue;

      for (let s = 0, current = first; s < steps; s++, current += step) {
        if (temp[current] < -5) continue; // no flux in permafrost

        if (h[current] < SEA_LEVEL) {
          if (h[current + step] >= SEA_LEVEL) {
            prec[current + step] += Math.max(humidity / rng.int(10, 20), 1); // coastal precipitation
          } else {
            humidity = Math.min(humidity + 5 * modifier * stepLength, maxPrec);
            prec[current] += 5 * modifier;
          }
          continue;
        }

        const isPassable = h[current + step] <= MAX_PASSABLE_ELEVATION;
        const precipitation = isPassable
          ? getPrecipitation(humidity, current, step, stepLength)
          : humidity;
        prec[current] += precipitation;
        const evaporation = precipitation > 1.5 * stepLength ? stepLength : 0;
        humidity = isPassable ? minmax(humidity - precipitation + evaporation, 0, maxPrec) : 0;
      }
    }
  };

  const { westerly, easterly, northerly, southerly } = getWinds(cellsX, cellsY, n, options);
  const stepLength = 1;

  if (westerly.length) passWind(westerly, 120 * modifier, 1, cellsX, stepLength);
  if (easterly.length) passWind(easterly, 120 * modifier, -1, cellsX, stepLength);

  const vertT = southerly + northerly;
  const bandMod = (lat: number): number =>
    options.latT > 60 ? mean(LATITUDE_MODIFIER) : LATITUDE_MODIFIER[bandOf(lat)];
  if (northerly) {
    const maxPrecN = (northerly / vertT) * 60 * modifier * bandMod(options.latN);
    const cols = Array.from({ length: cellsX }, (_, i) => i);
    passWind(cols, maxPrecN, cellsX, cellsY, stepLength);
  }
  if (southerly) {
    const maxPrecS = (southerly / vertT) * 60 * modifier * bandMod(options.latN - options.latT);
    const cols = Array.from({ length: cellsX }, (_, i) => n - cellsX + i);
    passWind(cols, maxPrecS, -cellsX, cellsY, stepLength);
  }
  return prec;
}

/** Rows the west and east winds enter through, and how many rows blow from north and south. */
function getWinds(
  cellsX: number,
  cellsY: number,
  n: number,
  options: WorldClimateOptions,
): { westerly: WindBand[]; easterly: WindBand[]; northerly: number; southerly: number } {
  const westerly: WindBand[] = [];
  const easterly: WindBand[] = [];
  let northerly = 0;
  let southerly = 0;
  for (let cellId = 0, rowId = 0; cellId < n; cellId += cellsX, rowId++) {
    const lat = options.latN - (rowId / cellsY) * options.latT;
    const latMod = LATITUDE_MODIFIER[bandOf(lat)];
    const tier = Math.min((Math.abs(lat - 89) / 30) | 0, options.winds.length - 1);
    const angle = options.winds[tier];
    if (angle > 40 && angle < 140) westerly.push([cellId, latMod, tier]);
    if (angle > 220 && angle < 320) easterly.push([cellId + cellsX - 1, latMod, tier]);
    if (angle > 100 && angle < 260) northerly++;
    if (angle > 280 || angle < 80) southerly++;
  }
  return { westerly, easterly, northerly, southerly };
}
