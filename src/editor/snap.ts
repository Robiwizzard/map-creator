import type { Grid } from '../model/types';
import { HEX_NEIGHBOURS, cellCorners, cellCenter, isHex, pointToCell, type Point } from './grid';

/** Snap to the centre of the cell under the point. Gridless maps return the point unchanged. */
export function snapToGrid(point: Point, grid: Grid): Point {
  if (grid.type === 'none') return point;
  return cellCenter(pointToCell(point, grid), grid);
}

/** Snap to the nearest cell corner. Gridless maps return the point unchanged. */
export function snapToVertex(point: Point, grid: Grid): Point {
  if (grid.type === 'none') return point;
  if (!isHex(grid)) return [Math.round(point[0]) + 0, Math.round(point[1]) + 0];
  const cell = pointToCell(point, grid);
  const cells = [cell, ...HEX_NEIGHBOURS.map((n) => ({ a: cell.a + n.a, b: cell.b + n.b }))];
  let best = point;
  let bestD = Infinity;
  for (const c of cells) {
    for (const v of cellCorners(c, grid)) {
      const d = (v[0] - point[0]) ** 2 + (v[1] - point[1]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
  }
  return best;
}

export interface SnapOptions {
  enabled: boolean;
  mode?: 'cell' | 'vertex';
}

/** The one entry point every placement tool uses, so the snap toggle applies everywhere. */
export function snapPoint(point: Point, grid: Grid, opts: SnapOptions): Point {
  if (!opts.enabled) return point;
  return opts.mode === 'vertex' ? snapToVertex(point, grid) : snapToGrid(point, grid);
}
