import { t } from '../../i18n';
import type { Point } from '../../editor/grid';
import { isCommercialSafe } from '../../assets/browse';
import type { AssetEntry } from '../../assets/manifest';
import type { Level, Opening, Wall } from '../../model/types';
import { polygonAreaFrom, selectRoom, type Area } from '../area';
import {
  plainDataCommand,
  plainPreviewLayers,
  registerGenerator,
  type Generator,
  type PlainObject,
  type PlainOpening,
  type PlainOutput,
  type PlainWall,
} from '../framework';
import { inRegion, polysOverlap, rectPoly, type Poly } from '../occupancy';
import type { Rng } from '../rng';
import { furnishRoomGenerator, roomTypes } from './furnishRoom';

export const DUNGEON_THEMES = ['crypt', 'prison', 'cellar', 'ruin', 'mine'] as const;
export type DungeonTheme = (typeof DUNGEON_THEMES)[number];

/** Room types a theme draws from (all exist in roomTypes.json). */
export const THEME_ROOMS: Record<DungeonTheme, string[]> = {
  crypt: ['crypt', 'crypt', 'temple', 'storage'],
  prison: ['prison-cell', 'prison-cell', 'prison-cell', 'hall', 'storage'],
  cellar: ['storage', 'storage', 'storage', 'kitchen'],
  ruin: ['hall', 'temple', 'storage', 'bedroom'],
  mine: ['storage', 'storage', 'smithy'],
};

export interface DungeonParams {
  /** Side of the square dungeon area in cells (ignored when an area is selected). */
  size: number;
  roomsMin: number;
  roomsMax: number;
  roomSizeMin: number;
  roomSizeMax: number;
  /** 1 or 2 cells. */
  corridorWidth: number;
  /** 0 to 100: share of the extra (loop) connections that are added. */
  loops: number;
  /** 0 to 100: chance that a door is a secret door. */
  secretDoorChance: number;
  trapCount: number;
  theme: DungeonTheme;
  furnish: boolean;
  /** Only use commercial-safe assets (the app also filters the library it passes in). */
  commercialSafeOnly: boolean;
}

export interface DungeonRoom {
  id: string;
  type: string;
  /** Room outline in grid-cell units (wall centre lines). */
  polygon: Poly;
  area: number;
  entrance: boolean;
}

export interface DungeonDoor {
  /** Index into `rooms`. */
  room: number;
  pos: Point;
  secret: boolean;
}

export interface DungeonOutput extends PlainOutput {
  rooms: DungeonRoom[];
  /** Corridor cells as their top-left corner [x, y] (each is 1 x 1 cell). */
  corridorCells: Point[];
  doors: DungeonDoor[];
  /** Index of the entrance room in `rooms`. */
  entrance: number;
  warnings: string[];
}

const WALL_THICKNESS = 0.2;
/** Smallest gap between two rooms (cells), so a corridor and its walls fit. */
const ROOM_GAP = 2;
const TURN_COST = 0.5;
const REUSE_DISCOUNT = 0.5;

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** True when the rectangles, grown by `pad` cells, overlap (touching does not count). */
function rectsOverlap(a: Rect, b: Rect, pad: number): boolean {
  return a.x0 - pad < b.x1 && b.x0 < a.x1 + pad && a.y0 - pad < b.y1 && b.y0 < a.y1 + pad;
}

const rectToPoly = (r: Rect): Poly => [
  [r.x0, r.y0],
  [r.x1, r.y0],
  [r.x1, r.y1],
  [r.x0, r.y1],
];

type Side = 'top' | 'right' | 'bottom' | 'left';
/** Wall segment index of each side of a room's closed wall (see rectToPoly). */
const SIDE_SEGMENT: Record<Side, number> = { top: 0, right: 1, bottom: 2, left: 3 };

/** Side of `r` that the square block at (bx, by) touches along its whole width, if any. */
function sideTouched(bx: number, by: number, cw: number, r: Rect): Side | null {
  const inX = bx >= r.x0 && bx + cw <= r.x1;
  const inY = by >= r.y0 && by + cw <= r.y1;
  if (inY && bx === r.x1) return 'right';
  if (inY && bx + cw === r.x0) return 'left';
  if (inX && by === r.y1) return 'bottom';
  if (inX && by + cw === r.y0) return 'top';
  return null;
}

