import { describe, expect, it, vi } from 'vitest';
import { buildExportScene } from '../../export/pngScene';
import { MemoryProjectStore } from '../../model/projectStore';
import { createProject } from '../../model/projectIO';
import { createMap } from '../../model/mapActions';
import { collectObjects } from '../../model/objects';
import type { Grid, MapDoc } from '../../model/types';
import { addWallCommand, collectWalls, openingGeometry, wallSpans } from '../../model/walls';
import { filterForPlayer } from '../../model/visibility';
import { rectArea } from '../area';
import { GeneratorRun, listGenerators } from '../framework';
import { rectPoly } from '../occupancy';
import { dungeonGenerator, THEME_ROOMS, type DungeonOutput, type DungeonParams } from './dungeon';
import { ROOM_TYPES, roomTypes } from './furnishRoom';

type P = [number, number];

/** Fixture library: one asset per furniture tag, a stone floor, and a trap. */
function fixture(extra: Record<string, unknown> = {}) {
  const tags = new Set<string>();
  for (const def of Object.values(roomTypes)) for (const i of def.items) tags.add(i.tag);
  const entries: [string, unknown][] = [...tags].map((tag) => [
    tag,
    { id: tag, tags: [tag], footprint: [1, 1], variants: [], license: 'CC0-1.0' },
  ]);
  entries.push([
    'flagstone',
    {
      id: 'flagstone',
      category: 'floor',
      tags: ['stone'],
      footprint: [1, 1],
      variants: [],
      license: 'CC0-1.0',
    },
  ]);
  entries.push([
    'trap-plate',
    { id: 'trap-plate', tags: ['trap'], footprint: [1, 1], variants: [], license: 'CC0-1.0' },
  ]);
  for (const [id, v] of Object.entries(extra)) entries.push([id, v]);
  return new Map(entries) as unknown as ReadonlyMap<string, never>;
}

const SQUARE: Grid = { type: 'square', size: 5, unit: 'ft' };

async function setup(grid: Grid = SQUARE) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'D', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  doc.grid = grid;
  return { s, doc, levelId: doc.levels[0].id };
}

function makeRun(
  ctx: Awaited<ReturnType<typeof setup>>,
  seed: string,
  params: Partial<DungeonParams> = {},
  library = fixture(),
  area?: ReturnType<typeof rectArea>,
) {
  return new GeneratorRun(
    dungeonGenerator,
    { session: ctx.s, doc: ctx.doc, levelId: ctx.levelId, library, area },
    seed,
    { ...dungeonGenerator.defaults, ...params },
  );
}

/** Walkable node at a point: a room index, a corridor component ("c<n>"), or null (solid). */
function nodeMap(out: DungeonOutput) {
  const comp = new Map<string, number>();
  const set = new Set(out.corridorCells.map(([x, y]) => `${x},${y}`));
  let n = 0;
  for (const [x, y] of out.corridorCells) {
    if (comp.has(`${x},${y}`)) continue;
    const stack = [`${x},${y}`];
    comp.set(stack[0], n);
    while (stack.length) {
      const [cx, cy] = stack.pop()!.split(',').map(Number);
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const k = `${cx + dx},${cy + dy}`;
        if (set.has(k) && !comp.has(k)) {
          comp.set(k, n);
          stack.push(k);
        }
      }
    }
    n++;
  }
  return (p: P): string | null => {
    const x = Math.floor(p[0]);
    const y = Math.floor(p[1]);
    const r = out.rooms.findIndex(
      (room) =>
        x >= room.polygon[0][0] &&
        x < room.polygon[2][0] &&
        y >= room.polygon[0][1] &&
        y < room.polygon[2][1],
    );
    if (r >= 0) return `r${r}`;
    const c = comp.get(`${x},${y}`);
    return c === undefined ? null : `c${c}`;
  };
}

