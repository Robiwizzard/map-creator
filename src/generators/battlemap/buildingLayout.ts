import { t } from '../../i18n';
import type { Point } from '../../editor/grid';
import type { AssetEntry } from '../../assets/manifest';
import { isCommercialSafe } from '../../assets/browse';
import type { Command } from '../../model/commands';
import { baseLayers } from '../../model/layers';
import { levelSlug } from '../../model/levels';
import type { Level, Marker, Opening, Wall } from '../../model/types';
import { openingGeometry } from '../../model/walls';
import { polygonArea, polygonAreaFrom, selectRoom, type Area } from '../area';
import {
  plainDataCommand,
  plainPreviewLayers,
  registerGenerator,
  type Generator,
  type GeneratorContext,
  type GeneratorTarget,
  type PlainObject,
  type PlainOpening,
  type PlainOutput,
  type PlainWall,
} from '../framework';
import {
  createOccupancy,
  insideArea,
  inRegion,
  rectPoly,
  type Occupancy,
  type Poly,
} from '../occupancy';
import type { Rng } from '../rng';
import buildingTypesData from './buildingTypes.json';
import { furnishRoomGenerator, roomTypes } from './furnishRoom';

/** One line of a building's room program. `count` is [min, max] copies (default one). */
export interface RoomProgramEntry {
  type: string;
  min: number;
  max: number;
  required?: boolean;
  count?: [number, number];
}
/** The room program of one level. */
export interface LevelProgram {
  /** Room type that gets the exterior door (upper floors and cellar: preferred for the stairs). */
  entrance: string;
  rooms: RoomProgramEntry[];
  /** Pairs of room types that like to be next to each other (and are joined by a door). */
  adjacency: [string, string][];
}
/** The ground floor program, plus the programs of its upper floors and cellar. */
export interface BuildingTypeDef extends LevelProgram {
  upper: LevelProgram;
  cellar: LevelProgram;
}

export const BUILDING_TYPES = [
  'house',
  'tavern-inn',
  'shop',
  'smithy',
  'temple',
  'keep-hall',
] as const;
export type BuildingType = (typeof BUILDING_TYPES)[number];
export const buildingTypes = buildingTypesData as unknown as Record<BuildingType, BuildingTypeDef>;

export interface BuildingParams {
  buildingType: BuildingType;
  /** Only use commercial-safe assets (the app also filters the library it passes in). */
  commercialSafeOnly: boolean;
  /** Extra floors above the ground floor, 0 to 3 (default 0). */
  upperFloors?: number;
  /** Add a cellar below the ground floor (default false). */
  cellar?: boolean;
}

export interface BuildingRoom {
  id: string;
  type: string;
  /** Room outline in grid-cell units (wall centre lines). */
  polygon: Poly;
  area: number;
  entrance: boolean;
  /** True when the room holds the stairs (levels of a multi-storey building). */
  stairs?: boolean;
}

export interface Stairwell {
  pos: Point;
  /** Degrees, as on a map object. */
  rotation: number;
  /** Width and height on the map (after the rotation). */
  size: Point;
  /** Same polygon on every connected level (grid independent). */
  polygon: Poly;
  /** Library asset of the stair object; absent when the library has none. */
  assetId?: string;
}

export interface StairMarkerSpec {
  /** Level the marker lives on (`ground` is the level the generator ran on). */
  levelKey: string;
  pos: Point;
  label: string;
  /** Level it links to. */
  targetKey: string;
}

/** An extra level (cellar or upper floor): plain data like the ground level's. */
export interface BuildingLevelOutput extends PlainOutput {
  key: string;
  name: string;
  rooms: BuildingRoom[];
}

export interface BuildingOutput extends PlainOutput {
  rooms: BuildingRoom[];
  warnings: string[];
  /** Cellar first, then upper floors bottom to top. Empty for a single-storey building. */
  extraLevels: BuildingLevelOutput[];
  stairwell?: Stairwell;
  stairMarkers: StairMarkerSpec[];
}

export const GROUND_KEY = 'ground';
export const CELLAR_KEY = 'cellar';
export const upperKey = (n: number): string => `upper-${n}`;
export const MAX_UPPER_FLOORS = 3;

const DOOR_WIDTH = 1;
const MIN_DOOR_LENGTH = 1.5;
const OUTER_THICKNESS = 0.3;
const INNER_THICKNESS = 0.15;
/** Smallest allowed "width" of a room: 2 x area / perimeter. */
const MIN_INRADIUS = 0.9;
const STAIR_MARGIN = 0.35;
const STAIR_DOOR_CLEARANCE = 1;
const STAIR_ATTEMPTS = 30;
const STAIR_MARKER_OFFSET = 0.4;
const DEFAULT_STAIR_SIZE: Point = [1, 2];

// ---------- polygon splitting ----------

interface Split {
  left: Poly[];
  right: Poly[];
  chords: [Point, Point][];
}

interface RingPoint {
  p: Point;
  side: -1 | 0 | 1;
}

/**
 * Splits a simple counter-clockwise polygon by the line x = c. Concave polygons may give several
 * pieces per side. Null when the line misses the polygon or passes through a vertex.
 */
