import { Container, Graphics, Sprite, Text, type Texture } from 'pixi.js';
import type { LibraryAsset } from '../assets/library';
import { collectSettlement } from '../model/settlement';
import { decodeTerrain, type TerrainData } from '../model/world';
import type { Layer } from '../model/types';
import { INK_THEME } from './themes/ink';

type Pt = [number, number];
type TexGetter = (asset: LibraryAsset, file: string) => Texture | undefined;

const INK = INK_THEME.inkColor;
const { thin, base } = INK_THEME.strokeWidth;
const WATER_FILL = 0xb4cdd0;
const WATER_RIPPLE = 0x5f8486;

/** Land fill per biome (muted tints that sit on parchment). */
const BIOME_FILL: Record<string, number> = {
  'temperate-forest': 0xc9d3a6,
  grassland: 0xdfd9ae,
  'hills-mountains': 0xd2c4a2,
  desert: 0xe8d6a0,
  swamp: 0xc0c8a8,
  'tundra-snow': 0xebe8de,
  jungle: 0xb4cb95,
  volcanic: 0xc4b39a,
};
const DEFAULT_LAND = 0xdfd9ae;
const OCEAN_SHALLOW = 0xbcd3d4;
const OCEAN_DEEP = 0x9ebcc2;

/** Ink symbol assets (ticket 23) per kind of terrain symbol. */
export const WORLD_SYMBOL_ASSETS = {
  mountain: ['own-ink/mountain-01', 'own-ink/mountain-02'],
  hills: ['own-ink/hills-01'],
  forest: ['own-ink/forest-01', 'own-ink/forest-02'],
  swamp: ['own-ink/swamp-01'],
  dune: ['own-ink/desert-dune-01'],
  volcano: ['own-ink/volcano-01'],
} as const;
export type WorldSymbolKind = keyof typeof WORLD_SYMBOL_ASSETS;

/** Every asset id the world renderer may draw (the PNG export preloads these). */
export const worldSymbolAssetIds = (): string[] => Object.values(WORLD_SYMBOL_ASSETS).flat();

const lerpColor = (a: number, b: number, k: number): number => {
  const ch = (c: number, s: number) => (c >> s) & 255;
  const mix = (s: number) => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * k);
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
};

/** Fill colour of a cell: land by biome, a little darker with height; sea deeper with depth. */
export function cellColor(height: number, biome: string, seaLevel: number): number {
  if (height < seaLevel)
    return lerpColor(OCEAN_DEEP, OCEAN_SHALLOW, Math.min(1, height / seaLevel));
  const land = BIOME_FILL[biome] ?? DEFAULT_LAND;
  const band = Math.min(3, Math.floor(((height - seaLevel) / (100 - seaLevel)) * 4));
  return lerpColor(land, 0x8c7f66, band * 0.07);
}

// --- Terrain ---------------------------------------------------------------------------------

/** One Graphics with every cell polygon, grouped by colour (a few dozen fills for 10k cells). */
function terrainGraphics(t: TerrainData): Graphics {
  const d = decodeTerrain(t);
  const groups = new Map<number, number[]>();
  for (let i = 0; i < d.count; i++) {
    const color = cellColor(d.heights[i], t.biomeNames[d.biomes[i]] ?? '', t.seaLevel);
    const list = groups.get(color);
    if (list) list.push(i);
    else groups.set(color, [i]);
  }
  const g = new Graphics();
  // A little transparent, so the parchment texture shows through the tints.
  g.alpha = 0.88;
  for (const [color, cells] of groups) {
    for (const c of cells) {
      const from = d.starts[c];
      const to = d.starts[c + 1];
      if (to - from < 3) continue;
      const pts: number[] = [];
      for (let k = from; k < to; k++)
        pts.push(d.vertices[2 * d.ring[k]], d.vertices[2 * d.ring[k] + 1]);
      g.poly(pts);
    }
    // The hairline stroke in the same colour hides the seams between neighbouring cells.
    g.fill(color).stroke({ width: thin, color, join: 'round' });
  }
  return g;
}

