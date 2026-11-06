import { describe, expect, it } from 'vitest';
import { boxHits, boxOf, hitTest } from './selection';
import { dedupePoints, finishDraft, shapeOf } from './settlementTools';
import { settlementHit, type SettlementSet } from './settlementHit';

const empty = (): SettlementSet => ({
  walls: [],
  gates: [],
  streets: [],
  blocks: [],
  wards: [],
  lots: [],
  landmarks: [],
  rivers: [],
  waterBodies: [],
  labels: [],
  coasts: [],
  borders: [],
  roads: [],
});

describe('settlement tool input', () => {
  it('maps each tool to how it collects input', () => {
    const lm = (landmarkType: 'plaza' | 'well') => shapeOf({ mode: 'landmark', landmarkType });
    expect(lm('plaza')).toBe('polygon');
    expect(lm('well')).toBe('click');
    expect(shapeOf({ mode: 'wall', landmarkType: 'well' })).toBe('polyline');
    expect(shapeOf({ mode: 'splitBlock', landmarkType: 'well' })).toBe('line');
    expect(shapeOf({ mode: 'gate', landmarkType: 'well' })).toBe('click');
  });

  it('finishes a draft once it has enough distinct points', () => {
    const tool = { mode: 'block' as const, landmarkType: 'well' as const };
    const p = (x: number, y: number): [number, number] => [x, y];
    expect(dedupePoints([p(0, 0), p(0, 0), p(1, 0)])).toHaveLength(2);
    // A double-click repeats the last point: it must not count towards the minimum.
    expect(finishDraft(tool, [p(0, 0), p(1, 0), p(1, 0)])).toBeNull();
    expect(finishDraft(tool, [p(0, 0), p(1, 0), p(1, 1), p(1, 1)])).toMatchObject({
      shape: 'points',
      points: [p(0, 0), p(1, 0), p(1, 1)],
    });
  });
});

describe('settlement items in the shared selection model', () => {
  const s = empty();
  s.streets.push({
    id: 'st',
    points: [
      [0, 0],
      [10, 0],
    ],
    width: 1,
    class: 'street',
    visibility: 'player',
  });
  const data = { objects: [], walls: [], openings: [], settlement: s, assets: () => undefined };

  it('hit-tests settlement items and box-selects them', () => {
    expect(hitTest([5, 0.2], { ...data, px: 0.05 })).toEqual({ kind: 'settlement', id: 'st' });
    expect(hitTest([5, 4], { ...data, px: 0.05 })).toBeNull();
    expect(boxHits(boxOf([-1, -1], [1, 1]), data)).toEqual([{ kind: 'settlement', id: 'st' }]);
  });
});

describe('settlement hit order', () => {
  it('selects a river inside a ward before the ward', () => {
    const s = empty();
    s.wards.push({
      id: 'w',
      points: [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ],
      wardType: 'market',
      visibility: 'player',
    } as SettlementSet['wards'][number]);
    s.rivers.push({
      id: 'r',
      points: [
        [0, 5],
        [10, 5],
      ],
      width: 2,
      visibility: 'player',
    });
    expect(settlementHit([5, 5.2], s, 0.05)).toBe('r');
    expect(settlementHit([5, 8], s, 0.05)).toBe('w');
  });
});