function splitVertical(poly: Poly, c: number): Split | null {
  const sideOf = (p: Point): -1 | 0 | 1 => (p[0] < c - 1e-7 ? -1 : p[0] > c + 1e-7 ? 1 : 0);
  const ring: RingPoint[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const sa = sideOf(a);
    const sb = sideOf(b);
    if (sa === 0 || sb === 0) return null;
    ring.push({ p: a, side: sa });
    if (sa !== sb) {
      const u = (c - a[0]) / (b[0] - a[0]);
      ring.push({ p: [c, a[1] + (b[1] - a[1]) * u], side: 0 });
    }
  }
  const crossings = ring
    .map((r, i) => ({ r, i }))
    .filter((x) => x.r.side === 0)
    .sort((x, y) => x.r.p[1] - y.r.p[1]);
  if (crossings.length < 2 || crossings.length % 2) return null;
  const mate = new Map<number, number>();
  const chords: [Point, Point][] = [];
  for (let k = 0; k < crossings.length; k += 2) {
    mate.set(crossings[k].i, crossings[k + 1].i);
    mate.set(crossings[k + 1].i, crossings[k].i);
    chords.push([crossings[k].r.p, crossings[k + 1].r.p]);
  }
  const m = ring.length;
  const trace = (s: -1 | 1): Poly[] | null => {
    const visited = new Array<boolean>(m).fill(false);
    const isEdge = (i: number) => {
      const a = ring[i].side;
      const b = ring[(i + 1) % m].side;
      return a * s >= 0 && b * s >= 0;
    };
    const pieces: Poly[] = [];
    for (let i = 0; i < m; i++) {
      if (visited[i] || !isEdge(i)) continue;
      const pts: Poly = [];
      let cur = i;
      for (let guard = 0; guard <= 2 * m; guard++) {
        visited[cur] = true;
        pts.push(ring[cur].p);
        const nxt = (cur + 1) % m;
        if (ring[nxt].side === 0) {
          pts.push(ring[nxt].p);
          cur = mate.get(nxt)!;
        } else cur = nxt;
        if (cur === i) break;
        if (visited[cur]) return null;
      }
      if (cur !== i) return null;
      pieces.push(pts);
    }
    return pieces;
  };
  const left = trace(-1);
  const right = trace(1);
  if (!left || !right || !left.length || !right.length) return null;
  return { left, right, chords };
}

const transpose = (p: Point): Point => [p[1], p[0]];
const ccw = (poly: Poly): Poly => (polygonArea(poly) < 0 ? [...poly].reverse() : poly);

/** Split by the vertical (axis 0) or horizontal (axis 1) line at `c`; "left" is the low side. */
function splitAt(poly: Poly, axis: 0 | 1, c: number): Split | null {
  if (axis === 0) return splitVertical(poly, c);
  const s = splitVertical(poly.map(transpose), c);
  if (!s) return null;
  return {
    left: s.left.map((q) => ccw(q.map(transpose))),
    right: s.right.map((q) => ccw(q.map(transpose))),
    chords: s.chords.map(([a, b]) => [transpose(a), transpose(b)]),
  };
}

const sumArea = (pieces: Poly[]): number => pieces.reduce((s, p) => s + polygonArea(p), 0);

function boundsOf(poly: Poly) {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  return { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] };
}

// ---------- room program and partition ----------

interface Slot {
  type: string;
  min: number;
  max: number;
  required: boolean;
  target: number;
}

/** The rooms a building of this size gets: required ones first, then optional ones that fit. */
function chooseSlots(def: LevelProgram, total: number, rng: Rng, warnings: string[]): Slot[] {
  const required: Slot[] = [];
  const optional: Slot[] = [];
  for (const r of def.rooms) {
    const [cMin, cMax] = r.count ?? [1, 1];
    for (let i = 0; i < cMax; i++) {
      const isReq = !!r.required && i < cMin;
      (isReq ? required : optional).push({
        type: r.type,
        min: r.min,
        max: r.max,
        required: isReq,
        target: 0,
      });
    }
  }
  const slots = [...required];
  let minSum = slots.reduce((s, x) => s + x.min, 0);
  if (minSum > total) warnings.push(t('generators.building.tooSmall', { need: minSum }));
  let maxSum = slots.reduce((s, x) => s + x.max, 0);
  for (const o of optional) {
    if (minSum + o.min > total * 0.85) continue;
    if (maxSum < total * 0.95 || rng.chance(0.5)) {
      slots.push(o);
      minSum += o.min;
      maxSum += o.max;
    }
  }
  // Target areas: somewhere in each range, scaled so they fill the footprint.
  const base = slots.map((s) => s.min + (s.max - s.min) * (0.2 + 0.6 * rng.next()));
  const scale = total / base.reduce((a, b) => a + b, 0);
  slots.forEach((s, i) => (s.target = base[i] * scale));
  return slots;
}

/** Slot order for the partition: entrance first, then rooms that like the previous one. */
function orderSlots(slots: Slot[], def: LevelProgram, rng: Rng): Slot[] {
  const likes = (a: string, b: string) =>
    def.adjacency.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const left = rng.shuffle(slots);
  const first = left.findIndex((s) => s.type === def.entrance);
  const out: Slot[] = [left.splice(Math.max(0, first), 1)[0]];
  while (left.length) {
    const prev = out[out.length - 1];
    let best = 0;
    left.forEach((s, i) => {
      if (likes(prev.type, s.type) && !likes(prev.type, left[best].type)) best = i;
    });
    out.push(left.splice(best, 1)[0]);
  }
  return out;
}

