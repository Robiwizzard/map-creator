import { t } from '../../i18n';
import type { Point } from '../../editor/grid';
import { isCommercialSafe } from '../../assets/browse';
import type { AssetEntry } from '../../assets/manifest';
import { composeCommands, type Command } from '../../model/commands';
import type { FloorFill, Layer } from '../../model/types';
import { polygonAreaFrom, type Area } from '../area';
import {
  plainDataCommand,
  plainPreviewLayers,
  registerGenerator,
  type Generator,
  type GeneratorTarget,
  type PlainObject,
  type PlainOpening,
  type PlainOutput,
  type PlainWall,
} from '../framework';
import { createOccupancy, inRegion, polysOverlap, rectPoly, type Poly } from '../occupancy';
import { outdoorScatterGenerator } from './outdoorScatter';

export const CAVE_WATER = ['none', 'pools', 'river'] as const;
export type CaveWater = (typeof CAVE_WATER)[number];

export interface CaveParams {
  /** Side of the square cave area in cells (ignored when an area is selected). */
  size: number;
  /** 25 to 70: share of the cave area that starts as floor. */
  openness: number;
  /** Cellular automaton smoothing passes. */
  smoothing: number;
  water: CaveWater;
  /** Narrow passages (width 1 or 2 cells) that split the cave into two parts. */
  chokepoints: number;
  entranceNorth: boolean;
  entranceSouth: boolean;
  entranceEast: boolean;
  entranceWest: boolean;
  /** GM-only secret chambers behind a secret door. */
  hiddenPassages: number;
  /** Scatter cave props (rocks, stalagmites, mushrooms) over the floor. */
  scatter: boolean;
  /** Only use commercial-safe assets (the app also filters the library it passes in). */
  commercialSafeOnly: boolean;
}

export interface CaveChokepoint {
  /** Middle of the passage, in cell units. */
  center: Point;
  /** Cells across the passage (1 or 2). */
  width: number;
  /** The cells of the passage as [x, y] cell indices. */
  cells: Point[];
}

export interface CaveOutput extends PlainOutput {
  /** All public floor cells (dry and water) as [x, y] cell indices, whatever the grid. */
  floorCells: Point[];
  /** The part of `floorCells` that is water. */
  waterCells: Point[];
  /** Cells of GM-only chambers (not in `floorCells`). */
  hiddenCells: Point[];
  /** Floor cells of the cave mouths at the map edge. */
  entrances: Point[];
  chokepoints: CaveChokepoint[];
  /** Water floor (own custom layer) and GM-only floor (own gm custom layer); grid maps only. */
  waterFloor?: { cells: string[]; fill: FloorFill };
  hiddenFloor?: { cells: string[]; fill: FloorFill };
  warnings: string[];
}

const WALL_THICKNESS = 0.2;
/** Smallest part a chokepoint may cut off (cells). */
const MIN_SIDE = 6;
/** Longest entrance corridor (cells); chokepoint bands keep farther from the edges. */
const MAX_ENTRANCE_DEPTH = 10;
const BAND_MARGIN = MAX_ENTRANCE_DEPTH + 3;
const BAND_SLOT = 8;
const MAX_ATTEMPTS = 12;
const WATER_LAYER = 'cave-water';
const HIDDEN_LAYER = 'cave-hidden';

type Cells = Uint8Array;
type IPoint = [number, number];

const clampInt = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
};

// ---------- lattice helpers (cell units, 4-connected) ----------

function label(floor: Cells, W: number, H: number): { id: Int32Array; sizes: number[] } {
  const id = new Int32Array(W * H);
  const sizes = [0];
  let n = 0;
  const stack: number[] = [];
  for (let s = 0; s < W * H; s++) {
    if (!floor[s] || id[s]) continue;
    n++;
    let size = 0;
    id[s] = n;
    stack.push(s);
    while (stack.length) {
      const c = stack.pop()!;
      size++;
      const x = c % W;
      const y = (c - x) / W;
      const nb = [
        x > 0 ? c - 1 : -1,
        x < W - 1 ? c + 1 : -1,
        y > 0 ? c - W : -1,
        y < H - 1 ? c + W : -1,
      ];
      for (const q of nb)
        if (q >= 0 && floor[q] && !id[q]) {
          id[q] = n;
          stack.push(q);
        }
    }
    sizes.push(size);
  }
  return { id, sizes };
}

/** Keeps only the largest connected region (in place). Returns its size. */
function keepLargest(floor: Cells, W: number, H: number, also: Cells[] = []): number {
  const { id, sizes } = label(floor, W, H);
  let best = 0;
  for (let i = 1; i < sizes.length; i++) if (sizes[i] > sizes[best]) best = i;
  for (let c = 0; c < W * H; c++)
    if (floor[c] && id[c] !== best) {
      floor[c] = 0;
      for (const o of also) o[c] = 0;
    }
  return sizes[best] ?? 0;
}

