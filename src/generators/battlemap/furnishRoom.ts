import { t } from '../../i18n';
import type { Point } from '../../editor/grid';
import { isCommercialSafe } from '../../assets/browse';
import type { AssetEntry } from '../../assets/manifest';
import type { ObjectAsset } from '../../model/objects';
import { DEFAULT_WALL_THICKNESS } from '../../model/walls';
import { polygonArea, type Area } from '../area';
import {
  plainDataCommand,
  plainPreviewLayers,
  registerGenerator,
  type Generator,
  type PlainObject,
  type PlainOutput,
} from '../framework';
import { insideArea, inRegion, polysOverlap, rectPoly, type Poly } from '../occupancy';
import type { Rng } from '../rng';
import roomTypesData from './roomTypes.json';

export const ROOM_TYPES = [
  'tavern',
  'bedroom',
  'smithy',
  'temple',
  'kitchen',
  'storage',
  'hall',
  'crypt',
  'prison-cell',
] as const;
export type RoomType = (typeof ROOM_TYPES)[number];

/**
 * One line of a room type. `count` is either an area-based range (`min`..`max`, one extra item
 * per `per` cells of floor) or `perTarget` for `near:` / `facing:` rules (items per target).
 * `rule` is `against-wall`, `away-from-wall`, `centre`, `corner`, `near:<tag>` or `facing:<tag>`.
 * `margin` keeps that much free space around the item (default 0.75 for `away-from-wall`).
 */
export interface RoomItem {
  tag: string;
  required?: boolean;
  count: { min?: number; max?: number; per?: number; perTarget?: [number, number] };
  rule: string;
  margin?: number;
}
export interface RoomTypeDef {
  items: RoomItem[];
}
export const roomTypes = roomTypesData as Record<RoomType, RoomTypeDef>;

export interface FurnishParams {
  roomType: RoomType;
  /** Only use commercial-safe assets (the app also filters the library it passes in). */
  commercialSafeOnly: boolean;
}

export interface FurnishOutput extends PlainOutput {
  /** Item tags that no library asset has (those items were skipped). */
  missingTags: string[];
  /** Required items that fitted nowhere. */
  unplaced: string[];
  /** Readable warnings for the panel. */
  warnings: string[];
}

type FurnishAsset = ObjectAsset &
  Partial<Pick<AssetEntry, 'tags' | 'license' | 'commercialUse'>> & { id: string };

/** Gap left between an object's back and the wall centre line (half the wall thickness + a bit). */
const WALL_GAP = 0.04;
/** Door clearance: a zone this deep (in cells) inward from each door opening. */
export const DOOR_CLEARANCE = 1;
const STEP = 0.5;

interface Pose {
  c: Point;
  rot: number;
}
interface Placed {
  tags: string[];
  pose: Pose;
  size: Point;
}

/** Rotation (clockwise degrees) that turns an object's front (+y at rotation 0) towards (dx, dy). */
const rotationFacing = (dx: number, dy: number): number => (Math.atan2(-dx, dy) * 180) / Math.PI;

/** Zones that must stay empty: DOOR_CLEARANCE deep, as wide as the door, inward from each door. */
export function doorClearanceZones(area: Area): Poly[] {
  return area.openings
    .filter((o) => o.kind !== 'window')
    .map((o): Poly => {
      const [nx, ny] = o.inward;
      return [
        o.from,
        o.to,
        [o.to[0] + nx * DOOR_CLEARANCE, o.to[1] + ny * DOOR_CLEARANCE],
        [o.from[0] + nx * DOOR_CLEARANCE, o.from[1] + ny * DOOR_CLEARANCE],
      ];
    });
}

function floorArea(area: Area): number {
  return (
    Math.abs(polygonArea(area.polygon)) -
    area.holes.reduce((s, h) => s + Math.abs(polygonArea(h)), 0)
  );
}

type Thickness = (wallId: string | undefined) => number;

const near = (a: Point, b: Point): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;

/**
 * Boundary pieces furniture can stand against (everything but door gaps), with inward normals,
 * the wall's thickness, and how far each end must be inset to clear the neighbouring wall.
 */
function wallEdges(area: Area, thickOf: Thickness) {
  const edges = area.boundaryEdges;
  const endInset = (e: (typeof edges)[number], at: Point, u: Point): number => {
    let inset = 0;
    for (const o of edges) {
      if (o === e) continue;
      const other = near(o.from, at) ? o.to : near(o.to, at) ? o.from : null;
      if (!other) continue;
      const ox = other[0] - at[0];
      const oy = other[1] - at[1];
      const ol = Math.hypot(ox, oy);
      if (ol < 1e-6) continue;
      const sin = Math.abs(u[0] * (oy / ol) - u[1] * (ox / ol));
      if (sin < 0.1) continue;
      inset = Math.max(inset, Math.min((thickOf(o.wallId) / 2 + WALL_GAP) / sin, 3));
    }
    return inset;
  };
  return edges
    .filter((e) => e.kind !== 'door')
    .flatMap((e) => {
      const dx = e.to[0] - e.from[0];
      const dy = e.to[1] - e.from[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) return [];
      const u: Point = [dx / len, dy / len];
      let n: Point = [-u[1], u[0]];
      const mid: Point = [(e.from[0] + e.to[0]) / 2, (e.from[1] + e.to[1]) / 2];
      if (!inRegion([mid[0] + n[0] * 0.05, mid[1] + n[1] * 0.05], area)) n = [-n[0], -n[1]];
      return [
        {
          from: e.from,
          u,
          n,
          len,
          half: thickOf(e.wallId) / 2,
          i0: endInset(e, e.from, u),
          i1: endInset(e, e.to, u),
        },
      ];
    });
}

