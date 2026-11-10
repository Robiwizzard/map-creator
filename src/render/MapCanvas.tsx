import { useEffect, useRef, useState } from 'react';
import {
  Application,
  Container,
  Graphics,
  Matrix,
  Sprite,
  Text,
  Texture,
  TilingSprite,
} from 'pixi.js';
import { buildSettlement } from './settlementGraphics';
import { buildWorld, disposeWorld } from './worldGraphics';
import { createSettlementPointer } from './settlementTool';
import { createWorldPointer } from './worldTool';
import { nearestCoastVertex, type TerrainEdit } from '../generators/world/worldEdit';
import type { WorldTool } from '../editor/worldTools';
import { drawSettlementSelection, selectedVertexAt } from './settlementSelection';
import type { SettlementPick, SettlementTool } from '../editor/settlementTools';
import { collectSettlement } from '../model/settlement';
import { INK_THEME, inkTint, usesInkTheme } from './themes/ink';
import { rasterizeSvg, rasterSizeFor } from './crispness';
import { isSvgFile, SvgTextureCache } from './svgTextures';
import { t } from '../i18n';
import { isPreviewLayer } from '../generators/framework';
import { cellCorners, gridSegments, isHex, type Point } from '../editor/grid';
import { parseCellKey, rectCells, strokeCells, type BrushSize } from '../editor/floor';
import { fillColor } from '../model/floor';
import { collectObjects, objectSize, variantFile } from '../model/objects';
import { collectLights } from '../model/lights';
import { collectNotes } from '../model/gmNotes';
import {
  applyBox,
  applyClick,
  boxHits,
  boxOf,
  hasItem,
  hitTest,
  objectCorners,
  idsOfKind,
  type HitData,
  type Selection,
} from '../editor/selection';
import type { LibraryAsset } from '../assets/library';
import {
  collectWalls,
  nearestOnWall,
  nearestVertex,
  openingGeometry,
  wallSpans,
} from '../model/walls';
import { DEFAULT_VIEWPORT, panBy, screenToCell, zoomAt, type Viewport } from '../editor/viewport';
import { isWorldKind } from '../model/world';
import type { Background, Grid, Layer, MapKind, Marker, Opening, Wall } from '../model/types';
import type { ProjectStore } from '../model/projectStore';

export interface WallTool {
  mode: 'wall' | 'select' | 'opening';
  /** Wall mode: finish the polyline as a closed room. */
  closed: boolean;
}

export interface FloorTool {
  mode: 'brush' | 'rect' | 'erase';
  size: BrushSize;
}

export interface ObjectTool {
  mode: 'place' | 'select';
}

export interface LightTool {
  mode: 'place';
}

export type AreaMode = 'room' | 'rect' | 'polygon' | 'wand' | 'stroke';
export interface AreaTool {
  mode: AreaMode;
  /** Brush size for the freehand stroke mode. */
  size?: BrushSize;
}
/** What the user picked with an area tool, in cell units (snapped for rect and polygon). */
export type AreaPick =
  | { mode: 'room'; point: Point }
  | { mode: 'wand'; point: Point }
  | { mode: 'rect'; from: Point; to: Point }
  | { mode: 'polygon'; points: Point[] }
  | { mode: 'stroke'; points: Point[]; size: BrushSize };

export interface MarkerTool {
  mode: 'marker' | 'note';
}

export type { SettlementPick, SettlementTool };

export type SelectionAction = 'rotate90' | 'rotateFree' | 'delete' | 'duplicate';

/** Loads (and caches) the texture for an asset image; calls `onLoaded` when one arrives. */
export type TextureGetter = (asset: LibraryAsset, file: string) => Texture | undefined;

interface Props {
  /** Identifies the map; each map remembers its own pan and zoom. */
  mapId: string;
  /** Map scale; non-battlemap kinds use the ink & parchment theme. */
  kind?: MapKind;
  grid: Grid;
  background?: Background;
  store: ProjectStore;
  /** Layers of the active level, bottom to top. Hidden layers are not drawn. */
  layers?: Layer[];
  /** Layers of the level below, drawn at 30% opacity. Omit when there is none or it is off. */
  belowLayers?: Layer[];
  /** Active floor tool; omit for none. Only meaningful on battlemaps. */
  tool?: FloorTool | null;
  /** Called once per finished stroke with the touched cell keys. */
  onStroke?: (cells: string[], erase: boolean) => void;
  /** Colour used for the stroke preview. */
  toolColor?: string;
  /** Active wall/door tool; omit for none. Only meaningful on battlemaps. */
  wallTool?: WallTool | null;
  /** Snaps a cell-unit point to the grid (identity when snapping is off). */
  snap?: (p: Point) => Point;
  selectedWallId?: string | null;
  onWallDraw?: (points: Point[], closed: boolean) => void;
  onVertexMove?: (wallId: string, index: number, to: Point) => void;
  onWallSelect?: (wallId: string | null) => void;
  onOpening?: (point: Point) => void;
  onWallDelete?: () => void;
  /** Asset library, for drawing objects and asset floor fills. */
  assets?: Map<string, LibraryAsset>;
  /** Active object tool; omit for none. */
  objectTool?: ObjectTool | null;
  selection?: Selection;
  /** Active light tool (click to place a light); omit for none. */
  lightTool?: LightTool | null;
  onPlaceLight?: (point: Point) => void;
  /** Active area tool (select room / draw area); omit for none. */
  areaTool?: AreaTool | null;
  onAreaPick?: (pick: AreaPick) => void;
  /** The selected area, drawn as a highlight (outline with holes). */
  areaHighlight?: { polygon: Point[]; holes: Point[][] } | null;
  /** Map markers (map-level); drawn above everything but the selection. */
  markers?: Marker[];
  /** Active marker / GM note tool (click to place); omit for none. */
  markerTool?: MarkerTool | null;
  /** Active settlement drawing tool (settlement maps); omit for none. */
  settlementTool?: SettlementTool | null;
  onSettlementPick?: (pick: SettlementPick) => void;
  /** A vertex of the selected settlement item was dragged. */
  onSettlementVertexMove?: (id: string, index: number, to: Point) => void;
  /** Active world terrain tool (world maps with terrain); omit for none. */
  worldTool?: WorldTool | null;
  onWorldEdit?: (edit: TerrainEdit) => void;
  /** State / province brush stroke (world feature tools, ticket 50). */
  onWorldRegion?: (dabs: Point[]) => void;
  /** Click with the settlement or point-of-interest tool. */
  onWorldPlace?: (point: Point) => void;
  /** Region tool (ticket 51): the rectangle dragged on the world, or null when cleared. */
  onWorldRegionSelect?: (polygon: Point[] | null) => void;
  onPlaceMarker?: (point: Point, mode: 'marker' | 'note') => void;
  /** Double-click on a marker that has a target (single click in View mode). */
  onOpenMarker?: (markerId: string) => void;
  /** Read-only View mode: no editing; click a linked marker to open it, drag to pan. */
  viewMode?: boolean;
  /** Place the picked asset at a cell-unit point (place tool click or drag-and-drop). */
  onPlace?: (point: Point, assetId?: string) => void;
  onSelect?: (selection: Selection) => void;
  /** Move the selected objects by a delta in cells (one drag). */
  onObjectsMove?: (delta: Point) => void;
  onSelectionAction?: (action: SelectionAction) => void;
  /** MIME type carrying an asset id in a drag from the library. */
  dragType?: string;
}