interface Part {
  poly: Poly;
  slot: Slot;
}
interface Partition {
  parts: Part[];
  chords: [Point, Point][];
}

function partition(pieces: Poly[], slots: Slot[], rng: Rng): Partition | null {
  if (slots.length < pieces.length) return null;
  if (pieces.length > 1) {
    // A cut broke the region apart: each piece gets its own run of rooms.
    const total = slots.reduce((s, x) => s + x.target, 0);
    const areaTotal = sumArea(pieces);
    const result: Partition = { parts: [], chords: [] };
    let at = 0;
    for (let i = 0; i < pieces.length; i++) {
      let n = 1;
      if (i === pieces.length - 1) n = slots.length - at;
      else {
        const share = (polygonArea(pieces[i]) / areaTotal) * total;
        let cum = slots[at].target;
        while (cum < share && at + n < slots.length - (pieces.length - 1 - i))
          cum += slots[at + n++].target;
      }
      const sub = partition([pieces[i]], slots.slice(at, at + n), rng);
      if (!sub) return null;
      result.parts.push(...sub.parts);
      result.chords.push(...sub.chords);
      at += n;
    }
    return result;
  }
  const poly = pieces[0];
  if (slots.length === 1) return { parts: [{ poly, slot: slots[0] }], chords: [] };

  const total = slots.reduce((s, x) => s + x.target, 0);
  const b = boundsOf(poly);
  const polyArea = polygonArea(poly);
  const wide = b.max[0] - b.min[0] >= b.max[1] - b.min[1];
  const axes: (0 | 1)[] = wide ? [0, 1] : [1, 0];
  if (rng.chance(0.2)) axes.reverse();
  // Split points, best (closest to half the target area) first; sometimes the second best.
  let cum = 0;
  const ks = slots
    .slice(0, -1)
    .map((s, i) => {
      cum += s.target;
      return { k: i + 1, d: Math.abs(cum - total / 2) };
    })
    .sort((x, y) => x.d - y.d);
  if (ks.length > 1 && rng.chance(0.3)) ks.reverse();
  for (const { k } of ks) {
    const leftSlots = slots.slice(0, k);
    const rightSlots = slots.slice(k);
    const want = (leftSlots.reduce((s, x) => s + x.target, 0) / total) * polyArea;
    for (const axis of axes) {
      let lo = b.min[axis];
      let hi = b.max[axis];
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        const s = splitAt(poly, axis, mid + 1e-5) ?? splitAt(poly, axis, mid - 1e-5);
        const a = s ? sumArea(s.left) : mid < (b.min[axis] + b.max[axis]) / 2 ? 0 : polyArea;
        if (a < want) lo = mid;
        else hi = mid;
      }
      const c0 = Math.round(((lo + hi) / 2) * 2) / 2;
      let best: { s: Split; err: number } | null = null;
      for (const c of [c0, c0 + 0.5, c0 - 0.5]) {
        const s = splitAt(poly, axis, c);
        if (!s || s.left.length > leftSlots.length || s.right.length > rightSlots.length) continue;
        const err = Math.abs(sumArea(s.left) - want);
        if (!best || err < best.err) best = { s, err };
      }
      if (!best) continue;
      const l = partition(best.s.left, leftSlots, rng);
      const r = l && partition(best.s.right, rightSlots, rng);
      if (l && r)
        return {
          parts: [...l.parts, ...r.parts],
          chords: [...l.chords, ...r.chords, ...best.s.chords],
        };
    }
  }
  return null;
}

// ---------- geometry between rooms ----------

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

interface Overlap {
  a: Point;
  b: Point;
  len: number;
}

/** Longest collinear overlap of two outlines' edges (or null). */
function sharedEdge(p: Poly, q: Poly): Overlap | null {
  let best: Overlap | null = null;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const u: Point = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    for (let j = 0; j < q.length; j++) {
      const c = q[j];
      const d = q[(j + 1) % q.length];
      const cross = (p0: Point) => (p0[0] - a[0]) * u[1] - (p0[1] - a[1]) * u[0];
      if (Math.abs(cross(c)) > 1e-6 || Math.abs(cross(d)) > 1e-6) continue;
      const along = (p0: Point) => (p0[0] - a[0]) * u[0] + (p0[1] - a[1]) * u[1];
      const lo = Math.max(0, Math.min(along(c), along(d)));
      const hi = Math.min(len, Math.max(along(c), along(d)));
      if (hi - lo > (best?.len ?? 1e-6))
        best = {
          a: [a[0] + u[0] * lo, a[1] + u[1] * lo],
          b: [a[0] + u[0] * hi, a[1] + u[1] * hi],
          len: hi - lo,
        };
    }
  }
  return best;
}

/**
 * A door position on a shared edge, nearest the middle, where both rooms are deep enough to
 * walk into across the whole door width (not a thin arm of a concave room). Null if none.
 */
