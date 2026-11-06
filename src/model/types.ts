/** Core data model, spec §2.3. Positions are in grid-cell units (floats). */

import type { SettlementContent } from './settlement';
import type { TerrainData } from './world';
import type { SettlementSize } from '../generators/settlement/settlementStructure';

export const PROJECT_VERSION = 1;

export type Visibility = 'gm' | 'player';
export type MapKind = 'world' | 'continent' | 'settlement' | 'battlemap';
export type GridType = 'square' | 'hex-flat' | 'hex-pointy' | 'none';

export interface Grid {
  type: GridType;
  size: number;
  unit: string;
  /** Show the grid overlay. Missing means on. */
  overlay?: boolean;
  /** Include the grid overlay in exported PNGs. Missing means off. */
  exportGrid?: boolean;
}

export interface MapRef {
  id: string;
  kind: MapKind;
  parent?: string;
  file: string;
  name: string;
}

export interface VaultConfig {
  path: string;
  notesFolder: string;
}

export interface Project {
  version: number;
  name: string;
  rootMap: string;
  maps: MapRef[];
  grid: Grid;
  vault?: VaultConfig;
  /** Asset browser: hide assets that are not commercial-safe. */
  commercialSafeOnly?: boolean;
  /**
   * Size rule: settlements up to this size (hamlet, village, town, city, capital) are created
   * as village battlemaps, larger ones as settlement maps. Missing: "village".
   */
  battlemapMaxSize?: string;
}

export type LayerType =
  | 'floor'
  | 'walls'
  | 'objects'
  | 'lights'
  | 'markers'
  | 'gm-notes'
  | 'background'
  | 'symbols'
  | 'labels'
  | 'water'
  | 'streets'
  | 'blocks'
  | 'landmarks'
  | 'terrain'
  | 'borders'
  | 'roads'
  | 'custom';

/** What fills a painted floor cell: a colour, or (once the asset library exists) an asset. */
export type FloorFill = { color: string } | { assetId: string };

/** Painted floor cells keyed "<a>,<b>" (axial q,r for hex, column,row for square). */
export type FloorCells = Record<string, { fill: FloorFill }>;

export type WallStyle = 'solid';
export type OpeningKind = 'door' | 'double-door' | 'window' | 'secret-door';

/** A polyline wall. Points are in grid-cell units, independent of the grid type. */
export interface Wall {
  id: string;
  points: [number, number][];
  /** Closed walls also have a segment from the last point back to the first (a room). */
  closed: boolean;
  thickness: number;
  style: WallStyle;
  /** Optional wall-texture style: id of an asset with category "wall" (ticket 24). */
  textureId?: string;
  visibility: Visibility;
}

/** A door or window on one wall segment; `t` is 0..1 along segment `segment`. */
export interface Opening {
  id: string;
  wallId: string;
  segment: number;
  t: number;
  width: number;
  kind: OpeningKind;
  visibility: Visibility;
}

/** Building type and outline in grid-cell units (grid independent). */
export interface BuildingMeta {
  type: string;
  footprint: [number, number][];
}

/** An asset placed on the map. `pos` is the object's centre in grid-cell units. */
export interface MapObject {
  id: string;
  /** Library asset id. May not resolve (missing pack): the object is kept and drawn as a placeholder. */
  assetId: string;
  pos: [number, number];
  /** Degrees, clockwise. */
  rotation: number;
  /** Multiplies the asset footprint. */
  scale: number;
  flip: { x: boolean; y: boolean };
  /** Index into the asset's `variants` (0 = the base image, n = variants[n - 1]). */
  variant?: number;
  visibility: Visibility;
  /** The layer that holds the object. */
  layerId: string;
  /** Set on a house roof placed by the village generator: building type and footprint (cell units). */
  building?: BuildingMeta;
}

/** A light source: a soft additive glow. `radius` is in grid cells, `intensity` is 0..1. */
export interface Light {
  id: string;
  pos: [number, number];
  radius: number;
  /** CSS hex colour, e.g. "#ffcc66". */
  color: string;
  intensity: number;
  visibility: Visibility;
}

