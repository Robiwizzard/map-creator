import { describe, expect, it } from 'vitest';
import { FMG_TO_APP_BIOME, WORLD_BIOMES, biomeIndex } from './biomes';
import { HEIGHTMAP_TEMPLATE_IDS } from './heightmapTemplates';
import { generatePhysicalWorld } from './pipeline';
import { SEA_LEVEL, type WorldBiomeData } from './types';

const W = 1000;
const H = 600;
const CELLS = 3000;
const SEEDS = ['alpha', 'bravo', 'charlie'];

const worlds: { template: string; seed: string; world: WorldBiomeData }[] = [];
for (const template of HEIGHTMAP_TEMPLATE_IDS) {
  for (const seed of SEEDS) {
    worlds.push({ template, seed, world: generatePhysicalWorld(seed, template, CELLS, W, H) });
  }
}

/** Walk every river over the output only: adjacency, heights, and where it ends. */
function checkRivers(world: WorldBiomeData): string[] {
  const problems: string[] = [];
  const { grid, heights, flowHeights, featureIds, features, rivers } = world;
  const neighbors = grid.cells.c;
  const isWater = (c: number): boolean => heights[c] < SEA_LEVEL;
  const isLake = (c: number): boolean => isWater(c) && features[featureIds[c]].type === 'lake';

  for (const river of rivers) {
    const cells = river.cells;
    if (cells.length < 3) problems.push(`river ${river.i}: fewer than 3 cells`);
    for (let k = 0; k < cells.length - 1; k++) {
      const a = cells[k];
      const b = cells[k + 1];
      if (a < 0) {
        problems.push(`river ${river.i}: -1 before the end`);
        continue;
      }
      if (b < 0) {
        if (!grid.cells.b[a]) problems.push(`river ${river.i}: leaves the map away from the edge`);
        continue;
      }
      if (isLake(a) && isLake(b) && featureIds[a] === featureIds[b]) continue; // through a lake
      if (!neighbors[a].includes(b)) {
        problems.push(`river ${river.i}: ${a} -> ${b} not adjacent`);
        continue;
      }
      if (isWater(a)) {
        if (!isLake(a) || isWater(b)) problems.push(`river ${river.i}: bad step out of water ${a}`);
        continue; // a lake outlet leaves the lake surface
      }
      const to = isWater(b) ? heights[b] : flowHeights[b];
      if (!(to < flowHeights[a])) {
        problems.push(`river ${river.i}: ${a} -> ${b} does not go downhill`);
      }
      // on the heights that are drawn (the filled surface, as in Azgaar) a river never climbs
      if (!isWater(b) && heights[b] > heights[a]) {
        problems.push(`river ${river.i}: ${a} -> ${b} climbs the heights`);
      }
    }
  }

  // every river must end, directly or through the rivers it joins, in ocean, lake, or (AC3
  // exception, see docs/decisions.md) the map edge, and its mouth is its last land cell
  const ends = new Map<number, boolean>();
  const terminates = (id: number, seen: Set<number>): boolean => {
    const known = ends.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return false;
    seen.add(id);
    const river = rivers.find((r) => r.i === id);
    if (!river) return false;
    const last = river.cells[river.cells.length - 1];
    let ok: boolean;
    if (last < 0)
      ok = true; // allowed ending: leaves the map (only from a border cell, checked above)
    else if (isWater(last)) ok = true;
    else {
      ok = rivers.some(
        (other) =>
          other.i !== id &&
          other.cells.slice(0, -1).includes(last) &&
          terminates(other.i, new Set(seen)),
      );
    }
    ends.set(id, ok);
    return ok;
  };
  for (const river of rivers) {
    if (!terminates(river.i, new Set())) problems.push(`river ${river.i}: never reaches water`);
  }
  for (const river of rivers) {
    if (isWater(river.mouth)) problems.push(`river ${river.i}: mouth ${river.mouth} is water`);
  }
  return problems;
}

