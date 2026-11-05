import { describe, expect, it, vi } from 'vitest';
import { MemoryProjectStore } from '../../model/projectStore';
import { createProject, openProject } from '../../model/projectIO';
import { createMap, loadMap } from '../../model/mapActions';
import type { Grid, Marker } from '../../model/types';
import { filterForPlayer } from '../../model/visibility';
import { collectAssetIds } from '../../export/credits';
import { markerLine } from '../../export/leafletNote';
import { GeneratorRun, listGenerators } from '../framework';
import { polysOverlap, rectPoly, type Poly } from '../occupancy';
import { villageLayoutGenerator, type VillageParams } from './villageLayout';

type P = [number, number];

interface Opts {
  noRoof?: boolean;
  noWell?: boolean;
  noFence?: boolean;
  noField?: boolean;
}

/** Fixture library: does not depend on the shipped placeholder art. */
function fixture(o: Opts = {}) {
  const e: [string, unknown][] = [];
  const add = (id: string, category: string, tags: string[], footprint: P, extra = {}) =>
    e.push([
      id,
      {
        id,
        category,
        tags,
        biomes: ['any'],
        footprint,
        variants: ['v.png'],
        license: 'CC0-1.0',
        ...extra,
      },
    ]);
  if (!o.noRoof) {
    add('roof-thatch', 'object', ['roof'], [4, 3], { cultures: ['generic'] });
    add('roof-tile', 'object', ['roof'], [4, 3], { cultures: ['generic'] });
    add('roof-dwarf', 'object', ['roof'], [4, 3], { cultures: ['dwarven'] });
    add('roof-temple', 'object', ['roof', 'temple'], [4, 3], { cultures: ['generic'] });
    add('roof-paid', 'object', ['roof'], [4, 3], {
      cultures: ['generic'],
      license: 'written-permission',
      commercialUse: false,
    });
  }
  if (!o.noWell) add('well', 'object', ['well'], [1, 1]);
  if (!o.noFence) add('fence', 'object', ['fence'], [1, 0.3]);
  if (!o.noField) add('field', 'floor', ['field'], [1, 1]);
  add('path', 'floor', ['path'], [1, 1]);
  add('water', 'floor', ['water'], [1, 1]);
  add('grass', 'floor', ['grass', 'ground'], [1, 1], { biomes: ['grassland'] });
  add('oak', 'nature', ['tree'], [3, 3], { biomes: ['grassland'] });
  add('bush', 'nature', ['bush'], [1, 1], { biomes: ['grassland'] });
  return new Map(e) as unknown as ReadonlyMap<string, never>;
}

const SQUARE: Grid = { type: 'square', size: 5, unit: 'ft' };

async function setup(grid: Grid = SQUARE) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  doc.grid = grid;
  return { s, doc, levelId: doc.levels[0].id };
}

function runOnce(
  ctx: Awaited<ReturnType<typeof setup>>,
  seed: string,
  params: Partial<VillageParams> = {},
  opts: Opts = {},
) {
  const run = new GeneratorRun(
    villageLayoutGenerator,
    { session: ctx.s, doc: ctx.doc, levelId: ctx.levelId, library: fixture(opts) },
    seed,
    { ...villageLayoutGenerator.defaults, biome: 'grassland', ...params },
  );
  return { run, out: run.preview() };
}