/**
 * Terrain Graphics are built once per terrain and reused while it is unchanged (a 10k-cell
 * terrain is tens of thousands of vertices; the canvas rebuilds its layers on every zoom
 * bucket, selection or tool change). Two slots, so a preview next to the map does not thrash.
 * Baking this into a RenderTexture is part of the performance pass (ticket 61).
 */
const terrainCache: { terrain: TerrainData; g: Graphics }[] = [];
const cachedNodes = new WeakSet<object>();

function cachedTerrain(t: TerrainData): Graphics {
  const hit = terrainCache.findIndex((e) => e.terrain === t);
  if (hit >= 0 && !terrainCache[hit].g.destroyed) {
    const [e] = terrainCache.splice(hit, 1);
    terrainCache.push(e);
    return e.g;
  }
  if (hit >= 0) terrainCache.splice(hit, 1);
  const g = terrainGraphics(t);
  cachedNodes.add(g);
  terrainCache.push({ terrain: t, g });
  while (terrainCache.length > 2) {
    const old = terrainCache.shift()!;
    old.g.parent?.removeChild(old.g);
    old.g.destroy();
  }
  return g;
}

/** Tear down a container from `buildWorld` without destroying the cached terrain inside it. */
export function disposeWorld(root: Container): void {
  for (const c of [...root.children]) if (cachedNodes.has(c)) root.removeChild(c);
  root.destroy({ children: true });
}

// --- Symbols ---------------------------------------------------------------------------------

interface SymbolSpec {
  kind: WorldSymbolKind;
  x: number;
  y: number;
  /** Size in cells. */
  size: number;
  variant: number;
}

