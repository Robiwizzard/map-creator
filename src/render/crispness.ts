import { Texture } from 'pixi.js';

/** Resolutions are bucketed to powers of two so zooming does not re-rasterise on every wheel tick. */
export const MIN_RASTER_PX = 16;
export const MAX_RASTER_PX = 4096;

/**
 * Pixel size (per side) at which a symbol of `cellSize` cells should be rasterised from SVG so it is
 * sharp at the given zoom (screen pixels per cell) and device pixel ratio (spec §7 crispness fallback).
 */
export function rasterSizeFor(cellSize: number, pxPerCell: number, dpr = 1): number {
  const want = Math.max(1, cellSize * pxPerCell * dpr);
  const pow2 = 2 ** Math.ceil(Math.log2(want));
  return Math.min(MAX_RASTER_PX, Math.max(MIN_RASTER_PX, pow2));
}

/** Rasterises SVG markup to a square texture of `px` pixels (browser only). */
export async function rasterizeSvg(svg: string, px: number): Promise<Texture> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = px;
  canvas.getContext('2d')!.drawImage(img, 0, 0, px, px);
  return Texture.from(canvas);
}