function againstWallPoses(
  area: Area,
  size: Point,
  cornersOnly: boolean,
  thickOf: Thickness,
): Pose[] {
  const [fw, fh] = size;
  const out: Pose[] = [];
  for (const e of wallEdges(area, thickOf)) {
    const lo = e.i0 + fw / 2;
    const hi = e.len - e.i1 - fw / 2;
    if (hi < lo - 1e-6) continue;
    const ss: number[] = [];
    if (cornersOnly) ss.push(lo, hi);
    else {
      for (let s = lo; s <= hi + 1e-9; s += STEP) ss.push(s);
      ss.push(hi);
    }
    const rot = rotationFacing(e.n[0], e.n[1]);
    const d = e.half + WALL_GAP + fh / 2;
    for (const s of ss)
      out.push({
        c: [e.from[0] + e.u[0] * s + e.n[0] * d, e.from[1] + e.u[1] * s + e.n[1] * d],
        rot,
      });
  }
  return out;
}

function lattice(area: Area): Point[] {
  const { minX, minY, maxX, maxY } = area.bbox;
  const pts: Point[] = [];
  for (let y = minY + STEP; y < maxY; y += STEP)
    for (let x = minX + STEP; x < maxX; x += STEP) pts.push([x, y]);
  return pts;
}

/** Poses touching one side of `target`, facing it. */
function adjacentPoses(target: Placed, size: Point): Pose[] {
  const r = (target.pose.rot * Math.PI) / 180;
  const ex: Point = [Math.cos(r), Math.sin(r)];
  const ey: Point = [-Math.sin(r), Math.cos(r)];
  const [tw, th] = target.size;
  const out: Pose[] = [];
  // [outward normal, direction along the side, half extent towards the side, side length]
  const sides: [Point, Point, number, number][] = [
    [ex, ey, tw / 2, th],
    [[-ex[0], -ex[1]], ey, tw / 2, th],
    [ey, ex, th / 2, tw],
    [[-ey[0], -ey[1]], ex, th / 2, tw],
  ];
  for (const [n, a, half, sideLen] of sides) {
    const reach = Math.max(0, sideLen / 2 - 0.5);
    const offsets = [0];
    for (let o = 1; o <= reach + 1e-9; o++) offsets.push(o, -o);
    const dist = half + size[1] / 2;
    for (const o of offsets)
      out.push({
        c: [target.pose.c[0] + n[0] * dist + a[0] * o, target.pose.c[1] + n[1] * dist + a[1] * o],
        rot: rotationFacing(-n[0], -n[1]),
      });
  }
  return out;
}

/** Poses 1 to 3.5 cells from `target`, turned towards it. */
function facingPoses(area: Area, target: Placed): Pose[] {
  const [tx, ty] = target.pose.c;
  const out: Pose[] = [];
  for (const p of lattice(area)) {
    const d = Math.hypot(p[0] - tx, p[1] - ty);
    if (d >= 1 && d <= 3.5) out.push({ c: p, rot: rotationFacing(tx - p[0], ty - p[1]) });
  }
  return out;
}

const norm360 = (deg: number): number => Math.round((((deg % 360) + 360) % 360) * 1e6) / 1e6;

/**
 * Pure geometry: places furniture from room geometry (polygon, holes, doors), never from grid
 * cells, so the result is the same on square, hex and gridless maps.
 */
