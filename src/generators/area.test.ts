import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from '../model/projectStore';
import { createProject } from '../model/projectIO';
import { createMap } from '../model/mapActions';
import { addOpeningCommand, addWallCommand } from '../model/walls';
import { paintFloorCommand } from '../model/floor';
import { cellCenter } from '../editor/grid';
import { parseCellKey } from '../editor/floor';
import type { Grid } from '../model/types';
import { AreaError, polygonArea, polygonAreaFrom, rectArea, selectRoom, wandArea } from './area';
import { insideArea, rectPoly } from './occupancy';
import { GeneratorRun, plainDataCommand, type Generator, type PlainOutput } from './framework';

async function setup(grid: Grid) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  doc.grid = grid;
  const level = doc.levels[0];
  const layerId = level.layers.find((l) => l.type === 'walls')!.id;
  return { s, doc, layerId };
}

const SQUARE: Grid = { type: 'square', size: 5, unit: 'ft' };
const GRIDS: [string, Grid][] = [
  ['square', SQUARE],
  ['hex-flat', { type: 'hex-flat', size: 5, unit: 'ft' }],
  ['hex-pointy', { type: 'hex-pointy', size: 5, unit: 'ft' }],
  ['gridless', { type: 'none', size: 5, unit: 'ft' }],
];

type P = [number, number];

/** 6 wide x 8 tall room with a door in the middle of the top wall. */
async function room(grid: Grid, closed = true) {
  const t = await setup(grid);
  const points: P[] = [
    [2, 2],
    [8, 2],
    [8, 10],
    [2, 10],
  ];
  addWallCommand(t.s, t.doc, { layerId: t.layerId, points, closed }).do();
  addOpeningCommand(t.s, t.doc, { layerId: t.layerId, point: [5, 2], kind: 'door' }).do();
  return t;
}

describe.each(GRIDS)('selectRoom on %s', (_name, grid) => {
  it('returns the room geometry: polygon, edges, one door opening', async () => {
    const { doc } = await room(grid);
    const area = selectRoom(doc.levels[0], grid, [5, 6]);
    expect(Math.abs(polygonArea(area.polygon))).toBeCloseTo(48);
    expect(area.polygon).toHaveLength(4);
    expect(area.bbox).toEqual({ minX: 2, minY: 2, maxX: 8, maxY: 10 });
    // 4 walls, the top one split by the door into wall / door / wall.
    expect(area.boundaryEdges).toHaveLength(6);
    expect(area.boundaryEdges.filter((e) => e.kind === 'door')).toHaveLength(1);
    expect(area.boundaryEdges.filter((e) => e.kind === 'wall')).toHaveLength(5);
    expect(area.openings).toHaveLength(1);
    const o = area.openings[0];
    expect(o.kind).toBe('door');
    expect(o.center[0]).toBeCloseTo(5);
    expect(o.center[1]).toBeCloseTo(2);
    expect(o.inward[1]).toBeCloseTo(1); // into the room (down)
    expect(Math.hypot(o.to[0] - o.from[0], o.to[1] - o.from[1])).toBeCloseTo(1);
    if (grid.type === 'none') expect(area.cells).toEqual([]);
    else {
      expect(area.cells.length).toBeGreaterThan(0);
      for (const k of area.cells) {
        const [x, y] = cellCenter(parseCellKey(k), grid);
        expect(x >= 2 && x <= 8 && y >= 2 && y <= 10).toBe(true);
      }
      // Every cell centre strictly inside the room is included (brute force over a wide range).
      let strict = 0;
      for (let a = -30; a <= 30; a++)
        for (let b = -30; b <= 30; b++) {
          const [x, y] = cellCenter({ a, b }, grid);
          if (x > 2 + 1e-6 && x < 8 - 1e-6 && y > 2 + 1e-6 && y < 10 - 1e-6) strict++;
        }
      expect(area.cells.length).toBeGreaterThanOrEqual(strict);
      expect(area.cells.length).toBeLessThanOrEqual(strict + 20);
      if (grid.type === 'square') expect(area.cells).toHaveLength(48);
    }
  });

  it('says "room not closed" for an unclosed wall and for a click outside', async () => {
    const open = await room(grid, false);
    expect(() => selectRoom(open.doc.levels[0], grid, [5, 6])).toThrow(AreaError);
    expect(() => selectRoom(open.doc.levels[0], grid, [5, 6])).toThrow(/not closed/i);
    const closed = await room(grid);
    expect(() => selectRoom(closed.doc.levels[0], grid, [20, 20])).toThrow(/not closed/i);
  });
});

describe('selectRoom details', () => {
  it('picks the inner room when walls subdivide, and treats pillars as holes', async () => {
    const t = await setup(SQUARE);
    const box: P[] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    addWallCommand(t.s, t.doc, { layerId: t.layerId, points: box, closed: true }).do();
    addWallCommand(t.s, t.doc, {
      layerId: t.layerId,
      points: [
        [4, 0],
        [4, 10],
      ],
    }).do();
    addWallCommand(t.s, t.doc, {
      layerId: t.layerId,
      points: [
        [6, 4],
        [8, 4],
        [8, 6],
        [6, 6],
      ],
      closed: true,
    }).do();
    const level = t.doc.levels[0];
    expect(selectRoom(level, SQUARE, [2, 5]).cells).toHaveLength(40);
    const right = selectRoom(level, SQUARE, [5, 1]);
    expect(right.holes).toHaveLength(1);
    expect(right.cells).toHaveLength(60 - 4);
    expect(right.cells).not.toContain('6,4');
  });

  it('ignores dead-end wall stubs inside a closed room', async () => {
    const t = await setup(SQUARE);
    const box: P[] = [
      [0, 0],
      [4, 0],
      [4, 4],
      [0, 4],
    ];
    addWallCommand(t.s, t.doc, { layerId: t.layerId, points: box, closed: true }).do();
    addWallCommand(t.s, t.doc, {
      layerId: t.layerId,
      points: [
        [0, 2],
        [2, 2],
      ],
    }).do();
    expect(selectRoom(t.doc.levels[0], SQUARE, [3, 3]).cells).toHaveLength(16);
  });
});

