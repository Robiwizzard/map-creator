import { describe, expect, it, vi } from 'vitest';
import { MemoryProjectStore } from '../../model/projectStore';
import { createProject } from '../../model/projectIO';
import { createMap } from '../../model/mapActions';
import { collectWalls, openingGeometry } from '../../model/walls';
import type { Grid, Layer } from '../../model/types';
import { markersOnLevel, filterForPlayer } from '../../model/visibility';
import { polygonArea, polygonAreaFrom, rectArea, selectRoom, type Area } from '../area';
import { GeneratorRun, listGenerators } from '../framework';
import { inRegion } from '../occupancy';
import {
  BUILDING_TYPES,
  buildingLayoutGenerator,
  buildingTypes,
  interiorPoint,
  type BuildingLevelOutput,
  type BuildingOutput,
  type BuildingParams,
} from './buildingLayout';
import { roomTypes } from './furnishRoom';

type P = [number, number];

/** Fixture library: one asset per furniture tag used by the room types, plus a floor. */
function fixture() {
  const tags = new Set<string>();
  for (const def of Object.values(roomTypes)) for (const i of def.items) tags.add(i.tag);
  const size = (tag: string): P =>
    tag === 'bar' ? [3, 1] : tag === 'bed' ? [2, 1] : tag === 'stairs' ? [1, 2] : [1, 1];
  tags.add('stairs');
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

  describe('extra levels and stairs', () => {
    /** Rooms reachable from `start` through the real doors of `layers` (like ticket 32). */
    function reachable(rooms: { polygon: P[] }[], layers: Layer[], start: number): Set<number> {
      const at = (p: P) => rooms.findIndex((r) => inRegion(p, r.polygon));
      const { walls, openings } = collectWalls(layers);
      const byId = new Map(walls.map((w) => [w.id, w]));
      const edges: [number, number][] = [];
      for (const o of openings.filter((x) => x.kind === 'door')) {
        const g = openingGeometry(byId.get(o.wallId)!, o);
        const c: P = [(g.from[0] + g.to[0]) / 2, (g.from[1] + g.to[1]) / 2];
        const side = (sx: number, sy: number): number[] =>
          [-1, 0, 1].map((w) =>
            at([c[0] + g.dir[0] * 0.5 * w + sx * 0.5, c[1] + g.dir[1] * 0.5 * w + sy * 0.5]),
          );
        const f = side(-g.dir[1], g.dir[0]);
        const b = side(g.dir[1], -g.dir[0]);
        if (new Set(f).size !== 1 || new Set(b).size !== 1) continue;
        edges.push([f[0], b[0]]);
      }
      const seen = new Set<number>([start]);
      for (let grew = true; grew;) {
        grew = false;
        for (const [a, b] of edges)
          if (seen.has(a) !== seen.has(b)) {
            seen.add(a).add(b);
            grew = true;
          }
      }
      seen.delete(-1);
      return seen;
    }

    const stairObjects = (layers: Layer[]) =>
      layers.flatMap((l) => l.objects ?? []).filter((o) => o.assetId === 'stairs');

    async function inn(
      grid: Grid,
      seed: string,
      params: Partial<BuildingParams>,
      area = (g: Grid) => rectArea([2, 2], [14, 12], g),
    ) {
      const ctx = await setup(grid);
      const run = makeRun(ctx, area(grid), seed, { buildingType: 'tavern-inn', ...params });
      const out = run.preview();
      return { ctx, run, out };
    }

    it('tavern-inn with a cellar and one upper floor: 3 levels, shared stairs, linked markers', async () => {
      const { ctx, run, out } = await inn(SQUARE, 'stairs-1', { upperFloors: 1, cellar: true });
      expect(out.extraLevels.map((l) => l.key)).toEqual(['cellar', 'upper-1']);
      run.accept();
      const doc = ctx.doc;
      expect(doc.levels.map((l) => l.id)).toEqual(['cellar', 'ground', 'upper-1']);

      // The stair object is at the same position and turn on every level.
      const stairs = doc.levels.map((l) => stairObjects(l.layers));
      for (const list of stairs) expect(list).toHaveLength(1);
      expect(new Set(stairs.map((l) => JSON.stringify([l[0].pos, l[0].rotation]))).size).toBe(1);
      expect(out.stairwell!.pos).toEqual(stairs[0][0].pos);

      // Markers: up/down on the ground floor, one on each of the others, all linking both ways.
      const links = doc.markers.map((m) => `${m.levelId}>${m.target}`).sort();
      expect(links).toEqual(
        [
          `cellar>${doc.id}#ground`,
          `ground>${doc.id}#cellar`,
          `ground>${doc.id}#upper-1`,
          `upper-1>${doc.id}#ground`,
        ].sort(),
      );
      for (const m of doc.markers) {
        const lv = doc.levels.find((l) => l.id === m.levelId)!;
        const o = stairObjects(lv.layers)[0];
        expect(Math.hypot(m.pos[0] - o.pos[0], m.pos[1] - o.pos[1])).toBeLessThan(0.5);
      }
      expect(markersOnLevel(doc.markers, 'cellar').map((m) => m.levelId)).toEqual(['cellar']);
      expect(filterForPlayer(doc).markers).toHaveLength(4);

      // Room programs per level.
      expect(out.extraLevels[0].rooms.every((r) => r.type === 'storage')).toBe(true);
      expect(out.extraLevels[1].rooms.some((r) => r.type === 'bedroom')).toBe(true);
      expect(out.extraLevels[1].rooms.some((r) => r.entrance)).toBe(false);

      // One undo removes every level, marker and object; redo brings them all back.
      const h = ctx.s.historyFor(doc.id);
      h.undo();
      expect(doc.levels.map((l) => l.id)).toEqual(['ground']);
      expect(doc.markers).toEqual([]);
      expect(doc.levels[0].layers.flatMap((l) => l.walls ?? [])).toHaveLength(0);
      h.redo();
      expect(doc.levels.map((l) => l.id)).toEqual(['cellar', 'ground', 'upper-1']);
      expect(doc.markers).toHaveLength(4);
      expect(stairObjects(doc.levels[2].layers)).toHaveLength(1);
    });

    it('every room on every level is reachable from that level stairs (seeds, L shape, 3 floors)', async () => {
      const L: P[] = [
        [0, 0],
        [16, 0],
        [16, 8],
        [8, 8],
        [8, 16],
        [0, 16],
      ];
      for (const [seed, shape] of [
        ['a', 'rect'],
        ['b', 'rect'],
        ['c', 'rect'],
        ['d', 'L'],
        ['e', 'L'],
      ] as const) {
        const { ctx, run, out } = await inn(
          SQUARE,
          `reach-${seed}`,
          { upperFloors: 3, cellar: true },
          (g) => (shape === 'L' ? polygonAreaFrom(L, g) : rectArea([2, 2], [16, 12], g)),
        );
        expect(out.warnings.filter((w) => /stairwell|joined|smaller/.test(w))).toEqual([]);
        run.accept();
        const levels: { key: string; rooms: BuildingLevelOutput['rooms'] }[] = [
          { key: 'ground', rooms: out.rooms },
          ...out.extraLevels,
        ];
        expect(ctx.doc.levels.map((l) => l.id).sort()).toEqual(
          ['cellar', 'ground', 'upper-1', 'upper-2', 'upper-3'].sort(),
        );
        for (const { key, rooms } of levels) {
          const lv = ctx.doc.levels.find((l) => l.id === key)!;
          const pos = out.stairwell!.pos;
          const start = rooms.findIndex((r) => inRegion(pos, r.polygon));
          expect(start, `${seed}/${key} stairs inside a room`).toBeGreaterThanOrEqual(0);
          const seen = reachable(rooms, lv.layers, start);
          expect(seen.size, `${seed}/${key}`).toBe(rooms.length);
          // The stair footprint stays inside its room.
          expect(out.stairwell!.polygon.every((c) => inRegion(c, rooms[start].polygon))).toBe(true);
          // Only the ground floor has an outside door.
          const { walls, openings } = collectWalls(lv.layers);
          const outer = walls.find((w) => w.closed)!;
          const doorsOnOuter = openings.filter((o) => o.wallId === outer.id && o.kind === 'door');
          expect(doorsOnOuter.length).toBe(key === 'ground' ? 1 : 0);
        }
      }
    });

    it('works the same on square, hex and gridless maps', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const grids: Grid[] = [
        SQUARE,
        { type: 'hex-flat', size: 5, unit: 'ft' },
        { type: 'none', size: 5, unit: 'ft' },
      ];
      const results = [];
      for (const g of grids) {
        const { ctx, run, out } = await inn(g, 'grids', { upperFloors: 1, cellar: true });
        expect(out.stairwell).toBeDefined();
        run.accept();
        expect(ctx.doc.levels.map((l) => l.id)).toEqual(['cellar', 'ground', 'upper-1']);
        expect(ctx.doc.markers).toHaveLength(4);
        const pos = ctx.doc.levels.map((l) => stairObjects(l.layers)[0].pos);
        expect(new Set(pos.map((p) => JSON.stringify(p))).size).toBe(1);
        results.push(out.stairwell!.pos);
      }
      // Geometry is grid independent: the stairwell is the same everywhere.
      expect(results[1]).toEqual(results[0]);
      expect(results[2]).toEqual(results[0]);
      warn.mockRestore();
    });

    it('without a stairs asset: warns and still places the markers', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const ctx = await setup();
      const lib = new Map([...fixture()].filter(([k]) => k !== 'stairs'));
      const run = new GeneratorRun(
        buildingLayoutGenerator,
        {
          session: ctx.s,
          doc: ctx.doc,
          levelId: ctx.levelId,
          library: lib as never,
          area: rectArea([2, 2], [14, 12], SQUARE),
        },
        'nostairs',
        { ...buildingLayoutGenerator.defaults, buildingType: 'tavern-inn', upperFloors: 1 },
      );
      const out = run.preview();
      expect(out.warnings.some((w) => /stairs asset/.test(w))).toBe(true);
      run.accept();
      expect(ctx.doc.levels.map((l) => l.id)).toEqual(['ground', 'upper-1']);
      expect(ctx.doc.markers).toHaveLength(2);
      expect(ctx.doc.levels.flatMap((l) => stairObjects(l.layers))).toHaveLength(0);
      warn.mockRestore();
    });

    it('defaults add no extra levels or markers', async () => {
      const { ctx, run, out } = await inn(SQUARE, 'plain', {});
      expect(out.extraLevels).toEqual([]);
      run.accept();
      expect(ctx.doc.levels).toHaveLength(1);
      expect(ctx.doc.markers).toEqual([]);
    });
  });
});
