import type { Layer, LayerType, Visibility } from './types';
import type { Border, Coast, Road } from './world';

/**
 * Settlement map data (ticket 37). Items live on the level's layers like walls and objects do
 * (`Layer.settlement`), so layer visibility, GM layers, `layerItemCount`, `filterForPlayer` and
 * the parent-changed tracker treat them the same way. Positions are in grid-cell units.
 * Base layer for each kind: water -> `water`, streets -> `streets`, blocks, wards and lots -> `blocks`,
 * walls and gates -> `walls`, landmarks -> `landmarks`, labels -> `labels`.
 */

type Pt = [number, number];

/** A city wall (polyline, or polygon when closed) with towers at the given points. */
export interface SettlementWall {
  id: string;
  points: Pt[];
  closed: boolean;
  /** Tower positions, usually on the wall line. */
  towers: Pt[];
  visibility: Visibility;
}

/** A gate: a point on a wall, linked to the road that passes through it. */
export interface Gate {
  id: string;
  wallId: string;
  pos: Pt;
  roadId?: string;
  visibility: Visibility;
}

export type StreetClass = 'main' | 'street' | 'alley';

export interface Street {
  id: string;
  points: Pt[];
  /** Width in cells. */
  width: number;
  class: StreetClass;
  visibility: Visibility;
}

export interface Block {
  id: string;
  points: Pt[];
  visibility: Visibility;
}

export interface Lot {
  id: string;
  points: Pt[];
  buildingType: string;
  blockId: string;
  visibility: Visibility;
}

export type LandmarkType =
  'plaza' | 'temple' | 'citadel' | 'market' | 'well' | 'docks' | 'bridge' | 'outline' | 'other';

/**
 * A landmark: a point (`pos`) and/or an outline (`points`, e.g. a plaza). `outline` is the
 * settlement's boundary (points only); `bridge` is a road crossing a river (`pos` + deck quad).
 */
export interface Landmark {
  id: string;
  type: LandmarkType;
  name?: string;
  pos?: Pt;
  points?: Pt[];
  visibility: Visibility;
}

export interface River {
  id: string;
  points: Pt[];
  width: number;
  visibility: Visibility;
  /** World maps: drawn or changed by the user, so re-accepting a generated world keeps it. */
  user?: boolean;
}

/** A coast or lake polygon. */
export interface WaterBody {
  id: string;
  kind: 'coast' | 'lake';
  points: Pt[];
  visibility: Visibility;
}

export type WardType =
  'market' | 'craft' | 'residential' | 'rich' | 'slum' | 'docks' | 'temple' | 'military';

/** A district: a polygon with a type. Wards of a generated settlement tile its outline. */
export interface Ward {
  id: string;
  points: Pt[];
  wardType: WardType;
  visibility: Visibility;
}

export interface SettlementLabel {
  id: string;
  text: string;
  pos: Pt;
  /** Degrees, clockwise. */
  angle: number;
  /** Text height in cells. */
  size: number;
  visibility: Visibility;
  /** World maps: written or changed by the user, so re-accepting a generated world keeps it. */
  user?: boolean;
}

export interface SettlementContent {
  walls?: SettlementWall[];
  gates?: Gate[];
  streets?: Street[];
  blocks?: Block[];
  wards?: Ward[];
  lots?: Lot[];
  landmarks?: Landmark[];
  rivers?: River[];
  waterBodies?: WaterBody[];
  labels?: SettlementLabel[];
  /** World maps (ticket 48): coastlines, borders and roads, on the water, borders and roads layers. */
  coasts?: Coast[];
  borders?: Border[];
  roads?: Road[];
}

export type SettlementItem = {
  [K in keyof SettlementContent]-?: NonNullable<SettlementContent[K]>[number];
}[keyof SettlementContent];

export const SETTLEMENT_KEYS = [
  'walls',
  'gates',
  'streets',
  'blocks',
  'wards',
  'lots',
  'landmarks',
  'rivers',
  'waterBodies',
  'labels',
  'coasts',
  'borders',
  'roads',
] as const satisfies readonly (keyof SettlementContent)[];

export const DEFAULT_STREET_WIDTH: Record<StreetClass, number> = {
  main: 0.9,
  street: 0.6,
  alley: 0.3,
};

/** Number of settlement items stored in a layer. */
export function settlementItemCount(layer: Layer): number {
  const s = layer.settlement;
  return s ? SETTLEMENT_KEYS.reduce((n, k) => n + (s[k]?.length ?? 0), 0) : 0;
}

/** All settlement content of the visible layers, merged. */
export function collectSettlement(layers: Layer[] | undefined): Required<SettlementContent> {
  const out: Required<SettlementContent> = {
    walls: [],
    gates: [],
    streets: [],
    blocks: [],
    wards: [],
    lots: [],
    landmarks: [],
    rivers: [],
    waterBodies: [],
    labels: [],
    coasts: [],
    borders: [],
    roads: [],
  };
  for (const l of layers ?? []) {
    if (l.visible === false || !l.settlement) continue;
    for (const k of SETTLEMENT_KEYS) (out[k] as unknown[]).push(...(l.settlement[k] ?? []));
  }
  return out;
}

