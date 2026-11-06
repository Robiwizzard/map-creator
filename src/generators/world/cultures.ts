// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/society/cultures-generator.ts (generate: centre placement, defineCultureType,
// defineCultureExpansionism; expand), commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function on the one world grid; every culture is "Culture N" (no culture sets, name
// bases, colours, codes, shields or locks; ticket 54 adds names) and centres are ranked by
// suitability alone; a centre cell is never taken over by another culture; an island is a land
// feature smaller than 3 % of the cells (Azgaar's "isle" subtype).
import type { Rng } from '../rng';
import { cultureName } from './placeholderNames';
import { BIOME_COST } from './population';
import type { PopulationRanking } from './population';
import type { WorldSocietyOptions } from './societyOptions';
import { biased, clamp, MinQueue, PointIndex, round } from './random';
import { SEA_LEVEL, type CultureType, type WorldBiomeData, type WorldCulture } from './types';

const EXPANSION_BASE: Record<CultureType, number> = {
  Generic: 1,
  Lake: 0.8,
  Naval: 1.5,
  River: 0.9,
  Nomadic: 1.5,
  Hunting: 0.7,
  Highland: 1.2,
};

export interface CultureResult {
  cultures: WorldCulture[];
  cultureIds: Uint16Array;
}

const wildlands = (): WorldCulture => ({
  i: 0,
  name: 'Wildlands',
  center: -1,
  type: 'Generic',
  expansionism: 1,
  cells: 0,
});

