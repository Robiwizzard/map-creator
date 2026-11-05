import { describe, expect, it } from 'vitest';
import type { Grid } from '../model/types';
import { cellCenter, pointToCell, gridSegments } from './grid';
import { snapPoint, snapToGrid, snapToVertex } from './snap';

const g = (type: Grid['type']): Grid => ({ type, size: 5, unit: 'ft' });
const S3 = Math.sqrt(3);

describe('square', () => {
  it('snaps to cell centre', () => {
    expect(snapToGrid([2.3, -0.4], g('square'))).toEqual([2.5, -0.5]);
    expect(snapToGrid([0, 0], g('square'))).toEqual([0.5, 0.5]);
  });
  it('snaps to vertex', () => {
    expect(snapToVertex([2.3, -0.4], g('square'))).toEqual([2, 0]);
  });
  it('cell conversion round-trips', () => {
    const c = pointToCell([3.2, -1.7], g('square'));
    expect(c).toEqual({ a: 3, b: -2 });
    expect(cellCenter(c, g('square'))).toEqual([3.5, -1.5]);
  });
});

describe.each(['hex-flat', 'hex-pointy'] as const)('%s', (type) => {
  const grid = g(type);
  it('hex size is flat-to-flat = 1 cell', () => {
    // neighbouring centres are exactly one cell apart
    const c0 = cellCenter({ a: 0, b: 0 }, grid);
    const dists = [
      [1, 0],
      [0, 1],
      [-1, 1],
    ].map(([a, b]) => {
      const c = cellCenter({ a, b }, grid);
      return Math.hypot(c[0] - c0[0], c[1] - c0[1]);
    });
    dists.forEach((d) => expect(d).toBeCloseTo(1));
  });
  it('cell conversion round-trips through centres', () => {
    for (const a of [-3, 0, 2])
      for (const b of [-2, 0, 4]) {
        const centre = cellCenter({ a, b }, grid);
        expect(pointToCell(centre, grid)).toEqual({ a, b });
        expect(pointToCell([centre[0] + 0.05, centre[1] - 0.04], grid)).toEqual({ a, b });
      }
  });
  it('snapToGrid returns the cell centre', () => {
    const centre = cellCenter({ a: 2, b: -1 }, grid);
    const s = snapToGrid([centre[0] + 0.1, centre[1] + 0.1], grid);
    expect(s[0]).toBeCloseTo(centre[0]);
    expect(s[1]).toBeCloseTo(centre[1]);
  });
  it('snapToVertex returns a hex corner at circumradius 1/sqrt3', () => {
    const R = 1 / S3;
    const v = snapToVertex([0.01, 0.02], grid);
    expect(Math.hypot(v[0], v[1])).toBeCloseTo(R);
    // corner angle: flat -> multiples of 60, pointy -> 30 + multiples of 60
    const ang = (Math.atan2(v[1], v[0]) * 180) / Math.PI;
    const off = type === 'hex-flat' ? 0 : 30;
    expect((((ang - off) % 60) + 60) % 60).toBeCloseTo(0, 5);
  });
  it('snapToVertex picks the nearest corner', () => {
    const R = 1 / S3;
    const corner: [number, number] =
      type === 'hex-flat' ? [R, 0] : [R * Math.cos(Math.PI / 6), R * Math.sin(Math.PI / 6)];
    const v = snapToVertex([corner[0] + 0.03, corner[1] - 0.02], grid);
    expect(v[0]).toBeCloseTo(corner[0]);
    expect(v[1]).toBeCloseTo(corner[1]);
  });
});

describe('snapPoint and none', () => {
  it('returns the point unchanged when disabled or gridless', () => {
    expect(snapPoint([1.3, 2.7], g('square'), { enabled: false })).toEqual([1.3, 2.7]);
    expect(snapPoint([1.3, 2.7], g('none'), { enabled: true })).toEqual([1.3, 2.7]);
  });
  it('uses cell or vertex mode', () => {
    expect(snapPoint([1.3, 2.7], g('square'), { enabled: true })).toEqual([1.5, 2.5]);
    expect(snapPoint([1.3, 2.7], g('square'), { enabled: true, mode: 'vertex' })).toEqual([1, 3]);
  });
});

describe('gridSegments', () => {
  it('square lines cover bounds', () => {
    const segs = gridSegments(g('square'), { minX: 0, minY: 0, maxX: 2, maxY: 2 });
    expect(segs.length).toBeGreaterThanOrEqual(6);
  });
  it('hex produces segments', () => {
    expect(
      gridSegments(g('hex-flat'), { minX: 0, minY: 0, maxX: 3, maxY: 3 }).length,
    ).toBeGreaterThan(10);
  });
});
