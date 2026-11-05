import { describe, expect, it, vi } from 'vitest';
import { MemoryProjectStore } from '../../model/projectStore';
import { createProject } from '../../model/projectIO';
import { createMap } from '../../model/mapActions';
import type { Grid } from '../../model/types';
import { rectArea, strokeArea } from '../area';
import { GeneratorRun, listGenerators } from '../framework';
import { polysOverlap, rectPoly } from '../occupancy';
import { circlePoly, outdoorScatterGenerator, type ScatterParams } from './outdoorScatter';

type P = [number, number];

/** Fixture library: does not depend on the shipped placeholder art. */
function fixture() {
  const nat = (id: string, tags: string[], footprint: P, biomes = ['grassland']) =>
    [
      id,
      { id, category: 'nature', tags, biomes, footprint, variants: ['a.png'], license: 'CC0-1.0' },
    ] as const;
  const floor = (id: string, tags: string[], biomes: string[]) =>
    [
      id,
      { id, category: 'floor', tags, biomes, footprint: [1, 1], variants: [], license: 'CC0-1.0' },
    ] as const;
  return new Map<string, unknown>([
    nat('oak', ['tree'], [3, 3]),
    nat('bush', ['bush'], [1, 1]),
    nat('rock', ['rock'], [1, 1]),
    nat('cactus', ['cactus'], [1, 1], ['desert']),
    floor('grass', ['grass', 'ground'], ['grassland']),
    floor('meadow', ['grass', 'ground'], ['grassland']),
    floor('sand', ['sand', 'ground'], ['desert']),
    floor('road', ['road', 'street'], ['any']),
  ]) as unknown as ReadonlyMap<string, never>;
}

const GRIDS: [string, Grid][] = [
  ['square', { type: 'square', size: 5, unit: 'ft' }],
  ['hex', { type: 'hex-flat', size: 5, unit: 'ft' }],
  ['gridless', { type: 'none', size: 5, unit: 'ft' }],
];

async function setup(grid: Grid) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  doc.grid = grid;
  const area = rectArea([0, 0], [30, 30], grid);
  return { s, doc, levelId: doc.levels[0].id, area };
}

function runOnce(
  ctx: Awaited<ReturnType<typeof setup>>,
  seed: string,
  params: Partial<ScatterParams> = {},
  area = ctx.area,
) {
  const run = new GeneratorRun(
    outdoorScatterGenerator,
    { session: ctx.s, doc: ctx.doc, levelId: ctx.levelId, library: fixture(), area },
    seed,
    { ...outdoorScatterGenerator.defaults, biome: 'grassland', ...params },
  );
  return { run, out: run.preview() };
}

const polyOf = (o: { assetId: string; pos: P; rotation?: number }) => {
  const a = fixture().get(o.assetId) as unknown as { footprint: P };
  return rectPoly(o.pos[0], o.pos[1], a.footprint[0], a.footprint[1], o.rotation ?? 0);
};

