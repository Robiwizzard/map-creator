import { describe, expect, it, vi } from 'vitest';
import { buildExportScene } from '../../export/pngScene';
import { MemoryProjectStore } from '../../model/projectStore';
import { createProject } from '../../model/projectIO';
import { createMap } from '../../model/mapActions';
import { collectObjects } from '../../model/objects';
import type { Grid } from '../../model/types';
import { collectWalls } from '../../model/walls';
import { filterForPlayer } from '../../model/visibility';
import { GeneratorRun, listGenerators } from '../framework';
import { pointInPoly } from '../occupancy';
import { caveGenerator, type CaveOutput, type CaveParams } from './cave';

type P = [number, number];

function fixture() {
  const base = { footprint: [1, 1], variants: [], license: 'CC0-1.0' };
  const entries: [string, unknown][] = [
    ['flagstone', { id: 'flagstone', category: 'floor', tags: ['stone'], ...base }],
    ['floor-water', { id: 'floor-water', category: 'floor', tags: ['water'], ...base }],
    ['stalagmite', { id: 'stalagmite', category: 'nature', tags: ['cave'], ...base }],
    ['rock', { id: 'rock', category: 'nature', tags: ['rock'], ...base }],
  ];
  return new Map(entries) as unknown as ReadonlyMap<string, never>;
}

const SQUARE: Grid = { type: 'square', size: 5, unit: 'ft' };

async function setup(grid: Grid = SQUARE) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'C', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  doc.grid = grid;
  return { s, doc, levelId: doc.levels[0].id };
}

function makeRun(
  ctx: Awaited<ReturnType<typeof setup>>,
  seed: string,
  params: Partial<CaveParams> = {},
  library = fixture(),
) {
  return new GeneratorRun(
    caveGenerator,
    { session: ctx.s, doc: ctx.doc, levelId: ctx.levelId, library },
    seed,
    { ...caveGenerator.defaults, ...params },
  );
}

const key = (p: P) => `${p[0]},${p[1]}`;
const N4: P[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** Connected components (4-neighbour) of a set of cell keys. */
function components(cells: Set<string>): string[][] {
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const start of cells) {
    if (seen.has(start)) continue;
    const comp = [start];
    seen.add(start);
    for (let i = 0; i < comp.length; i++) {
      const [x, y] = comp[i].split(',').map(Number);
      for (const [dx, dy] of N4) {
        const k = `${x + dx},${y + dy}`;
        if (cells.has(k) && !seen.has(k)) {
          seen.add(k);
          comp.push(k);
        }
      }
    }
    out.push(comp);
  }
  return out;
}

/**
 * Checks one reported chokepoint against the floor cells alone. Returns the problem, or the
 * signature of the part it cuts off (the smaller one) when it is a real chokepoint: every passage
 * cell is floor, the cells just beside the passage are not (so it is at most 2 wide), and removing
 * the passage splits the floor into at least two parts of 6 cells or more.
 */