function furnish(
  area: Area,
  occupancy: { overlaps(p: Poly): boolean; add(p: Poly): void },
  library: ReadonlyMap<string, ObjectAsset>,
  rng: Rng,
  params: FurnishParams,
  thickOf: Thickness,
): FurnishOutput {
  const def = roomTypes[params.roomType];
  const assets = [...library.entries()]
    .map(([id, a]): FurnishAsset => ({ ...(a as object), id }) as FurnishAsset)
    .filter((a) => !params.commercialSafeOnly || isCommercialSafe(a as AssetEntry))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const zones = doorClearanceZones(area);
  const total = floorArea(area);
  const objects: PlainObject[] = [];
  const placed: Placed[] = [];
  const missingTags: string[] = [];
  const unplaced: string[] = [];

  const tryPlace = (item: RoomItem, asset: FurnishAsset, poses: Pose[]): boolean => {
    const size: Point = [asset.footprint[0], asset.footprint[1]];
    const margin = item.margin ?? (item.rule === 'away-from-wall' ? 0.75 : 0);
    for (const pose of poses) {
      const poly = rectPoly(pose.c[0], pose.c[1], size[0], size[1], pose.rot);
      const probe =
        margin > 0
          ? rectPoly(pose.c[0], pose.c[1], size[0] + 2 * margin, size[1] + 2 * margin, pose.rot)
          : poly;
      if (!insideArea(probe, area)) continue;
      if (occupancy.overlaps(probe)) continue;
      if (zones.some((z) => polysOverlap(poly, z))) continue;
      occupancy.add(poly);
      const variant = rng.int(0, asset.variants.length);
      objects.push({
        assetId: asset.id,
        pos: [pose.c[0], pose.c[1]],
        rotation: norm360(pose.rot),
        ...(variant ? { variant } : {}),
      });
      placed.push({ tags: asset.tags ?? [], pose, size });
      return true;
    }
    return false;
  };

  const centre: Point = [
    (area.bbox.minX + area.bbox.maxX) / 2,
    (area.bbox.minY + area.bbox.maxY) / 2,
  ];

  for (const item of def.items) {
    const withTag = assets.filter((a) => a.tags?.includes(item.tag));
    if (withTag.length === 0) {
      if (!missingTags.includes(item.tag)) missingTags.push(item.tag);
      continue;
    }
    // Prefer assets that also carry the room type as a tag.
    const preferred = withTag.filter((a) => a.tags?.includes(params.roomType));
    const pool = preferred.length ? preferred : withTag;
    const [kind, arg] = item.rule.split(':');
    const c = item.count;
    const min = c.min ?? 1;
    const max = c.max ?? min;
    let got = 0;
    if (kind === 'near' || kind === 'facing') {
      const [lo, hi] = c.perTarget ?? [min, max];
      for (const target of placed.filter((p) => p.tags.includes(arg))) {
        const n = rng.int(lo, hi);
        for (let i = 0; i < n; i++) {
          const asset = rng.pick(pool);
          const size: Point = [asset.footprint[0], asset.footprint[1]];
          const poses = rng.shuffle(
            kind === 'near' ? adjacentPoses(target, size) : facingPoses(area, target),
          );
          if (tryPlace(item, asset, poses)) got++;
        }
      }
    } else {
      const want = c.per
        ? Math.min(max, Math.max(min, Math.round(total / c.per)))
        : rng.int(min, max);
      for (let i = 0; i < want; i++) {
        const asset = rng.pick(pool);
        const size: Point = [asset.footprint[0], asset.footprint[1]];
        let poses: Pose[];
        if (kind === 'against-wall' || kind === 'corner')
          poses = rng.shuffle(againstWallPoses(area, size, kind === 'corner', thickOf));
        else {
          const all = lattice(area).flatMap((p): Pose[] => [
            { c: p, rot: 0 },
            { c: p, rot: 90 },
          ]);
          if (kind === 'centre') {
            // The few most central positions in random order, then the rest by distance.
            const dist = (p: Pose) => Math.hypot(p.c[0] - centre[0], p.c[1] - centre[1]);
            const byDist = all.sort((a, b) => dist(a) - dist(b));
            poses = [...rng.shuffle(byDist.slice(0, 6)), ...byDist.slice(6)];
          } else poses = rng.shuffle(all);
        }
        if (tryPlace(item, asset, poses)) got++;
      }
    }
    if (item.required && got < (c.perTarget ? 1 : min)) unplaced.push(item.tag);
  }

  const warnings = [
    ...(missingTags.length
      ? [t('generators.furnish.missing', { tags: missingTags.join(', ') })]
      : []),
    ...(unplaced.length ? [t('generators.furnish.unplaced', { tags: unplaced.join(', ') })] : []),
  ];
  if (warnings.length) console.warn(warnings.join(' '));
  return { objects, missingTags, unplaced, warnings };
}

export const furnishRoomGenerator: Generator<FurnishParams, FurnishOutput> = {
  id: 'furnish-room',
  scope: 'local',
  nameKey: 'generators.furnish.name',
  paramsSchema: [
    {
      key: 'roomType',
      labelKey: 'generators.furnish.roomType',
      type: 'select',
      options: ROOM_TYPES.map((r) => ({ value: r, labelKey: `generators.furnish.room.${r}` })),
    },
  ],
  defaults: { roomType: 'tavern', commercialSafeOnly: false },
  run(ctx) {
    if (!ctx.area) throw new Error(t('generators.error.noArea'));
    const thick = new Map<string, number>();
    for (const lv of ctx.map.levels)
      for (const layer of lv.layers)
        for (const w of layer.walls ?? []) thick.set(w.id, w.thickness);
    const thickOf: Thickness = (id) => (id && thick.get(id)) || DEFAULT_WALL_THICKNESS;
    return furnish(ctx.area, ctx.occupancy, ctx.library, ctx.rng, ctx.params, thickOf);
  },
  toCommand: (out, target) => plainDataCommand(target, { objects: out.objects }),
  preview: (out, target) => plainPreviewLayers(target.doc, { objects: out.objects }),
};

registerGenerator(furnishRoomGenerator);
