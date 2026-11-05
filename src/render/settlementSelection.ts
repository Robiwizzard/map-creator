import type { Graphics } from 'pixi.js';
import type { Point } from '../editor/grid';
import { idsOfKind, type Selection } from '../editor/selection';
import { nearestHandle, vertexHandles } from '../editor/settlementHit';
import { collectSettlement, type SettlementItem } from '../model/settlement';
import type { Layer } from '../model/types';

type Pt = [number, number];
type Content = ReturnType<typeof collectSettlement>;

function selectedItems(layers: Layer[] | undefined, selection: Selection | undefined) {
  const ids = new Set(idsOfKind(selection ?? [], 'settlement'));
  if (!ids.size) return [];
  const s = collectSettlement(layers);
  const out: { key: keyof Content; item: SettlementItem }[] = [];
  for (const key of Object.keys(s) as (keyof Content)[])
    for (const item of s[key] as SettlementItem[])
      if (ids.has((item as { id: string }).id)) out.push({ key, item });
  return out;
}

/**
 * Outline of every selected settlement item (shifted by `delta` while dragging) and, for a
 * single selection, its vertex handles.
 */
export function drawSettlementSelection(
  g: Graphics,
  layers: Layer[] | undefined,
  selection: Selection | undefined,
  delta: Point,
  color: number,
  px: number,
): void {
  const sel = selectedItems(layers, selection);
  const shift = (p: Pt): Pt => [p[0] + delta[0], p[1] + delta[1]];
  for (const { key, item } of sel) {
    const it = item as { points?: Pt[]; pos?: Pt; closed?: boolean };
    if (it.points && it.points.length) {
      const pts = it.points.map(shift);
      g.moveTo(pts[0][0], pts[0][1]);
      for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
      const area =
        key === 'blocks' || key === 'wards' || key === 'lots' || key === 'waterBodies' || it.closed;
      if (area || (key === 'landmarks' && pts.length >= 3)) g.closePath();
      g.stroke({ width: 3 * px, color, alpha: 0.9 });
    }
    if (it.pos) {
      const p = shift(it.pos);
      g.circle(p[0], p[1], 0.4).stroke({ width: 2 * px, color });
    }
  }
  if (sel.length === 1 && delta[0] === 0 && delta[1] === 0)
    for (const p of vertexHandles(sel[0].item)) g.circle(p[0], p[1], 4 * px).fill(color);
}

/** The draggable vertex of the single selected settlement item that is within `radius` of `p`. */
export function selectedVertexAt(
  layers: Layer[] | undefined,
  selection: Selection | undefined,
  p: Point,
  radius: number,
): { id: string; index: number; at: Point } | null {
  const sel = selectedItems(layers, selection);
  if (sel.length !== 1 || (selection ?? []).length !== 1) return null;
  const pts = vertexHandles(sel[0].item);
  const index = nearestHandle(pts, p, radius);
  return index < 0 ? null : { id: (sel[0].item as { id: string }).id, index, at: pts[index] };
}