const WALL_COLOR = 0x2b2620;

/** Walls (thick dark strokes with gaps), door/window symbols and selection handles. */
export function buildWalls(
  layers: Layer[] | undefined,
  selectedId?: string | null,
  assets?: Map<string, LibraryAsset>,
  getTexture?: TextureGetter,
): Graphics {
  const g = new Graphics();
  const { walls, openings } = collectWalls(layers);
  for (const w of walls) {
    for (const [a, b] of wallSpans(w, openings)) g.moveTo(a[0], a[1]).lineTo(b[0], b[1]);
    const asset = w.textureId ? assets?.get(w.textureId) : undefined;
    const tex = asset && getTexture ? getTexture(asset, asset.file) : undefined;
    if (asset && tex) {
      // Tiled along the wall at pxPerCell scale; the dark stroke is the fallback while loading.
      g.stroke({
        width: w.thickness,
        texture: tex,
        textureSpace: 'global',
        matrix: new Matrix().scale(1 / asset.pxPerCell, 1 / asset.pxPerCell),
        cap: 'round',
        join: 'round',
      });
    } else g.stroke({ width: w.thickness, color: WALL_COLOR, cap: 'round', join: 'round' });
  }
  const byId = new Map<string, Wall>(walls.map((w) => [w.id, w]));
  for (const o of openings) {
    const w = byId.get(o.wallId);
    if (w) drawOpening(g, w, o);
  }
  const sel = selectedId ? byId.get(selectedId) : undefined;
  if (sel) {
    for (const p of sel.points) g.circle(p[0], p[1], 0.14);
    g.fill(0xe0a030).stroke({ width: 0.03, color: WALL_COLOR });
  }
  return g;
}

function drawOpening(g: Graphics, w: Wall, o: Opening): void {
  const { from, to, dir } = openingGeometry(w, o);
  const h = Math.max(w.thickness * 0.9, 0.1);
  const nx = -dir[1] * h;
  const ny = dir[0] * h;
  const quad = (a: Point, b: Point) =>
    g.poly([
      a[0] + nx,
      a[1] + ny,
      b[0] + nx,
      b[1] + ny,
      b[0] - nx,
      b[1] - ny,
      a[0] - nx,
      a[1] - ny,
    ]);
  const mid: Point = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  if (o.kind === 'window') {
    quad(from, to);
    g.fill(0xbfe0f0).stroke({ width: 0.04, color: WALL_COLOR });
    g.moveTo(from[0], from[1]).lineTo(to[0], to[1]).stroke({ width: 0.03, color: WALL_COLOR });
    return;
  }
  const secret = o.kind === 'secret-door';
  quad(from, to);
  g.fill(secret ? 0xd8c8c0 : 0xb9874f).stroke({
    width: 0.04,
    color: secret ? 0x8a2b20 : WALL_COLOR,
  });
  if (o.kind === 'double-door') {
    g.moveTo(mid[0] + nx, mid[1] + ny)
      .lineTo(mid[0] - nx, mid[1] - ny)
      .stroke({ width: 0.04, color: WALL_COLOR });
  }
}

/** One Graphics per layer, rebuilt only when the layer content changes (never per frame). */
export function buildFloor(
  layers: Layer[] | undefined,
  grid: Grid,
  assets: Map<string, LibraryAsset> | undefined,
  getTexture: TextureGetter,
): Graphics[] {
  const out: Graphics[] = [];
  for (const layer of layers ?? []) {
    if (!layer.visible || !layer.cells) continue;
    // Group cells by fill: colour, or asset id (textured once its image has loaded).
    const byFill = new Map<string, { keys: string[]; assetId?: string }>();
    for (const [key, cell] of Object.entries(layer.cells)) {
      const id = 'assetId' in cell.fill ? `asset:${cell.fill.assetId}` : fillColor(cell.fill);
      const group = byFill.get(id);
      if (group) group.keys.push(key);
      else
        byFill.set(id, {
          keys: [key],
          assetId: 'assetId' in cell.fill ? cell.fill.assetId : undefined,
        });
    }
    const g = new Graphics();
    for (const [id, group] of byFill) {
      addCells(g, group.keys, grid);
      const asset = group.assetId ? assets?.get(group.assetId) : undefined;
      const tex = asset ? getTexture(asset, asset.file) : undefined;
      if (asset && tex) {
        // One texture repeat per cell: pxPerCell texture pixels span one grid cell.
        g.fill({
          texture: tex,
          textureSpace: 'global',
          matrix: new Matrix().scale(1 / asset.pxPerCell, 1 / asset.pxPerCell),
        });
      } else g.fill(group.assetId ? '#9a9a9a' : id);
    }
    out.push(g);
  }
  return out;
}

function addCells(g: Graphics, keys: Iterable<string>, grid: Grid): void {
  for (const key of keys) {
    const cell = parseCellKey(key);
    if (!isHex(grid)) g.rect(cell.a, cell.b, 1, 1);
    else g.poly(cellCorners(cell, grid).flat());
  }
}

const PLACEHOLDER_MISSING = 0x8a2b20;
const PLACEHOLDER_LOADING = 0x8a8070;
const SELECT_COLOR = 0xe0a030;

/** Sprites for placed objects; a placeholder box when the asset or its image is missing. */
export function buildObjects(
  layers: Layer[] | undefined,
  assets: Map<string, LibraryAsset> | undefined,
  getTexture: TextureGetter,
  kind?: MapKind,
): Container {
  const root = new Container();
  for (const o of collectObjects(layers)) {
    const asset = assets?.get(o.assetId);
    const [w, h] = objectSize(asset, o.scale);
    const tex = asset ? getTexture(asset, variantFile(asset, o.variant)) : undefined;
    let node: Sprite | Graphics;
    if (tex) {
      const sp = new Sprite(tex);
      sp.anchor.set(0.5);
      sp.scale.set((o.flip.x ? -w : w) / tex.width, (o.flip.y ? -h : h) / tex.height);
      const tint = asset ? inkTint(kind, asset.category) : undefined;
      if (tint !== undefined) sp.tint = tint;
      node = sp;
    } else {
      const color = asset ? PLACEHOLDER_LOADING : PLACEHOLDER_MISSING;
      node = new Graphics()
        .rect(-w / 2, -h / 2, w, h)
        .fill({ color, alpha: 0.25 })
        .stroke({ width: 0.04, color })
        .moveTo(-w / 2, -h / 2)
        .lineTo(w / 2, h / 2)
        .moveTo(w / 2, -h / 2)
        .lineTo(-w / 2, h / 2)
        .stroke({ width: 0.03, color });
    }
    node.position.set(o.pos[0], o.pos[1]);
    node.rotation = (o.rotation * Math.PI) / 180;
    if (o.visibility === 'gm') node.alpha = 0.7;
    root.addChild(node);
  }
  return root;
}

const hexToNumber = (hex: string): number => {
  const n = parseInt(hex.replace('#', ''), 16);
  return Number.isFinite(n) ? n : 0xffcc66;
};

const GLOW_STEPS = 16;

/** Soft glows: stacked translucent discs approximate a radial gradient; blended additively. */
export function buildLights(layers: Layer[] | undefined): Container {
  const root = new Container();
  for (const l of collectLights(layers)) {
    const g = new Graphics();
    const color = hexToNumber(l.color);
    // Each disc adds a little light; the sum is brightest at the centre and fades to zero.
    for (let i = GLOW_STEPS; i >= 1; i--)
      g.circle(0, 0, (l.radius * i) / GLOW_STEPS).fill({
        color,
        alpha: (l.intensity * 0.5) / GLOW_STEPS,
      });
    g.position.set(l.pos[0], l.pos[1]);
    g.blendMode = 'add';
    if (l.visibility === 'gm') g.alpha = 0.7;
    root.addChild(g);
  }
  return root;
}

