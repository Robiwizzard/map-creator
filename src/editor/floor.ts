import type { Grid } from '../model/types';
import { cellCenter, isHex, pointToCell, type Cell, type Point } from './grid';

export type BrushSize = 1 | 3 | 5;
export const BRUSH_SIZES: BrushSize[] = [1, 3, 5];

export const cellKey = (c: Cell): string => `${c.a},${c.b}`;
export function parseCellKey(key: string): Cell {
  const [a, b] = key.split(',').map(Number);
  return { a, b };
}

/** Cells covered by a brush of `size` cells centred on `center`. Hex: a hexagon of radius (size-1)/2. */
export function brushCells(center: Cell, size: BrushSize, grid: Grid): Cell[] {
  const r = (size - 1) / 2;
  const out: Cell[] = [];
  if (!isHex(grid)) {
    for (let da = -r; da <= r; da++) {
      for (let db = -r; db <= r; db++) out.push({ a: center.a + da, b: center.b + db });
    }
    return out;
  }
  for (let da = -r; da <= r; da++) {
    for (let db = Math.max(-r, -da - r); db <= Math.min(r, -da + r); db++) {
      out.push({ a: center.a + da, b: center.b + db });
    }
  }
  return out;
}

/** Brush cells for every point of a polyline, sampled so fast strokes leave no gaps. */
export function strokeCells(points: Point[], size: BrushSize, grid: Grid): Set<string> {
  const keys = new Set<string>();
  const add = (p: Point) => {
    for (const c of brushCells(pointToCell(p, grid), size, grid)) keys.add(cellKey(c));
  };
  if (points.length) add(points[0]);
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    const q = points[i - 1];
    const steps = Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / 0.25));
    for (let k = 1; k <= steps; k++) {
      add([q[0] + ((p[0] - q[0]) * k) / steps, q[1] + ((p[1] - q[1]) * k) / steps]);
    }
  }
  return keys;
}

/** Cells whose centre lies in the rectangle spanned by the cells under two points. */
export function rectCells(from: Point, to: Point, grid: Grid): Set<string> {
  const ca = cellCenter(pointToCell(from, grid), grid);
  const cb = cellCenter(pointToCell(to, grid), grid);
  const eps = 1e-6;
  const minX = Math.min(ca[0], cb[0]) - eps;
  const maxX = Math.max(ca[0], cb[0]) + eps;
  const minY = Math.min(ca[1], cb[1]) - eps;
  const maxY = Math.max(ca[1], cb[1]) + eps;
  // Axial ranges that surely contain the rectangle (hex axes are skewed), then filter by centre.
  const pad = isHex(grid) ? 2 : 0;
  const corners = [
    pointToCell([minX, minY], grid),
    pointToCell([maxX, minY], grid),
    pointToCell([minX, maxY], grid),
    pointToCell([maxX, maxY], grid),
  ];
  const aLo = Math.min(...corners.map((c) => c.a)) - pad;
  const aHi = Math.max(...corners.map((c) => c.a)) + pad;
  const bLo = Math.min(...corners.map((c) => c.b)) - pad;
  const bHi = Math.max(...corners.map((c) => c.b)) + pad;
  const keys = new Set<string>();
  for (let x = aLo; x <= aHi; x++) {
    for (let y = bLo; y <= bHi; y++) {
      const [cx, cy] = cellCenter({ a: x, b: y }, grid);
      if (cx >= minX && cx <= maxX && cy >= minY && cy <= maxY) keys.add(cellKey({ a: x, b: y }));
    }
  }
  return keys;
}
