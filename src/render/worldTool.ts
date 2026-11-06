import type { Graphics } from 'pixi.js';
import type { Point } from '../editor/grid';
import { isFeatureMode, type WorldTool } from '../editor/worldTools';
import { TerrainEditor, type Brush, type TerrainEdit } from '../generators/world/worldEdit';
import { decodeTerrain, type TerrainData } from '../model/world';
import { cellColor } from './worldGraphics';

const RING_COLOR = 0x2b2620;
const HANDLE_COLOR = 0xe0a030;

/** The rectangle spanned by two corners, as a polygon. */
const rectOf = (a: Point, b: Point): Point[] => [
  [Math.min(a[0], b[0]), Math.min(a[1], b[1])],
  [Math.max(a[0], b[0]), Math.min(a[1], b[1])],
  [Math.max(a[0], b[0]), Math.max(a[1], b[1])],
  [Math.min(a[0], b[0]), Math.max(a[1], b[1])],
];

export interface WorldPointerEnv {
  preview: Graphics;
  /** Screen pixels per cell. */
  scale: () => number;
  cell: (e: PointerEvent) => Point;
  tool: () => WorldTool | null | undefined;
  /** The terrain being edited (the map's own, not a generator preview). */
  terrain: () => TerrainData | undefined;
  /** The coastline vertex nearest to a point, if one is within `radius`. */
  coastVertexAt: (p: Point, radius: number) => Point | null;
  onEdit: (edit: TerrainEdit) => void;
  /** State / province brush stroke finished: the dab centres. */
  onRegion: (dabs: Point[]) => void;
  /** Settlement or point-of-interest tool: a click. */
  onPlace: (p: Point) => void;
  /** Region tool: a rectangle was dragged; the polygon in cell coordinates (null when cleared). */
  onRegionSelect: (polygon: Point[] | null) => void;
  capture: (pointerId: number) => void;
  release: (pointerId: number) => void;
}

/**
 * Pointer handling for the world terrain tools, kept out of MapCanvas: brush strokes with a live
 * preview of the cells being changed (the same editor the command replays), and dragging a
 * coastline vertex. Nothing is written to the map until the pointer is released.
 */
