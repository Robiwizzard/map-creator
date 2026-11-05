import { describe, expect, it, vi } from 'vitest';
import { MemoryProjectStore } from '../../model/projectStore';
import { createProject } from '../../model/projectIO';
import { createMap, loadMap } from '../../model/mapActions';
import { addOpeningCommand, addWallCommand } from '../../model/walls';
import type { Grid } from '../../model/types';
import { selectRoom, type Area } from '../area';
import { GeneratorRun, listGenerators } from '../framework';
import { polysOverlap, rectPoly, type Poly } from '../occupancy';
import {
  DOOR_CLEARANCE,
  ROOM_TYPES,
  doorClearanceZones,
  furnishRoomGenerator,
  roomTypes,
  type FurnishParams,
} from './furnishRoom';

type P = [number, number];

/** Fixture library: does not depend on the shipped placeholder art. */
function fixture(extra: Record<string, unknown> = {}) {
  const mk = (
    id: string,
    tags: string[],
    footprint: P,
    variants: string[] = [],
    license = 'CC0-1.0',
  ) => [id, { id, tags, footprint, variants, license }] as const;
  return new Map([
    mk('bar', ['bar', 'tavern'], [3, 1], ['b1.png', 'b2.png']),
    mk('table-a', ['table', 'tavern'], [2, 1], ['t1.png']),
    mk('table-b', ['table', 'tavern'], [3, 1]),
    mk('chair', ['chair', 'tavern'], [1, 1]),
    mk('hearth', ['hearth', 'tavern'], [2, 1]),
    mk('barrel', ['barrel', 'tavern'], [1, 1]),
    mk('shelf', ['shelf', 'tavern'], [2, 1]),
    ...Object.entries(extra).map(([id, v]) => [id, v] as never),
  ]) as unknown as ReadonlyMap<string, never>;
}

async function setup(grid: Grid, opts: { thickness?: number; door?: boolean } = {}) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  doc.grid = grid;
  const layerId = doc.levels[0].layers.find((l) => l.type === 'walls')!.id;
  const points: P[] = [
    [2, 2],
    [8, 2],
    [8, 10],
    [2, 10],
  ];
  addWallCommand(s, doc, { layerId, points, closed: true, thickness: opts.thickness }).do();
  if (opts.door !== false) addOpeningCommand(s, doc, { layerId, point: [5, 2], kind: 'door' }).do();
  const area = selectRoom(doc.levels[0], grid, [5, 6]);
  return { s, doc, levelId: doc.levels[0].id, area };
}

const GRIDS: [string, Grid][] = [
  ['square', { type: 'square', size: 5, unit: 'ft' }],
  ['hex', { type: 'hex-flat', size: 5, unit: 'ft' }],
  ['gridless', { type: 'none', size: 5, unit: 'ft' }],
];

function distToWalls(poly: Poly, area: Area): number {
  let best = Infinity;
  const segDist = (p: P, a: P, b: P) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const u = Math.max(
      0,
      Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)),
    );
    return Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy);
  };
  for (const e of area.boundaryEdges)
    for (const p of poly) best = Math.min(best, segDist(p, e.from, e.to));
  return best;
}

function runOnce(
  ctx: Awaited<ReturnType<typeof setup>>,
  seed: string,
  library = fixture(),
  params: Partial<FurnishParams> = {},
) {
  const run = new GeneratorRun(
    furnishRoomGenerator,
    { session: ctx.s, doc: ctx.doc, levelId: ctx.levelId, library, area: ctx.area },
    seed,
    { ...furnishRoomGenerator.defaults, ...params },
  );
  return run.preview();
}

