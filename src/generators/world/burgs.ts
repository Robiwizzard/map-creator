// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/political/burgs-generator.ts (generate: generateCapitals, generateTowns, getCapitalsNumber,
// getTownsNumber; assignPorts/collectPortCandidates/selectPorts; definePopulation; the default burg
// groups' population limits for defineGroup), commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function on the one world grid; burgs sit at their cell centre (no port or river-bank
// shifting); sea ports only (no river ports, lake subtypes or locks); "Burg N" placeholder names;
// no emblems or buildings; the app's size vocabulary replaces Azgaar's burg groups.
import type { Rng } from '../rng';
import { burgName } from './placeholderNames';
import type { PopulationRanking } from './population';
import { gauss, PointIndex, round } from './random';
import type { WorldSocietyOptions } from './societyOptions';
import type { BurgSize, WorldBiomeData, WorldBurg } from './types';

/** Population (in thousands) of the Azgaar default burg groups that map onto the app sizes. */
export const HAMLET_MAX_POPULATION = 0.1;
export const VILLAGE_MAX_POPULATION = 2;
export const CITY_MIN_POPULATION = 5;
/** Share of burgs (by population, from the top) that may be cities. */
export const CITY_TOP_SHARE = 0.1;

/** People per population unit (Azgaar's `population.scale`; urbanization rate 1). */
export const PEOPLE_PER_UNIT = 1000;

export interface BurgPlacement {
  burgs: WorldBurg[];
  burgIds: Uint16Array;
}

function placeholderBurg(): WorldBurg {
  return {
    i: 0,
    name: '',
    cell: 0,
    x: 0,
    y: 0,
    culture: 0,
    state: 0,
    capital: false,
    port: false,
    portWater: 0,
    population: 0,
    size: 'town',
  };
}

/** Capitals first (burg id = future state id), then towns on well-settled land, then ports. */
export function placeBurgs(
  data: WorldBiomeData,
  ranking: PopulationRanking,
  cultureIds: Uint16Array,
  options: WorldSocietyOptions,
  rng: Rng,
): BurgPlacement {
  const { grid, heights } = data;
  const n = heights.length;
  const { suitability } = ranking;
  const burgIds = new Uint16Array(n);
  const burgs: WorldBurg[] = [placeholderBurg()];

  const populated: number[] = [];
  for (let i = 0; i < n; i++) if (suitability[i] > 0 && cultureIds[i]) populated.push(i);
  if (!populated.length) return { burgs, burgIds };

  const add = (cell: number, capital: boolean): void => {
    const [x, y] = grid.points[cell];
    const i = burgs.length;
    burgs.push({
      i,
      name: burgName(i),
      cell,
      x,
      y,
      culture: cultureIds[cell],
      state: capital ? i : 0,
      capital,
      port: false,
      portWater: 0,
      population: 0,
      size: capital ? 'capital' : 'town',
    });
    burgIds[cell] = i;
  };

  // capitals
  let capitalsNumber = options.statesLimit;
  if (populated.length < capitalsNumber * 10) capitalsNumber = Math.floor(populated.length / 10);
  if (capitalsNumber > 0) {
    const score = new Int16Array(n);
    for (let i = 0; i < n; i++) score[i] = suitability[i] * (0.5 + rng.next() * 0.5);
    const sorted = populated.slice().sort((a, b) => score[b] - score[a] || a - b);
    let spacing = (grid.width + grid.height) / 2 / capitalsNumber;
    let index = new PointIndex(40);
    let placed: number[] = [];
    for (let i = 0; placed.length < capitalsNumber; i++) {
      const cell = sorted[i];
      const [x, y] = grid.points[cell];
      if (!index.hasWithin(x, y, spacing)) {
        placed.push(cell);
        index.add(x, y);
      }
      if (placed.length < capitalsNumber && i === sorted.length - 1) {
        index = new PointIndex(40);
        placed = [];
        i = -1;
        spacing /= 1.2;
      }
    }
    for (const cell of placed) add(cell, true);
  }

  // towns
  const townsNumber = options.townsLimit
    ? Math.min(options.townsLimit, populated.length)
    : Math.round(populated.length / 5 / (n / 10000) ** 0.8);
  const townScore = new Int16Array(n);
  for (let i = 0; i < n; i++) townScore[i] = suitability[i] * gauss(rng, 1, 3, 0, 20, 3);
  const sortedTowns = populated.slice().sort((a, b) => townScore[b] - townScore[a] || a - b);
  const townIndex = new PointIndex(40);
  for (const b of burgs) if (b.i) townIndex.add(b.x, b.y);
  let spacing = (grid.width + grid.height) / 150 / (townsNumber ** 0.7 / 66);
  let added = 0;
  while (added < townsNumber && spacing > 1) {
    for (let k = 0; added < townsNumber && k < sortedTowns.length; k++) {
      const cell = sortedTowns[k];
      if (burgIds[cell]) continue;
      const [x, y] = grid.points[cell];
      const minSpacing = spacing * gauss(rng, 1, 0.3, 0.2, 2, 2);
      if (townIndex.hasWithin(x, y, minSpacing)) continue;
      add(cell, false);
      townIndex.add(x, y);
      added++;
    }
    spacing *= 0.5;
  }

  assignPorts(burgs, data, ranking.harbor);
  return { burgs, burgIds };
}