/** Every point of an item, for bounds and change tracking. */
export function itemPoints(item: SettlementItem): Pt[] {
  const it = item as { points?: Pt[]; towers?: Pt[]; pos?: Pt };
  return [...(it.points ?? []), ...(it.towers ?? []), ...(it.pos ? [it.pos] : [])];
}

/**
 * Player view of one layer's settlement content: every `gm` item is removed. Dependents that
 * live on other layers are pruned level-wide by `pruneSettlementDependents`.
 */
export function filterSettlement(s: SettlementContent): SettlementContent {
  const out: SettlementContent = {};
  for (const k of SETTLEMENT_KEYS) {
    const items = s[k] as { visibility: Visibility }[] | undefined;
    if (items) (out as Record<string, unknown>)[k] = items.filter((x) => x.visibility === 'player');
  }
  return out;
}

/**
 * Across a whole level (already player-filtered): drop gates whose wall is gone, lots whose
 * block is gone, and clear a gate's `roadId` when its street is gone.
 */
export function pruneSettlementDependents(layers: Layer[]): Layer[] {
  const walls = new Set<string>();
  const blocks = new Set<string>();
  const streets = new Set<string>();
  for (const l of layers) {
    for (const w of l.settlement?.walls ?? []) walls.add(w.id);
    for (const b of l.settlement?.blocks ?? []) blocks.add(b.id);
    for (const st of l.settlement?.streets ?? []) streets.add(st.id);
  }
  return layers.map((l) => {
    const s = l.settlement;
    if (!s || (!s.gates && !s.lots)) return l;
    const out: SettlementContent = { ...s };
    if (s.gates)
      out.gates = s.gates
        .filter((g) => walls.has(g.wallId))
        .map((g) => {
          if (!g.roadId || streets.has(g.roadId)) return g;
          const rest = { ...g };
          delete rest.roadId;
          return rest;
        });
    if (s.lots) out.lots = s.lots.filter((x) => blocks.has(x.blockId));
    return { ...l, settlement: out };
  });
}

export type SettlementKey = (typeof SETTLEMENT_KEYS)[number];

/** Base layer type that holds each kind of item. */
export const LAYER_FOR_KEY: Record<SettlementKey, LayerType> = {
  walls: 'walls',
  gates: 'walls',
  streets: 'streets',
  blocks: 'blocks',
  wards: 'blocks',
  lots: 'blocks',
  landmarks: 'landmarks',
  rivers: 'water',
  waterBodies: 'water',
  labels: 'labels',
  coasts: 'water',
  borders: 'borders',
  roads: 'roads',
};

/** Find a settlement item by id on any layer (hidden ones too). */
export function findSettlementItem(
  layers: Layer[],
  id: string,
): { key: SettlementKey; item: SettlementItem; layer: Layer } | null {
  for (const layer of layers) {
    for (const key of SETTLEMENT_KEYS) {
      const item = (layer.settlement?.[key] as { id: string }[] | undefined)?.find(
        (x) => x.id === id,
      );
      if (item) return { key, item: item as SettlementItem, layer };
    }
  }
  return null;
}

/**
 * Line segments of parallel hatch lines through a polygon. `angle` is in degrees; lines are
 * `spacing` cells apart. Used for hatched lots and water ripples.
 */
export function hatchSegments(
  poly: Pt[],
  spacing: number,
  angle = 45,
): [number, number, number, number][] {
  if (poly.length < 3 || spacing <= 0) return [];
  const a = (angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  // Rotate so hatch lines are horizontal in (u, v).
  const rot = poly.map(([x, y]): Pt => [x * cos + y * sin, -x * sin + y * cos]);
  const vs = rot.map((p) => p[1]);
  const out: [number, number, number, number][] = [];
  const start = Math.ceil(Math.min(...vs) / spacing) * spacing;
  for (let v = start; v < Math.max(...vs); v += spacing) {
    const us: number[] = [];
    for (let i = 0; i < rot.length; i++) {
      const [u1, v1] = rot[i];
      const [u2, v2] = rot[(i + 1) % rot.length];
      if (v1 > v !== v2 > v) us.push(u1 + ((v - v1) / (v2 - v1)) * (u2 - u1));
    }
    us.sort((p, q) => p - q);
    for (let i = 0; i + 1 < us.length; i += 2) {
      const [x1, y1] = [us[i] * cos - v * sin, us[i] * sin + v * cos];
      const [x2, y2] = [us[i + 1] * cos - v * sin, us[i + 1] * sin + v * cos];
      out.push([x1, y1, x2, y2]);
    }
  }
  return out;
}

/** Point on the wall nearest `p` and the wall's direction there (unit vector). */
export function nearestWallDirection(wall: SettlementWall, p: Pt): { at: Pt; dir: Pt } | null {
  const n = wall.points.length;
  if (n < 2) return null;
  const count = wall.closed && n > 2 ? n : n - 1;
  let best: { at: Pt; dir: Pt; d: number } | null = null;
  for (let i = 0; i < count; i++) {
    const a = wall.points[i];
    const b = wall.points[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const raw = len2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
    const t = Math.max(0, Math.min(1, raw));
    const at: Pt = [a[0] + dx * t, a[1] + dy * t];
    const d = Math.hypot(p[0] - at[0], p[1] - at[1]);
    const len = Math.sqrt(len2) || 1;
    if (!best || d < best.d) best = { at, dir: [dx / len, dy / len], d };
  }
  return best && { at: best.at, dir: best.dir };
}
