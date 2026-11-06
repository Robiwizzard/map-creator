import {
  Container,
  Graphics,
  RenderTexture,
  Sprite,
  Texture,
  TilingSprite,
  autoDetectRenderer,
} from 'pixi.js';
import { buildSettlement } from '../render/settlementGraphics';
import { buildWorld, worldSymbolAssetIds } from '../render/worldGraphics';
import { INK_THEME, usesInkTheme } from '../render/themes/ink';
import { rasterizeSvg, rasterSizeFor } from '../render/crispness';
import { isSvgFile } from '../render/svgTextures';
import { gridSegments } from '../editor/grid';
import { variantFile } from '../model/objects';
import { isWorldKind } from '../model/world';
import {
  buildFloor,
  buildLights,
  buildMarkers,
  buildObjects,
  buildWalls,
  type TextureGetter,
} from '../render/MapCanvas';
import type { LibraryAsset } from '../assets/library';
import type { ProjectStore } from '../model/projectStore';
import { MAX_TILE_PX, imageSize, planTiles, type ExportScene, type Rasterizer } from './pngScene';

const BACKGROUND_COLOR = '#e8dcc0';

async function loadTexture(
  store: ProjectStore,
  asset: LibraryAsset,
  file: string,
  pxPerCell: number,
): Promise<Texture | null> {
  try {
    const url = asset.resolveUrl?.(file) ?? (file === asset.file ? asset.url : undefined);
    const bytes = url
      ? new Uint8Array(await (await fetch(url)).arrayBuffer())
      : await store.readBinary(`${asset.dir}/${file}`);
    if (isSvgFile(file)) {
      // SVG symbols are rasterised at the export resolution so they stay crisp.
      const px = rasterSizeFor(Math.max(...asset.footprint), pxPerCell);
      return await rasterizeSvg(new TextDecoder().decode(bytes), px);
    }
    return Texture.from(await createImageBitmap(new Blob([bytes as BlobPart])));
  } catch {
    return null;
  }
}

/** Load every asset image the scene needs, so the (synchronous) builders find them ready. */
async function preloadTextures(
  scene: ExportScene,
  store: ProjectStore,
  assets: Map<string, LibraryAsset> | undefined,
  pxPerCell: number,
): Promise<TextureGetter> {
  const wanted = new Map<string, [LibraryAsset, string]>();
  for (const layer of scene.layers) {
    for (const cell of Object.values(layer.cells ?? {})) {
      const a = 'assetId' in cell.fill ? assets?.get(cell.fill.assetId) : undefined;
      if (a) wanted.set(`${a.id}|${a.file}`, [a, a.file]);
    }
    if (layer.terrain)
      for (const id of worldSymbolAssetIds()) {
        const a = assets?.get(id);
        if (a) wanted.set(`${a.id}|${a.file}`, [a, a.file]);
      }
    for (const w of layer.walls ?? []) {
      const a = w.textureId ? assets?.get(w.textureId) : undefined;
      if (a) wanted.set(`${a.id}|${a.file}`, [a, a.file]);
    }
    for (const o of layer.objects ?? []) {
      const a = assets?.get(o.assetId);
      if (a) {
        const f = variantFile(a, o.variant);
        wanted.set(`${a.id}|${f}`, [a, f]);
      }
    }
  }
  if (usesInkTheme(scene.kind) && !scene.background) {
    const p = assets?.get(INK_THEME.parchmentAssetId);
    if (p) wanted.set(`${p.id}|${p.file}`, [p, p.file]);
  }
  const loaded = new Map<string, Texture | null>();
  await Promise.all(
    [...wanted].map(async ([key, [a, f]]) =>
      loaded.set(key, await loadTexture(store, a, f, pxPerCell)),
    ),
  );
  return (asset, file) => loaded.get(`${asset.id}|${file}`) ?? undefined;
}

/**
 * Render a scene off-screen in tiles of at most MAX_TILE_PX and stitch them into one PNG, so
 * large maps stay under the GPU texture limit.
 */
export const rasterizeScene: Rasterizer = async (scene, pxPerCell, { store, assets }) => {
  const { bounds } = scene;
  const { width, height } = imageSize(bounds, pxPerCell);
  const getTexture = await preloadTextures(scene, store, assets, pxPerCell);

  let bgTexture: Texture | null = null;
  if (scene.background) {
    try {
      const bytes = await store.readBinary(scene.background.file);
      bgTexture = Texture.from(await createImageBitmap(new Blob([bytes as BlobPart])));
    } catch {
      bgTexture = null;
    }
  }

  const world = new Container();
  if (usesInkTheme(scene.kind) && !scene.background) {
    const pa = assets?.get(INK_THEME.parchmentAssetId);
    const ptex = pa ? getTexture(pa, pa.file) : undefined;
    const parchment = new TilingSprite({
      texture: ptex ?? Texture.WHITE,
      width: bounds.maxX - bounds.minX,
      height: bounds.maxY - bounds.minY,
    });
    parchment.position.set(bounds.minX, bounds.minY);
    parchment.tint = ptex ? 0xffffff : INK_THEME.parchmentColor;
    const k = ptex ? INK_THEME.parchmentTileCells / ptex.width : 1;
    parchment.tileScale.set(k, k);
    world.addChild(parchment);
  }
  if (scene.background && bgTexture) {
    const sp = new Sprite(bgTexture);
    sp.position.set(bounds.minX, bounds.minY);
    sp.width = scene.background.widthCells;
    sp.height = scene.background.heightCells;
    world.addChild(sp);
  }
  world.addChild(
    ...buildFloor(scene.layers, scene.grid, assets, getTexture),
    isWorldKind(scene.kind)
      ? buildWorld(scene.layers, { assets, getTexture })
      : buildSettlement(scene.layers),
    buildObjects(scene.layers, assets, getTexture, scene.kind),
    buildLights(scene.layers),
    buildWalls(scene.layers, undefined, assets, getTexture),
    // Markers are not baked in (Leaflet shows them); only GM notes, which players never get.
    buildMarkers([], scene.layers, scene.kind),
  );
  if (scene.drawGrid) {
    const g = new Graphics();
    for (const [x1, y1, x2, y2] of gridSegments(scene.grid, bounds))
      g.moveTo(x1, y1).lineTo(x2, y2);
    g.stroke({ width: 1 / pxPerCell, color: 0x2b2620, alpha: 0.35 });
    world.addChild(g);
  }

  const tiles = planTiles(width, height, MAX_TILE_PX);
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');

  const tileSize = Math.min(MAX_TILE_PX, Math.max(width, height));
  const renderer = await autoDetectRenderer({
    width: tileSize,
    height: tileSize,
    background: BACKGROUND_COLOR,
    antialias: true,
  });
  try {
    world.scale.set(pxPerCell);
    for (const tile of tiles) {
      const rt = RenderTexture.create({
        width: tile.width,
        height: tile.height,
        resolution: 1,
        antialias: true,
      });
      world.position.set(-(bounds.minX * pxPerCell + tile.x), -(bounds.minY * pxPerCell + tile.y));
      renderer.render({ container: world, target: rt, clear: true, clearColor: BACKGROUND_COLOR });
      const canvas = renderer.extract.canvas(rt);
      ctx.drawImage(canvas as CanvasImageSource, tile.x, tile.y);
      rt.destroy(true);
    }
  } finally {
    renderer.destroy(true);
    world.destroy({ children: true });
  }
  const blob = await new Promise<Blob>((resolve, reject) =>
    out.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'),
  );
  return new Uint8Array(await blob.arrayBuffer());
};
