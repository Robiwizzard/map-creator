import type { SettlementSize } from '../generators/settlement/settlementStructure';
import type { Layer, MapKind, Visibility } from './types';

/**
 * World map data (ticket 48). The bulky per-cell terrain lives on the `terrain` base layer as
 * compact typed arrays stored as base64 (`Layer.terrain`). Vectors (coasts, lakes, rivers,
 * borders, roads, labels) are ordinary settlement-style items on their base layers, so layer
 * visibility, `filterForPlayer`, `layerItemCount` and the parent-changed tracker cover them.
 * Positions are grid-cell units; the world is centred on the origin.
 */

type Pt = [number, number];

/** Maps drawn with the world renderer: terrain cells, coasts, rivers, borders, roads (continents reuse it, ticket 51). */
export const isWorldKind = (kind: MapKind | undefined): boolean =>
  kind === 'world' || kind === 'continent';

/** One world map cell is this many world-generator units wide (1 unit = 1 mile on a hex-flat 24 mi grid). */
export const WORLD_UNITS_PER_CELL = 24;

/** A land outline: land lies to the left of the walking direction. Open when it runs off the map. */
export interface Coast {
  id: string;
  points: Pt[];
  closed: boolean;
  visibility: Visibility;
}

export type BorderKind = 'state' | 'province';

/** A stretch of border between two states (or two provinces of one state). */
export interface Border {
  id: string;
  kind: BorderKind;
  points: Pt[];
  /** A ring (an enclave's border) rather than an open line. */
  closed: boolean;
  visibility: Visibility;
}

export type RoadGroup = 'roads' | 'trails' | 'searoutes';

export interface Road {
  id: string;
  group: RoadGroup;
  points: Pt[];
  visibility: Visibility;
}

/**
 * Per-cell terrain of a world, one entry per Voronoi cell. Arrays are base64 of little-endian
 * typed arrays (see `encodeArray`); `decodeTerrain` gives them back.
 */
export interface TerrainData {
  count: number;
  /** Cell centres: Float32 x,y pairs. */
  centers: string;
  /** Uint8 height per cell, 0-100; `seaLevel` and above is land. */
  heights: string;
  /** Uint8 index into `biomes` per cell. */
  biomes: string;
  /** Uint16 state id per cell (0 = neutral). With `provinces` this is the state/province polygons: the cells of each. */
  states: string;
  /** Uint16 province id per cell (0 = none). */
  provinces: string;
  /** Uint16 culture id per cell (0 = wildlands). */
  cultures: string;
  /** Records for the ids above (names, a province's parent state). */
  stateList: WorldRegion[];
  provinceList: WorldRegion[];
  cultureList: WorldRegion[];
  seaLevel: number;
  /** Biome names, indexed by the biome array. */
  biomeNames: string[];
  /** Voronoi vertices (Float32 x,y pairs), the offset of each cell's ring (Uint32, count + 1) and the ring vertex indices (Uint32). */
  vertices: string;
  starts: string;
  ring: string;
  /** minX, minY, maxX, maxY of all vertices. */
  bounds: [number, number, number, number];
}

/** A state, province or culture of the world. Id 0 is "none" (neutral land / wildlands). */
export interface WorldRegion {
  id: number;
  name: string;
  /** Provinces only: id of the state the province belongs to. */
  state?: number;
}

type TypedArray = Uint8Array | Uint16Array | Uint32Array | Float32Array;

