import type { Grid } from '../model/types';

/**
 * Grid math. Points are in grid-cell units (spec §2.3), so one cell is 1 unit
 * across on every map. A hex "size" is flat-to-flat, so flat-to-flat is 1 cell and the
 * circumradius is 1/sqrt(3). The grid's `size` and `unit` only matter for display.
 * Hex cells use axial coordinates (redblobgames): `a` = q, `b` = r.
 * Square cells use `a` = column, `b` = row.
 */
export type Point = [number, number];
export interface Cell {
  a: number;
  b: number;
}
export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
export type Segment = [number, number, number, number];

const S3 = Math.sqrt(3);
/** Hex centre-to-corner distance in cell units. */
export const HEX_R = 1 / S3;

export const isHex = (grid: Pick<Grid, 'type'>): boolean =>
  grid.type === 'hex-flat' || grid.type === 'hex-pointy';

/** Centre of a cell. */
export function cellCenter(cell: Cell, grid: Grid): Point {
  const { a, b } = cell;
  switch (grid.type) {
    case 'hex-flat':
      return [HEX_R * 1.5 * a, HEX_R * ((S3 / 2) * a + S3 * b)];
    case 'hex-pointy':
      return [HEX_R * (S3 * a + (S3 / 2) * b), HEX_R * 1.5 * b];
    default:
      return [a + 0.5, b + 0.5];
  }
}

function hexRound(q: number, r: number): Cell {
  const s = -q - r;
  let rq = Math.round(q);
  let rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q);
  const dr = Math.abs(rr - r);
  const ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  return { a: rq + 0, b: rr + 0 };
}

/** The cell containing a point. */
export function pointToCell(p: Point, grid: Grid): Cell {
  const [x, y] = p;
  switch (grid.type) {
    case 'hex-flat':
      return hexRound(((2 / 3) * x) / HEX_R, ((-1 / 3) * x + (S3 / 3) * y) / HEX_R);
    case 'hex-pointy':
      return hexRound(((S3 / 3) * x - (1 / 3) * y) / HEX_R, ((2 / 3) * y) / HEX_R);
    default:
      return { a: Math.floor(x), b: Math.floor(y) };
  }
}

/** The six corners of a hex cell, or four of a square cell. */
export function cellCorners(cell: Cell, grid: Grid): Point[] {
  if (!isHex(grid)) {
    return [
      [cell.a, cell.b],
      [cell.a + 1, cell.b],
      [cell.a + 1, cell.b + 1],
      [cell.a, cell.b + 1],
    ];
  }
  const [cx, cy] = cellCenter(cell, grid);
  const off = grid.type === 'hex-flat' ? 0 : 30;
  return Array.from({ length: 6 }, (_, k) => {
    const ang = ((60 * k + off) * Math.PI) / 180;
    return [cx + HEX_R * Math.cos(ang), cy + HEX_R * Math.sin(ang)] as Point;
  });
}

export const HEX_NEIGHBOURS: Cell[] = [
  { a: 1, b: 0 },
  { a: 1, b: -1 },
  { a: 0, b: -1 },
  { a: -1, b: 0 },
  { a: -1, b: 1 },
  { a: 0, b: 1 },
];

/** Line segments of the grid overlay that touch `bounds` (cell units). Empty for `none`. */
export function gridSegments(grid: Grid, bounds: Bounds): Segment[] {
  const { minX, minY, maxX, maxY } = bounds;
  const out: Segment[] = [];
  if (grid.type === 'square') {
    for (let x = Math.floor(minX); x <= Math.ceil(maxX); x++) out.push([x, minY, x, maxY]);
    for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) out.push([minX, y, maxX, y]);
    return out;
  }
  if (!isHex(grid)) return out;
  // Visit every cell whose centre is near the bounds; draw 3 edges per cell so shared edges are not doubled.
  const pad = 1;
  const corners = [
    [minX - pad, minY - pad],
    [maxX + pad, minY - pad],
    [minX - pad, maxY + pad],
    [maxX + pad, maxY + pad],
  ].map((p) => pointToCell(p as Point, grid));
  const aMin = Math.min(...corners.map((c) => c.a)) - 1;
  const aMax = Math.max(...corners.map((c) => c.a)) + 1;
  const bMin = Math.min(...corners.map((c) => c.b)) - 1;
  const bMax = Math.max(...corners.map((c) => c.b)) + 1;
  for (let a = aMin; a <= aMax; a++) {
    for (let b = bMin; b <= bMax; b++) {
      const c = cellCorners({ a, b }, grid);
      const [cx, cy] = cellCenter({ a, b }, grid);
      if (cx < minX - pad || cx > maxX + pad || cy < minY - pad || cy > maxY + pad) continue;
      for (const k of [0, 1, 2]) {
        const p = c[k];
        const q = c[k + 1];
        out.push([p[0], p[1], q[0], q[1]]);
      }
    }
  }
  return out;
}
