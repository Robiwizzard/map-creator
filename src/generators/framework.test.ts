import { describe, expect, it, vi } from 'vitest';
import { MemoryProjectStore } from '../model/projectStore';
import { createProject, readMapFile } from '../model/projectIO';
import { createMap, loadMap } from '../model/mapActions';
import { createRng } from './rng';
import {
  GeneratorRun,
  plainDataCommand,
  registerGenerator,
  unregisterGenerator,
  type Generator,
  type PlainOutput,
} from './framework';
import { buildOccupancy, objectPoly, rectPoly, rejectOverlapping } from './occupancy';
import type { Grid } from '../model/types';

async function setup(grid?: Grid) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  if (grid) doc.grid = grid;
  return { s, doc, levelId: doc.levels[0].id };
}

interface P {
  count: number;
}
function makeGen(runSpy = vi.fn()): Generator<P, PlainOutput> {
  return {
    id: 'test-scatter',
    nameKey: 'x',
    paramsSchema: [{ key: 'count', labelKey: 'x', type: 'number', min: 1 }],
    defaults: { count: 5 },
    run(ctx) {
      runSpy();
      const objects = Array.from({ length: ctx.params.count }, () => ({
        assetId: 'a',
        pos: [ctx.rng.range(0, 10), ctx.rng.range(0, 10)] as [number, number],
      }));
      const { kept } = rejectOverlapping(
        objects,
        (o) => objectPoly({ ...o, rotation: 0, scale: 1 } as never, undefined),
        ctx.occupancy,
      );
      return { objects: kept };
    },
    toCommand: (out, target) => plainDataCommand(target, out),
  };
}

const lib = new Map();

describe('rng', () => {
  it('is deterministic per seed', () => {
    const a = createRng('abc');
    const b = createRng('abc');
    expect([a.next(), a.int(1, 6)]).toEqual([b.next(), b.int(1, 6)]);
    expect(createRng('abd').next()).not.toBe(createRng('abc').next());
  });
});

describe('generator run', () => {
  it('same seed + params gives identical output', async () => {
    const { s, doc, levelId } = await setup();
    const deps = { session: s, doc, levelId, library: lib };
    const first = structuredClone(new GeneratorRun(makeGen(), deps, 'seed1').preview());
    const run2 = new GeneratorRun(makeGen(), deps, 'seed1');
    expect(run2.preview()).toEqual(first);
    run2.setSeed('other');
    expect(run2.preview()).not.toEqual(first);
  });

  it('preview and cancel leave the map byte-identical', async () => {
    const { s, doc, levelId } = await setup();
    const before = JSON.stringify(doc);
    const run = new GeneratorRun(makeGen(), { session: s, doc, levelId, library: lib }, 's');
    run.preview();
    run.cancel();
    expect(JSON.stringify(doc)).toBe(before);
    expect(s.historyFor(doc.id).canUndo).toBe(false);
  });

  it('accept is one undo step, stores seed + generator; undo restores the original', async () => {
    const { s, doc, levelId } = await setup();
    const before = JSON.stringify(doc);
    const h = s.historyFor(doc.id);
    const run = new GeneratorRun(makeGen(), { session: s, doc, levelId, library: lib }, 'seed');
    const out = run.preview();
    run.accept();
    const objs = doc.levels[0].layers.find((l) => l.id === 'objects')!.objects!;
    expect(objs).toHaveLength(out.objects!.length);
    expect(doc.seed).toBe('seed');
    expect(doc.generator).toMatchObject({
      id: 'test-scatter',
      accepted: true,
      params: { count: 5 },
    });
    const after = JSON.stringify(doc);
    let steps = 0;
    while (h.canUndo) {
      h.undo();
      steps++;
    }
    expect(steps).toBe(1);
    expect(JSON.stringify(doc)).toBe(before);
    h.redo();
    expect(JSON.stringify(doc)).toBe(after);
  });

  it('writes walls, openings, floor and lights in one pass per layer', async () => {
    const { s, doc, levelId } = await setup();
    const before = JSON.stringify(doc);
    const cmd = plainDataCommand(
      { session: s, doc, levelId },
      {
        walls: [
          {
            key: 'w',
            points: [
              [0, 0],
              [4, 0],
              [4, 4],
            ],
            closed: false,
          },
          {
            key: 'v',
            points: [
              [0, 4],
              [4, 4],
            ],
            closed: false,
          },
        ],
        openings: [{ wallKey: 'v', segment: 0, t: 0.5, width: 1, kind: 'door' }],
        floor: { cells: ['0,0', '1,0'], fill: { color: '#fff' } },
        lights: [{ pos: [1, 1], radius: 3, color: '#ffcc66', intensity: 0.8 }],
      },
    );
    cmd.do();
    const layers = doc.levels[0].layers;
    const walls = layers.find((l) => l.id === 'walls')!;
    expect(walls.walls).toHaveLength(2);
    expect(walls.openings![0].wallId).toBe(walls.walls![1].id);
    expect(Object.keys(layers.find((l) => l.id === 'floor')!.cells!)).toHaveLength(2);
    cmd.undo();
    expect(JSON.stringify(doc)).toBe(before);
  });

  it('does not overwrite painted cells', async () => {
    const { s, doc, levelId } = await setup();
    doc.levels[0].layers.find((l) => l.id === 'floor')!.cells = {
      '0,0': { fill: { color: '#000' } },
    };
    plainDataCommand(
      { session: s, doc, levelId },
      { floor: { cells: ['0,0', '1,0'], fill: { color: '#fff' } } },
    ).do();
    const cells = doc.levels[0].layers.find((l) => l.id === 'floor')!.cells!;
    expect(cells['0,0'].fill).toEqual({ color: '#000' });
    expect(cells['1,0'].fill).toEqual({ color: '#fff' });
  });
});

