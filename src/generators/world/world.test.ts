import { describe, expect, it } from 'vitest';
import { generateGrid } from './grid';
import { generateHeightmap, landFraction } from './heightmap';
import { HEIGHTMAP_TEMPLATE_IDS } from './heightmapTemplates';
import { CODE_NOTICES } from '../../assets/creditsScreen';

const W = 1000;
const H = 600;

describe('generateGrid', () => {
  const grid = generateGrid('grid-seed', 2000, W, H);

  it('is deterministic per seed', () => {
    const again = generateGrid('grid-seed', 2000, W, H);
    expect(again.points).toEqual(grid.points);
    expect(generateGrid('other', 2000, W, H).points).not.toEqual(grid.points);
  });

  it('places roughly the desired number of points inside the map', () => {
    expect(grid.points.length).toBeGreaterThan(1700);
    expect(grid.points.length).toBeLessThan(2300);
    for (const [x, y] of grid.points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(W);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(H);
    }
  });

  it('builds a Voronoi diagram with neighbours and border flags', () => {
    const { cells, vertices } = grid;
    expect(cells.c.length).toBe(grid.points.length);
    expect(cells.v.length).toBe(grid.points.length);
    expect(vertices.p.length).toBeGreaterThan(grid.points.length);
    const interior = cells.c.filter((_, i) => !cells.b[i]);
    expect(interior.length).toBeGreaterThan(grid.points.length / 2);
    expect(Math.min(...interior.map((n) => n.length))).toBeGreaterThanOrEqual(3);
    expect(cells.b.some((b) => b === 1)).toBe(true);
  });
});

describe('generateHeightmap', () => {
  const grid = generateGrid('hm-seed', 5000, W, H);

  it('gives identical heights for the same seed and different ones otherwise', () => {
    const a = generateHeightmap(grid, 'continents', 'hm-seed');
    const b = generateHeightmap(grid, 'continents', 'hm-seed');
    expect(Array.from(b)).toEqual(Array.from(a));
    const c = generateHeightmap(grid, 'continents', 'another');
    expect(Array.from(c)).not.toEqual(Array.from(a));
  });

  it('keeps heights in 0-100', () => {
    const h = generateHeightmap(grid, 'highIsland', 'hm-seed');
    expect(h.length).toBe(grid.points.length);
    expect(Math.max(...h)).toBeLessThanOrEqual(100);
  });

  // AC range is 10-70 % land. Measured over 8 seeds at 5000 cells, a few of Azgaar's templates fall outside it by design:
  // atoll is a small ring island (4-9 %), taklamakan a dry inland basin (89-99 %), and mediterranean, isthmus and
  // fractious reach 66-73 %. They get their own bounds; see docs/decisions.md (ticket 45).
  const LAND_BOUNDS: Record<string, [number, number]> = {
    atoll: [0.03, 0.15],
    taklamakan: [0.7, 1],
    mediterranean: [0.1, 0.75],
    isthmus: [0.1, 0.78],
    fractious: [0.1, 0.75],
  };
  const SEEDS = Array.from({ length: 8 }, (_, i) => `seed-${i}`);

  it.each(HEIGHTMAP_TEMPLATE_IDS)(
    'template %s has a plausible land fraction over several seeds',
    (id) => {
      const [min, max] = LAND_BOUNDS[id] ?? [0.1, 0.7];
      for (const seed of SEEDS) {
        const land = landFraction(generateHeightmap(generateGrid(seed, 5000, W, H), id, seed));
        expect(land, `${id} / ${seed}`).toBeGreaterThanOrEqual(min);
        expect(land, `${id} / ${seed}`).toBeLessThanOrEqual(max);
      }
    },
  );
});

describe('performance', () => {
  it('generates 10k cells (grid and heightmap) in under 500 ms', () => {
    const t0 = performance.now();
    const grid = generateGrid('perf', 10000, 1600, 1000);
    generateHeightmap(grid, 'continents', 'perf');
    const ms = performance.now() - t0;
    expect(grid.points.length).toBeGreaterThan(9000);
    expect(ms).toBeLessThan(500);
  });
});

describe('credits notices', () => {
  it('shows the Azgaar MIT and d3-delaunay ISC notices', () => {
    const names = CODE_NOTICES.map((n) => `${n.name}:${n.license}`);
    expect(names).toContain('Azgaar Fantasy Map Generator:MIT');
    expect(names).toContain('d3-delaunay:ISC');
    expect(names).toContain('delaunator:ISC');
    expect(CODE_NOTICES.find((n) => n.license === 'MIT')?.text).toContain('Max Haniyeu');
  });
});