// ---------- tiny binary heap ----------

class MinHeap {
  private items: [number, number][] = [];
  get size(): number {
    return this.items.length;
  }
  push(cost: number, id: number): void {
    const a = this.items;
    a.push([cost, id]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): [number, number] {
    const a = this.items;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

// ---------- wall chains for the corridor outlines ----------

/** Joins unit edges into polylines (open where edges branch or end, closed for loops). */
function chainEdges(edges: [Point, Point][]): { points: Point[]; closed: boolean }[] {
  const key = (p: Point) => `${p[0]},${p[1]}`;
  const adj = new Map<string, Point[]>();
  const pos = new Map<string, Point>();
  const link = (a: Point, b: Point) => {
    pos.set(key(a), a);
    const l = adj.get(key(a));
    if (l) l.push(b);
    else adj.set(key(a), [b]);
  };
  for (const [a, b] of edges) {
    link(a, b);
    link(b, a);
  }
  const used = new Set<string>();
  const edgeKey = (a: Point, b: Point) =>
    key(a) < key(b) ? `${key(a)}|${key(b)}` : `${key(b)}|${key(a)}`;
  const walk = (start: Point, first: Point) => {
    const pts: Point[] = [start];
    let prev = start;
    let cur = first;
    used.add(edgeKey(prev, cur));
    for (;;) {
      pts.push(cur);
      const nexts = adj.get(key(cur))!;
      if (nexts.length !== 2 || key(cur) === key(start)) break;
      const next = nexts.find((n) => key(n) !== key(prev))!;
      if (used.has(edgeKey(cur, next))) break;
      used.add(edgeKey(cur, next));
      prev = cur;
      cur = next;
    }
    return pts;
  };
  const simplify = (pts: Point[], closed: boolean): Point[] => {
    const out: Point[] = [];
    for (let i = 0; i < pts.length; i++) {
      const edge = i === 0 || i === pts.length - 1;
      if (edge && !closed) {
        out.push(pts[i]);
        continue;
      }
      const p = pts[(i + pts.length - 1) % pts.length];
      const n = pts[(i + 1) % pts.length];
      const c = pts[i];
      if ((c[0] - p[0]) * (n[1] - c[1]) - (c[1] - p[1]) * (n[0] - c[0]) !== 0) out.push(c);
    }
    return out;
  };
  const chains: { points: Point[]; closed: boolean }[] = [];
  for (const [k, ns] of adj)
    if (ns.length !== 2)
      for (const n of ns) {
        if (used.has(edgeKey(pos.get(k)!, n))) continue;
        chains.push({ points: simplify(walk(pos.get(k)!, n), false), closed: false });
      }
  for (const [k, ns] of adj)
    for (const n of ns) {
      if (used.has(edgeKey(pos.get(k)!, n))) continue;
      const pts = walk(pos.get(k)!, n);
      pts.pop(); // the loop returns to its start
      chains.push({ points: simplify(pts, true), closed: true });
    }
  return chains.filter((c) => c.points.length >= 2);
}

// ---------- furnishing ----------

/** Furnish each room from the walls just made (as a temporary level), so doors are the real ones. */
function furnishRooms(
  rooms: DungeonRoom[],
  walls: PlainWall[],
  openings: PlainOpening[],
  ctx: Parameters<typeof furnishRoomGenerator.run>[0],
  rng: Rng,
  commercialSafeOnly: boolean,
  warnings: string[],
): PlainObject[] {
  const idOf = (key: string) => `gen-${key}`;
  const tmpWalls: Wall[] = walls.map((w) => ({
    id: idOf(w.key),
    points: w.points.map((p): [number, number] => [p[0], p[1]]),
    closed: w.closed,
    thickness: w.thickness ?? WALL_THICKNESS,
    style: 'solid',
    visibility: 'player',
  }));
  const tmpOpenings: Opening[] = openings.map((o, i) => ({
    id: `gen-opening-${i}`,
    wallId: idOf(o.wallKey),
    segment: o.segment,
    t: o.t,
    width: o.width,
    kind: o.kind,
    visibility: 'player',
  }));
  const tmpLevel: Level = {
    id: 'gen-dungeon',
    name: 'dungeon',
    layers: [
      {
        id: 'gen-walls',
        name: 'walls',
        type: 'walls',
        base: false,
        visible: true,
        visibility: 'player',
        walls: tmpWalls,
        openings: tmpOpenings,
      },
    ],
  };
  const furnishMap = { ...ctx.map, levels: [...ctx.map.levels, tmpLevel] };
  const objects: PlainObject[] = [];
  for (const r of rooms) {
    if (!(r.type in roomTypes)) continue;
    const centre: Point = [
      (r.polygon[0][0] + r.polygon[2][0]) / 2,
      (r.polygon[0][1] + r.polygon[2][1]) / 2,
    ];
    let area: Area;
    try {
      area = selectRoom(tmpLevel, ctx.map.grid, centre);
    } catch {
      area = polygonAreaFrom(r.polygon, ctx.map.grid);
    }
    const out = furnishRoomGenerator.run({
      ...ctx,
      rng: rng.fork(`furnish-${r.id}`),
      map: furnishMap,
      area,
      params: { roomType: r.type as never, commercialSafeOnly },
    });
    objects.push(...(out.objects ?? []));
    warnings.push(...out.warnings);
  }
  return objects;
}

function pickFloorFill(
  library: ReadonlyMap<string, unknown>,
  safeOnly: boolean,
): { assetId: string } | { color: string } {
  const floors = [...library.entries()]
    .map(([id, a]) => ({ ...(a as object), id }) as Partial<AssetEntry> & { id: string })
    .filter(
      (a) =>
        a.category === 'floor' &&
        !(a.tags ?? []).includes('ground') &&
        (!safeOnly || isCommercialSafe(a as AssetEntry)),
    )
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const stone = floors.find((a) => (a.tags ?? []).some((x) => x === 'stone' || x === 'flagstone'));
  const pick = stone ?? floors[0];
  return pick ? { assetId: pick.id } : { color: '#7d7a73' };
}

// ---------- generator ----------

const clampInt = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
};

export const dungeonGenerator: Generator<DungeonParams, DungeonOutput> = {
  id: 'dungeon',
  scope: 'map',
  mapKinds: ['battlemap'],
  nameKey: 'generators.dungeon.name',
  paramsSchema: [
    { key: 'size', labelKey: 'generators.dungeon.size', type: 'number', min: 12, max: 100 },
    { key: 'roomsMin', labelKey: 'generators.dungeon.roomsMin', type: 'number', min: 2, max: 40 },
    { key: 'roomsMax', labelKey: 'generators.dungeon.roomsMax', type: 'number', min: 2, max: 40 },
    {
      key: 'roomSizeMin',
      labelKey: 'generators.dungeon.roomSizeMin',
      type: 'number',
      min: 3,
      max: 20,
    },
    {
      key: 'roomSizeMax',
      labelKey: 'generators.dungeon.roomSizeMax',
      type: 'number',
      min: 3,
      max: 20,
    },
    {
      key: 'corridorWidth',
      labelKey: 'generators.dungeon.corridorWidth',
      type: 'number',
      min: 1,
      max: 2,
      step: 1,
    },
    { key: 'loops', labelKey: 'generators.dungeon.loops', type: 'number', min: 0, max: 100 },
    {
      key: 'secretDoorChance',
      labelKey: 'generators.dungeon.secretDoorChance',
      type: 'number',
      min: 0,
      max: 100,
    },
    { key: 'trapCount', labelKey: 'generators.dungeon.trapCount', type: 'number', min: 0, max: 30 },
    {
      key: 'theme',
      labelKey: 'generators.dungeon.theme',
      type: 'select',
      options: DUNGEON_THEMES.map((th) => ({
        value: th,
        labelKey: `generators.dungeon.theme.${th}`,
      })),
    },
    { key: 'furnish', labelKey: 'generators.dungeon.furnish', type: 'boolean' },
  ],
  defaults: {
    size: 40,
    roomsMin: 5,
    roomsMax: 9,
    roomSizeMin: 4,
    roomSizeMax: 8,
    corridorWidth: 1,
    loops: 20,
    secretDoorChance: 15,
    trapCount: 3,
    theme: 'crypt',
    furnish: true,
    commercialSafeOnly: false,
  },
  run(ctx) {
    const { area, rng, params, map, library } = ctx;
    const warnings: string[] = [];
    const cw = clampInt(params.corridorWidth, 1, 2, 1);
    const sizeMin = clampInt(params.roomSizeMin, 3, 20, 4);
    const sizeMax = Math.max(sizeMin, clampInt(params.roomSizeMax, 3, 20, 8));
    const roomsMin = clampInt(params.roomsMin, 2, 40, 5);
    const roomsMax = Math.max(roomsMin, clampInt(params.roomsMax, 2, 40, 9));
    const loops = Math.min(100, Math.max(0, Number(params.loops) || 0));
    const secretChance = Math.min(100, Math.max(0, Number(params.secretDoorChance) || 0)) / 100;

    // Working region: the selected area's box, else a square centred on the origin.
    let R: Rect;
    if (area) {
      R = {
        x0: Math.ceil(area.bbox.minX),
        y0: Math.ceil(area.bbox.minY),
        x1: Math.floor(area.bbox.maxX),
        y1: Math.floor(area.bbox.maxY),
      };
    } else {
      const size = clampInt(params.size, 12, 100, 40);
      const x0 = -Math.floor(size / 2);
      R = { x0, y0: x0, x1: x0 + size, y1: x0 + size };
    }
    const W = R.x1 - R.x0;
    const H = R.y1 - R.y0;
    if (W < sizeMin || H < sizeMin) throw new Error(t('generators.dungeon.tooSmall'));

    // Cells the dungeon may use: inside the area, free of existing walls and objects.
    const allowed = new Uint8Array(W * H);
    const shapes = ctx.occupancy.shapes;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const c: Point = [R.x0 + x + 0.5, R.y0 + y + 0.5];
        if (area && !inRegion(c, area)) continue;
        if (shapes.length) {
          const cell = rectPoly(c[0], c[1], 1, 1);
          if (shapes.some((s) => polysOverlap(cell, s))) continue;
        }
        allowed[y * W + x] = 1;
      }
    const cellOk = (x: number, y: number) =>
      x >= R.x0 && x < R.x1 && y >= R.y0 && y < R.y1 && allowed[(y - R.y0) * W + (x - R.x0)] === 1;
    const rectOk = (r: Rect) => {
      for (let y = r.y0; y < r.y1; y++)
        for (let x = r.x0; x < r.x1; x++) if (!cellOk(x, y)) return false;
      return true;
    };

    // Rooms: random rectangles at least ROOM_GAP apart.
    const want = rng.int(roomsMin, roomsMax);
    const rects: Rect[] = [];
    for (let attempt = 0; rects.length < want && attempt < want * 60; attempt++) {
      const w = rng.int(sizeMin, sizeMax);
      const h = rng.int(sizeMin, sizeMax);
      if (w > W || h > H) continue;
      const x0 = rng.int(R.x0, R.x1 - w);
      const y0 = rng.int(R.y0, R.y1 - h);
      const r: Rect = { x0, y0, x1: x0 + w, y1: y0 + h };
      if (rects.some((o) => rectsOverlap(r, o, ROOM_GAP))) continue;
      if (!rectOk(r)) continue;
      rects.push(r);
    }
    if (rects.length < want)
      warnings.push(t('generators.dungeon.roomsShort', { placed: rects.length, wanted: want }));
    if (rects.length === 0) throw new Error(t('generators.dungeon.noRooms'));

    // Connections: minimum spanning tree (Prim, by centre distance), then some extra loops.
    const centre = (r: Rect): Point => [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];
    const dist = (i: number, j: number) => {
      const a = centre(rects[i]);
      const b = centre(rects[j]);
      return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
    };
    const links: [number, number][] = [];
    const inTree = new Set<number>([0]);
    while (inTree.size < rects.length) {
      let best: [number, number] | null = null;
      let bestD = Infinity;
      for (const i of inTree)
        for (let j = 0; j < rects.length; j++) {
          if (inTree.has(j)) continue;
          const d = dist(i, j) + rng.next() * 0.01;
          if (d < bestD) {
            bestD = d;
            best = [i, j];
          }
        }
      links.push(best!);
      inTree.add(best![1]);
    }
    const inLinks = new Set(links.map(([a, b]) => `${Math.min(a, b)}-${Math.max(a, b)}`));
    const extra: [number, number][] = [];
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) if (!inLinks.has(`${i}-${j}`)) extra.push([i, j]);
    extra.sort((p, q) => dist(p[0], p[1]) - dist(q[0], q[1]));
    const pool = extra.slice(0, rects.length);
    const loopCount = Math.round((loops / 100) * pool.length);
    const loopLinks = pool.slice(0, loopCount);

    // Corridors: cheapest path of cw x cw blocks from a block touching room a to one touching b.
    const corridor = new Set<number>(); // cell index (y - y0) * W + (x - x0)
    const cellIdx = (x: number, y: number) => (y - R.y0) * W + (x - R.x0);
    const doorRecs: { room: number; side: Side; lo: number; hi: number }[] = [];
    const addDoor = (room: number, side: Side, bx: number, by: number) => {
      const horizontal = side === 'top' || side === 'bottom';
      const lo = horizontal ? bx : by;
      const hi = lo + cw;
      const same = doorRecs.find(
        (d) => d.room === room && d.side === side && d.lo < hi && lo < d.hi,
      );
      if (same) {
        same.lo = Math.min(same.lo, lo);
        same.hi = Math.max(same.hi, hi);
      } else doorRecs.push({ room, side, lo, hi });
    };

    const blockCells = (bx: number, by: number) => {
      const out: [number, number][] = [];
      for (let dy = 0; dy < cw; dy++) for (let dx = 0; dx < cw; dx++) out.push([bx + dx, by + dy]);
      return out;
    };
    const bw = W - cw + 1;
    const bh = H - cw + 1;
    const route = (a: number, b: number, pad: number): [number, number][] | null => {
      const A = rects[a];
      const B = rects[b];
      const others = rects.filter((_, i) => i !== a && i !== b);
      const passable = new Uint8Array(bw * bh);
      for (let y = 0; y < bh; y++)
        for (let x = 0; x < bw; x++) {
          const bx = R.x0 + x;
          const by = R.y0 + y;
          const block: Rect = { x0: bx, y0: by, x1: bx + cw, y1: by + cw };
          if (!blockCells(bx, by).every(([cx, cy]) => cellOk(cx, cy))) continue;
          if (rectsOverlap(block, A, 0) || rectsOverlap(block, B, 0)) continue;
          if (others.some((o) => rectsOverlap(block, o, pad))) continue;
          passable[y * bw + x] = 1;
        }
      const jitter = new Float32Array(bw * bh).map(() => rng.next() * 0.2);
      const states = bw * bh * 5;
      const best = new Float64Array(states).fill(Infinity);
      const prev = new Int32Array(states).fill(-1);
      const heap = new MinHeap();
      const goal = (s: number) => {
        const p = Math.floor(s / 5);
        const bx = R.x0 + (p % bw);
        const by = R.y0 + Math.floor(p / bw);
        return sideTouched(bx, by, cw, B) !== null;
      };
      for (let p = 0; p < bw * bh; p++) {
        if (!passable[p]) continue;
        if (sideTouched(R.x0 + (p % bw), R.y0 + Math.floor(p / bw), cw, A) === null) continue;
        best[p * 5 + 4] = 0;
        heap.push(0, p * 5 + 4);
      }
      const DIRS: [number, number][] = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      while (heap.size) {
        const [cost, s] = heap.pop();
        if (cost > best[s]) continue;
        if (goal(s)) {
          const path: [number, number][] = [];
          for (let cur = s; cur >= 0; cur = prev[cur]) {
            const p = Math.floor(cur / 5);
            path.push([R.x0 + (p % bw), R.y0 + Math.floor(p / bw)]);
          }
          return path.reverse();
        }
        const p = Math.floor(s / 5);
        const dir = s % 5;
        const px = p % bw;
        const py = Math.floor(p / bw);
        DIRS.forEach(([dx, dy], d) => {
          const nx = px + dx;
          const ny = py + dy;
          if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) return;
          const np = ny * bw + nx;
          if (!passable[np]) return;
          const reused = blockCells(R.x0 + nx, R.y0 + ny).every(([cx, cy]) =>
            corridor.has(cellIdx(cx, cy)),
          );
          const c =
            cost +
            1 +
            jitter[np] +
            (dir !== 4 && dir !== d ? TURN_COST : 0) -
            (reused ? REUSE_DISCOUNT : 0);
          const ns = np * 5 + d;
          if (c < best[ns]) {
            best[ns] = c;
            prev[ns] = s;
            heap.push(c, ns);
          }
        });
      }
      return null;
    };

