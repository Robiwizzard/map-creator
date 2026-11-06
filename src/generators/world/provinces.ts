// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/political/provinces-generator.ts (generate: province centres from state burgs, cost
// flood, shape justification, "wild" provinces for cells left over), commit
// 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function on the one world grid; provinces grow over land of their state only (no
// coastal water), so each one is land-connected; "Province N" placeholder names; no forms, colours,
// colonies, islands naming or emblems.
import type { Rng } from '../rng';
import { provinceName } from './placeholderNames';
import { gauss, MinQueue } from './random';
import type { WorldSocietyOptions } from './societyOptions';
import {
  SEA_LEVEL,
  type WorldBiomeData,
  type WorldBurg,
  type WorldProvince,
  type WorldState,
} from './types';

export interface ProvincesResult {
  provinces: WorldProvince[];
  provinceIds: Uint16Array;
}

/** Split every state with at least two burgs into provinces grown from its biggest burgs. */
export function generateProvinces(
  data: WorldBiomeData,
  states: WorldState[],
  stateIds: Uint16Array,
  burgs: WorldBurg[],
  burgIds: Uint16Array,
  options: WorldSocietyOptions,
  rng: Rng,
): ProvincesResult {
  const { heights } = data;
  const neighbors = data.grid.cells.c;
  const n = heights.length;
  const provinceIds = new Uint16Array(n);
  const provinces: WorldProvince[] = [{ i: 0, state: 0, center: -1, burg: 0, name: '', cells: 0 }];
  const ratio = options.provincesRatio;
  const maxGrowth = ratio === 100 ? 1000 : gauss(rng, 20, 5, 5, 100) * ratio ** 0.5;

  const newProvince = (state: number, center: number, burg: number): number => {
    const i = provinces.length;
    provinces.push({ i, state, center, burg, name: provinceName(i), cells: 0 });
    states[state].provinces.push(i);
    return i;
  };

  // province centres: capitals first, then the most populous burgs
  for (const state of states) {
    if (!state.i) continue;
    const stateBurgs = burgs
      .filter((b) => b.i && b.state === state.i)
      .map((burg) => ({ burg, score: burg.population * gauss(rng, 1, 0.2, 0.5, 1.5, 3) }))
      .sort((a, b) => Number(b.burg.capital) - Number(a.burg.capital) || b.score - a.score)
      .map((b) => b.burg);
    if (stateBurgs.length < 2) continue; // at least 2 provinces are required
    const count = Math.max(Math.ceil((stateBurgs.length * ratio) / 100), 2);
    for (let k = 0; k < count; k++) newProvince(state.i, stateBurgs[k].cell, stateBurgs[k].i);
  }

  // expand them
  const cost = new Float64Array(n).fill(Infinity);
  const queue = new MinQueue<{ cell: number; province: number; state: number; priority: number }>();
  for (const p of provinces) {
    if (!p.i) continue;
    provinceIds[p.center] = p.i;
    cost[p.center] = 0;
    queue.push({ cell: p.center, province: p.i, state: p.state, priority: 0 }, 0);
  }
  while (queue.length) {
    const { cell, province, state, priority } = queue.pop();
    if (priority > cost[cell]) continue;
    for (const nb of neighbors[cell]) {
      if (heights[nb] < SEA_LEVEL || stateIds[nb] !== state) continue;
      if (provinces[province].center === nb) continue;
      const elevation = heights[nb] >= 70 ? 100 : heights[nb] >= 50 ? 30 : 10;
      const total = priority + elevation;
      if (total > maxGrowth || total >= cost[nb]) continue;
      provinceIds[nb] = province;
      cost[nb] = total;
      queue.push({ cell: nb, province, state, priority: total }, total);
    }
  }

  // justify province shapes a bit
  for (let i = 0; i < n; i++) {
    if (burgIds[i] || heights[i] < SEA_LEVEL || !stateIds[i]) continue;
    const around = neighbors[i]
      .filter((c) => stateIds[c] === stateIds[i])
      .map((c) => provinceIds[c]);
    const adversaries = around.filter((p) => p !== provinceIds[i]);
    if (adversaries.length < 2) continue;
    const buddies = around.filter((p) => p === provinceIds[i]).length;
    if (buddies > 2) continue;
    const competitors = adversaries.map((p) => adversaries.filter((v) => v === p).length);
    const maxBuddies = Math.max(...competitors);
    if (buddies >= maxBuddies) continue;
    provinceIds[i] = adversaries[competitors.indexOf(maxBuddies)];
  }

  // "wild" provinces for the land of provincial states that no province reached
  const leftover: number[] = [];
  for (let i = 0; i < n; i++) if (stateIds[i] && !provinceIds[i]) leftover.push(i);
  for (const state of states) {
    if (!state.i || !state.provinces.length) continue;
    const mine = leftover.filter((i) => stateIds[i] === state.i);
    for (const start of mine) {
      if (provinceIds[start]) continue;
      const burg = burgIds[start];
      const province = newProvince(state.i, start, burg);
      provinceIds[start] = province;
      const wildCost = new Map<number, number>([[start, 0]]);
      const q = new MinQueue<{ cell: number; priority: number }>();
      q.push({ cell: start, priority: 0 }, 0);
      while (q.length) {
        const { cell, priority } = q.pop();
        if (priority > (wildCost.get(cell) ?? Infinity)) continue;
        for (const nb of neighbors[cell]) {
          if (provinceIds[nb] || heights[nb] < SEA_LEVEL || stateIds[nb] !== state.i) continue;
          const total = priority + 3;
          if (total > maxGrowth || total >= (wildCost.get(nb) ?? Infinity)) continue;
          provinceIds[nb] = province;
          wildCost.set(nb, total);
          q.push({ cell: nb, priority: total }, total);
        }
      }
    }
  }

  for (let i = 0; i < n; i++) if (provinceIds[i]) provinces[provinceIds[i]].cells++;
  return { provinces, provinceIds };
}