describe.each(GRIDS)('draw area on %s', (_name, grid) => {
  it('rectangle and polygon give geometry with no wall edges', () => {
    const r = rectArea([1, 1], [5, 4], grid);
    expect(polygonArea(r.polygon)).toBeCloseTo(12);
    expect(r.boundaryEdges).toHaveLength(4);
    expect(r.boundaryEdges.every((e) => e.kind === 'none')).toBe(true);
    expect(r.openings).toEqual([]);
    if (grid.type === 'square') expect(r.cells).toHaveLength(12);
    if (grid.type === 'none') expect(r.cells).toEqual([]);
    const sq: P[] = [
      [0, 0],
      [0, 4],
      [4, 4],
      [4, 0],
    ];
    expect(polygonArea(polygonAreaFrom(sq, grid).polygon)).toBeCloseTo(16);
    expect(() =>
      polygonAreaFrom(
        [
          [0, 0],
          [1, 1],
        ],
        grid,
      ),
    ).toThrow(AreaError);
  });
});

describe('magic wand', () => {
  it('picks a connected run of painted floor cells (square and hex)', async () => {
    for (const grid of [GRIDS[0][1], GRIDS[1][1]]) {
      const t = await setup(grid);
      const floorLayer = t.doc.levels[0].layers.find((l) => l.type === 'floor')!;
      paintFloorCommand(t.s, t.doc, {
        layerId: floorLayer.id,
        cells: ['0,0', '1,0', '2,0', '10,10'],
        fill: { color: '#999999' },
      }).do();
      const level = t.doc.levels[0];
      const a = wandArea(level, grid, cellCenter({ a: 0, b: 0 }, grid));
      expect([...a.cells].sort()).toEqual(['0,0', '1,0', '2,0']);
      expect(polygonArea(a.polygon)).toBeGreaterThan(0);
      expect(() => wandArea(level, grid, cellCenter({ a: 5, b: 5 }, grid))).toThrow(/floor/i);
    }
  });

  it('is not available without a grid', async () => {
    const t = await setup(GRIDS[3][1]);
    expect(() => wandArea(t.doc.levels[0], GRIDS[3][1], [0, 0])).toThrow(AreaError);
  });
});

describe('insideArea for concave areas', () => {
  // L shape: 10x10 with the top-right 5x5 removed.
  const L = {
    polygon: [
      [0, 0],
      [5, 0],
      [5, 5],
      [10, 5],
      [10, 10],
      [0, 10],
    ] as P[],
  };
  it('rejects shapes with corners inside but an edge across the notch', () => {
    expect(insideArea(rectPoly(2.5, 2.5, 4, 4), L)).toBe(true);
    expect(insideArea(rectPoly(7.5, 7.5, 4, 4), L)).toBe(true);
    expect(insideArea(rectPoly(7.5, 2.5, 2, 2), L)).toBe(false);
    // Thin bar whose end corners are both inside, but which cuts across the notch.
    const bar: P[] = [
      [4, 2],
      [4.2, 2],
      [9, 9],
      [8.8, 9],
    ];
    expect(insideArea(bar, L)).toBe(false);
  });
  it('respects holes', () => {
    const holed = {
      polygon: [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ] as P[],
      holes: [
        [
          [4, 4],
          [4, 6],
          [6, 6],
          [6, 4],
        ] as P[],
      ],
    };
    expect(insideArea(rectPoly(5, 5, 1, 1), holed)).toBe(false);
    expect(insideArea(rectPoly(8, 8, 1, 1), holed)).toBe(true);
    expect(insideArea(rectPoly(5, 5, 8, 0.5), holed)).toBe(false);
    expect(insideArea(rectPoly(5, 5, 4, 4), holed)).toBe(false);
  });
});

describe('local generators and layers', () => {
  it('records a local run on areaRuns, not on the map, and passes ctx.area', async () => {
    const { s, doc } = await room(SQUARE);
    const level = doc.levels[0];
    const area = selectRoom(level, SQUARE, [5, 6]);
    let seen: unknown;
    const gen: Generator<object, PlainOutput> = {
      id: 'local-test',
      scope: 'local',
      nameKey: 'x',
      paramsSchema: [],
      defaults: {},
      run(ctx) {
        seen = ctx.area;
        return {};
      },
      toCommand: (out, target) => plainDataCommand(target, out),
    };
    const deps = { session: s, doc, levelId: level.id, library: new Map(), area };
    const run = new GeneratorRun(gen, deps, 'seed1');
    run.preview();
    expect(seen).toBe(area);
    run.accept();
    expect(doc.seed).toBeUndefined();
    expect(doc.generator).toBeUndefined();
    expect(doc.areaRuns).toHaveLength(1);
    expect(doc.areaRuns![0]).toMatchObject({
      generator: 'local-test',
      seed: 'seed1',
      area: { source: 'room' },
    });
    s.historyFor(doc.id).undo();
    expect(doc.areaRuns).toBeUndefined();
  });

  it('refuses an explicit layerId of the wrong type', async () => {
    const { s, doc, layerId } = await room(SQUARE);
    const cmd = plainDataCommand(
      { session: s, doc, levelId: doc.levels[0].id },
      { objects: [{ assetId: 'a', pos: [1, 1], layerId }] },
    );
    expect(() => cmd.do()).toThrow();
  });
});