describe('world physical pipeline', () => {
  it('builds oceans, lakes and islands covering every cell', () => {
    for (const { template, seed, world } of worlds) {
      const where = `${template}/${seed}`;
      for (let c = 0; c < world.heights.length; c++) {
        const f = world.features[world.featureIds[c]];
        expect(f, where).toBeDefined();
        expect(f.land, where).toBe(world.heights[c] >= SEA_LEVEL);
      }
      for (const f of world.features.slice(1)) {
        if (f.type === 'lake') expect(f.border, where).toBe(false);
        if (f.type === 'ocean') expect(f.border, where).toBe(true);
      }
    }
  });

  it('has a coast distance field: 1 on land coast, -1 on water coast', () => {
    const { world } = worlds[0];
    const { distance, heights, grid } = world;
    for (let c = 0; c < heights.length; c++) {
      const touchesOther = grid.cells.c[c].some(
        (n) => heights[n] >= SEA_LEVEL !== heights[c] >= SEA_LEVEL,
      );
      if (heights[c] >= SEA_LEVEL) expect(distance[c] >= 1).toBe(true);
      else expect(distance[c] <= 0).toBe(true);
      if (touchesOther) expect(Math.abs(distance[c])).toBe(1);
    }
  });

  it('is colder at the poles and with altitude, and rains somewhere', () => {
    for (const { template, seed, world } of worlds) {
      const where = `${template}/${seed}`;
      const { grid, temp, prec, heights } = world;
      const rowMean = (row: number): number => {
        let s = 0;
        for (let x = 0; x < grid.cellsX; x++) s += temp[row * grid.cellsX + x];
        return s / grid.cellsX;
      };
      const mid = Math.floor(grid.cellsY / 2);
      expect(rowMean(mid), where).toBeGreaterThan(rowMean(0));
      expect(rowMean(mid), where).toBeGreaterThan(rowMean(grid.cellsY - 1));
      // a map with no sea (taklamakan) can be completely dry
      if (heights.some((h) => h < SEA_LEVEL)) {
        expect(
          prec.reduce((a, b) => a + b, 0),
          where,
        ).toBeGreaterThan(0);
      }
    }
  });

  it('makes rivers that flow downhill (or through lakes) and end in ocean, lake, a confluence or the map edge', () => {
    let total = 0;
    for (const { template, seed, world } of worlds) {
      expect(checkRivers(world), `${template}/${seed}`).toEqual([]);
      total += world.rivers.length;
    }
    expect(total).toBeGreaterThan(worlds.length); // not an empty pass
    const continents = worlds.filter((w) => w.template === 'continents');
    for (const { seed, world } of continents) {
      expect(world.rivers.length, `continents/${seed}`).toBeGreaterThan(0);
    }
  });

  it('keeps lake-outlet rivers going to water (5000 cells, several seeds)', () => {
    const cases: [string, string][] = [
      ['s1', 'pangea'],
      ['s2', 'continents'],
      ['s3', 'archipelago'],
      ['s4', 'mediterranean'],
      ['s5', 'pangea'],
    ];
    for (const [seed, template] of cases) {
      const world = generatePhysicalWorld(seed, template as never, 5000, W, H);
      expect(checkRivers(world), `${template}/${seed}`).toEqual([]);
    }
  });

  it('gives rivers sane data', () => {
    for (const { template, seed, world } of worlds) {
      const ids = new Set(world.rivers.map((r) => r.i));
      for (const r of world.rivers) {
        const where = `${template}/${seed}/${r.i}`;
        expect(ids.has(r.parent), where).toBe(true);
        expect(ids.has(r.basin), where).toBe(true);
        expect(r.length, where).toBeGreaterThan(0);
        expect(r.width, where).toBeGreaterThanOrEqual(0);
        expect(r.cells, where).toContain(r.mouth);
      }
    }
  });

  it('assigns a biome to every cell: water is coast-sea, land never is', () => {
    const seen = new Set<string>();
    const sea = biomeIndex('coast-sea');
    for (const { template, seed, world } of worlds) {
      const where = `${template}/${seed}`;
      for (let c = 0; c < world.biome.length; c++) {
        const b = world.biome[c];
        expect(b, where).toBeLessThan(WORLD_BIOMES.length);
        if (world.heights[c] >= SEA_LEVEL) {
          expect(b, `${where} cell ${c}`).not.toBe(sea);
          seen.add(WORLD_BIOMES[b]);
        } else {
          expect(b, `${where} cell ${c}`).toBe(sea);
        }
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(5);
  });

  it('maps all 13 Azgaar biomes onto the app vocabulary in one table', () => {
    expect(FMG_TO_APP_BIOME).toHaveLength(13);
    for (const b of FMG_TO_APP_BIOME) expect(WORLD_BIOMES).toContain(b);
    expect(FMG_TO_APP_BIOME[0]).toBe('coast-sea');
  });

  it('gives identical output for the same seed and different output for another', () => {
    for (const template of ['continents', 'archipelago', 'volcano'] as const) {
      const a = generatePhysicalWorld('same', template, CELLS, W, H);
      const b = generatePhysicalWorld('same', template, CELLS, W, H);
      expect(Array.from(b.biome)).toEqual(Array.from(a.biome));
      expect(Array.from(b.flux)).toEqual(Array.from(a.flux));
      expect(Array.from(b.prec)).toEqual(Array.from(a.prec));
      expect(b.rivers).toEqual(a.rivers);
      expect(b.features).toEqual(a.features);
      const c = generatePhysicalWorld('other', template, CELLS, W, H);
      expect(Array.from(c.heights)).not.toEqual(Array.from(a.heights));
    }
  });
});
