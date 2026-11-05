import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from '../model/projectStore';
import type { Layer, MapDoc } from '../model/types';
import {
  MAX_TILE_PX,
  buildExportScene,
  exportFileName,
  exportMapPng,
  imageSize,
  planTiles,
} from './pngScene';
import { collectObjects } from '../model/objects';
import { Texture, Sprite, Text } from 'pixi.js';
import { buildMarkers, buildObjects } from '../render/MapCanvas';
import { INK_THEME, usesInkTheme } from '../render/themes/ink';
import type { LibraryAsset } from '../assets/library';

const obj = (id: string, visibility: 'gm' | 'player') => ({
  id,
  assetId: 'a',
  pos: [2, 2] as [number, number],
  rotation: 0,
  scale: 1,
  flip: { x: false, y: false },
  visibility,
  layerId: 'objects',
});

const layer = (extra: Partial<Layer>): Layer => ({
  id: 'objects',
  name: 'Objects',
  type: 'objects',
  base: true,
  visible: true,
  visibility: 'player',
  ...extra,
});

const doc = (exportGrid?: boolean): MapDoc => ({
  version: 1,
  id: 'tavern',
  kind: 'battlemap',
  name: 'Tavern',
  parentChangedAt: null,
  grid: { type: 'square', size: 5, unit: 'ft', exportGrid },
  markers: [{ id: 'm', pos: [0, 0], visibility: 'player' }],
  levels: [
    {
      id: 'ground',
      name: 'Ground',
      layers: [
        layer({ objects: [obj('seen', 'player'), obj('secret', 'gm')] }),
        layer({ id: 'gmOnly', visibility: 'gm', objects: [obj('hidden', 'player')] }),
      ],
    },
  ],
});

describe('exportFileName', () => {
  it('names player and GM files', () => {
    expect(exportFileName('world', undefined, false)).toBe('exports/world.png');
    expect(exportFileName('tavern', 'ground', false)).toBe('exports/tavern-ground.png');
    expect(exportFileName('tavern', 'ground', true)).toBe('exports/tavern-ground-gm.png');
    expect(exportFileName('world', undefined, true)).toBe('exports/world-gm.png');
  });
});

describe('buildExportScene', () => {
  it('player scene has no GM objects or GM layers', () => {
    const scene = buildExportScene(doc(), 'ground', false);
    expect(collectObjects(scene.layers).map((o) => o.id)).toEqual(['seen']);
  });
  it('GM scene keeps everything', () => {
    const scene = buildExportScene(doc(), 'ground', true);
    expect(collectObjects(scene.layers).map((o) => o.id)).toEqual(['seen', 'secret', 'hidden']);
  });
  it('draws the grid only when the export grid option is on', () => {
    expect(buildExportScene(doc(), 'ground', false).drawGrid).toBe(false);
    expect(buildExportScene(doc(true), 'ground', false).drawGrid).toBe(true);
    const none = doc(true);
    none.grid.type = 'none';
    expect(buildExportScene(none, 'ground', false).drawGrid).toBe(false);
  });
  it('uses the background rectangle as bounds for image maps', () => {
    const d = doc();
    d.background = { file: 'x.png', widthCells: 40, heightCells: 20 };
    expect(buildExportScene(d, 'ground', false).bounds).toEqual({
      minX: -20,
      minY: -10,
      maxX: 20,
      maxY: 10,
    });
  });
});

describe('tiling', () => {
  it('covers an 8192+ px image with tiles under the limit', () => {
    const tiles = planTiles(9000, 8192);
    expect(tiles.every((t) => t.width <= MAX_TILE_PX && t.height <= MAX_TILE_PX)).toBe(true);
    expect(tiles.reduce((n, t) => n + t.width * t.height, 0)).toBe(9000 * 8192);
    expect(tiles).toHaveLength(6);
  });
  it('computes image size from bounds and resolution', () => {
    expect(imageSize({ minX: 0, minY: 0, maxX: 120, maxY: 10 }, 70)).toEqual({
      width: 8400,
      height: 700,
    });
  });
});

describe('exportMapPng', () => {
  it('writes player and GM files via the rasterizer into exports/', async () => {
    const store = new MemoryProjectStore();
    const seen: boolean[] = [];
    const written = await exportMapPng(
      store,
      doc(),
      async (scene) => {
        seen.push(scene.gm);
        return new Uint8Array([scene.gm ? 2 : 1]);
      },
      { levelId: 'ground', includeGm: true },
    );
    expect(written).toEqual(['exports/tavern-ground.png', 'exports/tavern-ground-gm.png']);
    expect(seen).toEqual([false, true]);
    expect([...store.binaries.keys()].every((k) => k.startsWith('exports/'))).toBe(true);
    expect(store.binaries.get('exports/tavern-ground.png')).toEqual(new Uint8Array([1]));
  });
  it('hands an explicit pxPerCell to the rasterizer', async () => {
    const store = new MemoryProjectStore();
    const seen: number[] = [];
    await exportMapPng(store, doc(), async (_s, px) => (seen.push(px), new Uint8Array([1])), {
      pxPerCell: 123,
    });
    expect(seen).toEqual([123]);
  });
  it('defaults to 70 px per cell, or the background native resolution', async () => {
    const store = new MemoryProjectStore();
    const seen: number[] = [];
    const raster = async (_s: unknown, px: number) => (seen.push(px), new Uint8Array([1]));
    await exportMapPng(store, doc(), raster);
    const d = doc();
    d.background = { file: 'bg.png', widthCells: 20, heightCells: 10 };
    const header = new Uint8Array(24);
    header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    header.set([0, 0, 0x02, 0x30], 16); // width 560
    header.set([0, 0, 0x01, 0x18], 20); // height 280
    await store.writeBinary('bg.png', header);
    await exportMapPng(store, d, raster);
    expect(seen).toEqual([70, 28]);
  });
  it('writes only the player file by default', async () => {
    const store = new MemoryProjectStore();
    await exportMapPng(store, doc(), async () => new Uint8Array([1]));
    expect([...store.binaries.keys()]).toEqual(['exports/tavern.png']);
  });
});

describe('export scene ink theme', () => {
  const symbol = {
    id: 'a',
    category: 'symbol',
    file: 'a.png',
    variants: [],
  } as unknown as LibraryAsset;
  const assets = new Map([['a', symbol]]);

  it('carries the map kind; only non-battlemaps use the theme', () => {
    const world = buildExportScene({ ...doc(), kind: 'world' }, 'ground', false);
    expect(world.kind).toBe('world');
    expect(usesInkTheme(world.kind)).toBe(true);
    const bm = buildExportScene(doc(), 'ground', false);
    expect(bm.kind).toBe('battlemap');
    expect(usesInkTheme(bm.kind)).toBe(false);
  });

  it('tints symbols and uses the ink label font in a world scene only', () => {
    const world = buildExportScene({ ...doc(), kind: 'world' }, 'ground', false);
    const tint = (kind: typeof world.kind) =>
      (buildObjects(world.layers, assets, () => Texture.WHITE, kind).children[0] as Sprite).tint;
    expect(tint(world.kind)).toBe(INK_THEME.inkColor);
    expect(tint('battlemap')).toBe(0xffffff);

    const markers = [{ id: 'm', pos: [0, 0], label: 'Town', visibility: 'player' }] as never;
    const font = (kind: typeof world.kind) =>
      (buildMarkers(markers, undefined, kind).children.find((c) => c instanceof Text) as Text).style
        .fontFamily;
    expect(font('world')).toBe(INK_THEME.labelFont.family);
    expect(font('battlemap')).toBe('sans-serif');
  });
});
