import type { Point } from './grid';

/** Screen position of cell (0,0) and screen pixels per cell. */
export interface Viewport {
  x: number;
  y: number;
  scale: number;
}

export const MIN_SCALE = 0.5;
export const MAX_SCALE = 2048;
export const DEFAULT_VIEWPORT: Viewport = { x: 0, y: 0, scale: 64 };

export const screenToCell = (p: Point, vp: Viewport): Point => [
  (p[0] - vp.x) / vp.scale,
  (p[1] - vp.y) / vp.scale,
];
export const cellToScreen = (p: Point, vp: Viewport): Point => [
  p[0] * vp.scale + vp.x,
  p[1] * vp.scale + vp.y,
];

export const panBy = (vp: Viewport, dx: number, dy: number): Viewport => ({
  ...vp,
  x: vp.x + dx,
  y: vp.y + dy,
});

/** Zoom by `factor`, keeping the cell under `cursor` (screen px) fixed. */
export function zoomAt(vp: Viewport, cursor: Point, factor: number): Viewport {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, vp.scale * factor));
  const k = scale / vp.scale;
  return { scale, x: cursor[0] - (cursor[0] - vp.x) * k, y: cursor[1] - (cursor[1] - vp.y) * k };
}
