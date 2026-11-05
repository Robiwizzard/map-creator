import { describe, expect, it, vi } from 'vitest';
import { MemoryProjectStore } from '../../model/projectStore';
import { createProject } from '../../model/projectIO';
import { createMap } from '../../model/mapActions';
import { collectWalls, openingGeometry } from '../../model/walls';
import type { Grid } from '../../model/types';
import { polygonArea, polygonAreaFrom, rectArea, selectRoom, type Area } from '../area';
import { GeneratorRun, listGenerators } from '../framework';
import { inRegion } from '../occupancy';
import {
  BUILDING_TYPES,
  buildingLayoutGenerator,
  buildingTypes,
  interiorPoint,
  type BuildingOutput,
  type BuildingParams,
} from './buildingLayout';
import { roomTypes } from './furnishRoom';

type P = [number, number];

/** Fixture library: one asset per furniture tag used by the room types, plus a floor. */
function fixture() {
  const tags = new Set<string>();
  for (const def of Object.values(roomTypes)) for (const i of def.items) tags.add(i.tag);
  const size = (tag: string): P => (tag === 'bar' ? [3, 1] : tag === 'bed' ? [2, 1] : [1, 1]);
  const entries: [string, unknown][] = [...tags].map((tag) => [
    tag,
    { id: tag, tags: [tag], footprint: size(tag), variants: [], license: 'CC0-1.0' },
  ]);
  entries.push([
    'planks',
    {
      id: 'planks',
      category: 'floor',
      tags: ['wood'],
      footprint: [1, 1],
      variants: [],
      license: 'CC0-1.0',
    },
  ]);
  return new Map(entries) as unknown as ReadonlyMap<string, never>;
}

const SQUARE: Grid = { type: 'square', size: 5, unit: 'ft' };

async function setup(grid: Grid = SQUARE) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  doc.grid = grid;
  return { s, doc, levelId: doc.levels[0].id };
}

function makeRun(
  ctx: Awaited<ReturnType<typeof setup>>,
  area: Area,
  seed: string,
  params: Partial<BuildingParams> = {},
) {
  return new GeneratorRun(
    buildingLayoutGenerator,
    { session: ctx.s, doc: ctx.doc, levelId: ctx.levelId, library: fixture(), area },
    seed,
    { ...buildingLayoutGenerator.defaults, ...params },
  );
}

/** Which room (index into out.rooms) holds the point; -1 is outside. */
const roomAt = (out: BuildingOutput, p: P) => out.rooms.findIndex((r) => inRegion(p, r.polygon));

