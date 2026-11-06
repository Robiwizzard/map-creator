// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/political/states-generator.ts (createStates, expandStates with getBiomeCost/getHeightCost/
// getRiverCost/getTypeCost, normalize, findNeighbors), commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function on the one world grid; a state grows over land only (Azgaar lets it cross
// water and then own detached islands), so every state is one land-connected region around its
// capital; a final pass hands cells cut off from the capital to a neighbouring state, or to nobody;
// "State N" placeholder names; no forms, colours, diplomacy, campaigns, tax or emblems.
import type { Rng } from '../rng';
import { BIOME_COST } from './population';
import { stateName } from './placeholderNames';
import { clamp, MinQueue, round } from './random';
import type { PopulationRanking } from './population';
import type { WorldSocietyOptions } from './societyOptions';
import {
  SEA_LEVEL,
  type CultureType,
  type WorldBiomeData,
  type WorldBurg,
  type WorldCulture,
  type WorldState,
} from './types';

export interface StatesResult {
  states: WorldState[];
  stateIds: Uint16Array;
}

const neutrals = (): WorldState => ({
  i: 0,
  name: 'Neutrals',
  type: 'Generic',
  capital: 0,
  center: -1,
  culture: 0,
  expansionism: 1,
  cells: 0,
  neighbors: [],
  provinces: [],
});