/** Place culture centres on the best-settled land and let each culture grow over the land. */
export function generateCultures(
  data: WorldBiomeData,
  ranking: PopulationRanking,
  options: WorldSocietyOptions,
  rng: Rng,
): CultureResult {
  const { grid, heights, fmgBiome, flux, riverIds, distance, haven, featureIds, features } = data;
  const n = heights.length;
  const neighbors = grid.cells.c;
  const { suitability, population, harbor, area } = ranking;
  const cultureIds = new Uint16Array(n);

  const populated: number[] = [];
  for (let i = 0; i < n; i++) if (suitability[i] > 0) populated.push(i);

  let count = options.culturesLimit;
  if (populated.length < count * 25) count = Math.floor(populated.length / 50);
  if (!count) return { cultures: [wildlands()], cultureIds };

  // centre placement
  const sorted = populated.slice().sort((a, b) => suitability[b] - suitability[a] || a - b);
  const maxIndex = Math.floor(sorted.length / 2);
  const centers = new PointIndex(40);
  const picked: number[] = [];
  let spacing = (grid.width + grid.height) / 2 / count;
  for (let k = 0; k < count; k++) {
    let cell = -1;
    for (let attempt = 0; attempt < 100; attempt++) {
      const candidate = sorted[biased(rng, 0, maxIndex, 5)];
      spacing *= 0.9;
      const [x, y] = grid.points[candidate];
      if (!cultureIds[candidate] && !centers.hasWithin(x, y, spacing)) {
        cell = candidate;
        break;
      }
    }
    if (cell < 0) cell = sorted.find((c) => !cultureIds[c]) ?? -1; // spacing exhausted
    if (cell < 0) break;
    cultureIds[cell] = k + 1;
    centers.add(grid.points[cell][0], grid.points[cell][1]);
    picked.push(cell);
  }

  const landCells = features.filter((f) => f.land).reduce((s, f) => s + f.cells, 0);
  const isIsle = (cell: number): boolean => {
    const f = features[featureIds[cell]];
    return f.land && f.cells < n * 0.03 && f.cells < landCells;
  };

  const defineType = (cell: number): CultureType => {
    if (heights[cell] < 70 && [1, 2, 4].includes(fmgBiome[cell])) return 'Nomadic';
    if (heights[cell] > 50) return 'Highland';
    const opposite = features[featureIds[haven[cell]]];
    if (distance[cell] === 1 && opposite.type === 'lake' && opposite.cells > 5) return 'Lake';
    if (
      (harbor[cell] && !(opposite.type === 'lake') && rng.chance(0.1)) ||
      (harbor[cell] === 1 && rng.chance(0.6)) ||
      (isIsle(cell) && rng.chance(0.4))
    )
      return 'Naval';
    if (riverIds[cell] && flux[cell] > 100) return 'River';
    if (distance[cell] > 2 && [3, 7, 8, 9, 10, 12].includes(fmgBiome[cell])) return 'Hunting';
    return 'Generic';
  };

  const cultures: WorldCulture[] = [wildlands()];
  picked.forEach((center, k) => {
    const type = defineType(center);
    const expansionism = round(
      ((rng.next() * options.sizeVariety) / 2 + 1) * EXPANSION_BASE[type],
      1,
    );
    cultures.push({ i: k + 1, name: cultureName(k + 1), center, type, expansionism, cells: 0 });
  });

  // expansion
  const cost = new Float64Array(n).fill(Infinity);
  const maxCost = n * 0.6 * options.growthRate;
  const queue = new MinQueue<{ cell: number; culture: number; priority: number }>();
  for (const c of cultures) {
    if (!c.i) continue;
    cost[c.center] = 0;
    queue.push({ cell: c.center, culture: c.i, priority: 0 }, 0);
  }

  const biomeCost = (c: WorldCulture, biome: number): number => {
    if (fmgBiome[c.center] === biome) return 10;
    if (c.type === 'Hunting') return BIOME_COST[biome] * 5;
    if (c.type === 'Nomadic' && biome > 4 && biome < 10) return BIOME_COST[biome] * 10;
    return BIOME_COST[biome] * 2;
  };
  const heightCost = (cell: number, h: number, type: CultureType): number => {
    const f = features[featureIds[cell]];
    if (type === 'Lake' && f.type === 'lake') return 10;
    if (type === 'Naval' && h < SEA_LEVEL) return area[cell] * 2;
    if (type === 'Nomadic' && h < SEA_LEVEL) return area[cell] * 50;
    if (h < SEA_LEVEL) return area[cell] * 6;
    if (type === 'Highland' && h < 44) return 3000;
    if (type === 'Highland' && h < 62) return 200;
    if (type === 'Highland') return 0;
    if (h >= 67) return 200;
    if (h >= 44) return 30;
    return 0;
  };
  const riverCost = (cell: number, type: CultureType): number => {
    if (type === 'River') return riverIds[cell] ? 0 : 100;
    if (!riverIds[cell]) return 0;
    return clamp(flux[cell] / 10, 20, 100);
  };
  const typeCost = (t: number, type: CultureType): number => {
    if (t === 1) return type === 'Naval' || type === 'Lake' ? 0 : type === 'Nomadic' ? 60 : 20;
    if (t === 2) return type === 'Naval' || type === 'Nomadic' ? 30 : 0;
    if (t !== -1) return type === 'Naval' || type === 'Lake' ? 100 : 0;
    return 0;
  };

  while (queue.length) {
    const { cell, culture, priority } = queue.pop();
    if (priority > cost[cell]) continue; // stale entry
    const c = cultures[culture];
    for (const nb of neighbors[cell]) {
      const cellCost =
        (biomeCost(c, fmgBiome[nb]) +
          (fmgBiome[cell] === fmgBiome[nb] ? 0 : 20) +
          heightCost(nb, heights[nb], c.type) +
          riverCost(nb, c.type) +
          typeCost(distance[nb], c.type)) /
        c.expansionism;
      const total = priority + cellCost;
      if (total > maxCost || total >= cost[nb]) continue;
      if (population[nb] > 0) cultureIds[nb] = culture;
      cost[nb] = total;
      queue.push({ cell: nb, culture, priority: total }, total);
    }
  }

  for (let i = 0; i < n; i++) if (cultureIds[i]) cultures[cultureIds[i]].cells++;
  return { cultures, cultureIds };
}