describe('dungeon generator', () => {
  it('is a battlemap-only generator', () => {
    const g = listGenerators().find((x) => x.id === 'dungeon');
    expect(g?.mapKinds).toEqual(['battlemap']);
    expect(g?.defaults).toMatchObject({ commercialSafeOnly: false, furnish: true });
    for (const rooms of Object.values(THEME_ROOMS))
      for (const r of rooms) expect(ROOM_TYPES as readonly string[]).toContain(r);
  });

  it('20 seeds: no overlap, doors open into walkable space, all rooms reachable', async () => {
    const ctx = await setup();
    let secrets = 0;
    for (let n = 0; n < 20; n++) {
      const run = makeRun(ctx, `seed-${n}`, {
        secretDoorChance: 50,
        loops: 50,
        corridorWidth: n % 2 ? 2 : 1,
      });
      const out = run.preview();
      expect(out.warnings.filter((w) => /joined|Placed/.test(w))).toEqual([]);

      // Rooms do not overlap (nor touch).
      out.rooms.forEach((a, i) =>
        out.rooms.slice(i + 1).forEach((b) => {
          const sep =
            a.polygon[2][0] + 1 <= b.polygon[0][0] ||
            b.polygon[2][0] + 1 <= a.polygon[0][0] ||
            a.polygon[2][1] + 1 <= b.polygon[0][1] ||
            b.polygon[2][1] + 1 <= a.polygon[0][1];
          expect(sep).toBe(true);
        }),
      );

      run.accept();
      const level = ctx.doc.levels[0];
      const { walls, openings } = collectWalls(level.layers);
      const wallById = new Map(walls.map((w) => [w.id, w]));
      const nodeAt = nodeMap(out);
      const edges: [string, string][] = [];
      for (const o of openings) {
        const g = openingGeometry(wallById.get(o.wallId)!, o);
        const c: P = [(g.from[0] + g.to[0]) / 2, (g.from[1] + g.to[1]) / 2];
        const a = nodeAt([c[0] - g.dir[1] * 0.5, c[1] + g.dir[0] * 0.5]);
        const b = nodeAt([c[0] + g.dir[1] * 0.5, c[1] - g.dir[0] * 0.5]);
        // Both sides of every door are floor.
        expect(a).not.toBeNull();
        expect(b).not.toBeNull();
        edges.push([a!, b!]);
        if (o.kind === 'secret-door') {
          secrets++;
          expect(o.visibility).toBe('gm');
        }
      }
      // BFS from the entrance, secret doors included.
      const start = `r${out.entrance}`;
      const seen = new Set([start]);
      for (let grew = true; grew;) {
        grew = false;
        for (const [a, b] of edges)
          if (seen.has(a) !== seen.has(b)) {
            seen.add(a).add(b);
            grew = true;
          }
      }
      out.rooms.forEach((_, i) => expect(seen.has(`r${i}`)).toBe(true));
      // The entrance room only has ordinary doors.
      out.doors.filter((d) => d.room === out.entrance).forEach((d) => expect(d.secret).toBe(false));

      // Player view: no secret doors, no traps.
      const player = filterForPlayer(ctx.doc);
      const pl = player.levels[0].layers;
      expect(collectWalls(pl).openings.some((o) => o.kind === 'secret-door')).toBe(false);
      expect(collectObjects(pl).some((o) => o.assetId === 'trap-plate')).toBe(false);
      expect(collectObjects(level.layers).filter((o) => o.assetId === 'trap-plate')).toHaveLength(
        3,
      );

      level.layers.forEach((l) => {
        l.walls = [];
        l.openings = [];
        l.objects = [];
        l.cells = {};
      });
    }
    expect(secrets).toBeGreaterThan(0);
  });

  it('closes the gap of a secret door in the player view and the player scene', async () => {
    const ctx = await setup();
    const run = makeRun(ctx, 'gap', { secretDoorChance: 100, trapCount: 4, loops: 0 });
    const out = run.preview();
    run.accept();
    expect(out.doors.some((d) => d.secret)).toBe(true);

    const gm = buildExportScene(ctx.doc, undefined, true);
    const player = buildExportScene(ctx.doc, undefined, false);
    const gmData = collectWalls(gm.layers);
    const plData = collectWalls(player.layers);
    expect(gmData.openings.some((o) => o.kind === 'secret-door')).toBe(true);
    expect(plData.openings.some((o) => o.kind === 'secret-door')).toBe(false);
    expect(collectObjects(player.layers).filter((o) => o.assetId === 'trap-plate')).toEqual([]);
    expect(collectObjects(gm.layers).filter((o) => o.assetId === 'trap-plate')).toHaveLength(4);

    // Drawn wall length: every secret door gap is closed again, ordinary doors stay open.
    const length = (data: ReturnType<typeof collectWalls>) =>
      data.walls.reduce(
        (sum, w) =>
          sum +
          wallSpans(w, data.openings).reduce(
            (s, [a, b]) => s + Math.hypot(b[0] - a[0], b[1] - a[1]),
            0,
          ),
        0,
      );
    const secretWidth = gmData.openings
      .filter((o) => o.kind === 'secret-door')
      .reduce((s, o) => s + o.width, 0);
    expect(length(plData) - length(gmData)).toBeCloseTo(secretWidth, 6);
    // Player data still has the same walls.
    expect(plData.walls.length).toBe(gmData.walls.length);
    expect(filterForPlayer(ctx.doc).levels[0].layers.flatMap((l) => l.openings ?? [])).toEqual(
      plData.openings,
    );
  });

  it('furnishes rooms (and only then) with objects inside the rooms', async () => {
    const ctx = await setup();
    const on = makeRun(ctx, 'f1', { trapCount: 0 }).preview();
    const off = makeRun(ctx, 'f1', { trapCount: 0, furnish: false }).preview();
    expect(on.objects?.length ?? 0).toBeGreaterThan(0);
    expect(off.objects?.length ?? 0).toBe(0);
    const nodeAt = nodeMap(on);
    for (const o of on.objects ?? []) expect(nodeAt(o.pos)?.startsWith('r')).toBe(true);
  });

  it('is deterministic per seed and stays inside a selected area', async () => {
    const ctx = await setup();
    const area = rectArea([3, 3], [33, 29], SQUARE);
    const a = makeRun(ctx, 'same', {}, fixture(), area).preview();
    const b = makeRun(ctx, 'same', {}, fixture(), area).preview();
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    for (const r of a.rooms) {
      expect(r.polygon[0][0]).toBeGreaterThanOrEqual(3);
      expect(r.polygon[0][1]).toBeGreaterThanOrEqual(3);
      expect(r.polygon[2][0]).toBeLessThanOrEqual(33);
      expect(r.polygon[2][1]).toBeLessThanOrEqual(29);
    }
  });

  it('keeps clear of existing walls', async () => {
    const ctx = await setup();
    const layerId = ctx.doc.levels[0].layers.find((l) => l.type === 'walls')!.id;
    addWallCommand(ctx.s, ctx.doc, {
      layerId,
      points: [
        [0, -20],
        [0, 20],
      ],
    }).do();
    for (let n = 0; n < 5; n++) {
      const out = makeRun(ctx, `wall-${n}`).preview();
      for (const r of out.rooms) expect(r.polygon[2][0] <= -1 || r.polygon[0][0] >= 1).toBe(true);
      for (const [x] of out.corridorCells) expect(x !== -1 && x !== 0).toBe(true);
    }
  });

  it('skips traps (with a warning) when the library has no trap asset', async () => {
    const ctx = await setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lib = new Map([...fixture()].filter(([id]) => id !== 'trap-plate')) as ReadonlyMap<
      string,
      never
    >;
    const out = makeRun(ctx, 'notrap', { trapCount: 3 }, lib).preview();
    expect(out.warnings.some((w) => /trap/i.test(w))).toBe(true);
    warn.mockRestore();
  });

  it('honours commercialSafeOnly for traps', async () => {
    const ctx = await setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lib = fixture({
      'trap-nc': {
        id: 'trap-nc',
        tags: ['trap'],
        footprint: [1, 1],
        variants: [],
        license: 'CC-BY-NC-4.0',
      },
    });
    const out = makeRun(ctx, 'cs', { trapCount: 5, commercialSafeOnly: true }, lib).preview();
    expect((out.objects ?? []).some((o) => o.assetId === 'trap-nc')).toBe(false);
    warn.mockRestore();
  });

  it.each([
    ['hex-flat', { type: 'hex-flat', size: 5, unit: 'ft' } as Grid],
    ['hex-pointy', { type: 'hex-pointy', size: 5, unit: 'ft' } as Grid],
    ['none', { type: 'none', size: 5, unit: 'ft' } as Grid],
  ])('works on %s grids (floor cells only where there is a grid)', async (_n, grid) => {
    const ctx = await setup(grid);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const out = makeRun(ctx, 'g1').preview();
    expect(out.rooms.length).toBeGreaterThan(1);
    if (grid.type === 'none') {
      expect(out.floor).toBeUndefined();
      expect(out.warnings.some((w) => /no grid/i.test(w))).toBe(true);
    } else expect(out.floor!.cells.length).toBeGreaterThan(0);
    // Geometry stays axis-aligned, grid independent.
    for (const w of out.walls ?? [])
      for (let i = 0; i + 1 < w.points.length; i++)
        expect(w.points[i][0] === w.points[i + 1][0] || w.points[i][1] === w.points[i + 1][1]).toBe(
          true,
        );
    warn.mockRestore();
  });

  it('floor cells on a square grid are exactly the room and corridor cells', async () => {
    const ctx = await setup();
    const out = makeRun(ctx, 'cells').preview();
    const want = new Set(out.corridorCells.map(([x, y]) => `${x},${y}`));
    for (const r of out.rooms)
      for (let y = r.polygon[0][1]; y < r.polygon[2][1]; y++)
        for (let x = r.polygon[0][0]; x < r.polygon[2][0]; x++) want.add(`${x},${y}`);
    expect(new Set(out.floor!.cells)).toEqual(want);
    // Trap objects sit on floor cells.
    for (const o of out.objects ?? [])
      expect(want.has(`${Math.floor(o.pos[0])},${Math.floor(o.pos[1])}`)).toBe(true);
    expect(rectPoly(0, 0, 1, 1)).toHaveLength(4);
  });

  it('refuses a settlement map', async () => {
    const ctx = await setup();
    const doc = { ...ctx.doc, kind: 'world' } as MapDoc;
    const run = new GeneratorRun(
      dungeonGenerator,
      { session: ctx.s, doc, levelId: ctx.levelId, library: fixture() },
      's',
    );
    expect(() => run.preview()).toThrow();
  });
});

const painterlyManifest = import.meta.glob('../../../content/painterly-placeholder/manifest.json', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;

describe('shipped content', () => {
  it('painterly-placeholder ships a commercial-safe trap asset with a footprint', () => {
    const raw = Object.values(painterlyManifest)[0];
    expect(raw).toBeTruthy();
    const m = JSON.parse(raw) as {
      assets: { tags?: string[]; footprint?: number[]; license: string }[];
    };
    const traps = m.assets.filter((a) => (a.tags ?? []).includes('trap'));
    expect(traps.length).toBeGreaterThan(0);
    for (const a of traps) {
      expect(Array.isArray(a.footprint)).toBe(true);
      expect(a.license).toBe('CC0-1.0');
    }
  });
});