function drawMarkerIcon(g: Graphics, icon: string | undefined, color: number): void {
  const edge = { width: 0.03, color: 0x2b2620 };
  switch (icon) {
    case 'star': {
      const pts: number[] = [];
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 0.14 : 0.32;
        const a = (Math.PI * i) / 5 - Math.PI / 2;
        pts.push(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.poly(pts).fill(color).stroke(edge);
      break;
    }
    case 'flag':
      g.rect(-0.02, -0.34, 0.04, 0.68).fill(0x2b2620);
      g.poly([0.02, -0.34, 0.34, -0.2, 0.02, -0.06]).fill(color);
      break;
    case 'diamond':
      g.poly([0, -0.32, 0.26, 0, 0, 0.32, -0.26, 0]).fill(color).stroke(edge);
      break;
    case 'tower':
      g.rect(-0.16, -0.3, 0.32, 0.6).fill(color).stroke(edge);
      g.rect(-0.16, -0.38, 0.08, 0.1).fill(0x2b2620);
      g.rect(0.08, -0.38, 0.08, 0.1).fill(0x2b2620);
      break;
    default:
      g.circle(0, -0.12, 0.2).fill(color).stroke(edge);
      g.poly([-0.12, 0, 0.12, 0, 0, 0.32]).fill(color);
  }
}

function addLabel(
  root: Container,
  text: string,
  x: number,
  y: number,
  gm: boolean,
  kind?: MapKind,
): void {
  if (!text) return;
  const ink = usesInkTheme(kind);
  const label = new Text({
    text,
    style: {
      fontSize: 32,
      fill: 0x2b2620,
      fontFamily: ink ? INK_THEME.labelFont.family : 'sans-serif',
      fontWeight: 'bold',
    },
  });
  label.scale.set(0.012);
  label.anchor.set(0.5, 0);
  label.position.set(x, y);
  if (gm) label.alpha = 0.7;
  root.addChild(label);
}

/** Size of an asset-based marker icon, in grid cells. */
const MARKER_ICON_CELLS = 0.7;

/** The asset a marker icon refers to, when its icon value is the id of a `marker-icon` asset. */
export function markerIconAsset(
  icon: string | undefined,
  assets: Map<string, LibraryAsset> | undefined,
): LibraryAsset | undefined {
  const a = icon ? assets?.get(icon) : undefined;
  return a && a.tags.includes('marker-icon') ? a : undefined;
}

/** Markers (icon + label) and GM notes (sticky labels). GM-only ones are drawn dimmed. */
export function buildMarkers(
  markers: Marker[] | undefined,
  layers: Layer[] | undefined,
  kind?: MapKind,
  assets?: Map<string, LibraryAsset>,
  getTexture?: TextureGetter,
): Container {
  const root = new Container();
  const inkMap = usesInkTheme(kind);
  for (const m of markers ?? []) {
    const iconAsset = markerIconAsset(m.icon, assets);
    const iconTex = iconAsset && getTexture ? getTexture(iconAsset, iconAsset.file) : undefined;
    let node: Sprite | Graphics;
    if (iconTex) {
      // Asset icons (e.g. game-icons) are drawn as an ink-coloured sprite, like symbols.
      const sp = new Sprite(iconTex);
      sp.anchor.set(0.5);
      sp.scale.set(MARKER_ICON_CELLS / iconTex.width, MARKER_ICON_CELLS / iconTex.height);
      sp.tint = m.target ? 0x8a5a10 : INK_THEME.inkColor;
      node = sp;
    } else {
      node = new Graphics();
      drawMarkerIcon(node, iconAsset ? undefined : m.icon, m.target ? 0xd9a441 : 0xc0504d);
    }
    node.position.set(m.pos[0], m.pos[1]);
    if (m.visibility === 'gm') node.alpha = 0.7;
    root.addChild(node);
    addLabel(root, m.label ?? '', m.pos[0], m.pos[1] + 0.36, m.visibility === 'gm', kind);
  }
  for (const n of collectNotes(layers)) {
    const note = new Text({
      text: n.text,
      style: {
        fontSize: 28,
        fill: inkMap ? INK_THEME.inkColor : 0x3a3320,
        fontFamily: inkMap ? INK_THEME.labelFont.family : 'sans-serif',
        wordWrap: true,
        wordWrapWidth: 260,
      },
    });
    note.scale.set(0.012);
    const pad = 0.12;
    const w = note.width + pad * 2;
    const h = note.height + pad * 2;
    const g = new Graphics()
      .rect(0, 0, w, h)
      .fill({ color: 0xfff3a8, alpha: 0.9 })
      .stroke({ width: 0.02, color: 0xb59b2a });
    note.position.set(pad, pad);
    const sticky = new Container();
    sticky.addChild(g, note);
    sticky.position.set(n.pos[0] - w / 2, n.pos[1] - h / 2);
    root.addChild(sticky);
  }
  return root;
}

/** Outlines of the selected objects, shifted by `delta` while they are being dragged. */
function drawSelection(
  g: Graphics,
  markers: Marker[] | undefined,
  layers: Layer[] | undefined,
  assets: Map<string, LibraryAsset> | undefined,
  selection: Selection | undefined,
  delta: Point,
  scale: number,
): void {
  g.clear();
  const ids = new Set(idsOfKind(selection ?? [], 'object'));
  const lightIds = new Set(idsOfKind(selection ?? [], 'light'));
  const markerIds = new Set(idsOfKind(selection ?? [], 'marker'));
  const noteIds = new Set(idsOfKind(selection ?? [], 'note'));
  drawSettlementSelection(g, layers, selection, delta, SELECT_COLOR, 1 / scale);
  if (!ids.size && !lightIds.size && !markerIds.size && !noteIds.size) return;
  const anchors = [
    ...(markers ?? []).filter((m) => markerIds.has(m.id)).map((m) => m.pos),
    ...collectNotes(layers)
      .filter((n) => noteIds.has(n.id))
      .map((n) => n.pos),
  ];
  for (const a of anchors)
    g.circle(a[0] + delta[0], a[1] + delta[1], 0.4).stroke({ width: 0.04, color: SELECT_COLOR });
  for (const o of collectObjects(layers)) {
    if (!ids.has(o.id)) continue;
    const c = objectCorners(o, assets?.get(o.assetId));
    g.poly(c.flatMap((p) => [p[0] + delta[0], p[1] + delta[1]]));
  }
  g.stroke({ width: 0.05, color: SELECT_COLOR });
  for (const l of collectLights(layers)) {
    if (!lightIds.has(l.id)) continue;
    g.circle(l.pos[0] + delta[0], l.pos[1] + delta[1], l.radius).stroke({
      width: 0.03,
      color: SELECT_COLOR,
      alpha: 0.6,
    });
    g.circle(l.pos[0] + delta[0], l.pos[1] + delta[1], 0.2).fill(SELECT_COLOR);
  }
}

/** Below this many screen pixels per cell the overlay is skipped (it would be a grey blur). */
const MIN_GRID_PX = 6;

/** Side of the square covered by the parchment tiles, in grid cells. */
const PARCHMENT_EXTENT_CELLS = 4000;

/** PixiJS canvas with pan (middle mouse or Space+drag), cursor-centred wheel zoom and the grid overlay. */
export function MapCanvas({
  mapId,
  kind,
  grid,
  background,
  store,
  layers,
  belowLayers,
  tool,
  onStroke,
  toolColor,
  wallTool,
  snap,
  selectedWallId,
  onWallDraw,
  onVertexMove,
  onWallSelect,
  onOpening,
  onWallDelete,
  assets,
  objectTool,
  selection,
  lightTool,
  onPlaceLight,
  areaTool,
  onAreaPick,
  areaHighlight,
  markers,
  markerTool,
  settlementTool,
  onSettlementPick,
  onSettlementVertexMove,
  worldTool,
  onWorldEdit,
  onWorldRegion,
  onWorldPlace,
  onWorldRegionSelect,
  onPlaceMarker,
  onOpenMarker,
  viewMode,
  onPlace,
  onSelect,
  onObjectsMove,
  onSelectionAction,
  dragType,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewports = useRef(new Map<string, Viewport>());
  const latest = useRef({
    mapId,
    kind,
    grid,
    background,
    layers,
    belowLayers,
    tool,
    onStroke,
    toolColor,
    wallTool,
    snap,
    selectedWallId,
    onWallDraw,
    onVertexMove,
    onWallSelect,
    onOpening,
    onWallDelete,
    assets,
    objectTool,
    selection,
    lightTool,
    onPlaceLight,
    areaTool,
    onAreaPick,
    areaHighlight,
    markers,
    markerTool,
    settlementTool,
    onSettlementPick,
    onSettlementVertexMove,
    worldTool,
    onWorldEdit,
    onWorldRegion,
    onWorldPlace,
    onWorldRegionSelect,
    onPlaceMarker,
    onOpenMarker,
    viewMode,
    onPlace,
    onSelect,
    onObjectsMove,
    onSelectionAction,
    dragType,
  });
  const resetWall = useRef<() => void>(() => undefined);
  const resetAreaRef = useRef<() => void>(() => undefined);
  const resetSettlement = useRef<() => void>(() => undefined);
  const resetWorld = useRef<() => void>(() => undefined);
  const dropToCell = useRef<(clientX: number, clientY: number) => Point>(() => [0, 0]);
  /** Asset image textures by "<assetId>|<file>"; null when the image failed to load. */
  const textures = useRef(new Map<string, Texture | null>());
  const loading = useRef(new Set<string>());
  const getTexture = useRef<TextureGetter>(() => undefined);
  const viewScale = useRef(DEFAULT_VIEWPORT.scale);
  const readAssetBytes = async (asset: LibraryAsset, file: string): Promise<Uint8Array> => {
    const url = asset.resolveUrl?.(file) ?? (file === asset.file ? asset.url : undefined);
    return url
      ? new Uint8Array(await (await fetch(url)).arrayBuffer())
      : await store.readBinary(`${asset.dir}/${file}`);
  };
  /** SVG symbols: rasterised at a zoom bucket (`rasterSizeFor`), re-rasterised when it changes. */
  const svgSources = useRef(new Map<string, [LibraryAsset, string]>());
  const svgTextures = useRef<SvgTextureCache<Texture> | null>(null);
  svgTextures.current ??= new SvgTextureCache<Texture>({
    loadSvg: async (key) => {
      const [asset, file] = svgSources.current.get(key)!;
      return new TextDecoder().decode(await readAssetBytes(asset, file));
    },
    rasterize: rasterizeSvg,
    onChange: () => {
      rebuildFloor.current();
      redraw.current();
    },
    dispose: (tex) => tex.destroy(true),
  });
  getTexture.current = (asset, file) => {
    const key = `${asset.id}|${file}`;
    if (isSvgFile(file)) {
      svgSources.current.set(key, [asset, file]);
      const px = rasterSizeFor(
        Math.max(...asset.footprint),
        viewScale.current,
        window.devicePixelRatio || 1,
      );
      return svgTextures.current!.get(key, px);
    }
    if (textures.current.has(key)) return textures.current.get(key) ?? undefined;
    if (loading.current.has(key)) return undefined;
    loading.current.add(key);
    void (async () => {
      let tex: Texture | null;
      try {
        const bytes = await readAssetBytes(asset, file);
        tex = Texture.from(await createImageBitmap(new Blob([bytes as BlobPart])));
      } catch {
        tex = null;
      }
      loading.current.delete(key);
      textures.current.set(key, tex);
      rebuildFloor.current();
      redraw.current();
    })();
    return undefined;
  };
  const rebuildFloor = useRef<() => void>(() => undefined);
  const texture = useRef<Texture | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const redraw = useRef<() => void>(() => undefined);
  const [scale, setScale] = useState(DEFAULT_VIEWPORT.scale);

  useEffect(() => {
    latest.current = {
      mapId,
      kind,
      grid,
      background,
      layers,
      belowLayers,
      tool,
      onStroke,
      toolColor,
      wallTool,
      snap,
      selectedWallId,
      onWallDraw,
      onVertexMove,
      onWallSelect,
      onOpening,
      onWallDelete,
      assets,
      objectTool,
      selection,
      lightTool,
      onPlaceLight,
      areaTool,
      onAreaPick,
      areaHighlight,
      markers,
      markerTool,
      settlementTool,
      onSettlementPick,
      onSettlementVertexMove,
      worldTool,
      onWorldEdit,
      onWorldRegion,
      onWorldPlace,
      onWorldRegionSelect,
      onPlaceMarker,
      onOpenMarker,
      viewMode,
      onPlace,
      onSelect,
      onObjectsMove,
      onSelectionAction,
      dragType,
    };
    rebuildFloor.current();
    redraw.current();
  }, [
    viewMode,
    mapId,
    kind,
    grid,
    background,
    layers,
    belowLayers,
    tool,
    onStroke,
    toolColor,
    wallTool,
    snap,
    selectedWallId,
    onWallDraw,
    onVertexMove,
    onWallSelect,
    onOpening,
    onWallDelete,
    assets,
    objectTool,
    selection,
    lightTool,
    onPlaceLight,
    areaTool,
    onAreaPick,
    areaHighlight,
    markers,
    markerTool,
    settlementTool,
    onSettlementPick,
    onSettlementVertexMove,
    worldTool,
    onWorldEdit,
    onWorldRegion,
    onWorldPlace,
    onWorldRegionSelect,
    onPlaceMarker,
    onOpenMarker,
    onPlace,
    onSelect,
    onObjectsMove,
    onSelectionAction,
    dragType,
  ]);

  const wallMode = wallTool?.mode;
  useEffect(() => resetWall.current(), [wallMode, mapId]);
  const areaMode = areaTool?.mode;
  useEffect(() => resetAreaRef.current(), [areaMode, mapId]);
  const settlementKey = `${settlementTool?.mode}/${settlementTool?.landmarkType}/${settlementTool?.closed}`;
  useEffect(() => resetSettlement.current(), [settlementKey, mapId]);
  const worldKey = `${worldTool?.mode}/${worldTool?.radius}`;
  useEffect(() => resetWorld.current(), [worldKey, mapId]);
  // The selected region was cleared (a continent was created): drop the pointer's preview too.
  const worldHasRegion = worldTool?.hasRegion;
  useEffect(() => {
    if (worldHasRegion === false) resetWorld.current();
  }, [worldHasRegion]);

  const file = background?.file;
  useEffect(() => {
    let cancelled = false;
    texture.current = null;
    setMissing(null);
    redraw.current();
    if (!file) return;
    void (async () => {
      try {
        const bytes = await store.readBinary(file);
        const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
        if (cancelled) return;
        texture.current = Texture.from(bitmap);
      } catch {
        if (cancelled) return;
        texture.current = null;
        setMissing(file);
      }
      redraw.current();
    })();
    return () => {
      cancelled = true;
    };
  }, [file, store, mapId]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const app = new Application();
    let cancelled = false;
    let ready = false;
    let offEvents: (() => void) | undefined;

    const init = app.init({ resizeTo: el, background: '#e8dcc0', antialias: true }).then(() => {
      if (cancelled) {
        // Unmounted before init finished: destroy here; the cleanup below then has nothing to do.
        app.destroy(true);
        return;
      }
      ready = true;
      el.appendChild(app.canvas);
      const world = new Container();
      const gridGfx = new Graphics();
      const bgSprite = new Sprite();
      const bgPlaceholder = new Graphics();
      const parchment = new TilingSprite({ texture: Texture.WHITE, width: 0, height: 0 });
      const belowFloor = new Container();
      belowFloor.alpha = 0.3;
      const floor = new Container();
      const settlementLayer = new Container();
      const worldLayer = new Container();
      const preview = new Graphics();
      const areaGfx = new Graphics();
      const walls = new Container();
      const objectsLayer = new Container();
      const lightsLayer = new Container();
      const markersLayer = new Container();
      const selGfx = new Graphics();
      world.addChild(
        parchment,
        bgPlaceholder,
        bgSprite,
        belowFloor,
        floor,
        worldLayer,
        settlementLayer,
        objectsLayer,
        lightsLayer,
        walls,
        markersLayer,
        selGfx,
        areaGfx,
        preview,
      );
      let dragDelta: Point = [0, 0];
      const redrawSelection = () =>
        drawSelection(
          selGfx,
          latest.current.markers,
          latest.current.layers,
          latest.current.assets,
          latest.current.selection,
          dragDelta,
          viewScale.current,
        );
      const drawAreaHighlight = () => {
        areaGfx.clear();
        const h = latest.current.areaHighlight;
        if (!h) return;
        const flat = (poly: Point[]) => poly.flatMap((p) => [p[0], p[1]]);
        areaGfx.poly(flat(h.polygon)).fill({ color: SELECT_COLOR, alpha: 0.2 });
        for (const hole of h.holes) areaGfx.poly(flat(hole)).cut();
        areaGfx
          .poly(flat(h.polygon))
          .stroke({ width: 2 / getVp().scale, color: SELECT_COLOR, alpha: 0.9 });
      };
      rebuildFloor.current = () => {
        for (const c of [belowFloor, floor]) c.removeChildren().forEach((g) => g.destroy());
        const g = latest.current.grid;
        const tex = (a: LibraryAsset, f: string) => getTexture.current(a, f);
        const as = latest.current.assets;
        // Not `addChild(...list)`: Pixi throws when the list is empty (a map with no floor yet).
        for (const c of buildFloor(latest.current.belowLayers, g, as, tex)) belowFloor.addChild(c);
        for (const c of buildFloor(latest.current.layers, g, as, tex)) floor.addChild(c);
        settlementLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
        worldLayer.removeChildren().forEach((c) => disposeWorld(c as Container));
        // World maps draw their own terrain, water, borders, roads and labels (ticket 48).
        if (isWorldKind(latest.current.kind))
          worldLayer.addChild(
            buildWorld(latest.current.layers, { assets: as, getTexture: tex, cache: true }),
          );
        else settlementLayer.addChild(buildSettlement(latest.current.layers));
        objectsLayer.removeChildren().forEach((c) => c.destroy());
        objectsLayer.addChild(buildObjects(latest.current.layers, as, tex, latest.current.kind));
        lightsLayer.removeChildren().forEach((c) => c.destroy());
        lightsLayer.addChild(buildLights(latest.current.layers));
        markersLayer.removeChildren().forEach((c) => c.destroy());
        markersLayer.addChild(
          buildMarkers(latest.current.markers, latest.current.layers, latest.current.kind, as, tex),
        );
        redrawSelection();
        drawAreaHighlight();
        walls.removeChildren().forEach((c) => c.destroy());
        walls.addChild(buildWalls(latest.current.layers, latest.current.selectedWallId, as, tex));
      };
      rebuildFloor.current();
      world.addChild(new Graphics().circle(0.5, 0.5, 0.6).fill(0x2b2620));
      app.stage.addChild(world, gridGfx);

      // A generated world is about 80 x 45 cells: open zoomed out to show all of it. A world
      // map without terrain yet is fitted once its first terrain (or preview) shows up.
      const unfitted = new Set<string>();
      const hasTerrain = () => !!latest.current.layers?.some((l) => l.terrain);
      const fitWorld = (vp: Viewport) => {
        // A world is about 80 x 45 cells; a continent crop is bigger: fit its own terrain.
        const b = latest.current.layers?.find((l) => l.terrain)?.terrain?.bounds;
        const w = b && latest.current.kind === 'continent' ? b[2] - b[0] + 4 : 84;
        const h = b && latest.current.kind === 'continent' ? b[3] - b[1] + 3 : 48;
        vp.scale = Math.max(1, Math.min(app.screen.width / w, app.screen.height / h));
      };
      const getVp = () => {
        const id = latest.current.mapId;
        let vp = viewports.current.get(id);
        if (!vp) {
          vp = { ...DEFAULT_VIEWPORT, x: app.screen.width / 2, y: app.screen.height / 2 };
          if (isWorldKind(latest.current.kind)) {
            if (hasTerrain()) fitWorld(vp);
            else unfitted.add(id);
          }
          viewports.current.set(id, vp);
        } else if (unfitted.has(id) && hasTerrain()) {
          unfitted.delete(id);
          fitWorld(vp);
        }
        return vp;
      };
      const setVp = (vp: Viewport) => viewports.current.set(latest.current.mapId, vp);

      let svgBucket = 0;
      let selScale = 0;
      const draw = () => {
        const vp = getVp();
        world.position.set(vp.x, vp.y);
        world.scale.set(vp.scale);
        setScale(vp.scale);
        // SVG symbols re-rasterise when the zoom crosses a raster-size bucket.
        viewScale.current = vp.scale;
        if (vp.scale !== selScale) {
          selScale = vp.scale;
          redrawSelection();
        }
        const bucket = rasterSizeFor(1, vp.scale, window.devicePixelRatio || 1);
        if (bucket !== svgBucket) {
          svgBucket = bucket;
          if (svgSources.current.size) rebuildFloor.current();
        }
        const bg = latest.current.background;
        const tex = texture.current;
        // Ink & parchment maps show the parchment texture when no image background is set.
        const ink = usesInkTheme(latest.current.kind) && !bg;
        parchment.visible = ink;
        if (ink) {
          const pa = latest.current.assets?.get(INK_THEME.parchmentAssetId);
          const ptex = pa ? getTexture.current(pa, pa.file) : undefined;
          const half = PARCHMENT_EXTENT_CELLS / 2;
          parchment.texture = ptex ?? Texture.WHITE;
          parchment.tint = ptex ? 0xffffff : INK_THEME.parchmentColor;
          parchment.position.set(-half, -half);
          parchment.width = parchment.height = PARCHMENT_EXTENT_CELLS;
          const k = ptex ? INK_THEME.parchmentTileCells / ptex.width : 1;
          parchment.tileScale.set(k, k);
        }
        bgSprite.visible = !!bg && !!tex;
        bgPlaceholder.clear();
        bgPlaceholder.visible = !!bg && !tex;
        if (bg) {
          if (tex) {
            bgSprite.texture = tex;
            bgSprite.position.set(-bg.widthCells / 2, -bg.heightCells / 2);
            bgSprite.width = bg.widthCells;
            bgSprite.height = bg.heightCells;
          } else {
            bgPlaceholder
              .rect(-bg.widthCells / 2, -bg.heightCells / 2, bg.widthCells, bg.heightCells)
              .fill({ color: 0x8a8070, alpha: 0.5 })
              .stroke({ width: 2 / vp.scale, color: 0x8a2b20 });
          }
        }
        gridGfx.clear();
        const g = latest.current.grid;
        if (g.type === 'none' || g.overlay === false || vp.scale < MIN_GRID_PX) return;
        const [minX, minY] = screenToCell([0, 0], vp);
        const [maxX, maxY] = screenToCell([app.screen.width, app.screen.height], vp);
        for (const [x1, y1, x2, y2] of gridSegments(g, { minX, minY, maxX, maxY })) {
          gridGfx.moveTo(x1 * vp.scale + vp.x, y1 * vp.scale + vp.y);
          gridGfx.lineTo(x2 * vp.scale + vp.x, y2 * vp.scale + vp.y);
        }
        gridGfx.stroke({ width: 1, color: 0x2b2620, alpha: 0.35 });
      };
      dropToCell.current = (cx, cy) => {
        const rect = canvas.getBoundingClientRect();
        return screenToCell([cx - rect.left, cy - rect.top], getVp());
      };
      redraw.current = draw;
      draw();
      app.renderer.on('resize', draw);

      let spaceDown = false;
      let panning = false;
      let stroke: { points: Point[]; erase: boolean; rect: boolean } | null = null;
      const canvas = app.canvas;
      const pointerCell = (e: PointerEvent): Point => {
        const rect = canvas.getBoundingClientRect();
        return screenToCell([e.clientX - rect.left, e.clientY - rect.top], getVp());
      };
      const strokeKeys = () => {
        if (!stroke) return new Set<string>();
        const g = latest.current.grid;
        const { points } = stroke;
        if (stroke.rect) return rectCells(points[0], points[points.length - 1], g);
        return strokeCells(points, latest.current.tool?.size ?? 1, g);
      };
      const drawPreview = () => {
        preview.clear();
        if (!stroke) return;
        addCells(preview, strokeKeys(), latest.current.grid);
        preview.fill(
          stroke.erase
            ? { color: 0xc0392b, alpha: 0.45 }
            : { color: latest.current.toolColor ?? '#888888', alpha: 0.7 },
        );
      };
      // Wall tool state: the polyline being drawn, and a vertex being dragged.
      let drawing: Point[] | null = null;
      let hover: Point | null = null;
      let drag: { wallId: string; index: number; to: Point } | null = null;
      const drawWallPreview = () => {
        preview.clear();
        if (drawing && drawing.length) {
          const pts = hover ? [...drawing, hover] : drawing;
          preview.moveTo(pts[0][0], pts[0][1]);
          for (const p of pts.slice(1)) preview.lineTo(p[0], p[1]);
          if (latest.current.wallTool?.closed && pts.length > 2)
            preview.lineTo(pts[0][0], pts[0][1]);
          preview.stroke({ width: 0.12, color: 0x2b2620, alpha: 0.6, cap: 'round', join: 'round' });
          for (const p of drawing) preview.circle(p[0], p[1], 0.1);
          preview.fill(0xe0a030);
        }
        if (drag) preview.circle(drag.to[0], drag.to[1], 0.16).fill(0xe0a030);
      };
      const snapped = (p: Point): Point => latest.current.snap?.(p) ?? p;
      const finishWall = () => {
        if (!drawing) return;
        const pts = drawing.filter(
          (p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-6,
        );
        drawing = null;
        hover = null;
        drawWallPreview();
        if (pts.length >= 2) latest.current.onWallDraw?.(pts, !!latest.current.wallTool?.closed);
      };
      resetWall.current = () => {
        drawing = null;
        hover = null;
        drag = null;
        drawWallPreview();
      };
      const wallDown = (e: PointerEvent): boolean => {
        const wt = latest.current.wallTool;
        if (!wt || e.button !== 0) return false;
        const raw = pointerCell(e);
        const px = 1 / getVp().scale;
        if (wt.mode === 'wall') {
          (drawing ??= []).push(snapped(raw));
          drawWallPreview();
        } else if (wt.mode === 'opening') {
          latest.current.onOpening?.(raw);
        } else {
          const { walls: ws } = collectWalls(realLayers());
          const v = nearestVertex(ws, raw, 10 * px);
          if (v) {
            latest.current.onWallSelect?.(v.wallId);
            drag = { ...v, to: ws.find((w) => w.id === v.wallId)!.points[v.index] };
            canvas.setPointerCapture(e.pointerId);
            drawWallPreview();
          } else {
            const hit = nearestOnWall(ws, raw, 8 * px);
            latest.current.onWallSelect?.(hit?.wallId ?? null);
          }
        }
        return true;
      };
      // Object tool: place on click, select (click / shift-click / box) and drag-move.
      let objDrag: {
        start: Point;
        hit: ReturnType<typeof hitTest>;
        wasSelected: boolean;
        moved: boolean;
      } | null = null;
      let box: { from: Point; to: Point; moved: boolean } | null = null;
      // Preview overlays are never selectable.
      const realLayers = () => latest.current.layers?.filter((l) => !isPreviewLayer(l));
      const hitData = (): HitData => {
        const layers = realLayers();
        const { walls: ws, openings: ops } = collectWalls(layers);
        const lib = latest.current.assets;
        return {
          objects: collectObjects(layers),
          walls: ws,
          openings: ops,
          lights: collectLights(layers),
          markers: latest.current.markers,
          notes: collectNotes(layers),
          settlement: collectSettlement(layers),
          assets: (id) => lib?.get(id),
          px: 1 / getVp().scale,
        };
      };
      const settlementPtr = createSettlementPointer({
        preview,
        scale: () => getVp().scale,
        cell: pointerCell,
        snap: snapped,
        tool: () => latest.current.settlementTool,
        onPick: (pick) => latest.current.onSettlementPick?.(pick),
        capture: (id) => canvas.setPointerCapture(id),
        release: (id) => canvas.releasePointerCapture(id),
        vertexAt: (p, radius) =>
          selectedVertexAt(realLayers(), latest.current.selection, p, radius),
        onVertexMove: (id, index, to) => latest.current.onSettlementVertexMove?.(id, index, to),
      });
      resetSettlement.current = settlementPtr.reset;
      const worldPtr = createWorldPointer({
        preview,
        scale: () => getVp().scale,
        cell: pointerCell,
        tool: () => latest.current.worldTool,
        terrain: () =>
          latest.current.kind === 'world'
            ? (realLayers()?.find((l) => l.base && l.type === 'terrain')?.terrain ?? undefined)
            : undefined,
        coastVertexAt: (p, radius) =>
          nearestCoastVertex(collectSettlement(realLayers() ?? []).coasts, p, radius),
        onEdit: (edit) => latest.current.onWorldEdit?.(edit),
        onRegion: (dabs) => latest.current.onWorldRegion?.(dabs),
        onPlace: (p) => latest.current.onWorldPlace?.(p),
        onRegionSelect: (poly) => latest.current.onWorldRegionSelect?.(poly),
        capture: (id) => canvas.setPointerCapture(id),
        release: (id) => canvas.releasePointerCapture(id),
      });
      resetWorld.current = worldPtr.reset;
      const drawBox = () => {
        preview.clear();
        if (!box) return;
        const b = boxOf(box.from, box.to);
        preview
          .rect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY)
          .fill({ color: SELECT_COLOR, alpha: 0.12 })
          .stroke({ width: 1 / getVp().scale, color: SELECT_COLOR });
      };
      // Area tools: click (room, wand), drag (rectangle) or click points (polygon).
      let areaRect: { from: Point; to: Point } | null = null;
      let areaPoly: Point[] | null = null;
      let areaStroke: Point[] | null = null;
      const drawAreaPreview = () => {
        preview.clear();
        if (areaStroke && areaStroke.length) {
          preview.moveTo(areaStroke[0][0], areaStroke[0][1]);
          for (const p of areaStroke.slice(1)) preview.lineTo(p[0], p[1]);
          preview.stroke({ width: 2 / getVp().scale, color: SELECT_COLOR });
        }
        if (areaRect) {
          const b = boxOf(areaRect.from, areaRect.to);
          preview
            .rect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY)
            .fill({ color: SELECT_COLOR, alpha: 0.12 })
            .stroke({ width: 1 / getVp().scale, color: SELECT_COLOR });
        }
        if (areaPoly && areaPoly.length) {
          const pts = hover ? [...areaPoly, hover] : areaPoly;
          preview.moveTo(pts[0][0], pts[0][1]);
          for (const p of pts.slice(1)) preview.lineTo(p[0], p[1]);
          preview.lineTo(pts[0][0], pts[0][1]);
          preview.stroke({ width: 1 / getVp().scale, color: SELECT_COLOR });
          for (const p of areaPoly) preview.circle(p[0], p[1], 0.08);
          preview.fill(SELECT_COLOR);
        }
      };
      const resetArea = () => {
        areaRect = null;
        areaPoly = null;
        areaStroke = null;
        hover = null;
        drawAreaPreview();
      };
      resetAreaRef.current = resetArea;
      const finishArea = () => {
        if (!areaPoly) return;
        const points = areaPoly.filter(
          (p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-6,
        );
        resetArea();
        if (points.length >= 3) latest.current.onAreaPick?.({ mode: 'polygon', points });
      };
      const areaDown = (e: PointerEvent): boolean => {
        const at = latest.current.areaTool;
        if (!at || e.button !== 0) return false;
        const raw = pointerCell(e);
        if (at.mode === 'room' || at.mode === 'wand') {
          latest.current.onAreaPick?.(
            at.mode === 'room' ? { mode: 'room', point: raw } : { mode: 'wand', point: raw },
          );
        } else if (at.mode === 'stroke') {
          areaStroke = [raw];
          canvas.setPointerCapture(e.pointerId);
          drawAreaPreview();
        } else if (at.mode === 'rect') {
          const p = snapped(raw);
          areaRect = { from: p, to: p };
          canvas.setPointerCapture(e.pointerId);
          drawAreaPreview();
        } else {
          (areaPoly ??= []).push(snapped(raw));
          drawAreaPreview();
        }
        return true;
      };
      const lightDown = (e: PointerEvent): boolean => {
        if (!latest.current.lightTool || e.button !== 0) return false;
        latest.current.onPlaceLight?.(pointerCell(e));
        return true;
      };
      const markerDown = (e: PointerEvent): boolean => {
        const mt = latest.current.markerTool;
        if (!mt || e.button !== 0) return false;
        latest.current.onPlaceMarker?.(pointerCell(e), mt.mode);
        return true;
      };
      const objectDown = (e: PointerEvent): boolean => {
        const ot = latest.current.objectTool;
        if (!ot || e.button !== 0) return false;
        const p = pointerCell(e);
        if (ot.mode === 'place') {
          latest.current.onPlace?.(p);
          return true;
        }
        const cur = latest.current.selection ?? [];
        const hit = hitTest(p, hitData());
        const wasSelected = !!hit && hasItem(cur, hit);
        if (!hit || !(wasSelected && !e.shiftKey)) {
          const next = applyClick(cur, hit, e.shiftKey);
          latest.current.onSelect?.(next);
          latest.current.selection = next;
        }
        if (hit && !e.shiftKey) objDrag = { start: p, hit, wasSelected, moved: false };
        else if (!hit) box = { from: p, to: p, moved: false };
        canvas.setPointerCapture(e.pointerId);
        return true;
      };
      const onKeyDown = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          const wt = latest.current.wallTool;
          if (settlementPtr.key(e)) {
            // Handled by the settlement tool.
          } else if (worldPtr.key(e)) {
            // Handled by the world tool.
          } else if (latest.current.areaTool?.mode === 'polygon' && areaPoly) {
            if (e.key === 'Enter') finishArea();
            else if (e.key === 'Escape') resetArea();
          } else if (wt?.mode === 'wall' && drawing) {
            if (e.key === 'Enter') finishWall();
            else if (e.key === 'Escape') resetWall.current();
          } else if (latest.current.objectTool?.mode === 'select') {
            const act = latest.current.onSelectionAction;
            const key = e.key.toLowerCase();
            const ctrl = e.ctrlKey || e.metaKey;
            if (key === 'r' && !ctrl && !e.altKey) act?.(e.shiftKey ? 'rotateFree' : 'rotate90');
            else if (e.key === 'Delete' || e.key === 'Backspace') act?.('delete');
            else if (key === 'd' && ctrl) {
              e.preventDefault();
              act?.('duplicate');
            }
          } else if (
            wt?.mode === 'select' &&
            (e.key === 'Delete' || e.key === 'Backspace') &&
            latest.current.selectedWallId
          ) {
            latest.current.onWallDelete?.();
          }
        }
        if (e.code === 'Space' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          spaceDown = true;
          e.preventDefault();
        }
      };
      const onKeyUp = (e: KeyboardEvent) => {
        if (e.code === 'Space') spaceDown = false;
      };
      const onDown = (e: PointerEvent) => {
        if (latest.current.viewMode) {
          if (e.button !== 0 && e.button !== 1) return;
          const hit = hitTest(pointerCell(e), hitData());
          const mk =
            hit?.kind === 'marker'
              ? latest.current.markers?.find((m) => m.id === hit.id)
              : undefined;
          if (mk?.target || mk?.lazy) {
            latest.current.onOpenMarker?.(mk.id);
            return;
          }
          panning = true;
          canvas.setPointerCapture(e.pointerId);
          e.preventDefault();
          return;
        }
        if (e.button === 1 || (e.button === 0 && spaceDown)) {
          panning = true;
          canvas.setPointerCapture(e.pointerId);
          e.preventDefault();
          return;
        }
        const selecting = latest.current.objectTool?.mode === 'select';
        if (
          settlementPtr.down(e, selecting) ||
          worldPtr.down(e) ||
          areaDown(e) ||
          wallDown(e) ||
          lightDown(e) ||
          markerDown(e) ||
          objectDown(e)
        )
          return;
        const tl = latest.current.tool;
        if (e.button === 0 && tl && latest.current.onStroke) {
          stroke = {
            points: [pointerCell(e)],
            erase: tl.mode === 'erase',
            rect: tl.mode === 'rect',
          };
          canvas.setPointerCapture(e.pointerId);
          drawPreview();
        }
      };
      const onMove = (e: PointerEvent) => {
        if (latest.current.viewMode && !panning) {
          const hit = hitTest(pointerCell(e), hitData());
          const mk =
            hit?.kind === 'marker'
              ? latest.current.markers?.find((m) => m.id === hit.id)
              : undefined;
          canvas.title = mk ? (mk.note ?? (mk.target ? '' : (mk.label ?? ''))) : '';
          canvas.style.cursor = mk?.target ? 'pointer' : '';
        }
        if (panning) {
          setVp(panBy(getVp(), e.movementX, e.movementY));
          draw();
        } else if (settlementPtr.move(e) || worldPtr.move(e)) {
          // Settlement or world tool preview drawn.
        } else if (objDrag) {
          const p = pointerCell(e);
          const d: Point = [p[0] - objDrag.start[0], p[1] - objDrag.start[1]];
          if (objDrag.moved || Math.hypot(d[0], d[1]) * getVp().scale > 4) {
            objDrag.moved = true;
            dragDelta = d;
            redrawSelection();
          }
        } else if (box) {
          box.to = pointerCell(e);
          box.moved = true;
          drawBox();
        } else if (areaStroke) {
          areaStroke.push(pointerCell(e));
          drawAreaPreview();
        } else if (areaRect) {
          areaRect.to = snapped(pointerCell(e));
          drawAreaPreview();
        } else if (areaPoly) {
          hover = snapped(pointerCell(e));
          drawAreaPreview();
        } else if (stroke) {
          stroke.points.push(pointerCell(e));
          drawPreview();
        } else if (drag) {
          drag.to = snapped(pointerCell(e));
          drawWallPreview();
        } else if (drawing) {
          hover = snapped(pointerCell(e));
          drawWallPreview();
        }
      };
      const onUp = (e: PointerEvent) => {
        if (settlementPtr.up(e) || worldPtr.up(e)) return;
        if (areaStroke) {
          const points = areaStroke;
          resetArea();
          canvas.releasePointerCapture(e.pointerId);
          latest.current.onAreaPick?.({
            mode: 'stroke',
            points,
            size: latest.current.areaTool?.size ?? 1,
          });
          return;
        }
        if (areaRect) {
          const done = areaRect;
          resetArea();
          canvas.releasePointerCapture(e.pointerId);
          if (Math.hypot(done.to[0] - done.from[0], done.to[1] - done.from[1]) > 1e-6)
            latest.current.onAreaPick?.({ mode: 'rect', from: done.from, to: done.to });
          return;
        }
        if (objDrag) {
          const done = objDrag;
          const delta = dragDelta;
          objDrag = null;
          dragDelta = [0, 0];
          canvas.releasePointerCapture(e.pointerId);
          if (done.moved) {
            const sel = latest.current.selection ?? [];
            const ids = [
              ...idsOfKind(sel, 'object'),
              ...idsOfKind(sel, 'light'),
              ...idsOfKind(sel, 'marker'),
              ...idsOfKind(sel, 'note'),
              ...idsOfKind(sel, 'settlement'),
            ];
            const movable =
              done.hit?.kind === 'object' ||
              done.hit?.kind === 'light' ||
              done.hit?.kind === 'marker' ||
              done.hit?.kind === 'note' ||
              done.hit?.kind === 'settlement';
            if (ids.length && movable) latest.current.onObjectsMove?.(delta);
            else redrawSelection();
          } else if (done.wasSelected && done.hit) {
            // Plain click on one of several selected items narrows the selection to it.
            latest.current.onSelect?.([done.hit]);
          }
          return;
        }
        if (box) {
          const done = box;
          box = null;
          preview.clear();
          canvas.releasePointerCapture(e.pointerId);
          if (done.moved) {
            const hits = boxHits(boxOf(done.from, done.to), hitData());
            latest.current.onSelect?.(applyBox(latest.current.selection ?? [], hits, e.shiftKey));
          }
          return;
        }
        if (drag) {
          const done = drag;
          drag = null;
          drawWallPreview();
          canvas.releasePointerCapture(e.pointerId);
          latest.current.onVertexMove?.(done.wallId, done.index, done.to);
          return;
        }
        if (stroke) {
          const done = stroke;
          const keys = [...strokeKeys()];
          stroke = null;
          preview.clear();
          canvas.releasePointerCapture(e.pointerId);
          if (keys.length) latest.current.onStroke?.(keys, done.erase);
          return;
        }
        if (!panning) return;
        panning = false;
        canvas.releasePointerCapture(e.pointerId);
      };
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const cursor: [number, number] = [e.clientX - rect.left, e.clientY - rect.top];
        setVp(zoomAt(getVp(), cursor, Math.exp(-e.deltaY * 0.0015)));
        draw();
      };
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      canvas.addEventListener('pointerdown', onDown);
      canvas.addEventListener('pointermove', onMove);
      canvas.addEventListener('pointerup', onUp);
      const onDblClick = (e: MouseEvent) => {
        const cur = latest.current;
        if (cur.viewMode) return;
        if (cur.settlementTool) {
          settlementPtr.finish();
          return;
        }
        if (cur.areaTool) {
          finishArea();
          return;
        }
        if (cur.markerTool || cur.lightTool || cur.wallTool?.mode === 'wall') {
          finishWall();
          return;
        }
        // Edit mode: double-click a linked marker to open its target map.
        const hit = hitTest(pointerCell(e as PointerEvent), hitData());
        if (
          hit?.kind === 'marker' &&
          cur.markers?.find((m) => m.id === hit.id && (m.target || m.lazy))
        )
          cur.onOpenMarker?.(hit.id);
        else finishWall();
      };
      canvas.addEventListener('dblclick', onDblClick);
      canvas.addEventListener('wheel', onWheel, { passive: false });
      offEvents = () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
      };
    });

    return () => {
      cancelled = true;
      redraw.current = () => undefined;
      rebuildFloor.current = () => undefined;
      resetWall.current = () => undefined;
      resetAreaRef.current = () => undefined;
      resetSettlement.current = () => undefined;
      resetWorld.current = () => undefined;
      dropToCell.current = () => [0, 0];
      offEvents?.();
      void init.then(() => {
        if (ready && el.contains(app.canvas)) app.destroy(true);
      });
    };
  }, []);

  const readout =
    grid.type === 'none'
      ? t('grid.scaleNone')
      : t('grid.scale', { size: grid.size, unit: grid.unit });

  return (
    <>
      <div
        ref={host}
        style={{ position: 'absolute', inset: 0 }}
        onDragOver={(e) => {
          if (dragType && e.dataTransfer.types.includes(dragType)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDrop={(e) => {
          const id = dragType ? e.dataTransfer.getData(dragType) : '';
          if (!id) return;
          e.preventDefault();
          onPlace?.(dropToCell.current(e.clientX, e.clientY), id);
        }}
      />
      {missing && (
        <div className="background-warning" role="alert">
          {t('background.missing', { file: missing })}
        </div>
      )}
      <div className="scale-readout" role="status">
        <span
          className="scale-bar"
          style={{ width: grid.type === 'none' ? 0 : Math.min(240, Math.max(8, scale)) }}
        />
        {readout} ·{' '}
        {t('grid.zoom', { percent: Math.round((scale / DEFAULT_VIEWPORT.scale) * 100) })}
      </div>
    </>
  );
}
