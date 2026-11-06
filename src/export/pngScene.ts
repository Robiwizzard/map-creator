import { cellCorners, isHex, type Bounds } from '../editor/grid';
import { objectCorners } from '../editor/selection';
import { parseCellKey } from '../editor/floor';
import { collectLights } from '../model/lights';
import { collectObjects } from '../model/objects';
import {
  collectSettlement,
  itemPoints,
  SETTLEMENT_KEYS,
  type SettlementItem,
} from '../model/settlement';
import { collectWalls } from '../model/walls';
import { filterForPlayer } from '../model/visibility';
import { readImageSize } from '../model/background';
import type { ProjectStore } from '../model/projectStore';
import type { Background, Grid, Layer, MapDoc, MapKind } from '../model/types';
import type { LibraryAsset } from '../assets/library';

/** Default export resolution: pixels per grid cell (battlemaps and anything without an image). */
export const DEFAULT_PX_PER_CELL = 70;
/** Largest tile rendered in one GPU pass; bigger images are rendered in tiles and stitched. */
export const MAX_TILE_PX = 4096;
export const EXPORT_DIR = 'exports';

/** `<mapId>[-<levelId>][-gm].png`, relative to the project folder. */
export function exportFileName(mapId: string, levelId: string | undefined, gm: boolean): string {
  return `${EXPORT_DIR}/${mapId}${levelId ? `-${levelId}` : ''}${gm ? '-gm' : ''}.png`;
}

/** What gets drawn: the layers of one level (already filtered for players) plus options. */
export interface ExportScene {
  /** Map scale: non-battlemap kinds get the ink & parchment theme. */
  kind?: MapKind;
  gm: boolean;
  grid: Grid;
  /** Draw the grid overlay (map's "export grid" option on and the grid is not `none`). */
  drawGrid: boolean;
  layers: Layer[];
  background?: Background;
  /** Area to render, in cell units. */
  bounds: Bounds;
}

/**
 * The scene for one level. The player scene goes through `filterForPlayer`; the GM scene keeps
 * everything. Markers and selection chrome are never part of a scene.
 */
export function buildExportScene(
  map: MapDoc,
  levelId: string | undefined,
  gm: boolean,
  assets?: Map<string, LibraryAsset>,
): ExportScene {
  const source = gm ? map : filterForPlayer(map);
  const level = source.levels.find((l) => l.id === levelId) ?? source.levels[0];
  const layers = level?.layers ?? [];
  return {
    kind: map.kind,
    gm,
    grid: map.grid,
    drawGrid: map.grid.exportGrid === true && map.grid.type !== 'none',
    layers,
    background: map.background,
    bounds: sceneBounds(layers, map.grid, map.background, assets),
  };
}

/** Rendered area: exactly the background image if there is one, else content plus 1 cell. */
export function sceneBounds(
  layers: Layer[],
  grid: Grid,
  background?: Background,
  assets?: Map<string, LibraryAsset>,
): Bounds {
  if (background) {
    return {
      minX: -background.widthCells / 2,
      minY: -background.heightCells / 2,
      maxX: background.widthCells / 2,
      maxY: background.heightCells / 2,
    };
  }
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (x: number, y: number) => (xs.push(x), ys.push(y));
  for (const layer of layers) {
    if (layer.visible === false) continue;
    for (const key of Object.keys(layer.cells ?? {})) {
      const c = parseCellKey(key);
      if (isHex(grid)) for (const [x, y] of cellCorners(c, grid)) add(x, y);
      else {
        add(c.a, c.b);
        add(c.a + 1, c.b + 1);
      }
    }
  }
  for (const layer of layers) {
    if (layer.visible === false || !layer.terrain) continue;
    const [x0, y0, x1, y1] = layer.terrain.bounds;
    add(x0, y0);
    add(x1, y1);
  }
  const settlement = collectSettlement(layers);
  for (const k of SETTLEMENT_KEYS)
    for (const item of settlement[k] as SettlementItem[])
      for (const [x, y] of itemPoints(item)) add(x, y);
  const { walls } = collectWalls(layers);
  for (const w of walls) for (const [x, y] of w.points) add(x, y);
  for (const o of collectObjects(layers))
    for (const [x, y] of objectCorners(o, assets?.get(o.assetId))) add(x, y);
  for (const l of collectLights(layers)) {
    add(l.pos[0] - l.radius, l.pos[1] - l.radius);
    add(l.pos[0] + l.radius, l.pos[1] + l.radius);
  }
  if (!xs.length) return { minX: -5, minY: -5, maxX: 5, maxY: 5 };
  return {
    minX: Math.floor(Math.min(...xs)) - 1,
    minY: Math.floor(Math.min(...ys)) - 1,
    maxX: Math.ceil(Math.max(...xs)) + 1,
    maxY: Math.ceil(Math.max(...ys)) + 1,
  };
}

export interface Tile {
  /** Pixel offset in the final image. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Split a width x height image into tiles of at most `maxTile` pixels per side. */
export function planTiles(width: number, height: number, maxTile = MAX_TILE_PX): Tile[] {
  const tiles: Tile[] = [];
  for (let y = 0; y < height; y += maxTile)
    for (let x = 0; x < width; x += maxTile)
      tiles.push({
        x,
        y,
        width: Math.min(maxTile, width - x),
        height: Math.min(maxTile, height - y),
      });
  return tiles;
}

/** Image size in pixels for a scene at `pxPerCell`. */
export function imageSize(bounds: Bounds, pxPerCell: number): { width: number; height: number } {
  return {
    width: Math.max(1, Math.round((bounds.maxX - bounds.minX) * pxPerCell)),
    height: Math.max(1, Math.round((bounds.maxY - bounds.minY) * pxPerCell)),
  };
}

/** Default resolution: the background's native pixels per cell, else 70 px per cell. */
export async function defaultPxPerCell(store: ProjectStore, bg?: Background): Promise<number> {
  if (!bg) return DEFAULT_PX_PER_CELL;
  try {
    const size = readImageSize(await store.readBinary(bg.file));
    if (size) return size.width / bg.widthCells;
  } catch {
    // Missing image: fall back to the default.
  }
  return DEFAULT_PX_PER_CELL;
}

/** Turns a scene into PNG bytes. The Pixi implementation lives in pngRaster.ts. */
export type Rasterizer = (
  scene: ExportScene,
  pxPerCell: number,
  ctx: { store: ProjectStore; assets?: Map<string, LibraryAsset> },
) => Promise<Uint8Array>;

export interface ExportOptions {
  /** Level to render (battlemaps); it is added to the file name. */
  levelId?: string;
  /** Also write the `-gm` image with all content. */
  includeGm?: boolean;
  pxPerCell?: number;
  assets?: Map<string, LibraryAsset>;
}

/** Render and write the player PNG (and optionally the GM PNG) into `exports/`. Returns the paths. */
export async function exportMapPng(
  store: ProjectStore,
  map: MapDoc,
  rasterize: Rasterizer,
  opts: ExportOptions = {},
): Promise<string[]> {
  const pxPerCell = opts.pxPerCell ?? (await defaultPxPerCell(store, map.background));
  await store.mkdir(EXPORT_DIR);
  const written: string[] = [];
  for (const gm of opts.includeGm ? [false, true] : [false]) {
    const scene = buildExportScene(map, opts.levelId, gm, opts.assets);
    const bytes = await rasterize(scene, pxPerCell, { store, assets: opts.assets });
    const path = exportFileName(map.id, opts.levelId, gm);
    await store.writeBinary(path, bytes);
    written.push(path);
  }
  return written;
}