const floorCount = (floor: Cells): number => floor.reduce((s, v) => s + v, 0);

/** Removing the tunnel cells leaves its two ends in different parts of at least MIN_SIDE cells. */
function splits(
  floor: Cells,
  tu: { cells: IPoint[]; above: IPoint; below: IPoint },
  W: number,
  H: number,
): boolean {
  const copy = floor.slice();
  for (const [x, y] of tu.cells) copy[y * W + x] = 0;
  const { id, sizes } = label(copy, W, H);
  const ia = id[tu.above[1] * W + tu.above[0]];
  const ib = id[tu.below[1] * W + tu.below[0]];
  return ia > 0 && ib > 0 && ia !== ib && sizes[ia] >= MIN_SIDE && sizes[ib] >= MIN_SIDE;
}

// ---------- outline tracing ----------

/** Closed loops (corner points only) around the floor cells, floor on the right of each edge. */
function traceLoops(floor: Cells, W: number, H: number): IPoint[][] {
  interface Edge {
    a: IPoint;
    b: IPoint;
    used: boolean;
  }
  const out = new Map<string, Edge[]>();
  const edges: Edge[] = [];
  const key = (p: IPoint) => `${p[0]},${p[1]}`;
  const add = (a: IPoint, b: IPoint) => {
    const e: Edge = { a, b, used: false };
    edges.push(e);
    const l = out.get(key(a));
    if (l) l.push(e);
    else out.set(key(a), [e]);
  };
  const f = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && floor[y * W + x] === 1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!f(x, y)) continue;
      if (!f(x, y - 1)) add([x, y], [x + 1, y]);
      if (!f(x + 1, y)) add([x + 1, y], [x + 1, y + 1]);
      if (!f(x, y + 1)) add([x + 1, y + 1], [x, y + 1]);
      if (!f(x - 1, y)) add([x, y + 1], [x, y]);
    }
  const loops: IPoint[][] = [];
  for (const first of edges) {
    if (first.used) continue;
    const loop: IPoint[] = [];
    let cur = first;
    for (;;) {
      cur.used = true;
      loop.push(cur.a);
      if (key(cur.b) === key(first.a)) break;
      const nexts = (out.get(key(cur.b)) ?? []).filter((e) => !e.used);
      if (!nexts.length) break;
      const dx = cur.b[0] - cur.a[0];
      const dy = cur.b[1] - cur.a[1];
      // Prefer the sharpest right turn (clockwise on screen).
      const turn = (e: Edge) => dx * (e.b[1] - e.a[1]) - dy * (e.b[0] - e.a[0]);
      nexts.sort((p, q) => turn(q) - turn(p));
      cur = nexts[0];
    }
    // Drop points in the middle of straight runs.
    const n = loop.length;
    const corners = loop.filter((c, i) => {
      const p = loop[(i + n - 1) % n];
      const q = loop[(i + 1) % n];
      return (c[0] - p[0]) * (q[1] - c[1]) - (c[1] - p[1]) * (q[0] - c[0]) !== 0;
    });
    if (corners.length >= 3) loops.push(corners);
  }
  return loops;
}

/** One corner-cutting pass; points named in `fixed` stay where they are. */
function cutCorners(pts: Point[], fixed: Set<string>, d: number): Point[] {
  const out: Point[] = [];
  const n = pts.length;
  pts.forEach((p, i) => {
    if (fixed.has(`${p[0]},${p[1]}`)) {
      out.push(p);
      return;
    }
    const a = pts[(i + n - 1) % n];
    const b = pts[(i + 1) % n];
    // Cut a fixed distance from the corner (at most 0.4 of the edge), so long walls stay straight.
    for (const q of [a, b]) {
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const f = Math.min(d, 0.4 * len) / len;
      out.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]);
    }
  });
  return out;
}

// ---------- assets ----------

type LibAsset = Partial<AssetEntry> & { id: string };

/** Props for the scatter: nature assets tagged `cave`, else the plain rocks of the library. */
function caveProps(library: ReadonlyMap<string, unknown>): Map<string, unknown> {
  const all = [...library.entries()]
    .map(([id, a]) => ({ ...(a as object), id }) as LibAsset)
    .filter((a) => a.category === 'nature');
  const tagged = all.filter((a) => (a.tags ?? []).includes('cave'));
  const rocks = all.filter(
    (a) =>
      (a.tags ?? []).some((x) => x === 'rock' || x === 'boulder' || x === 'stone') &&
      !(a.tags ?? []).includes('volcanic'),
  );
  const pool = tagged.length ? tagged : rocks;
  return new Map(pool.map((a) => [a.id, { ...a, biomes: ['cave'] }]));
}