/** A stable pseudo-random number in [0, 1) for a cell and a salt. */
function hash01(i: number, salt: number): number {
  let h = Math.imul(i + 1, 2654435761) ^ Math.imul(salt + 1, 40503);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const symbolCache = new WeakMap<TerrainData, SymbolSpec[]>();

/** Which relief or vegetation symbol, if any, each land cell gets (by biome and height). */
export function terrainSymbols(t: TerrainData): SymbolSpec[] {
  const hit = symbolCache.get(t);
  if (hit) return hit;
  const d = decodeTerrain(t);
  const out: SymbolSpec[] = [];
  for (let i = 0; i < d.count; i++) {
    const h = d.heights[i];
    if (h < t.seaLevel) continue;
    const biome = t.biomeNames[d.biomes[i]] ?? '';
    let kind: WorldSymbolKind | null = null;
    let size = 0.5;
    const roll = hash01(i, 1);
    if (biome === 'volcanic') [kind, size] = ['volcano', 0.8];
    else if (biome === 'hills-mountains') {
      if (roll < 0.92) [kind, size] = h >= 75 ? ['mountain', 0.85] : ['hills', 0.6];
    } else if (h >= 45 && roll < 0.35) [kind, size] = ['hills', 0.55];
    else if ((biome === 'temperate-forest' || biome === 'jungle') && roll < 0.7)
      [kind, size] = ['forest', 0.5];
    else if (biome === 'swamp' && roll < 0.5) [kind, size] = ['swamp', 0.45];
    else if (biome === 'desert' && roll < 0.3) [kind, size] = ['dune', 0.55];
    if (!kind) continue;
    out.push({
      kind,
      x: d.centers[2 * i] + (hash01(i, 2) - 0.5) * 0.25,
      y: d.centers[2 * i + 1] + (hash01(i, 3) - 0.5) * 0.25,
      size,
      variant: Math.floor(hash01(i, 4) * 8),
    });
  }
  // Painter's order: symbols further down the map overlap those above.
  out.sort((a, b) => a.y - b.y);
  symbolCache.set(t, out);
  return out;
}

/** Small ink glyph used while a symbol's image is missing or still loading. */
function drawGlyph(g: Graphics, s: SymbolSpec): void {
  const r = s.size / 2;
  const { x, y } = s;
  switch (s.kind) {
    case 'mountain':
    case 'volcano':
      g.moveTo(x - r, y + r * 0.6)
        .lineTo(x, y - r)
        .lineTo(x + r, y + r * 0.6);
      break;
    case 'hills':
    case 'dune':
      g.moveTo(x - r, y + r * 0.4).quadraticCurveTo(x, y - r * 0.8, x + r, y + r * 0.4);
      break;
    case 'forest':
      g.moveTo(x - r * 0.5, y + r * 0.2)
        .lineTo(x, y - r * 0.8)
        .lineTo(x + r * 0.5, y + r * 0.2)
        .moveTo(x, y + r * 0.2)
        .lineTo(x, y + r * 0.6);
      break;
    default:
      g.moveTo(x - r * 0.5, y).lineTo(x + r * 0.5, y);
      g.moveTo(x - r * 0.3, y + r * 0.35).lineTo(x + r * 0.3, y + r * 0.35);
  }
}

function buildSymbols(
  t: TerrainData,
  assets: Map<string, LibraryAsset> | undefined,
  getTexture: TexGetter | undefined,
): Container {
  const root = new Container();
  const glyphs = new Graphics();
  for (const s of terrainSymbols(t)) {
    const ids = WORLD_SYMBOL_ASSETS[s.kind];
    const asset = assets?.get(ids[s.variant % ids.length]);
    const tex = asset && getTexture ? getTexture(asset, asset.file) : undefined;
    if (tex) {
      const sp = new Sprite(tex);
      sp.anchor.set(0.5, 0.8);
      // Keep the picture's proportions: the longer side is `size` cells.
      sp.scale.set(s.size / Math.max(tex.width, tex.height));
      sp.tint = INK;
      sp.position.set(s.x, s.y);
      root.addChild(sp);
    } else drawGlyph(glyphs, s);
  }
  glyphs.stroke({ width: base, color: INK, cap: 'round', join: 'round' });
  root.addChild(glyphs);
  return root;
}

// --- Lines -----------------------------------------------------------------------------------

const polyline = (g: Graphics, pts: Pt[], close = false): Graphics => {
  pts.forEach((p, i) => (i === 0 ? g.moveTo(p[0], p[1]) : g.lineTo(p[0], p[1])));
  if (close && pts.length > 2) g.closePath();
  return g;
};

/** Add a dashed polyline to the current path (call `stroke` afterwards). */
export function dashedPolyline(g: Graphics, pts: Pt[], dash: number, gap: number): void {
  let on = true;
  let left = dash;
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i - 1];
    const [x2, y2] = pts[i];
    const len = Math.hypot(x2 - x1, y2 - y1);
    let at = 0;
    while (at < len) {
      const step = Math.min(left, len - at);
      const ax = x1 + ((x2 - x1) * at) / len;
      const ay = y1 + ((y2 - y1) * at) / len;
      const bx = x1 + ((x2 - x1) * (at + step)) / len;
      const by = y1 + ((y2 - y1) * (at + step)) / len;
      if (on) g.moveTo(ax, ay).lineTo(bx, by);
      at += step;
      left -= step;
      if (left <= 1e-9) {
        on = !on;
        left = on ? dash : gap;
      }
    }
  }
}

/** The polyline shifted to its right by `d` (the sea side of a coast: land is on the left). */
export function offsetRight(pts: Pt[], closed: boolean, d: number): Pt[] {
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[closed ? (i + n - 1) % n : Math.max(0, i - 1)];
    const b = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [p[0] - ((b[1] - a[1]) / len) * d, p[1] + ((b[0] - a[0]) / len) * d];
  });
}

