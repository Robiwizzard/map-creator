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