/** Mark coastal burgs as ports: safe harbours and capital harbours, one per island otherwise,
 *  and only on water bodies with at least two ports (a sea route needs two ends). */
function assignPorts(burgs: WorldBurg[], data: WorldBiomeData, harbor: Uint8Array): void {
  const { featureIds, features, haven, temp, distance } = data;
  interface Candidate {
    burg: WorldBurg;
    land: number;
    preferred: boolean;
  }
  const byWater = new Map<number, Candidate[]>();
  for (const burg of burgs) {
    if (!burg.i || distance[burg.cell] !== 1 || !harbor[burg.cell]) continue;
    const water = featureIds[haven[burg.cell]];
    const feature = features[water];
    if (!feature || feature.cells <= 1) continue; // no navigable water body
    if (temp[burg.cell] <= 0) continue; // frozen
    const preferred = harbor[burg.cell] === 1 || burg.capital;
    const list = byWater.get(water) ?? [];
    list.push({ burg, land: featureIds[burg.cell], preferred });
    byWater.set(water, list);
  }

  const rank = (c: Candidate): number => (c.burg.capital ? -1000 : 0) + harbor[c.burg.cell];
  for (const [water, candidates] of byWater) {
    const promoted = new Set<Candidate>(candidates.filter((c) => c.preferred));
    const byLand = new Map<number, Candidate[]>();
    for (const c of candidates) byLand.set(c.land, [...(byLand.get(c.land) ?? []), c]);
    for (const group of byLand.values()) {
      if (group.some((c) => promoted.has(c))) continue;
      promoted.add(group.reduce((best, c) => (rank(c) < rank(best) ? c : best)));
    }
    if (promoted.size < 2) {
      const rest = candidates.filter((c) => !promoted.has(c)).sort((a, b) => rank(a) - rank(b));
      for (const c of rest) {
        promoted.add(c);
        if (promoted.size >= 2) break;
      }
    }
    if (promoted.size < 2) continue;
    for (const c of promoted) {
      c.burg.port = true;
      c.burg.portWater = water;
    }
  }
}

/** Burg population in thousands from settling suitability, capital bonus and road/sea connectivity. */
export function burgPopulation(
  burg: WorldBurg,
  suitability: Int16Array,
  connectivity: number,
  rng: Rng,
): number {
  let population = suitability[burg.cell] / 5;
  if (burg.capital) population *= 1.5;
  if (connectivity) population *= connectivity;
  population *= gauss(rng, 1, 1, 0.25, 4, 5);
  population += ((burg.i % 100) - (burg.cell % 100)) / 1000;
  return round(Math.max(population, 0.01), 3);
}

/**
 * Size of every burg from its population (thousands, indexed by burg id), following Azgaar's default
 * burg groups: capital, city (at least 5 and in the top 10 %), village (0.1 to 2), hamlet (up to
 * 0.1), else town. Sets `population` (people) and `size` on each burg.
 */
export function assignSizes(burgs: WorldBurg[], populations: number[]): void {
  const live = burgs.filter((b) => b.i);
  const ascending = live.map((b) => populations[b.i]).sort((a, b) => a - b);
  const cityIndex = Math.floor(ascending.length * (1 - CITY_TOP_SHARE));
  for (const burg of live) {
    const p = populations[burg.i];
    burg.population = Math.round(p * PEOPLE_PER_UNIT);
    let size: BurgSize;
    if (burg.capital) size = 'capital';
    else if (p >= CITY_MIN_POPULATION && ascending.indexOf(p) >= cityIndex) size = 'city';
    else if (p > HAMLET_MAX_POPULATION && p <= VILLAGE_MAX_POPULATION) size = 'village';
    else if (p <= HAMLET_MAX_POPULATION) size = 'hamlet';
    else size = 'town';
    burg.size = size;
  }
}