function doorSpot(o: Overlap, p: Poly, q: Poly): Point | null {
  const dx = (o.b[0] - o.a[0]) / o.len;
  const dy = (o.b[1] - o.a[1]) / o.len;
  const half = DOOR_WIDTH / 2;
  for (const depth of [0.75, 0.5]) {
    const ok = (s: number) => {
      const c: Point = [o.a[0] + dx * s, o.a[1] + dy * s];
      for (const w of [-half, 0, half]) {
        const x = c[0] + dx * w;
        const y = c[1] + dy * w;
        const f: Point = [x - dy * depth, y + dx * depth];
        const g: Point = [x + dy * depth, y - dx * depth];
        const inP = inRegion(f, p) ? 1 : inRegion(g, p) ? -1 : 0;
        if (!inP) return false;
        if (!inRegion(inP === 1 ? g : f, q)) return false;
      }
      return true;
    };
    const mid = o.len / 2;
    const span = o.len / 2 - half;
    for (let d = 0; d <= span + 1e-9; d += 0.25)
      for (const s of d === 0 ? [mid] : [mid - d, mid + d])
        if (ok(s)) return [o.a[0] + dx * s, o.a[1] + dy * s];
  }
  return null;
}

interface Exterior {
  /** Footprint edge (wall segment) the stretch lies on. */
  segment: number;
  t0: number;
  t1: number;
  len: number;
}

/** Stretches of a room's outline that lie on the footprint boundary. */
function exteriorStretches(room: Poly, footprint: Poly): Exterior[] {
  const out: Exterior[] = [];
  footprint.forEach((a, i) => {
    const b = footprint[(i + 1) % footprint.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) return;
    const o = sharedEdge([a, b], room);
    if (!o) return;
    const t = (p: Point) =>
      ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / len ** 2;
    out.push({
      segment: i,
      t0: Math.min(t(o.a), t(o.b)),
      t1: Math.max(t(o.a), t(o.b)),
      len: o.len,
    });
  });
  return out;
}

/** A point well inside the polygon (as far from its edges as a coarse search finds). */
export function interiorPoint(poly: Poly): Point {
  const b = boundsOf(poly);
  let best: Point = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
  let bestD = -1;
  const dist = (p: Point) => {
    let d = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const c = poly[(i + 1) % poly.length];
      const dx = c[0] - a[0];
      const dy = c[1] - a[1];
      const u = Math.max(
        0,
        Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)),
      );
      d = Math.min(d, Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy));
    }
    return d;
  };
  for (let y = b.min[1] + 0.25; y < b.max[1]; y += 0.25)
    for (let x = b.min[0] + 0.25; x < b.max[0]; x += 0.25) {
      if (!inRegion([x, y], poly)) continue;
      const d = dist([x, y]);
      if (d > bestD) {
        bestD = d;
        best = [x, y];
      }
    }
  return best;
}

// ---------- one command for all levels ----------

/**
 * One undoable command that writes the ground level as plain data and, when the building has
 * more levels, adds them next to it (cellar below, upper floors above), fills each, and adds
 * the stair markers. Levels, layers and markers are looked up at run time; ids are made on the
 * first run and reused on redo. Undo removes exactly what was added.
 */
function buildingCommand(out: BuildingOutput, target: GeneratorTarget): Command {
  const ground = plainDataCommand(target, {
    walls: out.walls,
    openings: out.openings,
    objects: out.objects,
    floor: out.floor,
  });
  if (!out.extraLevels.length) return ground;
  const { session, doc, levelId } = target;
  const cellar = out.extraLevels.find((l) => l.key === CELLAR_KEY);
  const uppers = out.extraLevels.filter((l) => l.key !== CELLAR_KEY);
  let made:
    { levels: Level[]; fills: Command[]; markers: Marker[]; ids: Map<string, string> } | undefined;

  const make = () => {
    const ids = new Map<string, string>([[GROUND_KEY, levelId]]);
    const taken = doc.levels.map((l) => l.id);
    const levels = out.extraLevels.map((l): Level => {
      const id = levelSlug(l.name, taken);
      taken.push(id);
      ids.set(l.key, id);
      return { id, name: l.name, layers: baseLayers(doc.kind) };
    });
    const fills = out.extraLevels.map((l) =>
      plainDataCommand(
        { ...target, levelId: ids.get(l.key)! },
        { walls: l.walls, openings: l.openings, objects: l.objects, floor: l.floor },
      ),
    );
    const used = new Set(doc.markers.map((m) => m.id));
    const markers = out.stairMarkers.map((m): Marker => {
      let id: string;
      do id = `marker-${Math.random().toString(36).slice(2, 9)}`;
      while (used.has(id));
      used.add(id);
      return {
        id,
        pos: [m.pos[0], m.pos[1]],
        levelId: ids.get(m.levelKey)!,
        label: m.label,
        icon: 'diamond',
        target: `${doc.id}#${ids.get(m.targetKey)!}`,
        note: null,
        visibility: 'player',
      };
    });
    return { levels, fills, markers, ids };
  };

  return {
    label: ground.label,
    do: () => {
      made ??= make();
      const m = made;
      const levels = [...doc.levels];
      const at = () => levels.findIndex((l) => l.id === levelId);
      if (at() < 0) throw new Error(t('levels.error.missing'));
      const byKey = (key: string) => m.levels.find((l) => l.id === m.ids.get(key))!;
      if (cellar) levels.splice(at(), 0, byKey(cellar.key));
      levels.splice(at() + 1, 0, ...uppers.map((l) => byKey(l.key)));
      doc.levels = levels;
      ground.do();
      m.fills.forEach((c) => c.do());
      doc.markers = [...doc.markers, ...m.markers];
      session.markDirty(doc.id);
    },
    undo: () => {
      if (!made) return;
      const added = new Set(made.levels.map((l) => l.id));
      const marked = new Set(made.markers.map((m) => m.id));
      doc.markers = doc.markers.filter((m) => !marked.has(m.id));
      [...made.fills].reverse().forEach((c) => c.undo());
      ground.undo();
      doc.levels = doc.levels.filter((l) => !added.has(l.id));
      session.markDirty(doc.id);
    },
  };
}