describe('building layout generator', () => {
  it('is registered as a local generator with a building type param', () => {
    const g = listGenerators().find((x) => x.id === 'building-layout');
    expect(g?.scope).toBe('local');
    expect(g?.defaults).toMatchObject({ commercialSafeOnly: false });
    expect(Object.keys(buildingTypes).sort()).toEqual([...BUILDING_TYPES].sort());
  });

  it('tavern-inn 12x10, 20 seeds: reachable, closed, min areas, required rooms', async () => {
    const ctx = await setup();
    const def = buildingTypes['tavern-inn'];
    for (let n = 0; n < 20; n++) {
      const area = rectArea([2, 2], [14, 12], SQUARE);
      const run = makeRun(ctx, area, `seed-${n}`, { buildingType: 'tavern-inn' });
      const out = run.preview();
      expect(out.warnings.filter((w) => /smaller|joined|door/.test(w))).toEqual([]);

      // Required room types are present (with their minimum counts).
      for (const r of def.rooms.filter((x) => x.required)) {
        const count = out.rooms.filter((x) => x.type === r.type).length;
        expect(count).toBeGreaterThanOrEqual(r.count?.[0] ?? 1);
      }
      expect(out.rooms.filter((r) => r.entrance)).toHaveLength(1);

      // Write the walls into the map as an accept would, then check the real data.
      run.accept();
      const level = ctx.doc.levels[0];
      const { walls, openings } = collectWalls(level.layers);
      const doors = openings.filter((o) => o.kind !== 'window');
      const wallById = new Map(walls.map((w) => [w.id, w]));

      // Closed rooms with the minimum area.
      out.rooms.forEach((r, i) => {
        const room = selectRoom(level, SQUARE, interiorPoint(r.polygon));
        const slotMin = def.rooms.find((x) => x.type === r.type)!.min;
        expect(Math.abs(polygonArea(room.polygon))).toBeGreaterThanOrEqual(slotMin - 1e-6);
        expect(Math.abs(polygonArea(room.polygon))).toBeCloseTo(r.area, 5);
        expect(roomAt(out, interiorPoint(r.polygon))).toBe(i);
      });
      expect(out.rooms.reduce((s, r) => s + r.area, 0)).toBeCloseTo(120, 5);

      // BFS from outside through the actual door openings.
      const edges: [number, number][] = [];
      for (const o of doors) {
        const g = openingGeometry(wallById.get(o.wallId)!, o);
        const c: P = [(g.from[0] + g.to[0]) / 2, (g.from[1] + g.to[1]) / 2];
        const nrm: P = [-g.dir[1] * 0.5, g.dir[0] * 0.5];
        edges.push([
          roomAt(out, [c[0] + nrm[0], c[1] + nrm[1]]),
          roomAt(out, [c[0] - nrm[0], c[1] - nrm[1]]),
        ]);
      }
      expect(edges.some(([a, b]) => (a === -1) !== (b === -1))).toBe(true); // exterior door
      const seen = new Set<number>([-1]);
      for (let grew = true; grew;) {
        grew = false;
        for (const [a, b] of edges) {
          if (seen.has(a) !== seen.has(b)) {
            seen.add(a).add(b);
            grew = true;
          }
        }
      }
      expect(seen.size).toBe(out.rooms.length + 1);
      // The exterior door is on the entrance room, windows are on the outer wall.
      const entrance = out.rooms.findIndex((r) => r.entrance);
      expect(edges.some(([a, b]) => a === entrance && b === -1)).toBe(true);
      expect(openings.some((o) => o.kind === 'window')).toBe(true);
      ctx.doc.levels[0].layers.forEach((l) => {
        l.walls = [];
        l.openings = [];
        l.objects = [];
        l.cells = {};
      });
    }
  });

  it('keeps walls closed for non-rectangular footprints', async () => {
    const ctx = await setup();
    const shapes: Record<string, P[]> = {
      l: [
        [0, 0],
        [14, 0],
        [14, 6],
        [7, 6],
        [7, 14],
        [0, 14],
      ],
      slanted: [
        [0, 0],
        [16, 0],
        [13, 12],
        [2, 11],
      ],
    };
    for (const [name, pts] of Object.entries(shapes)) {
      for (const type of ['house', 'tavern-inn'] as const) {
        const area = polygonAreaFrom(pts, SQUARE);
        const out = makeRun(ctx, area, `shape-${name}`, { buildingType: type }).preview();
        const total = Math.abs(polygonArea(pts));
        expect(out.rooms.reduce((s, r) => s + r.area, 0)).toBeCloseTo(total, 4);
        const level = {
          id: 'x',
          name: 'x',
          layers: [
            {
              id: 'w',
              name: 'w',
              type: 'walls' as const,
              base: true,
              visible: true,
              visibility: 'player' as const,
              walls: out.walls!.map((w) => ({
                id: w.key,
                points: w.points as [number, number][],
                closed: w.closed,
                thickness: 0.15,
                style: 'solid' as const,
                visibility: 'player' as const,
              })),
              openings: [],
            },
          ],
        };
        for (const r of out.rooms) {
          const room = selectRoom(level, SQUARE, interiorPoint(r.polygon));
          expect(Math.abs(polygonArea(room.polygon))).toBeCloseTo(r.area, 4);
        }
        expect(out.openings!.some((o) => o.kind === 'door' && o.wallKey === 'outer')).toBe(true);
      }
    }
  });

  it('concave footprints: every room is reachable through doors with room to walk', async () => {
    const ctx = await setup();
    const shapes: P[][] = [
      [
        [0, 0],
        [14, 0],
        [14, 6],
        [7, 6],
        [7, 14],
        [0, 14],
      ],
      [
        [0, 0],
        [16, 0],
        [16, 12],
        [11, 12],
        [11, 5],
        [5, 5],
        [5, 12],
        [0, 12],
      ],
    ];
    for (const pts of shapes)
      for (const type of ['house', 'tavern-inn'] as const)
        for (const seed of ['p7', 'p1', 'p2', 'p3', 'p4', 'p5']) {
          const out = makeRun(ctx, polygonAreaFrom(pts, SQUARE), seed, {
            buildingType: type,
          }).preview();
          const level = {
            id: 'x',
            name: 'x',
            layers: [
              {
                id: 'w',
                name: 'w',
                type: 'walls' as const,
                base: true,
                visible: true,
                visibility: 'player' as const,
                walls: out.walls!.map((w) => ({
                  id: w.key,
                  points: w.points as [number, number][],
                  closed: w.closed,
                  thickness: w.thickness ?? 0.15,
                  style: 'solid' as const,
                  visibility: 'player' as const,
                })),
                openings: out.openings!.map((o, i) => ({
                  id: `o${i}`,
                  wallId: o.wallKey,
                  segment: o.segment,
                  t: o.t,
                  width: o.width,
                  kind: o.kind,
                  visibility: 'player' as const,
                })),
              },
            ],
          };
          const { walls, openings } = collectWalls(level.layers);
          const byId = new Map(walls.map((w) => [w.id, w]));
          const edges: [number, number][] = [];
          for (const o of openings.filter((x) => x.kind === 'door')) {
            const g = openingGeometry(byId.get(o.wallId)!, o);
            const c: P = [(g.from[0] + g.to[0]) / 2, (g.from[1] + g.to[1]) / 2];
            const side = (sx: number, sy: number, k: number): number[] =>
              [-1, 0, 1].map((w) =>
                roomAt(out, [
                  c[0] + g.dir[0] * 0.5 * w + sx * k,
                  c[1] + g.dir[1] * 0.5 * w + sy * k,
                ]),
              );
            const f = side(-g.dir[1], g.dir[0], 0.5);
            const b = side(g.dir[1], -g.dir[0], 0.5);
            // The same room across the whole door width on each side.
            if (new Set(f).size !== 1 || new Set(b).size !== 1) continue;
            edges.push([f[0], b[0]]);
          }
          const seen = new Set<number>([-1]);
          for (let grew = true; grew;) {
            grew = false;
            for (const [a, b] of edges)
              if (seen.has(a) !== seen.has(b)) {
                seen.add(a).add(b);
                grew = true;
              }
          }
          expect(seen.size, `${type}/${seed}`).toBe(out.rooms.length + 1);
        }
  });

  it('accept writes plain walls, openings, floor cells and objects; undo removes them', async () => {
    const ctx = await setup();
    const area = rectArea([0, 0], [12, 10], SQUARE);
    const run = makeRun(ctx, area, 'plain', { buildingType: 'tavern-inn' });
    const out = run.preview();
    run.accept();
    const layers = ctx.doc.levels[0].layers;
    const walls = layers.flatMap((l) => l.walls ?? []);
    expect(walls).toHaveLength(out.walls!.length);
    expect(layers.flatMap((l) => l.openings ?? [])).toHaveLength(out.openings!.length);
    expect(layers.flatMap((l) => l.objects ?? []).length).toBe(out.objects!.length);
    expect(out.objects!.length).toBeGreaterThan(0);
    expect(Object.keys(layers.find((l) => l.type === 'floor')!.cells ?? {})).toHaveLength(120);
    ctx.s.historyFor(ctx.doc.id).undo();
    expect(ctx.doc.levels[0].layers.flatMap((l) => l.walls ?? [])).toHaveLength(0);
  });

  it('works on hex and gridless maps (no floor cells without a grid)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const hex = await setup({ type: 'hex-flat', size: 5, unit: 'ft' });
    const hexOut = makeRun(hex, rectArea([0, 0], [12, 10], hex.doc.grid), 'g').preview();
    expect(hexOut.floor?.cells.length).toBeGreaterThan(0);
    const none = await setup({ type: 'none', size: 5, unit: 'ft' });
    const out = makeRun(none, rectArea([0, 0], [12, 10], none.doc.grid), 'g').preview();
    expect(out.floor).toBeUndefined();
    expect(out.walls!.length).toBeGreaterThan(1);
    expect(out.warnings.some((w) => /no grid/.test(w))).toBe(true);
    warn.mockRestore();
  });

  it('is deterministic per seed and honours commercialSafeOnly', async () => {
    const ctx = await setup();
    const area = rectArea([0, 0], [12, 10], SQUARE);
    const a = makeRun(ctx, area, 'same').preview();
    const b = makeRun(ctx, area, 'same').preview();
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const lib = new Map(
      [...fixture()].map(([k, v]) => [k, { ...(v as object), license: 'CC-BY-NC-4.0' }]),
    );
    const run = new GeneratorRun(
      buildingLayoutGenerator,
      { session: ctx.s, doc: ctx.doc, levelId: ctx.levelId, library: lib as never, area },
      'same',
      { buildingType: 'house', commercialSafeOnly: true },
    );
    expect(run.preview().objects).toEqual([]);
  });
});