describe('occupancy', () => {
  it.each([
    ['square', { type: 'square', size: 5, unit: 'ft' }],
    ['hex', { type: 'hex-flat', size: 5, unit: 'ft' }],
    ['none', { type: 'none', size: 5, unit: 'ft' }],
  ] as const)('rejects overlaps the same way on %s grids', async (_n, grid) => {
    const { doc, levelId } = await setup(grid);
    doc.levels[0].layers.find((l) => l.id === 'objects')!.objects = [
      {
        id: 'o',
        assetId: 'a',
        pos: [5, 5],
        rotation: 0,
        scale: 1,
        flip: { x: false, y: false },
        visibility: 'player',
        layerId: 'objects',
      },
    ];
    doc.levels[0].layers.find((l) => l.id === 'walls')!.walls = [
      {
        id: 'w',
        points: [
          [0, 0],
          [10, 0],
        ],
        closed: false,
        thickness: 0.2,
        style: 'solid',
        visibility: 'player',
      },
    ];
    const occ = buildOccupancy(doc, levelId, () => ({ footprint: [2, 2], variants: [] }));
    expect(occ.overlaps(rectPoly(5.5, 5.5, 1, 1))).toBe(true);
    expect(occ.overlaps(rectPoly(8, 8, 1, 1))).toBe(false);
    expect(occ.overlaps(rectPoly(3, 0.05, 1, 1))).toBe(true);
    const { kept, rejected } = rejectOverlapping(
      [{ c: [5, 5] }, { c: [8, 8] }, { c: [8.2, 8] }, { c: [20, 20] }],
      (i) => rectPoly(i.c[0], i.c[1], 1, 1),
      occ,
      { area: rectPoly(5, 5, 12, 12) },
    );
    expect(kept.map((k) => k.c)).toEqual([[8, 8]]);
    expect(rejected).toHaveLength(3);
  });

  it('emptyOnly: false allows overlap', () => {
    const occ = buildOccupancy({ levels: [] } as never, undefined);
    occ.add(rectPoly(0, 0, 2, 2));
    const r = rejectOverlapping([{ c: [0, 0] }], (i) => rectPoly(i.c[0], i.c[1], 1, 1), occ, {
      emptyOnly: false,
    });
    expect(r.kept).toHaveLength(1);
  });
});

describe('map open', () => {
  it('does not run a generator for a map with an accepted generator', async () => {
    const { s, doc, levelId } = await setup();
    const spy = vi.fn();
    const gen = makeGen(spy);
    registerGenerator(gen);
    try {
      const run = new GeneratorRun(gen, { session: s, doc, levelId, library: lib }, 'k');
      run.accept();
      await s.save();
      expect(spy).toHaveBeenCalledTimes(1);
      const ref = s.project.maps.find((m) => m.id === doc.id)!;
      const reread = await readMapFile(s.store, ref.file);
      expect(reread.generator?.accepted).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
      s.maps.delete(doc.id);
      const loaded = await loadMap(s, doc.id);
      expect(loaded.seed).toBe('k');
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      unregisterGenerator(gen.id);
    }
  });
});