export function createWorldPointer(env: WorldPointerEnv) {
  let stroke: { editor: TerrainEditor | null; brush: Brush; dabs: Point[] } | null = null;
  let drag: { from: Point; to: Point } | null = null;
  let hover: Point | null = null;
  let regionDrag: { from: Point; to: Point } | null = null;
  let region: Point[] | null = null;

  const draw = () => {
    const g = env.preview;
    g.clear();
    const tool = env.tool();
    const px = 1 / env.scale();
    if (!tool) return;
    if (tool.mode === 'region') {
      const poly = regionDrag ? rectOf(regionDrag.from, regionDrag.to) : region;
      if (poly) {
        g.poly(poly.flat()).fill({ color: HANDLE_COLOR, alpha: 0.15 });
        g.poly(poly.flat()).stroke({ width: 2 * px, color: HANDLE_COLOR });
      }
      return;
    }
    if (stroke?.editor) {
      const { editor } = stroke;
      const t = editor.terrain;
      const d = decodeTerrain(t);
      for (const c of editor.changed()) {
        const pts: number[] = [];
        for (let k = d.starts[c]; k < d.starts[c + 1]; k++)
          pts.push(d.vertices[2 * d.ring[k]], d.vertices[2 * d.ring[k] + 1]);
        if (pts.length < 6) continue;
        const color = cellColor(
          editor.heights[c],
          t.biomeNames[editor.biomeOf(c)] ?? '',
          t.seaLevel,
        );
        g.poly(pts).fill({ color, alpha: 0.95 });
      }
    }
    if (tool.mode === 'coast') {
      if (drag) {
        g.moveTo(drag.from[0], drag.from[1]).lineTo(drag.to[0], drag.to[1]);
        g.stroke({ width: 2 * px, color: HANDLE_COLOR });
        g.circle(drag.to[0], drag.to[1], 5 * px).fill(HANDLE_COLOR);
      } else if (hover) {
        const v = env.coastVertexAt(hover, 10 * px);
        if (v) g.circle(v[0], v[1], 5 * px).stroke({ width: 2 * px, color: HANDLE_COLOR });
      }
    } else if (hover && (tool.mode === 'burg' || tool.mode === 'poi')) {
      g.circle(hover[0], hover[1], 6 * px).stroke({ width: 2 * px, color: HANDLE_COLOR });
    } else if (hover) {
      if (stroke && tool.mode === 'border')
        for (const d of stroke.dabs)
          g.circle(d[0], d[1], tool.radius).fill({ color: HANDLE_COLOR, alpha: 0.12 });
      g.circle(hover[0], hover[1], tool.radius).stroke({
        width: 1.5 * px,
        color: RING_COLOR,
        alpha: 0.7,
      });
    }
  };

  const reset = () => {
    stroke = null;
    drag = null;
    regionDrag = null;
    region = null;
    hover = null;
    draw();
  };

  const dabTo = (p: Point) => {
    if (!stroke) return;
    const last = stroke.dabs[stroke.dabs.length - 1];
    // Dabs overlap, but are not stacked on every pixel of movement.
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < stroke.brush.radius * 0.3) return;
    stroke.dabs.push(p);
    stroke.editor?.dab(stroke.brush, p[0], p[1]);
  };

  return {
    reset,
    /** Left button down. Returns true when a world tool took it. */
    down(e: PointerEvent): boolean {
      const tool = env.tool();
      const terrain = env.terrain();
      if (!tool || !terrain || e.button !== 0) return false;
      const p = env.cell(e);
      if (tool.mode === 'region') {
        regionDrag = { from: p, to: p };
        hover = p;
        env.capture(e.pointerId);
        draw();
        return true;
      }
      if (tool.mode === 'coast') {
        const v = env.coastVertexAt(p, 10 / env.scale());
        if (!v) return true;
        drag = { from: v, to: v };
      } else if (tool.mode === 'burg' || tool.mode === 'poi') {
        env.onPlace(p);
        hover = p;
        draw();
        return true;
      } else if (tool.mode === 'border') {
        const brush: Brush = { op: 'land', radius: tool.radius, strength: tool.strength };
        stroke = { editor: null, brush, dabs: [] };
        dabTo(p);
      } else if (!isFeatureMode(tool.mode)) {
        const brush: Brush = { op: tool.mode, radius: tool.radius, strength: tool.strength };
        stroke = { editor: new TerrainEditor(terrain), brush, dabs: [] };
        dabTo(p);
      }
      hover = p;
      env.capture(e.pointerId);
      draw();
      return true;
    },
    /** Pointer move. Returns true while the world tool is active (stroke, drag or hover ring). */
    move(e: PointerEvent): boolean {
      if (!env.tool()) return false;
      const p = env.cell(e);
      hover = p;
      if (regionDrag) regionDrag.to = p;
      else if (drag) drag.to = p;
      else dabTo(p);
      draw();
      return true;
    },
    up(e: PointerEvent): boolean {
      if (regionDrag) {
        env.release(e.pointerId);
        const { from, to } = regionDrag;
        regionDrag = null;
        // A click without a drag clears the selection; a real drag selects.
        const big = Math.abs(to[0] - from[0]) > 0.5 && Math.abs(to[1] - from[1]) > 0.5;
        region = big ? rectOf(from, to) : null;
        draw();
        env.onRegionSelect(region);
        return true;
      }
      if (!stroke && !drag) return false;
      env.release(e.pointerId);
      const done = { stroke, drag };
      stroke = null;
      drag = null;
      draw();
      if (done.stroke?.dabs.length && !done.stroke.editor) env.onRegion(done.stroke.dabs);
      else if (done.stroke?.dabs.length)
        env.onEdit({ kind: 'brush', brush: done.stroke.brush, dabs: done.stroke.dabs });
      else if (done.drag) env.onEdit({ kind: 'vertex', from: done.drag.from, to: done.drag.to });
      return true;
    },
    key(e: KeyboardEvent): boolean {
      if ((!stroke && !drag && !regionDrag) || e.key !== 'Escape') return false;
      reset();
      return true;
    },
  };
}