function check(ctx: Awaited<ReturnType<typeof setup>>, out: ReturnType<typeof runOnce>) {
  const lib = fixture() as unknown as Map<string, { footprint: P; tags: string[] }>;
  const objs = out.objects!.map((o) => {
    const a = lib.get(o.assetId)!;
    return {
      o,
      a,
      poly: rectPoly(o.pos[0], o.pos[1], a.footprint[0], a.footprint[1], o.rotation ?? 0),
    };
  });
  const tagged = (tag: string) => objs.filter((x) => x.a.tags.includes(tag));
  expect(tagged('bar').length).toBeGreaterThanOrEqual(1);
  for (const b of tagged('bar')) expect(distToWalls(b.poly, ctx.area)).toBeLessThan(0.2);
  for (const h of tagged('hearth')) expect(distToWalls(h.poly, ctx.area)).toBeLessThan(0.2);
  expect(tagged('table').length).toBeGreaterThanOrEqual(1);
  for (const tb of tagged('table')) expect(distToWalls(tb.poly, ctx.area)).toBeGreaterThan(0.5);
  const zones = doorClearanceZones(ctx.area);
  for (const x of objs) for (const z of zones) expect(polysOverlap(x.poly, z)).toBe(false);
  for (let i = 0; i < objs.length; i++)
    for (let j = i + 1; j < objs.length; j++)
      expect(polysOverlap(objs[i].poly, objs[j].poly)).toBe(false);
  // Every chair touches a table.
  for (const c of tagged('chair')) {
    const near = tagged('table').some((tb) => {
      const big = rectPoly(
        tb.o.pos[0],
        tb.o.pos[1],
        tb.a.footprint[0] + 0.1,
        tb.a.footprint[1] + 0.1,
        tb.o.rotation ?? 0,
      );
      return polysOverlap(big, c.poly);
    });
    expect(near).toBe(true);
  }
}

describe('room type data', () => {
  it('defines every room type with items', () => {
    for (const r of ROOM_TYPES) expect(roomTypes[r].items.length).toBeGreaterThan(0);
  });
  it('registers the generator for the panel', () => {
    expect(listGenerators().some((g) => g.id === 'furnish-room')).toBe(true);
  });
});

describe('wall shapes', () => {
  it('puts corner items in the corners of a doorless room', async () => {
    const ctx = await setup(GRIDS[0][1], { door: false });
    const storage = { roomType: 'storage' as const };
    const lib = fixture();
    let found = 0;
    for (let i = 0; i < 20; i++) {
      const out = runOnce(ctx, `k${i}`, lib, storage);
      for (const o of out.objects!.filter((x) => x.assetId === 'barrel')) {
        const nearX = Math.min(Math.abs(o.pos[0] - 2), Math.abs(o.pos[0] - 8));
        const nearY = Math.min(Math.abs(o.pos[1] - 2), Math.abs(o.pos[1] - 10));
        expect(nearX).toBeLessThan(0.8);
        expect(nearY).toBeLessThan(0.8);
        found++;
      }
    }
    expect(found).toBeGreaterThan(0);
  });

  it('places the bar against thick walls, clear of them', async () => {
    const ctx = await setup(GRIDS[0][1], { thickness: 0.4 });
    for (let i = 0; i < 10; i++) {
      const out = runOnce(ctx, `t${i}`);
      expect(out.unplaced).not.toContain('bar');
      const bars = out.objects!.filter((o) => o.assetId === 'bar');
      expect(bars.length).toBeGreaterThanOrEqual(1);
      for (const b of bars) {
        const poly = rectPoly(b.pos[0], b.pos[1], 3, 1, b.rotation ?? 0);
        const d = distToWalls(poly, ctx.area);
        expect(d).toBeGreaterThanOrEqual(0.2 - 1e-6);
        expect(d).toBeLessThan(0.2 + 0.1);
      }
    }
  });
});