/** One state per capital, grown over land from the capital by a cost-limited flood. */
export function generateStates(
  data: WorldBiomeData,
  ranking: PopulationRanking,
  cultures: readonly WorldCulture[],
  cultureIds: Uint16Array,
  burgs: WorldBurg[],
  burgIds: Uint16Array,
  options: WorldSocietyOptions,
  rng: Rng,
): StatesResult {
  const { heights, fmgBiome, flux, riverIds, distance } = data;
  const neighbors = data.grid.cells.c;
  const n = heights.length;
  const { suitability } = ranking;
  const stateIds = new Uint16Array(n);
  const states: WorldState[] = [neutrals()];

  for (const burg of burgs) {
    if (!burg.i || !burg.capital) continue;
    const culture = cultures[burg.culture];
    const nomadic = [1, 2, 3, 4].includes(fmgBiome[burg.cell]);
    const type: CultureType = nomadic ? 'Nomadic' : culture.type;
    states.push({
      i: burg.i,
      name: stateName(burg.i),
      type,
      capital: burg.i,
      center: burg.cell,
      culture: burg.culture,
      expansionism: round(rng.next() * options.sizeVariety + 1, 1),
      cells: 0,
      neighbors: [],
      provinces: [],
    });
  }

  const biomeCost = (native: number, biome: number, type: CultureType): number => {
    if (native === biome) return 10;
    if (type === 'Hunting') return BIOME_COST[biome] * 2;
    if (type === 'Nomadic' && biome > 4 && biome < 10) return BIOME_COST[biome] * 3;
    return BIOME_COST[biome];
  };
  const heightCost = (h: number, type: CultureType): number => {
    if (type === 'Highland' && h < 62) return 1100;
    if (type === 'Highland') return 0;
    if (h >= 67) return 2200;
    if (h >= 44) return 300;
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

  const maxCost = (n / 2) * options.growthRate;
  const cost = new Float64Array(n).fill(Infinity);
  const queue = new MinQueue<{ cell: number; state: number; native: number; priority: number }>();
  for (const state of states) {
    if (!state.i) continue;
    stateIds[state.center] = state.i;
    cost[state.center] = 0;
    const native = fmgBiome[cultures[state.culture].center] ?? fmgBiome[state.center];
    queue.push({ cell: state.center, state: state.i, native, priority: 0 }, 0);
  }

  while (queue.length) {
    const { cell, state: s, native, priority } = queue.pop();
    if (priority > cost[cell]) continue;
    const { type, culture, expansionism } = states[s];
    for (const nb of neighbors[cell]) {
      if (heights[nb] < SEA_LEVEL) continue; // states grow over land only
      if (stateIds[nb] && nb === states[stateIds[nb]].center) continue; // keep capital cells
      const populationCost = suitability[nb] ? Math.max(20 - suitability[nb], 0) : 5000;
      const cellCost = Math.max(
        (culture === cultureIds[nb] ? -9 : 100) +
          populationCost +
          biomeCost(native, fmgBiome[nb], type) +
          heightCost(heights[nb], type) +
          riverCost(nb, type) +
          typeCost(distance[nb], type),
        0,
      );
      const total = priority + 10 + cellCost / expansionism;
      if (total > maxCost || total >= cost[nb]) continue;
      stateIds[nb] = s;
      cost[nb] = total;
      queue.push({ cell: nb, state: s, native, priority: total }, total);
    }
  }
  normalizeStates(stateIds, heights, neighbors, burgIds, burgs);
  enforceContiguity(stateIds, states, heights, neighbors);

  for (const burg of burgs) if (burg.i) burg.state = stateIds[burg.cell];
  for (let i = 0; i < n; i++) if (heights[i] >= SEA_LEVEL) states[stateIds[i]].cells++;
  findNeighbors(states, stateIds, heights, neighbors);
  return { states, stateIds };
}

/** Smooth ragged borders: a cell with two or more foreign neighbours and few friendly ones switches. */
function normalizeStates(
  stateIds: Uint16Array,
  heights: Uint8Array,
  neighbors: number[][],
  burgIds: Uint16Array,
  burgs: WorldBurg[],
): void {
  for (let i = 0; i < stateIds.length; i++) {
    if (heights[i] < SEA_LEVEL || burgIds[i]) continue; // do not overwrite burgs
    if (neighbors[i].some((c) => burgs[burgIds[c]].capital)) continue; // nor cells near a capital
    const land = neighbors[i].filter((c) => heights[c] >= SEA_LEVEL);
    const adversaries = land.filter((c) => stateIds[c] !== stateIds[i]);
    if (adversaries.length < 2) continue;
    const buddies = land.filter((c) => stateIds[c] === stateIds[i]);
    if (buddies.length > 2) continue;
    if (adversaries.length <= buddies.length) continue;
    stateIds[i] = stateIds[adversaries[0]];
  }
}

/**
 * Every state cell must connect to its capital over land cells of the same state. Cells cut off
 * (by the flood or by smoothing) go to a neighbouring state that is connected, or to nobody.
 */
function enforceContiguity(
  stateIds: Uint16Array,
  states: readonly WorldState[],
  heights: Uint8Array,
  neighbors: number[][],
): void {
  const n = stateIds.length;
  for (let pass = 0; pass < n; pass++) {
    const reached = new Uint8Array(n);
    for (const state of states) {
      if (!state.i) continue;
      const stack = [state.center];
      reached[state.center] = 1;
      while (stack.length) {
        const cell = stack.pop() as number;
        for (const nb of neighbors[cell]) {
          if (reached[nb] || heights[nb] < SEA_LEVEL || stateIds[nb] !== state.i) continue;
          reached[nb] = 1;
          stack.push(nb);
        }
      }
    }
    const orphans: number[] = [];
    for (let i = 0; i < n; i++) if (stateIds[i] && !reached[i]) orphans.push(i);
    if (!orphans.length) return;
    let progress = false;
    for (const cell of orphans) {
      const votes = new Map<number, number>();
      for (const nb of neighbors[cell]) {
        if (heights[nb] < SEA_LEVEL || !stateIds[nb] || !reached[nb]) continue;
        votes.set(stateIds[nb], (votes.get(stateIds[nb]) ?? 0) + 1);
      }
      let best = 0;
      let bestVotes = 0;
      for (const [state, count] of votes) {
        if (count > bestVotes) {
          best = state;
          bestVotes = count;
        }
      }
      if (best) {
        stateIds[cell] = best;
        reached[cell] = 1;
        progress = true;
      }
    }
    if (!progress) {
      for (const cell of orphans) stateIds[cell] = 0;
      return;
    }
  }
}

function findNeighbors(
  states: WorldState[],
  stateIds: Uint16Array,
  heights: Uint8Array,
  neighbors: number[][],
): void {
  const sets = states.map(() => new Set<number>());
  for (let i = 0; i < stateIds.length; i++) {
    if (heights[i] < SEA_LEVEL) continue;
    for (const nb of neighbors[i]) {
      if (heights[nb] >= SEA_LEVEL && stateIds[nb] !== stateIds[i])
        sets[stateIds[i]].add(stateIds[nb]);
    }
  }
  states.forEach((state, k) => {
    state.neighbors = [...sets[k]].filter((s) => s !== 0 || k !== 0).sort((a, b) => a - b);
  });
}
