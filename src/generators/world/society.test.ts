import { describe, expect, it } from 'vitest';
import { SETTLEMENT_SIZES } from '../settlement/settlementStructure';
import { BIOME_HABITABILITY } from './population';
import { HEIGHTMAP_TEMPLATE_IDS } from './heightmapTemplates';
import { generateWorld } from './pipeline';
import { SEA_LEVEL, type WorldSocietyData } from './types';

const SEEDS = ['one', 'two'];
const CELLS = 3000;

const worlds: { template: string; seed: string; world: WorldSocietyData }[] = [];
for (const template of HEIGHTMAP_TEMPLATE_IDS) {
  for (const seed of SEEDS) {
    worlds.push({
      template,
      seed,
      world: generateWorld(seed, { template, cellsDesired: CELLS, width: 1000, height: 600 }),
    });
  }
}

const isLand = (w: WorldSocietyData, cell: number): boolean => w.heights[cell] >= SEA_LEVEL;

/** Cells reachable from `start` over cells passing `pass`, using only the grid adjacency. */
function flood(w: WorldSocietyData, start: number, pass: (c: number) => boolean): Set<number> {
  const seen = new Set<number>([start]);
  const stack = [start];
  while (stack.length) {
    const cell = stack.pop() as number;
    for (const nb of w.grid.cells.c[cell]) {
      if (!seen.has(nb) && pass(nb)) {
        seen.add(nb);
        stack.push(nb);
      }
    }
  }
  return seen;
}