function drawWater(g: Graphics, s: ReturnType<typeof collectSettlement>): void {
  for (const w of s.waterBodies) {
    if (w.points.length < 3) continue;
    const flat = w.points.flatMap((p) => p);
    g.poly(flat).fill(WATER_FILL).stroke({ width: base, color: INK, join: 'round' });
  }
  // Coast: ripple lines in the sea, then the ink coastline.
  for (const [k, alpha] of [
    [3, 0.25],
    [2, 0.4],
    [1, 0.6],
  ] as const) {
    for (const c of s.coasts) polyline(g, offsetRight(c.points, c.closed, 0.11 * k), c.closed);
    g.stroke({ width: thin, color: WATER_RIPPLE, alpha, join: 'round' });
  }
  for (const c of s.coasts) polyline(g, c.points, c.closed);
  g.stroke({ width: base, color: INK, cap: 'round', join: 'round' });
  for (const r of s.rivers) {
    if (r.points.length < 2) continue;
    polyline(g, r.points).stroke({
      width: r.width + 2 * thin,
      color: INK,
      cap: 'round',
      join: 'round',
    });
  }
  for (const r of s.rivers) {
    if (r.points.length < 2) continue;
    polyline(g, r.points).stroke({
      width: r.width,
      color: WATER_FILL,
      cap: 'round',
      join: 'round',
    });
  }
}

function drawBordersAndRoads(g: Graphics, s: ReturnType<typeof collectSettlement>): void {
  const ring = (b: { points: Pt[]; closed?: boolean }) =>
    b.closed && b.points.length > 2 ? [...b.points, b.points[0]] : b.points;
  for (const b of s.borders) if (b.kind === 'province') dashedPolyline(g, ring(b), 0.2, 0.2);
  g.stroke({ width: thin * 1.3, color: INK, alpha: 0.55, cap: 'butt' });
  for (const b of s.borders) if (b.kind === 'state') dashedPolyline(g, ring(b), 0.5, 0.18);
  g.stroke({ width: base * 1.2, color: INK, alpha: 0.85, cap: 'butt' });
  for (const r of s.roads) if (r.group === 'roads') dashedPolyline(g, r.points, 0.35, 0.1);
  g.stroke({ width: base * 0.8, color: INK, alpha: 0.8 });
  for (const r of s.roads) if (r.group === 'trails') dashedPolyline(g, r.points, 0.1, 0.16);
  g.stroke({ width: thin * 1.2, color: INK, alpha: 0.7 });
  for (const r of s.roads) if (r.group === 'searoutes') dashedPolyline(g, r.points, 0.08, 0.28);
  g.stroke({ width: thin * 1.2, color: WATER_RIPPLE, alpha: 0.8 });
}

function addLabel(root: Container, text: string, pos: Pt, size: number, angle: number): void {
  if (!text) return;
  const label = new Text({
    text,
    style: {
      fontSize: 32,
      fill: INK,
      fontFamily: INK_THEME.labelFont.family,
      fontWeight: 'bold',
    },
  });
  label.scale.set(size / 32);
  label.anchor.set(0.5);
  label.alpha = 0.85;
  label.position.set(pos[0], pos[1]);
  label.rotation = (angle * Math.PI) / 180;
  root.addChild(label);
}

export interface WorldBuildOptions {
  assets?: Map<string, LibraryAsset>;
  getTexture?: TexGetter;
  /** Reuse the terrain Graphics between builds (the canvas). Exports build their own. */
  cache?: boolean;
}

/**
 * World data drawn in the ink theme: terrain tints, hatched coastlines, rivers, relief and forest
 * symbols, dashed borders and roads, labels. Shared by the canvas and the PNG export; `layers`
 * are the (already player-filtered, when exporting) layers of one level. Free the result with
 * `disposeWorld`.
 */
export function buildWorld(layers: Layer[] | undefined, opts: WorldBuildOptions = {}): Container {
  const root = new Container();
  const s = collectSettlement(layers);
  for (const layer of layers ?? []) {
    if (layer.visible === false || !layer.terrain) continue;
    root.addChild(opts.cache ? cachedTerrain(layer.terrain) : terrainGraphics(layer.terrain));
  }
  const g = new Graphics();
  drawWater(g, s);
  root.addChild(g);
  for (const layer of layers ?? []) {
    if (layer.visible === false || !layer.terrain) continue;
    root.addChild(buildSymbols(layer.terrain, opts.assets, opts.getTexture));
  }
  const lines = new Graphics();
  drawBordersAndRoads(lines, s);
  root.addChild(lines);
  for (const l of s.labels) addLabel(root, l.text, l.pos, l.size, l.angle);
  return root;
}
