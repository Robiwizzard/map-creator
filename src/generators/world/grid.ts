// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/graph/grid-generator.ts (generate, getSpacing), commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function, seeded with createRng instead of Math.random.
import { createRng } from '../rng';
import { placePoints } from './lattice';
import type { WorldGrid } from './types';
import { calculateVoronoi } from './voronoi';

/** Build the Voronoi cell grid: roughly `cellsDesired` jittered cells over width x height. */
export function generateGrid(
  seed: string,
  cellsDesired: number,
  width: number,
  height: number,
): WorldGrid {
  const rng = createRng(`${seed}/grid`);
  const spacing = Math.round(Math.sqrt((width * height) / cellsDesired) * 100) / 100;
  const { cellsX, cellsY, points, boundary } = placePoints(width, height, spacing, rng.next);
  const { cells, vertices } = calculateVoronoi(points, boundary);
  return {
    seed,
    width,
    height,
    cellsDesired,
    spacing,
    cellsX,
    cellsY,
    boundary,
    points,
    cells,
    vertices,
  };
}
