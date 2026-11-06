/** Shared types for the world generator (ported from Azgaar's Fantasy Map Generator, MIT). */

export type Point = [number, number];

/** Voronoi cells. v: vertex ids, c: neighbour cell ids, b: 1 if on the map border, i: cell ids. */
export interface WorldCells {
  v: number[][];
  c: number[][];
  b: Uint8Array;
  i: Uint32Array;
}

/** Voronoi vertices. p: coordinates, v: adjacent vertices, c: adjacent cells. */
export interface WorldVertices {
  p: Point[];
  v: number[][];
  c: number[][];
}

/** The jittered-point Voronoi grid. Points are in rows of `cellsX`, one per lattice slot. */
export interface WorldGrid {
  seed: string;
  width: number;
  height: number;
  cellsDesired: number;
  spacing: number;
  cellsX: number;
  cellsY: number;
  /** Pseudo-points outside the map that clip the edge cells; they get no cells. */
  boundary: Point[];
  points: Point[];
  cells: WorldCells;
  vertices: WorldVertices;
}

/** Grid plus per-cell heights (0-100, 20 is sea level). */
export interface WorldData {
  grid: WorldGrid;
  heights: Uint8Array;
}

export const SEA_LEVEL = 20;

export type FeatureType = 'ocean' | 'lake' | 'island';

/** One connected body of land or water. Index 0 of `features` is an unused placeholder. */
export interface WorldFeature {
  /** Feature id; `featureIds[cell]` points here. */
  i: number;
  type: FeatureType;
  land: boolean;
  /** True if the feature touches the map edge. */
  border: boolean;
  cells: number;
  firstCell: number;
  /** Lakes: land cells next to the lake. */
  shoreline: number[];
  /** Lakes: surface height (just below the lowest shore cell; raised when depressions are filled). */
  height: number;
  /** Lakes: mean shore temperature, precipitation flux and evaporation. */
  temp: number;
  flux: number;
  evaporation: number;
  /** Lakes: ids of rivers flowing in, and the river flowing out. */
  inlets?: number[];
  outlet?: number;
}

/** After markupFeatures: features, the coast distance field and each coastal land cell's nearest water cell. */
export interface WorldFeaturesData extends WorldData {
  /** Feature id per cell (1-based). */
  featureIds: Uint16Array;
  /** Distance to the coast: 1 land coast, 2.. inland; -1 water coast, -2.. offshore. */
  distance: Int8Array;
  /** Land coast cells: the closest water cell. 0 elsewhere. */
  haven: Uint32Array;
  features: WorldFeature[];
}

/** After temperature and precipitation: degrees Celsius per cell, and a 0-255 precipitation score. */
export interface WorldClimateData extends WorldFeaturesData {
  temp: Int8Array;
  prec: Uint8Array;
}

export interface WorldRiver {
  i: number;
  /** Cell path from source to mouth. The last entry is a water cell, a cell of another river
   *  (confluence) or -1 (leaves the map). */
  cells: number[];
  source: number;
  /** Last land cell of the river. */
  mouth: number;
  /** River this one flows into (itself for a main stem), and the main stem of its basin. */
  parent: number;
  basin: number;
  /** Straight-line length through the cell centres, in map units. */
  length: number;
  discharge: number;
  /** Width at the mouth in km-ish map units (Azgaar's formula). */
  width: number;
  sourceWidth: number;
  widthFactor: number;
}

/** After river generation. */
export interface WorldRiversData extends WorldClimateData {
  /** Water flux per land cell. */
  flux: Uint16Array;
  /** River id per land cell (0 = none) and a confluence marker. */
  riverIds: Uint16Array;
  confluence: Uint16Array;
  rivers: WorldRiver[];
  /** Height surface the rivers were routed over: heights with depressions filled. Water cells keep
   *  their own height; lake surfaces are in `features[i].height`. */
  flowHeights: Float64Array;
}

/** After biome assignment: Azgaar's biome id and the app biome per cell (an index into WORLD_BIOMES). */
export interface WorldBiomeData extends WorldRiversData {
  fmgBiome: Uint8Array;
  biome: Uint8Array;
}