function pickFill(
  library: ReadonlyMap<string, unknown>,
  safeOnly: boolean,
  want: string[],
  fallback: string,
  not: string[] = [],
): FloorFill {
  const floors = [...library.entries()]
    .map(([id, a]) => ({ ...(a as object), id }) as LibAsset)
    .filter(
      (a) =>
        a.category === 'floor' &&
        !(a.tags ?? []).some((x) => not.includes(x)) &&
        (!safeOnly || isCommercialSafe(a as AssetEntry)),
    )
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const pick = floors.find((a) => (a.tags ?? []).some((x) => want.includes(x)));
  return pick ? { assetId: pick.id } : { color: fallback };
}

// ---------- layers ----------

/** Adds the water / hidden custom layers just above the base floor layer (one undo step). */
function addLayersCommand(target: GeneratorTarget, layers: Layer[]): Command {
  const { session, doc, levelId } = target;
  let prev: Layer[] | undefined;
  const find = () => {
    const level = doc.levels.find((l) => l.id === levelId);
    if (!level) throw new Error(t('levels.error.missing'));
    return level;
  };
  return {
    label: t('generators.history.accept'),
    do: () => {
      const level = find();
      prev = level.layers;
      const next = [...prev];
      let at = next.findIndex((l) => l.base && l.type === 'floor') + 1;
      for (const l of layers) next.splice(at++, 0, { ...l });
      level.layers = next;
      session.markDirty(doc.id);
    },
    undo: () => {
      if (!prev) return;
      find().layers = prev;
      session.markDirty(doc.id);
    },
  };
}

/** The custom layer called `name` (reused when the level has one), else a layer to create. */
function customLayer(
  target: GeneratorTarget,
  id: string,
  name: string,
  visibility: Layer['visibility'],
): { id: string; create?: Layer } {
  const level = target.doc.levels.find((l) => l.id === target.levelId);
  const found = level?.layers.find(
    (l) => l.type === 'custom' && l.name === name && l.visibility === visibility,
  );
  if (found) return { id: found.id };
  const taken = new Set(level?.layers.map((l) => l.id));
  let uid = id;
  for (let n = 2; taken.has(uid); n++) uid = `${id}-${n}`;
  return {
    id: uid,
    create: { id: uid, name, type: 'custom', base: false, visible: true, visibility },
  };
}

// ---------- generator ----------

interface Attempt {
  floor: Cells;
  water: Cells;
  entrances: { cells: IPoint[]; edge: 'N' | 'S' | 'E' | 'W'; start: number }[];
  tunnels: { cells: IPoint[]; above: IPoint; below: IPoint; width: number }[];
  score: number;
  perfect: boolean;
}