// ---------- generator ----------

function violations(parts: Part[], footprint: Poly, entrance: string, exterior: boolean): number {
  let bad = 0;
  for (const { poly, slot } of parts) {
    const a = polygonArea(poly);
    if (a < slot.min) bad += slot.min - a;
    let per = 0;
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length];
      per += Math.hypot(q[0] - p[0], q[1] - p[1]);
    });
    if ((2 * a) / per < MIN_INRADIUS) bad += 1 + (MIN_INRADIUS - (2 * a) / per);
  }
  const door =
    !exterior ||
    parts.some(
      (p) =>
        p.slot.type === entrance &&
        exteriorStretches(p.poly, footprint).some((e) => e.len >= MIN_DOOR_LENGTH),
    );
  return bad + (door ? 0 : 5);
}

function pickFloorFill(
  library: ReadonlyMap<string, unknown>,
): { assetId: string } | { color: string } {
  const floors = [...library.entries()]
    .map(([id, a]) => ({ ...(a as object), id }) as Partial<AssetEntry> & { id: string })
    .filter((a) => a.category === 'floor' && !(a.tags ?? []).includes('ground'))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const wood = floors.find((a) => (a.tags ?? []).some((x) => x === 'wood' || x === 'planks'));
  const pick = wood ?? floors[0];
  return pick ? { assetId: pick.id } : { color: '#b9a37a' };
}

/** Walls, doors and rooms of one level, before furniture. */
interface LevelStructure {
  program: LevelProgram;
  rooms: BuildingRoom[];
  walls: PlainWall[];
  openings: PlainOpening[];
  /** Centres of the doors between rooms and to the outside (stairs keep clear of them). */
  doorCenters: Point[];
  warnings: string[];
}

/**
 * Divides the footprint into rooms for one level's program. `exterior` levels get the outside
 * door; the others (cellar, upper floors) have rooms joined by interior doors only and are
 * entered by the stairs. Doors form a spanning tree, so every room is reachable from any room
 * (and so from the stairs).
 */