    let unlinked = 0;
    const carve = ([a, b]: [number, number], required: boolean) => {
      const path = route(a, b, 1) ?? route(a, b, 0);
      if (!path) {
        if (required) unlinked++;
        return;
      }
      for (const [bx, by] of path)
        for (const [x, y] of blockCells(bx, by)) corridor.add(cellIdx(x, y));
      const first = path[0];
      const last = path[path.length - 1];
      const sa = sideTouched(first[0], first[1], cw, rects[a])!;
      const sb = sideTouched(last[0], last[1], cw, rects[b])!;
      addDoor(a, sa, first[0], first[1]);
      addDoor(b, sb, last[0], last[1]);
    };
    for (const l of links) carve(l, true);
    for (const l of loopLinks) carve(l, false);
    if (unlinked) warnings.push(t('generators.dungeon.unlinked', { n: unlinked }));

    // Rooms, walls, doors.
    const pool2 = THEME_ROOMS[params.theme] ?? THEME_ROOMS.crypt;
    const rooms: DungeonRoom[] = rects.map((r, i) => ({
      id: `room-${i + 1}`,
      type: rng.pick(pool2),
      polygon: rectToPoly(r),
      area: (r.x1 - r.x0) * (r.y1 - r.y0),
      entrance: i === 0,
    }));
    const walls: PlainWall[] = rects.map((r, i) => ({
      key: `room-${i}`,
      points: rectToPoly(r),
      closed: true,
      thickness: WALL_THICKNESS,
    }));
    // Corridor outlines: every cell edge between a corridor cell and empty space.
    const edges: [Point, Point][] = [];
    const roomAt = (x: number, y: number) =>
      rects.some((r) => x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1);
    for (const idx of corridor) {
      const x = R.x0 + (idx % W);
      const y = R.y0 + Math.floor(idx / W);
      const open = (nx: number, ny: number) =>
        !(nx >= R.x0 && nx < R.x1 && ny >= R.y0 && ny < R.y1 && corridor.has(cellIdx(nx, ny))) &&
        !roomAt(nx, ny);
      if (open(x, y - 1))
        edges.push([
          [x, y],
          [x + 1, y],
        ]);
      if (open(x, y + 1))
        edges.push([
          [x, y + 1],
          [x + 1, y + 1],
        ]);
      if (open(x - 1, y))
        edges.push([
          [x, y],
          [x, y + 1],
        ]);
      if (open(x + 1, y))
        edges.push([
          [x + 1, y],
          [x + 1, y + 1],
        ]);
    }
    chainEdges(edges).forEach((c, i) =>
      walls.push({
        key: `corridor-${i}`,
        points: c.points,
        closed: c.closed,
        thickness: WALL_THICKNESS,
      }),
    );