/** The grid cell whose point is nearest to (x, y), found by brute force. */
function nearestCell(w: WorldSocietyData, x: number, y: number): number {
  let best = 0;
  let bestD = Infinity;
  w.grid.points.forEach(([px, py], i) => {
    const d = (px - x) ** 2 + (py - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

describe('burgs', () => {
  it('lie on land, one per cell, with sizes from the app vocabulary', () => {
    for (const { template, seed, world: w } of worlds) {
      const where = `${template}/${seed}`;
      expect(w.burgs.length, where).toBeGreaterThan(5);
      const cells = new Set<number>();
      for (const b of w.burgs) {
        if (!b.i) continue;
        const cell = nearestCell(w, b.x, b.y);
        expect(isLand(w, cell), `${where} burg ${b.i} on land`).toBe(true);
        expect(cell, `${where} burg ${b.i} position`).toBe(b.cell);
        expect(cells.has(b.cell), `${where} burg ${b.i} shares a cell`).toBe(false);
        cells.add(b.cell);
        expect(w.burgIds[b.cell]).toBe(b.i);
        expect(SETTLEMENT_SIZES).toContain(b.size);
        expect(b.name).toMatch(/^Burg \d+$/);
      }
    }
  });

  it('are capital exactly when they are a capital, and sizes follow the population', () => {
    for (const { template, seed, world: w } of worlds) {
      for (const b of w.burgs) {
        if (!b.i) continue;
        const where = `${template}/${seed} burg ${b.i}`;
        expect(b.size === 'capital', where).toBe(b.capital);
        if (b.size === 'hamlet') expect(b.population, where).toBeLessThanOrEqual(100);
        if (b.size === 'village') {
          expect(b.population, where).toBeGreaterThan(100);
          expect(b.population, where).toBeLessThanOrEqual(2000);
        }
        if (b.size === 'city') expect(b.population, where).toBeGreaterThanOrEqual(5000);
        if (b.size === 'town') expect(b.population, where).toBeGreaterThan(2000);
      }
    }
  });

  it('make ports only on the coast, with a water cell of their water body next to them', () => {
    for (const { template, seed, world: w } of worlds) {
      for (const b of w.burgs) {
        if (!b.i || !b.port) continue;
        const where = `${template}/${seed} burg ${b.i}`;
        const water = w.grid.cells.c[b.cell].filter((c) => !isLand(w, c));
        expect(water.length, where).toBeGreaterThan(0);
        expect(
          water.some((c) => w.featureIds[c] === b.portWater),
          where,
        ).toBe(true);
      }
    }
  });
});

describe('cultures', () => {
  it('start at a land cell of their own and grow only on land', () => {
    for (const { template, seed, world: w } of worlds) {
      const where = `${template}/${seed}`;
      expect(w.cultures.length, where).toBeGreaterThan(1);
      for (const c of w.cultures) {
        if (!c.i) continue;
        expect(w.cultureIds[c.center], where).toBe(c.i);
        expect(isLand(w, c.center), where).toBe(true);
      }
      w.cultureIds.forEach((id, cell) => {
        if (id) expect(isLand(w, cell)).toBe(true);
      });
    }
  });
});

describe('states', () => {
  it('have exactly one capital, on their own land, and every capital has a state', () => {
    for (const { template, seed, world: w } of worlds) {
      const where = `${template}/${seed}`;
      const capitals = w.burgs.filter((b) => b.i && b.capital);
      expect(w.states.length - 1, where).toBe(capitals.length);
      for (const s of w.states) {
        if (!s.i) continue;
        const own = capitals.filter((b) => b.state === s.i);
        expect(own.length, `${where} state ${s.i}`).toBe(1);
        expect(w.stateIds[own[0].cell], `${where} state ${s.i}`).toBe(s.i);
        expect(own[0].i).toBe(s.capital);
        expect(s.name).toMatch(/^State \d+$/);
      }
    }
  });

  it('are land regions connected to their capital, and burgs take the state of their cell', () => {
    for (const { template, seed, world: w } of worlds) {
      const where = `${template}/${seed}`;
      const count = new Map<number, number>();
      w.stateIds.forEach((id, cell) => {
        if (!id) return;
        expect(isLand(w, cell), `${where} state on water`).toBe(true);
        count.set(id, (count.get(id) ?? 0) + 1);
      });
      for (const s of w.states) {
        if (!s.i) continue;
        const reach = flood(w, s.center, (c) => isLand(w, c) && w.stateIds[c] === s.i);
        expect(reach.size, `${where} state ${s.i} contiguous`).toBe(count.get(s.i));
        expect(s.cells).toBe(count.get(s.i));
      }
      for (const b of w.burgs) if (b.i) expect(b.state).toBe(w.stateIds[b.cell]);
    }
  });

  it('are many, and their neighbour lists are symmetric', () => {
    for (const { template, seed, world: w } of worlds) {
      const where = `${template}/${seed}`;
      expect(w.states.length - 1, where).toBeGreaterThanOrEqual(8);
      for (const s of w.states) {
        for (const o of s.neighbors) {
          if (s.i && o) expect(w.states[o].neighbors, where).toContain(s.i);
        }
      }
    }
  });
});

describe('provinces', () => {
  it('lie inside one state each, and every cell of a provincial state has one', () => {
    for (const { template, seed, world: w } of worlds) {
      const where = `${template}/${seed}`;
      w.provinceIds.forEach((p, cell) => {
        if (!p) return;
        expect(w.stateIds[cell], `${where} province ${p}`).toBe(w.provinces[p].state);
      });
      for (const s of w.states) {
        if (!s.i || !s.provinces.length) continue;
        w.stateIds.forEach((id, cell) => {
          if (id === s.i) expect(w.provinceIds[cell], `${where} state ${s.i}`).not.toBe(0);
        });
      }
      expect(w.provinces.length, where).toBeGreaterThan(5);
    }
  });
});

describe('routes', () => {
  it('are chains of adjacent cells, land routes on land and sea routes between ports', () => {
    for (const { template, seed, world: w } of worlds) {
      const where = `${template}/${seed}`;
      expect(w.routes.length, where).toBeGreaterThan(3);
      for (const r of w.routes) {
        expect(r.cells.length, `${where} route ${r.i}`).toBeGreaterThanOrEqual(2);
        for (let k = 0; k + 1 < r.cells.length; k++) {
          expect(w.grid.cells.c[r.cells[k]], `${where} route ${r.i} step ${k}`).toContain(
            r.cells[k + 1],
          );
        }
        if (r.group === 'searoutes') {
          const ends = [r.cells[0], r.cells[r.cells.length - 1]];
          r.cells
            .slice(1, -1)
            .forEach((c) => expect(isLand(w, c), `${where} sea route on land`).toBe(false));
          for (const end of ends) {
            // an end is a port, or a water cell where it joins another sea route
            if (isLand(w, end)) expect(w.burgs[w.burgIds[end]].port, `${where} sea end`).toBe(true);
          }
        } else {
          r.cells.forEach((c) => expect(isLand(w, c), `${where} ${r.group} on water`).toBe(true));
        }
      }
    }
  });

  it('connect the burgs of each landmass, and the ports belong to sea routes', () => {
    for (const { template, seed, world: w } of worlds) {
      const where = `${template}/${seed}`;
      const link = new Map<number, Set<number>>();
      const add = (a: number, b: number): void => {
        link.set(a, (link.get(a) ?? new Set()).add(b));
        link.set(b, (link.get(b) ?? new Set()).add(a));
      };
      for (const r of w.routes) {
        if (r.group === 'searoutes') continue;
        for (let k = 0; k + 1 < r.cells.length; k++) add(r.cells[k], r.cells[k + 1]);
      }
      const reach = (start: number): Set<number> => {
        const seen = new Set([start]);
        const stack = [start];
        while (stack.length) {
          const c = stack.pop() as number;
          for (const nb of link.get(c) ?? []) {
            if (!seen.has(nb)) {
              seen.add(nb);
              stack.push(nb);
            }
          }
        }
        return seen;
      };
      // regions of walkable land (habitable biome), found by flooding, not from the feature bookkeeping
      const done = new Set<number>();
      let landmasses = 0;
      let connectedMasses = 0;
      for (const b of w.burgs) {
        if (!b.i || done.has(b.cell)) continue;
        const mass = flood(w, b.cell, (c) => isLand(w, c) && BIOME_HABITABILITY[w.fmgBiome[c]] > 0);
        const onMass = w.burgs.filter((o) => o.i && mass.has(o.cell));
        onMass.forEach((o) => done.add(o.cell));
        if (onMass.length < 2) continue;
        landmasses++;
        const reached = reach(onMass[0].cell);
        if (onMass.every((o) => reached.has(o.cell))) connectedMasses++;
      }
      if (landmasses) {
        expect(
          connectedMasses / landmasses,
          `${where} landmasses connected`,
        ).toBeGreaterThanOrEqual(0.8);
      }
      const ports = w.burgs.filter((b) => b.i && b.port);
      const sea = new Set(w.routes.filter((r) => r.group === 'searoutes').flatMap((r) => r.cells));
      const linked = ports.filter((p) => sea.has(p.cell)).length;
      if (ports.length) expect(linked / ports.length, `${where} ports`).toBeGreaterThan(0.8);
    }
  });
});

describe('labels', () => {
  it('put every state, province and water body label inside its own region', () => {
    for (const { template, seed, world: w } of worlds) {
      const where = `${template}/${seed}`;
      const kinds = new Set(w.labels.map((l) => l.kind));
      const hasWater = w.heights.some((h) => h < SEA_LEVEL);
      expect([...kinds].sort(), where).toEqual(
        hasWater ? ['province', 'state', 'water'] : ['province', 'state'],
      );
      for (const l of w.labels) {
        const cell = nearestCell(w, l.x, l.y);
        expect(cell, `${where} ${l.kind} ${l.id}`).toBe(l.cell);
        if (l.kind === 'state') expect(w.stateIds[cell]).toBe(l.id);
        if (l.kind === 'province') expect(w.provinceIds[cell]).toBe(l.id);
        if (l.kind === 'water') {
          expect(isLand(w, cell)).toBe(false);
          expect(w.featureIds[cell]).toBe(l.id);
        }
      }
      expect(w.labels.filter((l) => l.kind === 'state').length).toBe(
        w.states.filter((s) => s.i && s.cells).length,
      );
    }
  });
});

describe('generateWorld', () => {
  it('is deterministic per seed and differs between seeds', () => {
    const o = { template: 'continents' as const, cellsDesired: 2000, width: 1000, height: 600 };
    const a = generateWorld('same', o);
    const b = generateWorld('same', o);
    expect(b.burgs).toEqual(a.burgs);
    expect(b.routes).toEqual(a.routes);
    expect(Array.from(b.stateIds)).toEqual(Array.from(a.stateIds));
    expect(generateWorld('other', o).burgs).not.toEqual(a.burgs);
  });

  it('runs end to end at the default cell count in under 3 seconds', () => {
    for (const seed of ['speed-a', 'speed-b']) {
      const start = performance.now();
      const w = generateWorld(seed);
      const seconds = (performance.now() - start) / 1000;
      expect(w.grid.points.length).toBeGreaterThan(9000);
      expect(w.burgs.length).toBeGreaterThan(100);
      expect(seconds, seed).toBeLessThan(3);
    }
  });

  it('handles a world with almost no land without crashing', () => {
    const w = generateWorld('dry', {
      template: 'atoll',
      cellsDesired: 600,
      width: 400,
      height: 300,
    });
    expect(w.states.length).toBeGreaterThanOrEqual(1);
    expect(w.burgs.length).toBeGreaterThanOrEqual(1);
  });
});