function layoutStructure(
  footprint: Poly,
  def: LevelProgram,
  rng: Rng,
  opts: { exterior: boolean; windows: boolean },
  warnings: string[],
): LevelStructure {
  const { exterior } = opts;
  const total = polygonArea(footprint);

  // Rooms: retry the random partition a few times and keep the best one.
  let best: { p: Partition; bad: number } | null = null;
  for (let attempt = 0; attempt < 40 && (!best || best.bad > 0); attempt++) {
    const slots = chooseSlots(def, total, rng, attempt === 0 ? warnings : []);
    const p = partition([footprint], orderSlots(slots, def, rng), rng);
    if (!p) continue;
    const bad = violations(p.parts, footprint, def.entrance, exterior);
    if (!best || bad < best.bad) best = { p, bad };
  }
  if (!best) throw new Error(t('generators.building.noPartition'));
  if (best.bad > 0) warnings.push(t('generators.building.partitionPoor'));
  const { parts, chords } = best.p;

  const rooms: BuildingRoom[] = parts.map((p, i) => ({
    id: `room-${i + 1}`,
    type: p.slot.type,
    polygon: p.poly,
    area: polygonArea(p.poly),
    entrance: false,
  }));
  const entranceIdx = rooms
    .map((r, i) => ({
      i,
      type: r.type,
      ext: Math.max(0, ...exteriorStretches(r.polygon, footprint).map((e) => e.len)),
    }))
    .filter((x) => x.type === def.entrance)
    .sort((a, b) => b.ext - a.ext)[0].i;
  rooms[entranceIdx].entrance = exterior;

  // Walls: the outer wall follows the footprint, one open wall per cut.
  const walls: PlainWall[] = [
    { key: 'outer', points: footprint, closed: true, thickness: OUTER_THICKNESS },
    ...chords.map(([a, b], i): PlainWall => ({
      key: `cut-${i}`,
      points: [a, b],
      closed: false,
      thickness: INNER_THICKNESS,
    })),
  ];
  const openings: PlainOpening[] = [];

  // Entrance door on the entrance room's longest exterior stretch.
  const front = exteriorStretches(rooms[entranceIdx].polygon, footprint).sort(
    (a, b) => b.len - a.len,
  )[0];
  if (exterior) {
    if (front && front.len >= MIN_DOOR_LENGTH)
      openings.push({
        wallKey: 'outer',
        segment: front.segment,
        t: (front.t0 + front.t1) / 2,
        width: DOOR_WIDTH,
        kind: 'door',
      });
    else warnings.push(t('generators.building.noEntranceDoor'));
  }

  // Interior doors: a spanning tree from the entrance (preferred pairs first), then the
  // other preferred pairs.
  const likes = (a: string, b: string) =>
    def.adjacency.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  interface Link {
    a: number;
    b: number;
    o: Overlap;
    /** Where the door goes: a point on the shared edge with room to walk on both sides. */
    at: Point;
    w: number;
    preferred: boolean;
  }
  const links: Link[] = [];
  for (let i = 0; i < rooms.length; i++)
    for (let j = i + 1; j < rooms.length; j++) {
      const o = sharedEdge(rooms[i].polygon, rooms[j].polygon);
      if (!o || o.len < MIN_DOOR_LENGTH) continue;
      const at = doorSpot(o, rooms[i].polygon, rooms[j].polygon);
      if (!at) continue;
      const preferred = likes(rooms[i].type, rooms[j].type);
      links.push({ a: i, b: j, o, at, preferred, w: o.len + (preferred ? 100 : 0) + rng.next() });
    }
  const reached = new Set<number>([entranceIdx]);
  const used = new Set<Link>();
  for (;;) {
    const next = links
      .filter((l) => !used.has(l) && reached.has(l.a) !== reached.has(l.b))
      .sort((x, y) => y.w - x.w)[0];
    if (!next) break;
    used.add(next);
    reached.add(next.a);
    reached.add(next.b);
  }
  for (const l of links) if (l.preferred) used.add(l);
  const placed: Link[] = [];
  for (const l of used) {
    const mid = l.at;
    const along = (a: Point, b: Point) =>
      ((mid[0] - a[0]) * (b[0] - a[0]) + (mid[1] - a[1]) * (b[1] - a[1])) /
      ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2);
    const k = chords.findIndex(([a, b]) => {
      const u = along(a, b);
      return (
        u > 0 &&
        u < 1 &&
        near(a[0] + (b[0] - a[0]) * u, mid[0], 1e-5) &&
        near(a[1] + (b[1] - a[1]) * u, mid[1], 1e-5)
      );
    });
    if (k < 0) continue;
    placed.push(l);
    openings.push({
      wallKey: `cut-${k}`,
      segment: 0,
      t: along(chords[k][0], chords[k][1]),
      width: DOOR_WIDTH,
      kind: 'door',
    });
  }

  const walkable = new Set<number>([entranceIdx]);
  for (let grew = true; grew;) {
    grew = false;
    for (const l of placed)
      if (walkable.has(l.a) !== walkable.has(l.b)) {
        walkable.add(l.a).add(l.b);
        grew = true;
      }
  }
  if (walkable.size < rooms.length) warnings.push(t('generators.building.unreachable'));

  // Windows: the middle of every other exterior stretch of 2 cells or more.
  if (opts.windows)
    rooms.forEach((r, i) => {
      for (const e of exteriorStretches(r.polygon, footprint)) {
        if (e.len < 2) continue;
        if (exterior && i === entranceIdx && e.segment === front?.segment && e.t0 === front.t0)
          continue;
        openings.push({
          wallKey: 'outer',
          segment: e.segment,
          t: (e.t0 + e.t1) / 2,
          width: DOOR_WIDTH,
          kind: 'window',
        });
      }
    });

  const byKey = new Map(walls.map((w) => [w.key, w]));
  const doorCenters: Point[] = [];
  for (const o of openings) {
    if (o.kind !== 'door') continue;
    const w = byKey.get(o.wallKey)!;
    const g = openingGeometry(
      {
        id: w.key,
        points: w.points.map((p): [number, number] => [p[0], p[1]]),
        closed: w.closed,
        thickness: w.thickness ?? INNER_THICKNESS,
        style: 'solid',
        visibility: 'player',
      },
      {
        id: 'x',
        wallId: w.key,
        segment: o.segment,
        t: o.t,
        width: o.width,
        kind: o.kind,
        visibility: 'player',
      },
    );
    doorCenters.push([(g.from[0] + g.to[0]) / 2, (g.from[1] + g.to[1]) / 2]);
  }
  return { program: def, rooms, walls, openings, doorCenters, warnings };
}

/**
 * Furnish each room from the walls just made (as a temporary level), so doors and wall
 * thickness are the real ones.
 */
