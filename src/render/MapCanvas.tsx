import { useEffect, useRef, useState } from 'react';
import { Application, Container, Graphics, Sprite, Texture } from 'pixi.js';
import { t } from '../i18n';
import { cellCorners, gridSegments, isHex, type Point } from '../editor/grid';
import { parseCellKey, rectCells, strokeCells, type BrushSize } from '../editor/floor';
import { fillColor } from '../model/floor';
import {
  collectWalls,
  nearestOnWall,
  nearestVertex,
  openingGeometry,
  wallSpans,
} from '../model/walls';
import { DEFAULT_VIEWPORT, panBy, screenToCell, zoomAt, type Viewport } from '../editor/viewport';
import type { Background, Grid, Layer, Opening, Wall } from '../model/types';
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

interface Props {
  /** Identifies the map; each map remembers its own pan and zoom. */
  mapId: string;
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
}

const WALL_COLOR = 0x2b2620;

/** Walls (thick dark strokes with gaps), door/window symbols and selection handles. */
function buildWalls(layers: Layer[] | undefined, selectedId?: string | null): Graphics {
  const g = new Graphics();
  const { walls, openings } = collectWalls(layers);
  for (const w of walls) {
    for (const [a, b] of wallSpans(w, openings)) g.moveTo(a[0], a[1]).lineTo(b[0], b[1]);
    g.stroke({ width: w.thickness, color: WALL_COLOR, cap: 'round', join: 'round' });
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
function buildFloor(layers: Layer[] | undefined, grid: Grid): Graphics[] {
  const out: Graphics[] = [];
  for (const layer of layers ?? []) {
    if (!layer.visible || !layer.cells) continue;
    const byColor = new Map<string, string[]>();
    for (const [key, cell] of Object.entries(layer.cells)) {
      const c = fillColor(cell.fill);
      const list = byColor.get(c);
      if (list) list.push(key);
      else byColor.set(c, [key]);
    }
    const g = new Graphics();
    for (const [color, keys] of byColor) {
      addCells(g, keys, grid);
      g.fill(color);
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

/** Below this many screen pixels per cell the overlay is skipped (it would be a grey blur). */
const MIN_GRID_PX = 6;

/** PixiJS canvas with pan (middle mouse or Space+drag), cursor-centred wheel zoom and the grid overlay. */
export function MapCanvas({
  mapId,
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
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewports = useRef(new Map<string, Viewport>());
  const latest = useRef({
    mapId,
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
  });
  const resetWall = useRef<() => void>(() => undefined);
  const rebuildFloor = useRef<() => void>(() => undefined);
  const texture = useRef<Texture | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const redraw = useRef<() => void>(() => undefined);
  const [scale, setScale] = useState(DEFAULT_VIEWPORT.scale);

  useEffect(() => {
    latest.current = {
      mapId,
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
    };
    rebuildFloor.current();
    redraw.current();
  }, [
    mapId,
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
  ]);

  const wallMode = wallTool?.mode;
  useEffect(() => resetWall.current(), [wallMode, mapId]);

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
      ready = true;
      if (cancelled) {
        app.destroy(true);
        return;
      }
      el.appendChild(app.canvas);
      const world = new Container();
      const gridGfx = new Graphics();
      const bgSprite = new Sprite();
      const bgPlaceholder = new Graphics();
      const belowFloor = new Container();
      belowFloor.alpha = 0.3;
      const floor = new Container();
      const preview = new Graphics();
      const walls = new Container();
      world.addChild(bgPlaceholder, bgSprite, belowFloor, floor, walls, preview);
      rebuildFloor.current = () => {
        for (const c of [belowFloor, floor]) c.removeChildren().forEach((g) => g.destroy());
        const g = latest.current.grid;
        belowFloor.addChild(...buildFloor(latest.current.belowLayers, g));
        floor.addChild(...buildFloor(latest.current.layers, g));
        walls.removeChildren().forEach((c) => c.destroy());
        walls.addChild(buildWalls(latest.current.layers, latest.current.selectedWallId));
      };
      rebuildFloor.current();
      world.addChild(new Graphics().circle(0.5, 0.5, 0.6).fill(0x2b2620));
      app.stage.addChild(world, gridGfx);

      const getVp = () => {
        const id = latest.current.mapId;
        let vp = viewports.current.get(id);
        if (!vp) {
          vp = { ...DEFAULT_VIEWPORT, x: app.screen.width / 2, y: app.screen.height / 2 };
          viewports.current.set(id, vp);
        }
        return vp;
      };
      const setVp = (vp: Viewport) => viewports.current.set(latest.current.mapId, vp);

      const draw = () => {
        const vp = getVp();
        world.position.set(vp.x, vp.y);
        world.scale.set(vp.scale);
        setScale(vp.scale);
        const bg = latest.current.background;
        const tex = texture.current;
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
          const { walls: ws } = collectWalls(latest.current.layers);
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
      const onKeyDown = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          const wt = latest.current.wallTool;
          if (wt?.mode === 'wall' && drawing) {
            if (e.key === 'Enter') finishWall();
            else if (e.key === 'Escape') resetWall.current();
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
        if (e.button === 1 || (e.button === 0 && spaceDown)) {
          panning = true;
          canvas.setPointerCapture(e.pointerId);
          e.preventDefault();
          return;
        }
        if (wallDown(e)) return;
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
        if (panning) {
          setVp(panBy(getVp(), e.movementX, e.movementY));
          draw();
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
      canvas.addEventListener('dblclick', finishWall);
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
      <div ref={host} style={{ position: 'absolute', inset: 0 }} />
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
