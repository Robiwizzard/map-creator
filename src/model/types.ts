/** Core data model, spec §2.3. Positions are in grid-cell units (floats). */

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
  | 'custom';

/** What fills a painted floor cell: a colour, or (once the asset library exists) an asset. */
export type FloorFill = { color: string } | { assetId: string };

/** Painted floor cells keyed "<a>,<b>" (axial q,r for hex, column,row for square). */
export type FloorCells = Record<string, { fill: FloorFill }>;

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
}

export interface Level {
  id: string;
  name: string;
  layers: Layer[];
}

export interface Marker {
  id: string;
  pos: [number, number];
  label?: string;
  target?: string | null;
  note?: string;
  visibility: Visibility;
}

/** Imported background image, stored relative to the project folder. Size is in grid cells. */
export interface Background {
  file: string;
  widthCells: number;
  heightCells: number;
}

export interface MapDoc {
  version: number;
  id: string;
  kind: MapKind;
  name: string;
  seed?: string;
  generator?: { id: string; accepted: boolean };
  parentChangedAt: string | null;
  grid: Grid;
  levels: Level[];
  markers: Marker[];
  background?: Background;
}
