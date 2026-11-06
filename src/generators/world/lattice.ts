// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/graph/lattice.ts (square sampling only), commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: Math.random replaced by a seeded generator passed in; other samplings left out.
import type { Point } from './types';

const JITTER = 0.9; // Azgaar's classic grid

const rn = (v: number, d: number): number => {
  const m = 10 ** d;
  return Math.round(v * m) / m;
};

export interface LatticePoints {
  cellsX: number;
  cellsY: number;
  points: Point[];
  boundary: Point[];
}

/** Points on a square lattice, each moved randomly by up to JITTER x half the spacing. */
export function placePoints(
  width: number,
  height: number,
  spacing: number,
  random: () => number,
): LatticePoints {
  const cellsX = Math.floor((width + 0.5 * spacing - 1e-10) / spacing);
  const cellsY = Math.floor((height + 0.5 * spacing - 1e-10) / spacing);
  const maxJitter = (spacing / 2) * JITTER;
  const jitterRange = maxJitter * 2;
  const rollAxis = (): number => random() * jitterRange - maxJitter;
  const clampTo = (value: number, max: number): number => Math.max(0, Math.min(value, max));

  const points: Point[] = [];
  for (let row = 0, y = spacing / 2; row < cellsY; row++, y += spacing) {
    for (let col = 0, x = spacing / 2; col < cellsX; col++, x += spacing) {
      const jx = rollAxis();
      const jy = rollAxis();
      points.push([clampTo(rn(x + jx, 2), width), clampTo(rn(y + jy, 2), height)]);
    }
  }
  return { cellsX, cellsY, points, boundary: getEdgePoints(width, height, spacing) };
}

/** Pseudo-points along the map edge every two spacings. */
function getEdgePoints(width: number, height: number, spacing: number): Point[] {
  const offset = rn(-1 * spacing, 0);
  const bSpacing = spacing * 2;
  const w = width - offset * 2;
  const h = height - offset * 2;
  const numberX = Math.ceil(w / bSpacing) - 1;
  const numberY = Math.ceil(h / bSpacing) - 1;
  const points: Point[] = [];
  for (let i = 0.5; i < numberX; i++) {
    const x = Math.ceil((w * i) / numberX + offset);
    points.push([x, offset], [x, h + offset]);
  }
  for (let i = 0.5; i < numberY; i++) {
    const y = Math.ceil((h * i) / numberY + offset);
    points.push([offset, y], [w + offset, y]);
  }
  return points;
}

/** The lattice slot a point falls into: the cell itself or a close guess. */
export function findSlot(
  x: number,
  y: number,
  grid: { spacing: number; cellsX: number; cellsY: number },
): number {
  const { spacing, cellsX, cellsY } = grid;
  const row = Math.max(0, Math.floor(Math.min(y / spacing, cellsY - 1)));
  const col = Math.max(0, Math.floor(Math.min(x / spacing, cellsX - 1)));
  return row * cellsX + col;
}