describe('tavern 6x8 with one door', () => {
  it('obeys the tavern rules over 20 seeds, each in under 1 s', async () => {
    const ctx = await setup(GRIDS[0][1]);
    expect(DOOR_CLEARANCE).toBe(1);
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      const out = runOnce(ctx, `seed-${i}`);
      expect(performance.now() - t0).toBeLessThan(1000);
      check(ctx, out);
    }
  });

  it('is deterministic per seed and picks variants through the seeded rng', async () => {
    const ctx = await setup(GRIDS[0][1]);
    expect(runOnce(ctx, 'x')).toEqual(runOnce(ctx, 'x'));
    const variants = new Set<number | undefined>();
    for (let i = 0; i < 20; i++)
      for (const o of runOnce(ctx, `v${i}`).objects!)
        if (o.assetId === 'bar') variants.add(o.variant);
    expect(variants.size).toBeGreaterThan(1);
  });

  it.each(GRIDS)('passes the same rules on a %s map', async (_n, grid) => {
    const ctx = await setup(grid);
    for (let i = 0; i < 5; i++) check(ctx, runOnce(ctx, `g${i}`));
  });

  it('skips items with missing assets and warns with the tags', async () => {
    const ctx = await setup(GRIDS[0][1]);
    const lib = fixture();
    const slim = new Map([...lib].filter(([id]) => id !== 'hearth' && id !== 'chair'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const out = runOnce(ctx, 's', slim);
    warn.mockRestore();
    expect(out.missingTags).toEqual(['hearth', 'chair']);
    expect(out.warnings[0]).toContain('hearth, chair');
    expect(out.objects!.length).toBeGreaterThan(0);
  });

  it('only uses commercial-safe assets when asked', async () => {
    const ctx = await setup(GRIDS[0][1]);
    const lib = fixture({
      'table-nc': {
        id: 'table-nc',
        tags: ['table', 'tavern'],
        footprint: [2, 1],
        variants: [],
        license: 'CC-BY-NC-4.0',
      },
    });
    for (let i = 0; i < 10; i++) {
      const out = runOnce(ctx, `c${i}`, lib, { commercialSafeOnly: true });
      expect(out.objects!.some((o) => o.assetId === 'table-nc')).toBe(false);
    }
  });

  it('never overlaps a large non-commercial object already on the map', async () => {
    const ctx = await setup(GRIDS[0][1]);
    const lib = fixture({
      slab: {
        id: 'slab',
        tags: ['slab'],
        footprint: [4, 4],
        variants: [],
        license: 'CC-BY-NC-4.0',
      },
    });
    const layer = ctx.doc.levels[0].layers.find((l) => l.id === 'objects')!;
    layer.objects = [{ id: 'o1', assetId: 'slab', pos: [5, 7], rotation: 0, scale: 1 } as never];
    const slab = rectPoly(5, 7, 4, 4, 0);
    for (let i = 0; i < 10; i++) {
      const out = runOnce(ctx, `n${i}`, lib, { commercialSafeOnly: true });
      for (const o of out.objects!) {
        const a = (lib as unknown as Map<string, { footprint: P }>).get(o.assetId)!;
        expect(
          polysOverlap(
            rectPoly(o.pos[0], o.pos[1], a.footprint[0], a.footprint[1], o.rotation ?? 0),
            slab,
          ),
        ).toBe(false);
      }
    }
  });

  it('accept creates ordinary objects and reopening runs no generator', async () => {
    const ctx = await setup(GRIDS[0][1]);
    const run = new GeneratorRun(
      furnishRoomGenerator,
      { session: ctx.s, doc: ctx.doc, levelId: ctx.levelId, library: fixture(), area: ctx.area },
      'acc',
    );
    const out = run.preview();
    const spy = vi.spyOn(furnishRoomGenerator, 'run');
    run.accept();
    await ctx.s.save();
    const objects = () => ctx.doc.levels[0].layers.find((l) => l.id === 'objects')!.objects!;
    expect(objects()).toHaveLength(out.objects!.length);
    expect(objects()[0].id).toBeTruthy();
    ctx.s.maps.delete(ctx.doc.id);
    const loaded = await loadMap(ctx.s, ctx.doc.id);
    expect(loaded.levels[0].layers.find((l) => l.id === 'objects')!.objects).toHaveLength(
      out.objects!.length,
    );
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('every room type runs on the fixture library without throwing', async () => {
    const ctx = await setup(GRIDS[0][1]);
    for (const r of ROOM_TYPES) {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      runOnce(ctx, 'r', fixture(), { roomType: r });
      warn.mockRestore();
    }
  });
});
