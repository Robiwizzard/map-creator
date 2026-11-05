import type { Graphics } from 'pixi.js';
import type { Point } from '../editor/grid';
import {
  finishDraft,
  shapeOf,
  type SettlementPick,
  type SettlementTool,
} from '../editor/settlementTools';

const PREVIEW_COLOR = 0x2b2620;
const HANDLE_COLOR = 0xe0a030;

export interface PointerEnv {
  preview: Graphics;
  /** Screen pixels per cell. */
  scale: () => number;
  cell: (e: PointerEvent) => Point;
  snap: (p: Point) => Point;
  tool: () => SettlementTool | null | undefined;
  onPick: (pick: SettlementPick) => void;
  capture: (pointerId: number) => void;
  release: (pointerId: number) => void;
  /** Select mode: the draggable vertex of the single selected item near `p`, if any. */
  vertexAt: (p: Point, radius: number) => { id: string; index: number; at: Point } | null;
  onVertexMove: (id: string, index: number, to: Point) => void;
}

/**
 * Pointer handling for the settlement tools, kept out of MapCanvas: polyline / polygon drafts,
 * one-click tools, the split-block line, and dragging a vertex of the selected item.
 */
export function createSettlementPointer(env: PointerEnv) {
  let draft: Point[] | null = null;
  let hover: Point | null = null;
  let line: { from: Point; to: Point } | null = null;
  let vertex: { id: string; index: number; to: Point } | null = null;

  const draw = () => {
    const g = env.preview;
    g.clear();
    const px = 1 / env.scale();
    const tool = env.tool();
    if (draft?.length) {
      const pts = hover ? [...draft, hover] : draft;
      g.moveTo(pts[0][0], pts[0][1]);
      for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
      const closing =
        tool && (shapeOf(tool) === 'polygon' || (tool.mode === 'wall' && tool.closed));
      if (closing && pts.length > 2) g.lineTo(pts[0][0], pts[0][1]);
      g.stroke({ width: 2 * px, color: PREVIEW_COLOR, alpha: 0.7, cap: 'round', join: 'round' });
      for (const p of draft) g.circle(p[0], p[1], 4 * px);
      g.fill(HANDLE_COLOR);
    }
    if (line) {
      g.moveTo(line.from[0], line.from[1]).lineTo(line.to[0], line.to[1]);
      g.stroke({ width: 2 * px, color: HANDLE_COLOR });
    }
    if (vertex) g.circle(vertex.to[0], vertex.to[1], 5 * px).fill(HANDLE_COLOR);
  };

  const reset = () => {
    draft = null;
    hover = null;
    line = null;
    vertex = null;
    draw();
  };

  const finish = () => {
    const tool = env.tool();
    const pick = tool && draft ? finishDraft(tool, draft) : null;
    draft = null;
    hover = null;
    draw();
    if (pick) env.onPick(pick);
  };

  return {
    reset,
    finish,
    /** Whether a polyline / polygon draft is in progress. */
    drafting: () => !!draft,
    /** Left button down. Returns true when a settlement tool or vertex drag took it. */
    down(e: PointerEvent, selectMode: boolean): boolean {
      if (e.button !== 0) return false;
      const raw = env.cell(e);
      const tool = env.tool();
      if (!tool) {
        if (!selectMode) return false;
        const v = env.vertexAt(raw, 10 / env.scale());
        if (!v) return false;
        vertex = { id: v.id, index: v.index, to: v.at };
        env.capture(e.pointerId);
        draw();
        return true;
      }
      switch (shapeOf(tool)) {
        case 'click':
          // Gates snap to a wall geometrically (in the command), not to the grid.
          env.onPick({
            mode: tool.mode,
            shape: 'click',
            point: tool.mode === 'gate' ? raw : env.snap(raw),
          });
          break;
        case 'line':
          line = { from: raw, to: raw };
          env.capture(e.pointerId);
          draw();
          break;
        default:
          (draft ??= []).push(env.snap(raw));
          draw();
      }
      return true;
    },
    /** Pointer move. Returns true when it was consumed. */
    move(e: PointerEvent): boolean {
      if (vertex) {
        vertex.to = env.snap(env.cell(e));
        draw();
        return true;
      }
      if (line) {
        line.to = env.cell(e);
        draw();
        return true;
      }
      if (draft) {
        hover = env.snap(env.cell(e));
        draw();
        return true;
      }
      return false;
    },
    up(e: PointerEvent): boolean {
      if (vertex) {
        const done = vertex;
        vertex = null;
        draw();
        env.release(e.pointerId);
        env.onVertexMove(done.id, done.index, done.to);
        return true;
      }
      if (line) {
        const done = line;
        line = null;
        draw();
        env.release(e.pointerId);
        if (Math.hypot(done.to[0] - done.from[0], done.to[1] - done.from[1]) > 0.05)
          env.onPick({ mode: 'splitBlock', shape: 'line', from: done.from, to: done.to });
        return true;
      }
      return false;
    },
    /** Enter finishes a draft, Escape cancels it. Returns true when the key was used. */
    key(e: KeyboardEvent): boolean {
      if (!draft) return false;
      if (e.key === 'Enter') finish();
      else if (e.key === 'Escape') reset();
      else return false;
      return true;
    },
  };
}
