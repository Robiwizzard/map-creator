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

/** The burg size vocabulary of the app (same list as the settlement generator). */
export type BurgSize = 'hamlet' | 'village' | 'town' | 'city' | 'capital';

export type CultureType =
  'Generic' | 'Hunting' | 'Highland' | 'River' | 'Lake' | 'Naval' | 'Nomadic';

/** Index 0 of `cultures` is "Wildlands" (cells nobody lives in). */
export interface WorldCulture {
  i: number;
  name: string;
  /** Cell the culture grew from (-1 for Wildlands). */
  center: number;
  type: CultureType;
  expansionism: number;
  /** Number of land cells of this culture. */
  cells: number;
}

/** A settlement. Index 0 of `burgs` is an unused placeholder; a capital's id equals its state's id. */
export interface WorldBurg {
  i: number;
  name: string;
  cell: number;
  /** Position: the centre of its cell. */
  x: number;
  y: number;
  culture: number;
  /** State id, 0 if the burg lies outside every state. */
  state: number;
  capital: boolean;
  port: boolean;
  /** Feature id of the water body a port trades on (0 if not a port). */
  portWater: number;
  /** Urban population in people. */
  population: number;
  size: BurgSize;
}

/** Index 0 of `states` is "Neutrals" (land without a state). */
export interface WorldState {
  i: number;
  name: string;
  type: CultureType;
  /** Burg id of the capital (equals `i`). */
  capital: number;
  center: number;
  culture: number;
  expansionism: number;
  cells: number;
  /** Ids of bordering states (land adjacency). */
  neighbors: number[];
  provinces: number[];
}

/** Index 0 of `provinces` is unused. */
export interface WorldProvince {
  i: number;
  state: number;
  center: number;
  /** Burg the province is centred on (0 for a province without one). */
  burg: number;
  name: string;
  cells: number;
}

export type RouteGroup = 'roads' | 'trails' | 'searoutes';

/** A route as a chain of adjacent cells. Roads/trails run over land, sea routes over water between ports. */
export interface WorldRoute {
  i: number;
  group: RouteGroup;
  /** Land or water feature the route belongs to. */
  feature: number;
  cells: number[];
}

export type LabelKind = 'state' | 'province' | 'water';

/** A label anchor: `id` is a state id, a province id or a water feature id; x/y is a cell centre. */
export interface WorldLabel {
  kind: LabelKind;
  id: number;
  text: string;
  cell: number;
  x: number;
  y: number;
}

/** After the human geography. */
export interface WorldSocietyData extends WorldBiomeData {
  /** Cell area in map units squared. */
  area: Float32Array;
  /** Suitability for settling (Azgaar's `cells.s`) and rural population score per cell. */
  suitability: Int16Array;
  population: Float32Array;
  /** Number of water neighbours of a coastal land cell, else 0. */
  harbor: Uint8Array;
  cultureIds: Uint16Array;
  cultures: WorldCulture[];
  burgIds: Uint16Array;
  burgs: WorldBurg[];
  stateIds: Uint16Array;
  states: WorldState[];
  provinceIds: Uint16Array;
  provinces: WorldProvince[];
  routes: WorldRoute[];
  labels: WorldLabel[];
}