const DIRS: IPoint[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export const caveGenerator: Generator<CaveParams, CaveOutput> = {
  id: 'cave',
  scope: 'map',
  mapKinds: ['battlemap'],
  nameKey: 'generators.cave.name',
  paramsSchema: [
    { key: 'size', labelKey: 'generators.cave.size', type: 'number', min: 16, max: 100 },
    { key: 'openness', labelKey: 'generators.cave.openness', type: 'number', min: 25, max: 70 },
    { key: 'smoothing', labelKey: 'generators.cave.smoothing', type: 'number', min: 0, max: 8 },
    {
      key: 'water',
      labelKey: 'generators.cave.water',
      type: 'select',
      options: CAVE_WATER.map((w) => ({ value: w, labelKey: `generators.cave.water.${w}` })),
    },
    { key: 'chokepoints', labelKey: 'generators.cave.chokepoints', type: 'number', min: 0, max: 6 },
    { key: 'entranceNorth', labelKey: 'generators.cave.entranceNorth', type: 'boolean' },
    { key: 'entranceSouth', labelKey: 'generators.cave.entranceSouth', type: 'boolean' },
    { key: 'entranceEast', labelKey: 'generators.cave.entranceEast', type: 'boolean' },
    { key: 'entranceWest', labelKey: 'generators.cave.entranceWest', type: 'boolean' },
    {
      key: 'hiddenPassages',
      labelKey: 'generators.cave.hiddenPassages',
      type: 'number',
      min: 0,
      max: 4,
    },
    { key: 'scatter', labelKey: 'generators.cave.scatter', type: 'boolean' },
  ],
  defaults: {
    size: 56,
    openness: 50,
    smoothing: 4,
    water: 'pools',
    chokepoints: 2,
    entranceNorth: false,
    entranceSouth: true,
    entranceEast: false,
    entranceWest: false,
    hiddenPassages: 1,
    scatter: true,
    commercialSafeOnly: false,
  },
  run(ctx) {
    const { area, rng, params, map, library } = ctx;
    const warnings: string[] = [];

    // Working region (cell units): the selected area's box, else a square centred on the origin.
    let X0: number;
    let Y0: number;
    let W: number;
    let H: number;
    if (area) {
      X0 = Math.ceil(area.bbox.minX);
      Y0 = Math.ceil(area.bbox.minY);
      W = Math.floor(area.bbox.maxX) - X0;
      H = Math.floor(area.bbox.maxY) - Y0;
    } else {
      W = H = clampInt(params.size, 16, 100, 56);
      X0 = Y0 = -Math.floor(W / 2);
    }
    if (W < 16 || H < 16) throw new Error(t('generators.cave.tooSmall'));

    // Cells the cave may use: inside the area, free of existing walls and objects.
    const allowed = new Uint8Array(W * H);
    const shapes = ctx.occupancy.shapes;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const c: Point = [X0 + x + 0.5, Y0 + y + 0.5];
        if (area && !inRegion(c, area)) continue;
        if (shapes.length) {
          const cell = rectPoly(c[0], c[1], 1, 1);
          if (shapes.some((s) => polysOverlap(cell, s))) continue;
        }
        allowed[y * W + x] = 1;
      }

    const openness = clampInt(params.openness, 25, 70, 50) / 100;
    const iterations = clampInt(params.smoothing, 0, 8, 4);
    const waterMode: CaveWater = (CAVE_WATER as readonly string[]).includes(params.water)
      ? params.water
      : 'none';
    const edges = (
      [
        ['N', params.entranceNorth],
        ['S', params.entranceSouth],
        ['E', params.entranceEast],
        ['W', params.entranceWest],
      ] as const
    )
      .filter(([, on]) => on)
      .map(([e]) => e);
    if (!edges.length) edges.push('S');

    const minCells = Math.max(40, Math.floor(W * H * 0.08));
    const wanted = clampInt(params.chokepoints, 0, 6, 0);

    const build = (r: typeof rng): Attempt => {
      // 1. Cellular automaton: random fill, then smoothing; only the largest region stays.
      let floor: Cells = new Uint8Array(W * H);
      for (let y = 1; y < H - 1; y++)
        for (let x = 1; x < W - 1; x++)
          if (allowed[y * W + x] && r.next() < openness) floor[y * W + x] = 1;
      for (let it = 0; it < iterations; it++) {
        const next: Cells = new Uint8Array(W * H);
        for (let y = 1; y < H - 1; y++)
          for (let x = 1; x < W - 1; x++) {
            if (!allowed[y * W + x]) continue;
            let n = 0;
            for (let dy = -1; dy <= 1; dy++)
              for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && floor[(y + dy) * W + x + dx]) n++;
            next[y * W + x] = floor[y * W + x] ? (n >= 4 ? 1 : 0) : n >= 5 ? 1 : 0;
          }
        floor = next;
      }
      const water: Cells = new Uint8Array(W * H);
      if (keepLargest(floor, W, H) < minCells) {
        // Too little cave: dig a random walk from the middle.
        let x = Math.floor(W / 2);
        let y = Math.floor(H / 2);
        const target = Math.floor(W * H * Math.max(0.2, openness * 0.5));
        let count = floor.reduce((s, v) => s + v, 0);
        for (let step = 0; count < target && step < W * H * 20; step++) {
          if (allowed[y * W + x] && !floor[y * W + x]) {
            floor[y * W + x] = 1;
            count++;
          }
          const d = r.int(0, 3);
          x = Math.max(2, Math.min(W - 3, x + (d === 0 ? 1 : d === 1 ? -1 : 0)));
          y = Math.max(2, Math.min(H - 3, y + (d === 2 ? 1 : d === 3 ? -1 : 0)));
        }
        keepLargest(floor, W, H);
      }

      // 2. Underground river: a meandering strip across the cave, carved as floor + water.
      if (waterMode === 'river') {
        const horizontal = r.chance(0.5);
        const A = horizontal ? W : H;
        const B = horizontal ? H : W;
        const rw = r.int(1, 2);
        let b = r.int(Math.floor(B / 4), Math.floor((3 * B) / 4));
        for (let a = 1; a < A - 1; a++) {
          const prevB = b;
          const s = r.next();
          b = Math.max(3, Math.min(B - 3 - rw, b + (s < 0.3 ? -1 : s > 0.7 ? 1 : 0)));
          for (let k = Math.min(prevB, b); k <= Math.max(prevB, b) + rw - 1; k++) {
            const u = horizontal ? a : k;
            const v = horizontal ? k : a;
            if (!allowed[v * W + u]) continue;
            floor[v * W + u] = 1;
            water[v * W + u] = 1;
          }
        }
        keepLargest(floor, W, H, [water]);
      }

      // 3. Entrances: straight 2 wide corridors from the map edge to the nearest floor.
      const entrances: Attempt['entrances'] = [];
      for (const edge of edges) {
        const L = edge === 'N' || edge === 'S' ? W : H;
        const cellAt = (c: number, d: number): IPoint =>
          edge === 'N'
            ? [c, d]
            : edge === 'S'
              ? [c, H - 1 - d]
              : edge === 'W'
                ? [d, c]
                : [W - 1 - d, c];
        const isFloor = (p: IPoint) => floor[p[1] * W + p[0]] === 1;
        let best = Infinity;
        let starts: number[] = [];
        for (let c = 2; c <= L - 4; c++) {
          let depth = -1;
          for (let d = 1; d <= MAX_ENTRANCE_DEPTH; d++)
            if (isFloor(cellAt(c, d)) || isFloor(cellAt(c + 1, d))) {
              depth = d;
              break;
            }
          if (depth < 0) continue;
          if (depth < best) {
            best = depth;
            starts = [c];
          } else if (depth === best) starts.push(c);
        }
        if (!starts.length) continue;
        const c = r.pick(starts);
        const cells: IPoint[] = [];
        for (let d = 0; d < best; d++)
          for (let i = 0; i < 2; i++) {
            const p = cellAt(c + i, d);
            floor[p[1] * W + p[0]] = 1;
            water[p[1] * W + p[0]] = 0;
            if (d === 0) cells.push(p);
          }
        entrances.push({ cells, edge, start: c });
      }

      // 4. Chokepoints: a wobbly 3 cell wall band across the whole cave with a 1 or 2 cell gap.
      const tunnels: Attempt['tunnels'] = [];
      if (wanted > 0) {
        // Bands run across the entrance corridors, never along them.
        const ns = edges.some((e) => e === 'N' || e === 'S');
        const ew = edges.some((e) => e === 'E' || e === 'W');
        const horizontal = ns && ew ? r.chance(0.5) : ns;
        const A = horizontal ? W : H;
        const B = horizontal ? H : W;
        const at = (a: number, b: number) => (horizontal ? b * W + a : a * W + b);
        const toPoint = (a: number, b: number): IPoint => (horizontal ? [a, b] : [b, a]);
        const span = B - 2 * BAND_MARGIN - 3;
        const n = Math.min(wanted, Math.max(0, Math.floor((span + 1) / BAND_SLOT)));
        const slot = (span + 1) / Math.max(1, n);
        const jitter = Math.max(0, Math.floor((slot - BAND_SLOT) / 2));
        for (let i = 0; i < n; i++) {
          const base = BAND_MARGIN + Math.floor((i + 0.5) * slot) + r.int(-jitter, jitter);
          const c: number[] = [];
          let cur = base;
          for (let a = 0; a < A; a++) {
            if (r.chance(0.25)) cur = Math.max(base - 1, Math.min(base + 1, cur + r.pick([-1, 1])));
            c.push(cur);
          }
          const g = r.int(1, 2);
          const cols: number[] = [];
          for (let a = 4; a <= A - 5 - g; a++) cols.push(a);
          for (const a of r.shuffle(cols).slice(0, 80)) {
            const flat = c.slice();
            for (let k = a - 2; k <= a + g + 1; k++) flat[k] = flat[a];
            const ok = Array.from({ length: g }, (_, k) => k).every(
              (k) => floor[at(a + k, flat[a] - 1)] && floor[at(a + k, flat[a] + 3)],
            );
            if (!ok) continue;
            // Try the band on copies; keep it only if it leaves one good cave.
            const fl = floor.slice();
            const wt = water.slice();
            for (let x = 0; x < A; x++)
              for (let k = 0; k < 3; k++) {
                fl[at(x, flat[x] + k)] = 0;
                wt[at(x, flat[x] + k)] = 0;
              }
            const cells: IPoint[] = [];
            for (let k = 0; k < g; k++)
              for (let j = 0; j < 3; j++) {
                fl[at(a + k, flat[a] + j)] = 1;
                cells.push(toPoint(a + k, flat[a] + j));
              }
            const tu = {
              cells,
              above: toPoint(a, flat[a] - 1),
              below: toPoint(a, flat[a] + 3),
              width: g,
            };
            const size = keepLargest(fl, W, H, [wt]);
            if (size < 0.6 * floorCount(floor)) continue;
            if (!entrances.every((e) => e.cells.every(([x, y]) => fl[y * W + x]))) continue;
            if (![...tunnels, tu].every((q) => splits(fl, q, W, H))) continue;
            floor.set(fl);
            water.set(wt);
            tunnels.push(tu);
            break;
          }
        }
      }
      // 5. Every mouth must still be open.
      const good = tunnels;
      const open = entrances.filter((e) => e.cells.every(([x, y]) => floor[y * W + x]));
      return {
        floor,
        water,
        entrances: open,
        tunnels: good,
        score: good.length * 10 + open.length * 100,
        perfect: good.length >= wanted && open.length === edges.length,
      };
    };

    let best: Attempt | null = null;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const a = build(rng.fork(`attempt-${i}`));
      if (!best || a.score > best.score) best = a;
      if (a.perfect) break;
    }
    const L = best!;
    const { floor, water } = L;
    if (L.entrances.length < edges.length) warnings.push(t('generators.cave.entranceMissing'));
    if (L.tunnels.length < wanted)
      warnings.push(t('generators.cave.chokepointsShort', { placed: L.tunnels.length, wanted }));

    // Pools: blobs of water on the floor (the floor stays walkable).
    if (waterMode === 'pools') {
      const cells: number[] = [];
      for (let c = 0; c < W * H; c++) if (floor[c]) cells.push(c);
      const pr = rng.fork('pools');
      const keep = new Set<number>();
      for (const e of L.entrances) for (const [x, y] of e.cells) keep.add(y * W + x);
      for (const tu of L.tunnels) for (const [x, y] of tu.cells) keep.add(y * W + x);
      for (let p = pr.int(2, 4); p > 0 && cells.length; p--) {
        const centre = pr.pick(cells);
        const cx = centre % W;
        const cy = (centre - cx) / W;
        const rad = pr.range(1.8, 3.2);
        for (let y = Math.floor(cy - rad - 1); y <= cy + rad + 1; y++)
          for (let x = Math.floor(cx - rad - 1); x <= cx + rad + 1; x++) {
            if (x < 0 || y < 0 || x >= W || y >= H) continue;
            const i = y * W + x;
            if (!floor[i] || keep.has(i)) continue;
            if (Math.hypot(x - cx, y - cy) <= rad + pr.range(-0.6, 0.6)) water[i] = 1;
          }
      }
    }
    for (const [x, y] of L.tunnels.flatMap((tu) => tu.cells)) water[y * W + x] = 0;

    // Hidden chambers: 1 x 3 cells behind the cave wall; only the GM sees them.
    const hidden: Cells = new Uint8Array(W * H);
    const hiddenRects: { cells: IPoint[]; dir: IPoint }[] = [];
    const hr = rng.fork('hidden');
    const wantHidden = clampInt(params.hiddenPassages, 0, 4, 0);
    const isRock = (x: number, y: number) =>
      x >= 2 && y >= 2 && x < W - 2 && y < H - 2 && !floor[y * W + x] && !hidden[y * W + x];
    const skip = new Set<number>();
    for (const e of L.entrances) for (const [x, y] of e.cells) skip.add(y * W + x);
    for (const tu of L.tunnels) for (const [x, y] of tu.cells) skip.add(y * W + x);
    const starts: number[] = [];
    for (let c = 0; c < W * H; c++) if (floor[c] && !skip.has(c)) starts.push(c);
    for (const s of hr.shuffle(starts)) {
      if (hiddenRects.length >= wantHidden) break;
      const px = s % W;
      const py = (s - px) / W;
      for (const d of hr.shuffle(DIRS)) {
        const chain: IPoint[] = [1, 2, 3].map((k): IPoint => [px + d[0] * k, py + d[1] * k]);
        const beyond: IPoint = [px + d[0] * 4, py + d[1] * 4];
        const sides = chain.flatMap((q): IPoint[] =>
          d[0] === 0
            ? [
                [q[0] - 1, q[1]],
                [q[0] + 1, q[1]],
              ]
            : [
                [q[0], q[1] - 1],
                [q[0], q[1] + 1],
              ],
        );
        if (![...chain, beyond, ...sides].every((q) => isRock(q[0], q[1]))) continue;
        for (const q of chain) hidden[q[1] * W + q[0]] = 1;
        hiddenRects.push({ cells: chain, dir: d });
        break;
      }
    }
    if (hiddenRects.length < wantHidden)
      warnings.push(
        t('generators.cave.hiddenShort', { placed: hiddenRects.length, wanted: wantHidden }),
      );

    // ---------- output ----------
    const abs = (p: IPoint): Point => [X0 + p[0], Y0 + p[1]];
    const listOf = (cells: Cells): Point[] => {
      const out: Point[] = [];
      for (let c = 0; c < W * H; c++) if (cells[c]) out.push(abs([c % W, Math.floor(c / W)]));
      return out;
    };
    const floorCells = listOf(floor);
    const waterCells = listOf(water);
    const hiddenCells = listOf(hidden);

    // Walls: smoothed closed outlines around the floor; the cave mouths keep a straight edge.
    const fixed = new Set<string>();
    const mouths: { a: IPoint; b: IPoint }[] = [];
    for (const e of L.entrances) {
      const c = e.start;
      const m: [IPoint, IPoint] =
        e.edge === 'N'
          ? [
              [c, 0],
              [c + 2, 0],
            ]
          : e.edge === 'S'
            ? [
                [c, H],
                [c + 2, H],
              ]
            : e.edge === 'W'
              ? [
                  [0, c],
                  [0, c + 2],
                ]
              : [
                  [W, c],
                  [W, c + 2],
                ];
      fixed.add(`${m[0][0]},${m[0][1]}`).add(`${m[1][0]},${m[1][1]}`);
      mouths.push({ a: m[0], b: m[1] });
    }
    const walls: PlainWall[] = [];
    const openings: PlainOpening[] = [];
    traceLoops(floor, W, H).forEach((loop, i) => {
      // Two gentle passes: cell centres stay inside, even on one cell staircases.
      const pts = cutCorners(
        cutCorners(
          loop.map((p): Point => [p[0], p[1]]),
          fixed,
          0.3,
        ),
        fixed,
        0.12,
      );
      const key = `cave-${i}`;
      const n = pts.length;
      for (const m of mouths)
        for (let k = 0; k < n; k++) {
          const p = pts[k];
          const q = pts[(k + 1) % n];
          const same =
            (p[0] === m.a[0] && p[1] === m.a[1] && q[0] === m.b[0] && q[1] === m.b[1]) ||
            (p[0] === m.b[0] && p[1] === m.b[1] && q[0] === m.a[0] && q[1] === m.a[1]);
          if (same) openings.push({ wallKey: key, segment: k, t: 0.5, width: 2, kind: 'door' });
        }
      walls.push({
        key,
        points: pts.map((p): Point => [X0 + p[0], Y0 + p[1]]),
        closed: true,
        thickness: WALL_THICKNESS,
      });
    });
    // Hidden chambers: a GM-only outline with a secret door where it meets the cave.
    hiddenRects.forEach((h, i) => {
      const xs = h.cells.map((q) => q[0]);
      const ys = h.cells.map((q) => q[1]);
      const x0 = X0 + Math.min(...xs);
      const y0 = Y0 + Math.min(...ys);
      const x1 = X0 + Math.max(...xs) + 1;
      const y1 = Y0 + Math.max(...ys) + 1;
      const key = `hidden-${i}`;
      walls.push({
        key,
        points: [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ],
        closed: true,
        thickness: WALL_THICKNESS,
        visibility: 'gm',
      });
      // The side facing the cave (segments: top 0, right 1, bottom 2, left 3).
      const segment = h.dir[1] === 1 ? 0 : h.dir[0] === -1 ? 1 : h.dir[1] === -1 ? 2 : 3;
      openings.push({
        wallKey: key,
        segment,
        t: 0.5,
        width: 1,
        kind: 'secret-door',
        visibility: 'gm',
      });
    });

    // Floor cells exist only where the map has a grid.
    const dryFill = pickFill(
      library,
      params.commercialSafeOnly,
      ['stone', 'flagstone', 'dirt', 'basalt'],
      '#6f6a62',
      ['ground', 'water'],
    );
    const waterFill = pickFill(library, params.commercialSafeOnly, ['water'], '#2f5f8a');
    const dryCells = floorCells.filter((p) => !water[(p[1] - Y0) * W + (p[0] - X0)]);
    let floorOut: PlainOutput['floor'];
    let waterFloor: CaveOutput['waterFloor'];
    let hiddenFloor: CaveOutput['hiddenFloor'];
    if (map.grid.type === 'none') warnings.push(t('generators.cave.noGrid'));
    else {
      const keysOf = (cells: Point[]): string[] => {
        if (map.grid.type === 'square') return cells.map(([x, y]) => `${x},${y}`);
        // Hex: the cells whose centre lies in a run of lattice cells.
        const rows = new Map<number, number[]>();
        for (const [x, y] of cells) rows.set(y, [...(rows.get(y) ?? []), x]);
        const keys = new Set<string>();
        for (const [y, xs] of rows) {
          xs.sort((p, q) => p - q);
          let start = xs[0];
          for (let i = 1; i <= xs.length; i++)
            if (i === xs.length || xs[i] !== xs[i - 1] + 1) {
              const poly: Poly = [
                [start, y],
                [xs[i - 1] + 1, y],
                [xs[i - 1] + 1, y + 1],
                [start, y + 1],
              ];
              for (const k of polygonAreaFrom(poly, map.grid).cells) keys.add(k);
              start = xs[i];
            }
        }
        return [...keys];
      };
      floorOut = { cells: keysOf(dryCells), fill: dryFill };
      if (waterCells.length) waterFloor = { cells: keysOf(waterCells), fill: waterFill };
      if (hiddenCells.length) hiddenFloor = { cells: keysOf(hiddenCells), fill: dryFill };
    }

    // Props: the outdoor scatter generator, kept to the dry floor by marking the rest as taken.
    const objects: PlainObject[] = [];
    if (params.scatter) {
      const props = caveProps(library);
      if (props.size === 0) warnings.push(t('generators.cave.noScatterAssets'));
      else {
        const solid: Poly[] = [...shapes];
        for (let y = 0; y < H; y++) {
          const free = (x: number) => floor[y * W + x] === 1 && water[y * W + x] === 0;
          for (let x = 0; x < W;) {
            if (free(x)) {
              x++;
              continue;
            }
            let e = x;
            while (e < W && !free(e)) e++;
            solid.push(rectPoly(X0 + (x + e) / 2, Y0 + y + 0.5, e - x, 1));
            x = e;
          }
        }
        const scatterArea: Area = {
          source: 'rect',
          polygon: [
            [X0, Y0],
            [X0 + W, Y0],
            [X0 + W, Y0 + H],
            [X0, Y0 + H],
          ],
          holes: [],
          cells: [],
          boundaryEdges: [],
          openings: [],
          bbox: { minX: X0, minY: Y0, maxX: X0 + W, maxY: Y0 + H },
        };
        const share = floorCells.length / (W * H);
        const res = outdoorScatterGenerator.run({
          ...ctx,
          rng: rng.fork('scatter'),
          library: props as never,
          occupancy: createOccupancy(solid),
          area: scatterArea,
          params: {
            biome: 'cave',
            density: Math.min(100, Math.round(40 * share)),
            clearingCount: 0,
            clearingSize: 1,
            keepPathsClear: false,
            commercialSafeOnly: params.commercialSafeOnly,
          },
        });
        objects.push(...res.objects);
      }
    }

    const chokepoints: CaveChokepoint[] = L.tunnels.map((tu) => {
      const cs = tu.cells.map(abs);
      return {
        center: [
          cs.reduce((s, c) => s + c[0] + 0.5, 0) / cs.length,
          cs.reduce((s, c) => s + c[1] + 0.5, 0) / cs.length,
        ],
        width: tu.width,
        cells: cs,
      };
    });

    if (warnings.length) console.warn(warnings.join(' '));
    return {
      walls,
      openings,
      objects,
      ...(floorOut ? { floor: floorOut } : {}),
      ...(waterFloor ? { waterFloor } : {}),
      ...(hiddenFloor ? { hiddenFloor } : {}),
      floorCells,
      waterCells,
      hiddenCells,
      entrances: L.entrances.flatMap((e) => e.cells.map(abs)),
      chokepoints,
      warnings,
    };
  },
  toCommand(out, target) {
    const cmds: Command[] = [];
    const create: Layer[] = [];
    let waterId: string | undefined;
    let hiddenId: string | undefined;
    if (out.waterFloor) {
      const l = customLayer(target, WATER_LAYER, t('generators.cave.layer.water'), 'player');
      waterId = l.id;
      if (l.create) create.push(l.create);
    }
    if (out.hiddenFloor) {
      const l = customLayer(target, HIDDEN_LAYER, t('generators.cave.layer.hidden'), 'gm');
      hiddenId = l.id;
      if (l.create) create.push(l.create);
    }
    if (create.length) cmds.push(addLayersCommand(target, create));
    cmds.push(
      plainDataCommand(target, {
        walls: out.walls,
        openings: out.openings,
        objects: out.objects,
        floor: out.floor,
      }),
    );
    if (out.waterFloor && waterId)
      cmds.push(plainDataCommand(target, { floor: { ...out.waterFloor, layerId: waterId } }));
    if (out.hiddenFloor && hiddenId)
      cmds.push(plainDataCommand(target, { floor: { ...out.hiddenFloor, layerId: hiddenId } }));
    return composeCommands(t('generators.history.accept'), cmds);
  },
  preview(out, target) {
    const layers = plainPreviewLayers(target.doc, {
      walls: out.walls,
      openings: out.openings,
      objects: out.objects,
      floor: out.floor,
    });
    for (const [name, f] of [
      ['water', out.waterFloor],
      ['hidden', out.hiddenFloor],
    ] as const)
      if (f)
        for (const l of plainPreviewLayers(target.doc, { floor: f }))
          layers.push({ ...l, id: `${l.id}-${name}` });
    return layers;
  },
};

registerGenerator(caveGenerator);