function furnishStructure(
  st: LevelStructure,
  ctx: GeneratorContext<BuildingParams>,
  rng: Rng,
  occupancy: Occupancy,
): PlainObject[] {
  const { map, params } = ctx;
  const idOf = (key: string) => `gen-${key}`;
  const tmpWalls: Wall[] = st.walls.map((w) => ({
    id: idOf(w.key),
    points: w.points.map((p): [number, number] => [p[0], p[1]]),
    closed: w.closed,
    thickness: w.thickness ?? INNER_THICKNESS,
    style: 'solid',
    visibility: 'player',
  }));
  const tmpOpenings: Opening[] = st.openings.map((o, i) => ({
    id: `gen-opening-${i}`,
    wallId: idOf(o.wallKey),
    segment: o.segment,
    t: o.t,
    width: o.width,
    kind: o.kind,
    visibility: 'player',
  }));
  const tmpLevel: Level = {
    id: 'gen-building',
    name: 'building',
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
  const furnishMap = { ...map, levels: [...map.levels, tmpLevel] };
  const objects: PlainObject[] = [];
  for (const r of st.rooms) {
    if (!(r.type in roomTypes)) continue;
    let roomArea: Area;
    try {
      roomArea = selectRoom(tmpLevel, map.grid, interiorPoint(r.polygon));
    } catch {
      roomArea = polygonAreaFrom(r.polygon, map.grid);
    }
    const out = furnishRoomGenerator.run({
      ...ctx,
      rng: rng.fork(`furnish-${r.id}`),
      map: furnishMap,
      area: roomArea,
      occupancy,
      params: {
        roomType: r.type as never,
        commercialSafeOnly: params.commercialSafeOnly,
      },
    });
    objects.push(...(out.objects ?? []));
    st.warnings.push(...out.warnings);
  }
  return objects;
}

// ---------- stairs ----------

interface StairSpot {
  key: string;
  pos: Point;
  rotation: number;
  size: Point;
  room: number;
}

/** Positions (and quarter turns) where the stairs fit wholly inside one room of a level. */
function stairSpots(st: LevelStructure, size: Point, footprint: Poly): Map<string, StairSpot> {
  const bbox = boundsOf(footprint);
  const spots = new Map<string, StairSpot>();
  for (const rotation of [0, 90]) {
    const [w, h] = rotation ? [size[1], size[0]] : size;
    for (let y = Math.floor(bbox.min[1]); y + h <= bbox.max[1] + 1e-9; y += 0.5)
      for (let x = Math.floor(bbox.min[0]); x + w <= bbox.max[0] + 1e-9; x += 0.5) {
        const pos: Point = [x + w / 2, y + h / 2];
        const room = st.rooms.findIndex((r) => inRegion(pos, r.polygon));
        if (room < 0) continue;
        const probe = rectPoly(pos[0], pos[1], w + 2 * STAIR_MARGIN, h + 2 * STAIR_MARGIN);
        if (!insideArea(probe, st.rooms[room].polygon)) continue;
        const clear = st.doorCenters.every(
          (d) =>
            Math.hypot(
              Math.max(Math.abs(d[0] - pos[0]) - w / 2, 0),
              Math.max(Math.abs(d[1] - pos[1]) - h / 2, 0),
            ) >= STAIR_DOOR_CLEARANCE,
        );
        if (!clear) continue;
        const key = `${pos[0]},${pos[1]},${rotation}`;
        spots.set(key, { key, pos, rotation, size: [w, h], room });
      }
  }
  return spots;
}

function pickStairAsset(library: ReadonlyMap<string, unknown>, safeOnly: boolean) {
  return [...library.entries()]
    .map(([id, a]) => ({ ...(a as object), id }) as Partial<AssetEntry> & { id: string })
    .filter(
      (a) => (a.tags ?? []).includes('stairs') && (!safeOnly || isCommercialSafe(a as AssetEntry)),
    )
    .sort((a, b) => (a.id < b.id ? -1 : 1))[0];
}

const clampFloors = (n: unknown): number => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.max(0, Math.min(MAX_UPPER_FLOORS, v)) : 0;
};