describe('outdoor scatter', () => {
  it('registers for the panel', () => {
    expect(listGenerators().some((g) => g.id === 'outdoor-scatter')).toBe(true);
  });

  describe.each(GRIDS)('on a %s map', (_name, grid) => {
    it('has no overlaps, no props in clearings, leaves occupied cells alone, is deterministic', async () => {
      const ctx = await setup(grid);
      // An existing object in the middle of the area.
      const base = ctx.doc.levels[0].layers.find((l) => l.type === 'objects')!;
      base.objects = [
        {
          id: 'pre',
          assetId: 'oak',
          pos: [15, 15],
          rotation: 0,
          scale: 1,
          flip: { x: false, y: false },
          visibility: 'player',
          layerId: base.id,
        },
      ];
      const { out } = runOnce(ctx, 'seed-1', { density: 50, clearingCount: 3, clearingSize: 5 });
      expect(out.objects.length).toBeGreaterThan(10);
      expect(out.clearings).toHaveLength(3);
      const polys = out.objects.map(polyOf);
      for (let i = 0; i < polys.length; i++)
        for (let j = i + 1; j < polys.length; j++)
          expect(polysOverlap(polys[i], polys[j])).toBe(false);
      const existing = rectPoly(15, 15, 3, 3);
      for (const p of polys) expect(polysOverlap(p, existing)).toBe(false);
      for (const c of out.clearings)
        for (const p of polys) expect(polysOverlap(p, circlePoly(c.center, c.radius))).toBe(false);
      // Large items first: all trees come before any bush or rock.
      const kinds = out.objects.map((o) => o.assetId);
      const firstSmall = kinds.findIndex((k) => k !== 'oak');
      expect(kinds.slice(firstSmall)).not.toContain('oak');
      expect(
        runOnce(ctx, 'seed-1', { density: 50, clearingCount: 3, clearingSize: 5 }).out,
      ).toEqual(out);
      expect(
        runOnce(ctx, 'seed-2', { density: 50, clearingCount: 3, clearingSize: 5 }).out,
      ).not.toEqual(out);
    });

    it('only uses props of the chosen biome', async () => {
      const ctx = await setup(grid);
      const { out } = runOnce(ctx, 's', { biome: 'desert' });
      expect(new Set(out.objects.map((o) => o.assetId))).toEqual(new Set(['cactus']));
    });
  });

  it('fills only empty cells with ground textures and keeps painted ones (square)', async () => {
    const ctx = await setup(GRIDS[0][1]);
    const floor = ctx.doc.levels[0].layers.find((l) => l.type === 'floor')!;
    floor.cells = { '1,1': { fill: { color: '#123456' } }, '5,5': { fill: { assetId: 'road' } } };
    const { run, out } = runOnce(ctx, 's', { density: 0 });
    const filled = out.ground.flatMap((g) => g.cells);
    expect(filled).not.toContain('1,1');
    expect(filled).not.toContain('5,5');
    expect(filled).toContain('2,2');
    for (const g of out.ground) expect(['grass', 'meadow']).toContain(g.assetId);
    run.accept();
    const after = ctx.doc.levels[0].layers.find((l) => l.type === 'floor')!.cells!;
    expect(after['1,1'].fill).toEqual({ color: '#123456' });
    expect(after['5,5'].fill).toEqual({ assetId: 'road' });
    expect('assetId' in after['2,2'].fill).toBe(true);
  });

  it('keeps painted road cells clear when asked', async () => {
    const ctx = await setup(GRIDS[0][1]);
    const floor = ctx.doc.levels[0].layers.find((l) => l.type === 'floor')!;
    floor.cells = {};
    for (let x = 0; x < 30; x++) floor.cells[`${x},14`] = { fill: { assetId: 'road' } };
    const { out } = runOnce(ctx, 's', { density: 100, clearingCount: 0, keepPathsClear: true });
    expect(out.objects.length).toBeGreaterThan(10);
    const road = rectPoly(15, 14.5, 30, 1);
    for (const o of out.objects) expect(polysOverlap(polyOf(o), road)).toBe(false);
    const free = runOnce(ctx, 's', { density: 100, clearingCount: 0, keepPathsClear: false }).out;
    expect(free.objects.some((o) => polysOverlap(polyOf(o), road))).toBe(true);
  });

  it('skips ground fill with a warning on gridless maps', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = await setup(GRIDS[2][1]);
    const { out } = runOnce(ctx, 's');
    expect(out.ground).toEqual([]);
    expect(out.warnings.join(' ')).toMatch(/no grid/i);
    expect(out.objects.length).toBeGreaterThan(0);
    warn.mockRestore();
  });

  it('accept writes plain objects and undo removes them', async () => {
    const ctx = await setup(GRIDS[0][1]);
    const { run, out } = runOnce(ctx, 's');
    run.accept();
    const layers = () => ctx.doc.levels[0].layers;
    expect(layers().flatMap((l) => l.objects ?? [])).toHaveLength(out.objects.length);
    expect(ctx.doc.areaRuns).toHaveLength(1);
    ctx.s.historyFor(ctx.doc.id).undo();
    expect(layers().flatMap((l) => l.objects ?? [])).toHaveLength(0);
    expect(layers().find((l) => l.type === 'floor')!.cells ?? {}).toEqual({});
  });

  it('takes a freehand brush stroke as the area', async () => {
    const ctx = await setup(GRIDS[0][1]);
    const stroke = strokeArea(
      [
        [2.5, 2.5],
        [20.5, 2.5],
        [20.5, 20.5],
      ],
      3,
      GRIDS[0][1],
    );
    expect(stroke.source).toBe('stroke');
    expect(stroke.cells.length).toBeGreaterThan(30);
    const { out } = runOnce(ctx, 's', { density: 100 }, stroke);
    expect(out.objects.length).toBeGreaterThan(0);
    for (const o of out.objects) {
      expect(o.pos[0]).toBeGreaterThan(1);
      expect(o.pos[0]).toBeLessThan(22);
    }
    for (const g of out.ground) for (const k of g.cells) expect(stroke.cells).toContain(k);
  });
});