export interface Layer {
  id: string;
  name: string;
  type: LayerType;
  /** Base layers are fixed per scale: they cannot be renamed, deleted or moved. */
  base: boolean;
  /** Editor eye toggle. */
  visible: boolean;
  /** Who sees the layer's content in View mode and exports. */
  visibility: Visibility;
  /** Floor layers only: painted cells. */
  cells?: FloorCells;
  /** Walls layers only. */
  walls?: Wall[];
  /** Walls layers only: doors and windows on the walls above. */
  openings?: Opening[];
  /** Objects, symbols and custom layers: placed assets. */
  objects?: MapObject[];
  /** Lights layer (and custom layers): light sources. */
  lights?: Light[];
  /** GM-notes layer (and custom layers): sticky text notes. */
  notes?: GmNote[];
  /** Settlement maps: streets, blocks, lots, walls, gates, landmarks, water and labels. */
  settlement?: SettlementContent;
  /** Terrain layer of world maps: per-cell heights and biomes as compact arrays. */
  terrain?: TerrainData;
}

export interface Level {
  id: string;
  name: string;
  layers: Layer[];
}

/** A GM-only sticky text note placed on the map. */
export interface GmNote {
  id: string;
  pos: [number, number];
  text: string;
  visibility: 'gm';
}

/** What to generate when the marker is first opened. `building`: `{ type, footprint }`. */
export interface LazySpec {
  generator: string;
  params: Record<string, unknown>;
}

/**
 * A map marker. `target` is a map id, "mapId#levelId", or null; `note` is "[[Title]]".
 * Without `levelId` it shows on every level; with it, only on that level.
 */
export type PoiType = 'ruins' | 'cave' | 'camp' | 'dungeon' | 'landmark';

export interface Marker {
  id: string;
  /** Content still to be generated on the first click (a building interior): see lazyMarker.ts. */
  lazy?: LazySpec;
  /** World maps: id of the generated burg this marker stands for. */
  burg?: number;
  /** World maps: settlement size (hamlet, village, town, city, capital) of a burg marker. */
  size?: SettlementSize;
  /** World maps: type of a point of interest marker (ruins, cave, camp, dungeon, landmark). */
  poi?: PoiType;
  /** World maps: the label item (on the labels layer) that carries this burg's name; it moves and goes with the marker. */
  labelId?: string;
  /** World maps: a generated burg the user changed (moved, renamed); re-accepting a world keeps it. */
  edited?: boolean;
  /** Settlement lot this marker was made for (ticket 42); kept after the building is generated. */
  lotId?: string;
  /** The child map the lazy flow itself created and linked (only that one may be reused or deleted by it). */
  lazyChild?: string;
  /** Settlement markers: forces the kind of map created, overriding the project's size rule. */
  sizeOverride?: 'settlement' | 'battlemap';
  pos: [number, number];
  /**
   * The part of this (parent) map a linked child map depends on, as a polygon in this map's
   * coordinates. Missing: the lazy footprint, else a circle of 2 cells around the marker.
   */
  linkArea?: [number, number][];
  levelId?: string;
  label?: string;
  icon?: string;
  target?: string | null;
  note?: string | null;
  visibility: Visibility;
}

/** Imported background image, stored relative to the project folder. Size is in grid cells. */
export interface Background {
  file: string;
  widthCells: number;
  heightCells: number;
}

/** A local generator run accepted on an area: seed and params live here, not on the map. */
export interface AreaRun {
  generator: string;
  seed: string;
  params?: Record<string, unknown>;
  levelId?: string;
  area?: {
    source: string;
    bbox: { minX: number; minY: number; maxX: number; maxY: number };
  };
}

export interface MapDoc {
  version: number;
  id: string;
  kind: MapKind;
  name: string;
  seed?: string;
  /** Set when generator output was accepted. Reference only: never re-run from it. */
  generator?: { id: string; params?: Record<string, unknown>; accepted: boolean };
  /** Accepted local generator runs on areas (reference only: never re-run from them). */
  areaRuns?: AreaRun[];
  parentChangedAt: string | null;
  grid: Grid;
  levels: Level[];
  markers: Marker[];
  background?: Background;
  /** Continent maps cropped from a world (ticket 51): the world map and the region (world cell coordinates) they came from. */
  source?: { worldMapId: string; region: [number, number][] };
}