export const buildingLayoutGenerator: Generator<BuildingParams, BuildingOutput> = {
  id: 'building-layout',
  scope: 'local',
  nameKey: 'generators.building.name',
  paramsSchema: [
    {
      key: 'buildingType',
      labelKey: 'generators.building.buildingType',
      type: 'select',
      options: BUILDING_TYPES.map((b) => ({
        value: b,
        labelKey: `generators.building.type.${b}`,
      })),
    },
    {
      key: 'upperFloors',
      labelKey: 'generators.building.upperFloors',
      type: 'number',
      min: 0,
      max: MAX_UPPER_FLOORS,
      step: 1,
    },
    { key: 'cellar', labelKey: 'generators.building.cellar', type: 'boolean' },
  ],
  defaults: { buildingType: 'house', commercialSafeOnly: false, upperFloors: 0, cellar: false },
  run(ctx) {
    const { area, rng, params, map } = ctx;
    if (!area) throw new Error(t('generators.error.noArea'));
    const type = buildingTypes[params.buildingType];
    const warnings: string[] = [];
    const footprint = ccw(area.polygon.map((p): Point => [p[0], p[1]]));
    const upper = clampFloors(params.upperFloors);
    const cellar = !!params.cellar;

    const ground = layoutStructure(
      footprint,
      type,
      rng,
      { exterior: true, windows: true },
      warnings,
    );

    // Floor cells exist only where the map has a grid.
    let floor: PlainOutput['floor'];
    if (map.grid.type === 'none') warnings.push(t('generators.building.noGrid'));
    else floor = { cells: area.cells, fill: pickFloorFill(ctx.library) };

    // Extra levels, bottom to top, all on the ground floor's footprint.
    const extras: { key: string; name: string; program: LevelProgram; windows: boolean }[] = [];
    if (cellar)
      extras.push({
        key: CELLAR_KEY,
        name: t('generators.building.level.cellar'),
        program: type.cellar,
        windows: false,
      });
    for (let n = 1; n <= upper; n++)
      extras.push({
        key: upperKey(n),
        name: t('generators.building.level.upper', { n }),
        program: type.upper,
        windows: true,
      });

    if (!extras.length) {
      const objects = furnishStructure(ground, ctx, rng, ctx.occupancy);
      warnings.push(...ground.warnings);
      return {
        walls: ground.walls,
        openings: ground.openings,
        objects,
        ...(floor ? { floor } : {}),
        rooms: ground.rooms,
        warnings,
        extraLevels: [],
        stairMarkers: [],
      };
    }

    // One stairwell for all levels: the same spot inside a single room on every level. The
    // ground floor is fixed; the other levels are re-rolled until a common spot exists.
    const asset = pickStairAsset(ctx.library, params.commercialSafeOnly);
    if (!asset) {
      warnings.push(t('generators.building.noStairsAsset'));
      console.warn(t('generators.building.noStairsAsset'));
    }
    const size: Point = asset?.footprint
      ? [asset.footprint[0], asset.footprint[1]]
      : DEFAULT_STAIR_SIZE;
    const groundSpots = stairSpots(ground, size, footprint);
    let structures: LevelStructure[] = [];
    let spotMaps: Map<string, StairSpot>[] = [];
    let keys: string[] = [];
    for (let attempt = 0; attempt < STAIR_ATTEMPTS; attempt++) {
      structures = extras.map((e) =>
        layoutStructure(
          footprint,
          e.program,
          rng.fork(`${e.key}-${attempt}`),
          { exterior: false, windows: e.windows },
          [],
        ),
      );
      spotMaps = structures.map((s) => stairSpots(s, size, footprint));
      keys = [...groundSpots.keys()].filter((k) => spotMaps.every((m) => m.has(k)));
      if (keys.length) break;
    }
    let spot: StairSpot | undefined;
    if (keys.length) {
      // Prefer the room a stair belongs in on each level (entrance, hall, storage), then whole
      // cells.
      const prefers = (s: LevelStructure, room: number) =>
        s.rooms[room].type === s.program.entrance;
      let top = -1;
      for (const k of keys) {
        const g = groundSpots.get(k)!;
        let score =
          Number.isInteger(g.pos[0] - g.size[0] / 2) && Number.isInteger(g.pos[1] - g.size[1] / 2)
            ? 1
            : 0;
        if (prefers(ground, g.room)) score += 10;
        structures.forEach((st, j) => {
          if (prefers(st, spotMaps[j].get(k)!.room)) score += 10;
        });
        if (score > top) {
          top = score;
          spot = g;
        }
      }
    } else {
      warnings.push(t('generators.building.stairsNoFit'));
      spot = [...groundSpots.values()][0];
    }

    const stairwell: Stairwell | undefined = spot && {
      pos: spot.pos,
      rotation: spot.rotation,
      size: spot.size,
      polygon: rectPoly(spot.pos[0], spot.pos[1], spot.size[0], spot.size[1]),
      ...(asset ? { assetId: asset.id } : {}),
    };
    const stairObjects: PlainObject[] = stairwell?.assetId
      ? [{ assetId: stairwell.assetId, pos: stairwell.pos, rotation: stairwell.rotation }]
      : [];
    const reserve = (o: Occupancy): Occupancy => {
      if (stairwell) o.add(stairwell.polygon);
      return o;
    };
    const markStairs = (st: LevelStructure) => {
      if (!stairwell) return;
      const r = st.rooms.findIndex((room) => inRegion(stairwell.pos, room.polygon));
      if (r >= 0) st.rooms[r].stairs = true;
    };

    const groundObjects = [
      ...stairObjects,
      ...furnishStructure(ground, ctx, rng, reserve(ctx.occupancy)),
    ];
    markStairs(ground);
    warnings.push(...ground.warnings);
    const extraLevels: BuildingLevelOutput[] = extras.map((e, i) => {
      const st = structures[i];
      const objects = furnishStructure(
        st,
        ctx,
        rng.fork(`level-${e.key}`),
        reserve(createOccupancy()),
      );
      markStairs(st);
      warnings.push(...st.warnings);
      return {
        key: e.key,
        name: e.name,
        walls: st.walls,
        openings: st.openings,
        objects: [...stairObjects, ...objects],
        ...(floor ? { floor } : {}),
        rooms: st.rooms,
      };
    });

    // Markers: on every level one linking up and one linking down (where there is a level).
    const order = extras.map((e) => e.key);
    order.splice(cellar ? 1 : 0, 0, GROUND_KEY);
    const stairMarkers: StairMarkerSpec[] = [];
    if (stairwell) {
      const long: Point = stairwell.size[0] >= stairwell.size[1] ? [1, 0] : [0, 1];
      order.forEach((levelKey, i) => {
        const links: [string, string][] = [];
        if (i + 1 < order.length) links.push([order[i + 1], t('generators.building.stairsUp')]);
        if (i > 0) links.push([order[i - 1], t('generators.building.stairsDown')]);
        links.forEach(([targetKey, label], j) => {
          const off = links.length === 1 ? 0 : (j === 0 ? -1 : 1) * STAIR_MARKER_OFFSET;
          stairMarkers.push({
            levelKey,
            targetKey,
            label,
            pos: [stairwell.pos[0] + long[0] * off, stairwell.pos[1] + long[1] * off],
          });
        });
      });
    }

    return {
      walls: ground.walls,
      openings: ground.openings,
      objects: groundObjects,
      ...(floor ? { floor } : {}),
      rooms: ground.rooms,
      warnings,
      extraLevels,
      ...(stairwell ? { stairwell } : {}),
      stairMarkers,
    };
  },
  toCommand: (out, target) => buildingCommand(out, target),
  preview: (out, target) =>
    plainPreviewLayers(target.doc, {
      walls: out.walls,
      openings: out.openings,
      objects: out.objects,
      floor: out.floor,
    }),
};

registerGenerator(buildingLayoutGenerator);