    const openings: PlainOpening[] = [];
    const doors: DungeonDoor[] = [];
    for (const d of doorRecs) {
      const r = rects[d.room];
      const mid = (d.lo + d.hi) / 2;
      const width = d.hi - d.lo;
      let tt: number;
      let pos: Point;
      switch (d.side) {
        case 'top':
          tt = (mid - r.x0) / (r.x1 - r.x0);
          pos = [mid, r.y0];
          break;
        case 'right':
          tt = (mid - r.y0) / (r.y1 - r.y0);
          pos = [r.x1, mid];
          break;
        case 'bottom':
          tt = (r.x1 - mid) / (r.x1 - r.x0);
          pos = [mid, r.y1];
          break;
        default:
          tt = (r.y1 - mid) / (r.y1 - r.y0);
          pos = [r.x0, mid];
      }
      // The entrance room keeps ordinary doors, so the party can always leave it.
      const secret = d.room !== 0 && rng.chance(secretChance);
      openings.push({
        wallKey: `room-${d.room}`,
        segment: SIDE_SEGMENT[d.side],
        t: tt,
        width,
        kind: secret ? 'secret-door' : 'door',
        ...(secret ? { visibility: 'gm' as const } : {}),
      });
      doors.push({ room: d.room, pos, secret });
    }