const SEEDS = Array.from({ length: 10 }, (_, i) => `seed-${i}`);
const grow = (p: Poly, d: number): Poly => {
  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  const [x0, x1] = [Math.min(...xs) - d, Math.max(...xs) + d];
  const [y0, y1] = [Math.min(...ys) - d, Math.max(...ys) + d];
  return rectPoly((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0);
};

describe('village layout', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});

  it('registers for the panel', () => {
    expect(listGenerators().some((g) => g.id === 'village-layout')).toBe(true);
  });

  describe.each([4, 10, 20])('with %i houses', (size) => {
    it('over 10 seeds: no overlaps, plots touch paths, count within 10 %, lazy markers', async () => {
      const ctx = await setup();
      for (const seed of SEEDS) {
        const { out } = runOnce(ctx, seed, { size, river: size === 10, crossroads: size !== 4 });
        expect(out.houses.length, seed).toBeGreaterThanOrEqual(Math.ceil(size * 0.9));
        expect(out.houses.length, seed).toBeLessThanOrEqual(Math.floor(size * 1.1));
        out.houses.forEach((h, i) => {
          for (const g of out.houses.slice(i + 1))
            expect(polysOverlap(h.footprint, g.footprint), seed).toBe(false);
          for (const p of out.paths) expect(polysOverlap(h.footprint, p), seed).toBe(false);
          for (const r of out.river) expect(polysOverlap(h.footprint, r), seed).toBe(false);
          expect(
            out.streets.some((p) => polysOverlap(grow(h.plot, 0.01), p)),
            seed,
          ).toBe(true);
          for (const [x, y] of h.footprint) {
            expect(x).toBeGreaterThanOrEqual(0);
            expect(y).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThanOrEqual(60);
            expect(y).toBeLessThanOrEqual(40);
          }
        });
        // streets form one connected network reachable from the main street
        const seen = new Set([0]);
        const queue = [0];
        while (queue.length) {
          const a = out.streets[queue.pop()!];
          out.streets.forEach((s, j) => {
            if (!seen.has(j) && polysOverlap(grow(a, 0.01), s)) {
              seen.add(j);
              queue.push(j);
            }
          });
        }
        expect(seen.size, seed).toBe(out.streets.length);
        expect(out.markers).toHaveLength(out.houses.length);
        out.markers.forEach((m, i) => {
          expect(m.label).toBe(out.houses[i].type);
          expect(m.lazy).toEqual({
            generator: 'building',
            params: { type: out.houses[i].type, footprint: out.houses[i].footprint },
          });
        });
      }
    });
  });

  it('has a well, fences, fields and scatter; houses carry building metadata', async () => {
    const ctx = await setup();
    const { out } = runOnce(ctx, 'seed-1', { size: 14 });
    const ids = out.objects.map((o) => o.assetId);
    expect(ids).toContain('well');
    expect(ids).toContain('fence');
    expect(ids.some((i) => i === 'oak' || i === 'bush')).toBe(true);
    expect(out.fields.length).toBeGreaterThan(0);
    const roofs = out.objects.filter((o) => o.building);
    expect(roofs).toHaveLength(out.houses.length);
    for (const r of roofs) expect(r.assetId.startsWith('roof-')).toBe(true);
    const isFill = (f: { fill: object }, id: string) =>
      'assetId' in f.fill && f.fill.assetId === id;
    const pathCells = new Set(out.floors.find((f) => isFill(f, 'path'))!.cells);
    expect(pathCells.size).toBeGreaterThan(0);
    for (const f of out.floors)
      if (isFill(f, 'grass')) for (const k of f.cells) expect(pathCells.has(k)).toBe(false);
  });

  it('chooses types from a distribution: mostly houses, larger buildings with size', async () => {
    const ctx = await setup();
    const small = runOnce(ctx, 'a', { size: 5 }).out.houses.map((h) => h.type);
    expect(small.every((t) => t === 'house' || t === 'smithy')).toBe(true);
    const big = runOnce(ctx, 'a', { size: 20 }).out.houses.map((h) => h.type);
    for (const t of ['tavern-inn', 'smithy', 'shop', 'temple']) expect(big).toContain(t);
    expect(big.filter((t) => t === 'house').length).toBeGreaterThan(big.length / 2);
  });

  it('is deterministic and respects the culture filter', async () => {
    const ctx = await setup();
    const a = runOnce(ctx, 'same', { culture: 'dwarven' }).out;
    const b = runOnce(ctx, 'same', { culture: 'dwarven' }).out;
    expect(a).toEqual(b);
    expect(a.objects.filter((o) => o.building).every((o) => o.assetId === 'roof-dwarf')).toBe(true);
    const other = runOnce(ctx, 'same', { culture: 'nowhere' }).out;
    expect(other.objects.filter((o) => o.building).every((o) => o.assetId !== 'roof-dwarf')).toBe(
      true,
    );
  });

  it('respects commercialSafeOnly', async () => {
    const ctx = await setup();
    for (const seed of SEEDS) {
      const { out } = runOnce(ctx, seed, { commercialSafeOnly: true });
      expect(out.objects.some((o) => o.assetId === 'roof-paid')).toBe(false);
    }
  });

  it('warns and falls back when roof, well and fence assets are missing', async () => {
    const ctx = await setup();
    const { out } = runOnce(
      ctx,
      'x',
      {},
      { noRoof: true, noWell: true, noFence: true, noField: true },
    );
    expect(out.warnings.length).toBeGreaterThanOrEqual(4);
    expect(out.walls.length).toBe(out.houses.length);
    expect(out.markers).toHaveLength(out.houses.length);
    expect(out.floors.some((f) => 'color' in f.fill)).toBe(true);
  });

  it('skips floor cells on gridless maps but keeps the geometry', async () => {
    const ctx = await setup({ type: 'none', size: 5, unit: 'ft' });
    const { out } = runOnce(ctx, 'g', { size: 8 });
    expect(out.floors).toEqual([]);
    expect(out.paths.length).toBeGreaterThan(0);
    expect(out.houses).toHaveLength(8);
    expect(out.warnings.length).toBeGreaterThan(0);
  });

  it('warns when the map is too small for the houses', async () => {
    const ctx = await setup();
    const { out } = runOnce(ctx, 'tiny', { size: 20, widthCells: 30, heightCells: 24 });
    expect(out.houses.length).toBeLessThan(20);
    expect(out.warnings.some((w) => w.includes('too small'))).toBe(true);
  });

  it('accept writes markers and objects, undo removes them, and they survive save and load', async () => {
    const ctx = await setup();
    const { run, out } = runOnce(ctx, 'acc', { size: 6 });
    run.accept();
    const objs = ctx.doc.levels[0].layers.flatMap((l) => l.objects ?? []);
    expect(objs.filter((o) => o.building)).toHaveLength(out.houses.length);
    expect(ctx.doc.markers).toHaveLength(out.houses.length);
    for (const m of ctx.doc.markers) {
      expect(m.visibility).toBe('player');
      expect(m.target).toBeNull();
      expect(m.lazy?.generator).toBe('building');
      expect(m.label).toBe(m.lazy?.params.type);
      expect(m.levelId).toBe(ctx.levelId);
    }
    await ctx.s.save();
    const back = await loadMap(await openProject(ctx.s.store), ctx.doc.id);
    expect(back.markers).toEqual(ctx.doc.markers);
    expect(
      back.levels[0].layers.flatMap((l) => l.objects ?? []).filter((o) => o.building),
    ).toHaveLength(out.houses.length);

    // The player copy, the Leaflet line and the credits keep lazy markers and their roofs.
    expect(filterForPlayer(ctx.doc).markers.filter((m) => m.lazy)).toHaveLength(out.houses.length);
    const m: Marker = ctx.doc.markers[0];
    const line = markerLine(ctx.s.project, m, {
      levelId: ctx.levelId,
      originX: 0,
      originY: 0,
      pxPerCell: 70,
      height: 2800,
    } as never);
    expect(line.startsWith('marker: default')).toBe(true);
    expect(line).toContain(m.label!);
    expect(collectAssetIds(ctx.doc, false).some((id) => id.startsWith('roof-'))).toBe(true);

    ctx.s.historyFor(ctx.doc.id).undo();
    expect(ctx.doc.markers).toHaveLength(0);
    expect(ctx.doc.levels[0].layers.flatMap((l) => l.objects ?? [])).toHaveLength(0);
  });
});
