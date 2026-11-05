import { describe, expect, it } from 'vitest';
import { cellToScreen, panBy, screenToCell, zoomAt, MAX_SCALE, MIN_SCALE } from './viewport';

describe('viewport', () => {
  const vp = { x: 100, y: 50, scale: 64 };
  it('screen and cell conversion are inverse', () => {
    const c = screenToCell([420, 242], vp);
    expect(c).toEqual([5, 3]);
    expect(cellToScreen(c, vp)).toEqual([420, 242]);
  });
  it('pans by a screen delta', () => {
    expect(panBy(vp, 10, -5)).toEqual({ x: 110, y: 45, scale: 64 });
  });
  it('zoom keeps the cell under the cursor fixed', () => {
    const cursor: [number, number] = [300, 200];
    const before = screenToCell(cursor, vp);
    const next = zoomAt(vp, cursor, 2);
    expect(next.scale).toBe(128);
    const after = screenToCell(cursor, next);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1]);
  });
  it('clamps zoom', () => {
    expect(zoomAt(vp, [0, 0], 1e6).scale).toBe(MAX_SCALE);
    expect(zoomAt(vp, [0, 0], 1e-6).scale).toBe(MIN_SCALE);
  });
});