function checkChokepoint(floor: P[], c: { cells: P[]; width: number }): string {
  const set = new Set(floor.map(key));
  if (!c.cells.length) return 'problem: no cells';
  if (!c.cells.every((p) => set.has(key(p)))) return 'problem: passage cell is not floor';
  const xs = c.cells.map((p) => p[0]);
  const ys = c.cells.map((p) => p[1]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const across = Math.min(w, h);
  if (across > 2 || across !== c.width) return 'problem: passage wider than 2';
  const beside: P[] = [];
  if (w <= h) for (let y = y0; y <= y1; y++) beside.push([x0 - 1, y], [x1 + 1, y]);
  else for (let x = x0; x <= x1; x++) beside.push([x, y0 - 1], [x, y1 + 1]);
  if (beside.some((p) => set.has(key(p)))) return 'problem: floor beside the passage';
  const rest = new Set(set);
  for (const p of c.cells) rest.delete(key(p));
  const parts = components(rest)
    .filter((p) => p.length >= 6)
    .sort((a, b) => a.length - b.length);
  if (parts.length < 2) return 'problem: does not split the floor';
  return parts[0].sort().join('|');
}

describe('cave generator', () => {
  it('is registered for battlemaps only, with map scope', async () => {
    const g = listGenerators().find((x) => x.id === 'cave');
    expect(g).toBeDefined();
    expect(g!.mapKinds).toEqual(['battlemap']);
    expect(g!.scope).toBe('map');
    const ctx = await setup();
    ctx.doc.kind = 'settlement';
    expect(() => makeRun(ctx, 's').preview()).toThrow();
  });

  it('is deterministic per seed', async () => {
    const ctx = await setup();
    const a = makeRun(ctx, 'same').preview();
    const b = makeRun(ctx, 'same').preview();
    expect(b.floorCells).toEqual(a.floorCells);
    expect(b.walls).toEqual(a.walls);
    expect(makeRun(ctx, 'other').preview().floorCells).not.toEqual(a.floorCells);
  });

  it('over 20 seeds: one connected cave from the entrance, walls match the floor, chokepoints exist', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < 20; i++) {
      const ctx = await setup();
      const out = makeRun(ctx, `seed-${i}`, { chokepoints: 3, entranceNorth: true }).preview();
      expect(out.warnings, `seed-${i}`).toEqual([]);

      // Flood fill from an entrance over the output floor cells reaches every one of them.
      const floor = new Set(out.floorCells.map(key));
      expect(out.entrances).toHaveLength(4);
      out.entrances.forEach((e) => expect(floor.has(key(e))).toBe(true));
      const reach = components(floor).find((c) => c.includes(key(out.entrances[0])))!;
      expect(reach.length).toBe(floor.size);
      // One entrance on the north edge, one on the south edge of the 56 x 56 area.
      expect(out.entrances.some((e) => e[1] === -28)).toBe(true);
      expect(out.entrances.some((e) => e[1] === 27)).toBe(true);

      // Walls: closed outlines whose inside (even-odd) is exactly the floor cells.
      const loops = out.walls!.filter((w) => w.visibility !== 'gm');
      loops.forEach((w) => expect(w.closed).toBe(true));
      for (let y = -28; y < 28; y++)
        for (let x = -28; x < 28; x++) {
          const inside =
            loops.filter((w) => pointInPoly([x + 0.5, y + 0.5], w.points)).length % 2 === 1;
          expect(inside, `${x},${y}`).toBe(floor.has(`${x},${y}`));
        }

      // Chokepoints measured on the floor alone, not from the generator's bookkeeping.
      expect(out.chokepoints).toHaveLength(3);
      out.chokepoints.forEach((c) => expect(c.width).toBeLessThanOrEqual(2));
      const sides = out.chokepoints.map((c) => checkChokepoint(out.floorCells as P[], c));
      sides.forEach((r) => expect(r, `seed-${i}`).not.toMatch(/^problem/));
      expect(new Set(sides).size, `seed-${i}: distinct cuts`).toBe(3);

      // The same check rejects those passages on a cave carved without chokepoints.
      const flat = makeRun(ctx, `seed-${i}`, { chokepoints: 0, entranceNorth: true }).preview();
      expect(flat.chokepoints).toEqual([]);
      const bad = out.chokepoints.filter(
        (c) => !checkChokepoint(flat.floorCells as P[], c).startsWith('problem'),
      );
      expect(bad, `seed-${i}: carving has an effect`).toHaveLength(0);
    }
  }, 240_000);

  it('makes water as floor cells with a water texture on a water custom layer', async () => {
    for (const water of ['pools', 'river'] as const) {
      const ctx = await setup();
      const out = makeRun(ctx, `w-${water}`, { water, chokepoints: 0 }).preview();
      expect(out.waterCells.length).toBeGreaterThan(0);
      const floor = new Set(out.floorCells.map(key));
      out.waterCells.forEach((c) => expect(floor.has(key(c))).toBe(true));
      const dry = new Set(out.floor!.cells);
      out.waterCells.forEach((c) => expect(dry.has(key(c))).toBe(false));
      expect(dry.size + out.waterCells.length).toBe(floor.size);

      makeRun(ctx, `w-${water}`, { water, chokepoints: 0 }).accept();
      const layers = ctx.doc.levels[0].layers;
      const layer = layers.find((l) => l.type === 'custom' && l.name === 'water')!;
      expect(layer).toBeDefined();
      expect(layers.indexOf(layer)).toBeGreaterThan(layers.findIndex((l) => l.type === 'floor'));
      expect(Object.keys(layer.cells!)).toHaveLength(out.waterCells.length);
      expect(
        Object.values(layer.cells!).every(
          (c) => 'assetId' in c.fill && c.fill.assetId === 'floor-water',
        ),
      ).toBe(true);
    }
    const none = makeRun(await setup(), 'w-none', { water: 'none' }).preview();
    expect(none.waterCells).toEqual([]);
    expect(none.waterFloor).toBeUndefined();
  });

  it('keeps hidden passages GM only: gone from the player filter and the player scene', async () => {
    for (let i = 0; i < 5; i++) {
      const ctx = await setup();
      const run = makeRun(ctx, `h-${i}`, { hiddenPassages: 2, chokepoints: 0 });
      const out = run.preview();
      expect(out.hiddenCells).toHaveLength(6);
      run.accept();

      const gm = buildExportScene(ctx.doc, undefined, true);
      const player = buildExportScene(ctx.doc, undefined, false);
      const gmData = collectWalls(gm.layers);
      const plData = collectWalls(player.layers);
      expect(gmData.openings.filter((o) => o.kind === 'secret-door')).toHaveLength(2);
      expect(gmData.walls.filter((w) => w.visibility === 'gm')).toHaveLength(2);
      expect(plData.openings.some((o) => o.kind === 'secret-door')).toBe(false);
      expect(plData.walls.some((w) => w.visibility === 'gm')).toBe(false);
      expect(plData.walls.length).toBe(gmData.walls.length - 2);

      // The chamber floor lives on a gm layer that the player never gets.
      const hidden = ctx.doc.levels[0].layers.find((l) => l.name === 'hidden')!;
      expect(hidden.visibility).toBe('gm');
      expect(Object.keys(hidden.cells!)).toHaveLength(6);
      expect(player.layers.some((l) => l.name === 'hidden')).toBe(false);
      const filtered = filterForPlayer(ctx.doc).levels[0].layers;
      expect(filtered.some((l) => l.name === 'hidden')).toBe(false);
      expect(filtered.flatMap((l) => l.openings ?? []).some((o) => o.kind === 'secret-door')).toBe(
        false,
      );
      const shown = new Set(player.layers.flatMap((l) => Object.keys(l.cells ?? {})));
      out.hiddenCells.forEach((c) => expect(shown.has(key(c))).toBe(false));
    }
  });

  it('never writes the hidden chamber onto a player-visible layer of the same name', async () => {
    const ctx = await setup();
    const level = ctx.doc.levels[0];
    level.layers.push({
      id: 'hidden',
      name: 'hidden',
      type: 'custom',
      base: false,
      visible: true,
      visibility: 'player',
    });
    const run = makeRun(ctx, 'h-0', { hiddenPassages: 2, chokepoints: 0 });
    const out = run.preview();
    run.accept();
    const user = level.layers.find((l) => l.id === 'hidden')!;
    expect(Object.keys(user.cells ?? {})).toHaveLength(0);
    const shown = new Set(
      buildExportScene(ctx.doc, undefined, false).layers.flatMap((l) => Object.keys(l.cells ?? {})),
    );
    out.hiddenCells.forEach((c) => expect(shown.has(key(c))).toBe(false));
    const gmLayer = level.layers.find((l) => l.visibility === 'gm' && l.name === 'hidden')!;
    expect(Object.keys(gmLayer.cells!)).toHaveLength(6);
  });

  it('scatters cave props (tagged cave first, else rocks) on dry floor only', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = await setup();
    const out = makeRun(ctx, 'sc', { scatter: true, chokepoints: 0 }).preview();
    expect(out.objects!.length).toBeGreaterThan(5);
    expect(new Set(out.objects!.map((o) => o.assetId))).toEqual(new Set(['stalagmite']));
    const dry = new Set(out.floor!.cells);
    out.objects!.forEach((o) =>
      expect(dry.has(`${Math.floor(o.pos[0])},${Math.floor(o.pos[1])}`)).toBe(true),
    );
    expect(makeRun(ctx, 'sc', { scatter: false, chokepoints: 0 }).preview().objects).toEqual([]);

    const lib = new Map([...fixture()].filter(([id]) => id !== 'stalagmite')) as never;
    const rocks = makeRun(ctx, 'sc', { chokepoints: 0 }, lib).preview();
    expect(new Set(rocks.objects!.map((o) => o.assetId))).toEqual(new Set(['rock']));
    const none = makeRun(ctx, 'sc', { chokepoints: 0 }, new Map() as never).preview();
    expect(none.objects).toEqual([]);
    expect(none.warnings.length).toBeGreaterThan(0);
  });

  it('skips floor cells with a warning on gridless maps and works on hex', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const none = await setup({ type: 'none' } as Grid);
    const g = makeRun(none, 'g', { chokepoints: 1 }).preview();
    expect(g.floor).toBeUndefined();
    expect(g.waterFloor).toBeUndefined();
    expect(g.walls!.length).toBeGreaterThan(0);
    expect(g.warnings.length).toBeGreaterThan(0);

    const hex = await setup({ type: 'hex-flat', size: 5, unit: 'ft' });
    const h = makeRun(hex, 'hx', { size: 24, chokepoints: 0 }).preview();
    expect(h.floor!.cells.length).toBeGreaterThan(0);
    expect(h.floorCells.length).toBeGreaterThan(0);
  });

  it('accept goes through the framework as one undo step and records the seed', async () => {
    const ctx = await setup();
    const run = makeRun(ctx, 'acc');
    run.preview();
    expect(run.reroll()).not.toBe('acc');
    run.accept();
    expect(ctx.doc.generator?.id).toBe('cave');
    expect(ctx.doc.seed).toBe(run.seed);
    const layers = () => ctx.doc.levels[0].layers;
    expect(
      Object.keys(layers().find((l) => l.type === 'floor')!.cells ?? {}).length,
    ).toBeGreaterThan(0);
    ctx.s.historyFor(ctx.doc.id).undo();
    expect(layers().every((l) => !Object.keys(l.cells ?? {}).length)).toBe(true);
    expect(layers().some((l) => l.name === 'water' || l.name === 'hidden')).toBe(false);
    expect(collectWalls(layers()).walls).toHaveLength(0);
    expect(collectObjects(layers())).toHaveLength(0);
    expect(ctx.doc.generator).toBeUndefined();
  });

  it('warns about fewer chokepoints than asked when the cave is too small', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = await setup();
    const out: CaveOutput = makeRun(ctx, 'small', { size: 24, chokepoints: 6 }).preview();
    expect(out.chokepoints.length).toBeLessThan(6);
    expect(out.warnings.some((w) => w.includes('chokepoints'))).toBe(true);
  });
});
