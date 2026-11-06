// Not a direct port. Azgaar's labels need a pole of inaccessibility of each state, province and
// water body (src/utils/path-utils.ts getPolesOfInaccessibility, which runs polylabel over the
// region outline; src/model/political/states-generator.ts getPoles, provinces-generator.ts getPoles),
// commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9 (MIT, see LICENSE-AZGAAR.txt).
// Changes: no polylabel dependency. The pole is the region cell farthest from the region's edge,
// measured with a shortest-path distance over the cell graph (map edge counts as edge), so the
// anchor is always the centre of a cell inside the region. Text comes from the placeholder names.
import { MinQueue } from './random';
import type { WorldBiomeData, WorldFeature, WorldLabel, WorldProvince, WorldState } from './types';

/** Smallest lake that gets a label, in cells. */
export const MIN_LABELLED_LAKE_CELLS = 5;

/** The cell of `region` that lies deepest inside it (largest distance to the region edge). */
export function poleOfRegion(data: WorldBiomeData, region: readonly number[]): number {
  const { grid } = data;
  const inRegion = new Set(region);
  const neighbors = grid.cells.c;
  const points = grid.points;
  const dist = new Map<number, number>();
  const queue = new MinQueue<number>();
  for (const cell of region) {
    const [x, y] = points[cell];
    let d = Math.min(x, grid.width - x, y, grid.height - y); // distance to the map edge
    for (const nb of neighbors[cell]) {
      if (inRegion.has(nb)) continue;
      const [nx, ny] = points[nb];
      d = Math.min(d, Math.hypot(nx - x, ny - y) / 2);
    }
    dist.set(cell, d);
    queue.push(cell, d);
  }
  while (queue.length) {
    const d = queue.peekKey();
    const cell = queue.pop();
    if (d > (dist.get(cell) as number)) continue;
    const [x, y] = points[cell];
    for (const nb of neighbors[cell]) {
      if (!inRegion.has(nb)) continue;
      const [nx, ny] = points[nb];
      const total = d + Math.hypot(nx - x, ny - y);
      if (total < (dist.get(nb) as number)) {
        dist.set(nb, total);
        queue.push(nb, total);
      }
    }
  }
  let best = region[0];
  let bestDist = -1;
  for (const cell of region) {
    const d = dist.get(cell) as number;
    if (d > bestDist) {
      bestDist = d;
      best = cell;
    }
  }
  return best;
}

function label(
  data: WorldBiomeData,
  kind: WorldLabel['kind'],
  id: number,
  text: string,
  region: readonly number[],
): WorldLabel {
  const cell = poleOfRegion(data, region);
  const [x, y] = data.grid.points[cell];
  return { kind, id, text, cell, x, y };
}

/** Label anchors for every state, every province and every ocean and sizeable lake. */
export function placeLabels(
  data: WorldBiomeData,
  states: readonly WorldState[],
  stateIds: Uint16Array,
  provinces: readonly WorldProvince[],
  provinceIds: Uint16Array,
  waterNames: (feature: WorldFeature) => string,
): WorldLabel[] {
  const n = data.heights.length;
  const byState = new Map<number, number[]>();
  const byProvince = new Map<number, number[]>();
  const byWater = new Map<number, number[]>();
  const push = (map: Map<number, number[]>, key: number, cell: number): void => {
    const list = map.get(key);
    if (list) list.push(cell);
    else map.set(key, [cell]);
  };
  for (let cell = 0; cell < n; cell++) {
    if (stateIds[cell]) push(byState, stateIds[cell], cell);
    if (provinceIds[cell]) push(byProvince, provinceIds[cell], cell);
    const f = data.features[data.featureIds[cell]];
    if (!f.land) push(byWater, f.i, cell);
  }

  const labels: WorldLabel[] = [];
  for (const state of states) {
    const cells = byState.get(state.i);
    if (state.i && cells) labels.push(label(data, 'state', state.i, state.name, cells));
  }
  for (const province of provinces) {
    const cells = byProvince.get(province.i);
    if (province.i && cells) labels.push(label(data, 'province', province.i, province.name, cells));
  }
  for (const [featureId, cells] of byWater) {
    const feature = data.features[featureId];
    if (feature.type === 'lake' && cells.length < MIN_LABELLED_LAKE_CELLS) continue;
    labels.push(label(data, 'water', featureId, waterNames(feature), cells));
  }
  return labels;
}