/** Typed array -> base64 of its bytes. */
export function encodeArray(a: TypedArray): string {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function decodeBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export const decodeUint8 = (b64: string): Uint8Array => decodeBytes(b64);
export const decodeUint16 = (b64: string): Uint16Array => new Uint16Array(decodeBytes(b64).buffer);
export const decodeUint32 = (b64: string): Uint32Array => new Uint32Array(decodeBytes(b64).buffer);
export const decodeFloat32 = (b64: string): Float32Array =>
  new Float32Array(decodeBytes(b64).buffer);

export interface DecodedTerrain {
  count: number;
  centers: Float32Array;
  heights: Uint8Array;
  biomes: Uint8Array;
  states: Uint16Array;
  provinces: Uint16Array;
  cultures: Uint16Array;
  vertices: Float32Array;
  starts: Uint32Array;
  ring: Uint32Array;
}

const decoded = new WeakMap<TerrainData, DecodedTerrain>();

/** Typed arrays of a terrain, decoded once per `TerrainData` object. */
export function decodeTerrain(t: TerrainData): DecodedTerrain {
  let d = decoded.get(t);
  if (!d) {
    d = {
      count: t.count,
      centers: decodeFloat32(t.centers),
      heights: decodeUint8(t.heights),
      biomes: decodeUint8(t.biomes),
      states: decodeUint16(t.states),
      provinces: decodeUint16(t.provinces),
      cultures: decodeUint16(t.cultures),
      vertices: decodeFloat32(t.vertices),
      starts: decodeUint32(t.starts),
      ring: decodeUint32(t.ring),
    };
    decoded.set(t, d);
  }
  return d;
}

/** Terrain data from plain arrays. */
export function encodeTerrain(src: {
  centers: Float32Array;
  heights: Uint8Array;
  biomes: Uint8Array;
  states: Uint16Array;
  provinces: Uint16Array;
  cultures: Uint16Array;
  stateList: WorldRegion[];
  provinceList: WorldRegion[];
  cultureList: WorldRegion[];
  seaLevel: number;
  biomeNames: string[];
  vertices: Float32Array;
  starts: Uint32Array;
  ring: Uint32Array;
}): TerrainData {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < src.vertices.length; i += 2) {
    minX = Math.min(minX, src.vertices[i]);
    maxX = Math.max(maxX, src.vertices[i]);
    minY = Math.min(minY, src.vertices[i + 1]);
    maxY = Math.max(maxY, src.vertices[i + 1]);
  }
  if (!Number.isFinite(minX)) minX = minY = maxX = maxY = 0;
  return {
    count: src.heights.length,
    centers: encodeArray(src.centers),
    heights: encodeArray(src.heights),
    biomes: encodeArray(src.biomes),
    states: encodeArray(src.states),
    provinces: encodeArray(src.provinces),
    cultures: encodeArray(src.cultures),
    stateList: src.stateList.map((r) => ({ ...r })),
    provinceList: src.provinceList.map((r) => ({ ...r })),
    cultureList: src.cultureList.map((r) => ({ ...r })),
    seaLevel: src.seaLevel,
    biomeNames: [...src.biomeNames],
    vertices: encodeArray(src.vertices),
    starts: encodeArray(src.starts),
    ring: encodeArray(src.ring),
    bounds: [minX, minY, maxX, maxY],
  };
}

/** Cheap change signature of the editable terrain arrays (heights, biomes, states, provinces, cultures), for change tracking. */
export function terrainSignature(t: TerrainData): string {
  let h = 2166136261;
  for (const s of [t.heights, t.biomes, t.states, t.provinces, t.cultures]) {
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  }
  return `terrain:${t.count}:${(h >>> 0).toString(36)}`;
}

/** Number of items a terrain layer holds (its cells). */
export const terrainItemCount = (layer: Layer): number => layer.terrain?.count ?? 0;

/** A settlement of the generated world, before it becomes a marker. */
export interface PlainBurg {
  /** Id in the generated world (stays on the marker as `burg`). */
  burg: number;
  name: string;
  pos: Pt;
  size: SettlementSize;
  capital: boolean;
  port: boolean;
}

type NoVis<T> = Omit<T, 'id' | 'visibility'>;

/** Everything a generated world adds to a map; item ids are made when the data is written. */
export interface PlainWorld {
  terrain: TerrainData;
  coasts: NoVis<Coast>[];
  lakes: { points: Pt[] }[];
  rivers: { points: Pt[]; width: number }[];
  borders: NoVis<Border>[];
  roads: NoVis<Road>[];
  labels: { text: string; pos: Pt; angle: number; size: number }[];
  burgs: PlainBurg[];
}

const WORLD_SETTLEMENT_KEYS = [
  'coasts',
  'rivers',
  'waterBodies',
  'borders',
  'roads',
  'labels',
] as const;

/**
 * The layers without the world's own content (terrain and the world vectors and labels), for
 * showing a generated world's preview without drawing two worlds on top of each other. The layers
 * themselves are copies; the map is not touched.
 */
export function hideWorldContent(layers: Layer[]): Layer[] {
  return layers.map((l) => {
    if (!l.terrain && !WORLD_SETTLEMENT_KEYS.some((k) => l.settlement?.[k]?.length)) return l;
    const { terrain: _terrain, ...rest } = l;
    void _terrain;
    const out: Layer = { ...rest };
    if (l.settlement) {
      const settlement = { ...l.settlement };
      for (const k of WORLD_SETTLEMENT_KEYS) delete settlement[k];
      out.settlement = settlement;
    }
    return out;
  });
}