    // Floor cells exist only where the map has a grid.
    let floor: PlainOutput['floor'];
    const corridorCells: Point[] = [...corridor].map((idx): Point => [
      R.x0 + (idx % W),
      R.y0 + Math.floor(idx / W),
    ]);
    if (map.grid.type === 'none') warnings.push(t('generators.dungeon.noGrid'));
    else {
      const keys = new Set<string>();
      if (map.grid.type === 'square') {
        for (const r of rects)
          for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) keys.add(`${x},${y}`);
        for (const [x, y] of corridorCells) keys.add(`${x},${y}`);
      } else {
        // Hex: the cells whose centre lies in a room or a corridor row.
        const polys: Poly[] = rects.map(rectToPoly);
        const rows = new Map<number, number[]>();
        for (const [x, y] of corridorCells) rows.set(y, [...(rows.get(y) ?? []), x]);
        for (const [y, xs] of rows) {
          xs.sort((p, q) => p - q);
          let start = xs[0];
          for (let i = 1; i <= xs.length; i++)
            if (i === xs.length || xs[i] !== xs[i - 1] + 1) {
              polys.push(rectToPoly({ x0: start, y0: y, x1: xs[i - 1] + 1, y1: y + 1 }));
              start = xs[i];
            }
        }
        for (const p of polys) for (const k of polygonAreaFrom(p, map.grid).cells) keys.add(k);
      }
      floor = { cells: [...keys], fill: pickFloorFill(library, params.commercialSafeOnly) };
    }

    // Furniture.
    const objects: PlainObject[] = [];
    if (params.furnish)
      objects.push(
        ...furnishRooms(
          rooms,
          walls,
          openings,
          ctx as never,
          rng.fork('furnish'),
          params.commercialSafeOnly,
          warnings,
        ),
      );

    // Traps: GM-only objects on free floor, away from doors.
    const trapWant = clampInt(params.trapCount, 0, 30, 0);
    if (trapWant > 0) {
      const traps = [...library.entries()]
        .map(([id, a]) => ({ ...(a as object), id }) as Partial<AssetEntry> & { id: string })
        .filter(
          (a) =>
            (a.tags ?? []).includes('trap') &&
            Array.isArray(a.footprint) &&
            (!params.commercialSafeOnly || isCommercialSafe(a as AssetEntry)),
        )
        .sort((a, b) => (a.id < b.id ? -1 : 1));
      if (!traps.length) warnings.push(t('generators.dungeon.noTrapAsset'));
      else {
        const floorCells: Point[] = [];
        for (const r of rects)
          for (let y = r.y0; y < r.y1; y++)
            for (let x = r.x0; x < r.x1; x++) floorCells.push([x, y]);
        floorCells.push(...corridorCells);
        const isFloor = (p: Point) => {
          const x = Math.floor(p[0]);
          const y = Math.floor(p[1]);
          return roomAt(x, y) || (cellOk(x, y) && corridor.has(cellIdx(x, y)));
        };
        let placed = 0;
        for (const [cx, cy] of rng.shuffle(floorCells)) {
          if (placed >= trapWant) break;
          const asset = rng.pick(traps);
          const fp = asset.footprint as unknown as [number, number];
          const c: Point = [cx + 0.5, cy + 0.5];
          if (doors.some((d) => Math.hypot(d.pos[0] - c[0], d.pos[1] - c[1]) < 1.6)) continue;
          const poly = rectPoly(c[0], c[1], fp[0], fp[1]);
          if (
            !poly.every((p) => isFloor([p[0] + (c[0] - p[0]) * 1e-3, p[1] + (c[1] - p[1]) * 1e-3]))
          )
            continue;
          if (ctx.occupancy.overlaps(poly)) continue;
          ctx.occupancy.add(poly);
          objects.push({ assetId: asset.id, pos: c, visibility: 'gm' });
          placed++;
        }
        if (placed < trapWant)
          warnings.push(t('generators.dungeon.trapsShort', { placed, wanted: trapWant }));
      }
    }

    if (warnings.length) console.warn(warnings.join(' '));
    return {
      walls,
      openings,
      objects,
      ...(floor ? { floor } : {}),
      rooms,
      corridorCells,
      doors,
      entrance: 0,
      warnings,
    };
  },
  toCommand: (out, target) =>
    plainDataCommand(target, {
      walls: out.walls,
      openings: out.openings,
      objects: out.objects,
      floor: out.floor,
    }),
  preview: (out, target) =>
    plainPreviewLayers(target.doc, {
      walls: out.walls,
      openings: out.openings,
      objects: out.objects,
      floor: out.floor,
    }),
};

registerGenerator(dungeonGenerator);
