import { describe, expect, it } from 'vitest';
import { SETTLEMENT_SIZES } from './settlement/settlementStructure';
import { mapKindForSettlement } from './sizeRule';

describe('mapKindForSettlement', () => {
  it('default table', () => {
    const kinds = SETTLEMENT_SIZES.map((s) => mapKindForSettlement(s));
    expect(kinds).toEqual(['battlemap', 'battlemap', 'settlement', 'settlement', 'settlement']);
  });

  it('override wins for every size', () => {
    for (const s of SETTLEMENT_SIZES) {
      expect(mapKindForSettlement(s, 'settlement')).toBe('settlement');
      expect(mapKindForSettlement(s, 'battlemap')).toBe('battlemap');
    }
  });

  it('custom threshold moves the boundary (inclusive)', () => {
    expect(SETTLEMENT_SIZES.map((s) => mapKindForSettlement(s, undefined, 'hamlet'))).toEqual([
      'battlemap',
      'settlement',
      'settlement',
      'settlement',
      'settlement',
    ]);
    expect(SETTLEMENT_SIZES.map((s) => mapKindForSettlement(s, undefined, 'city'))).toEqual([
      'battlemap',
      'battlemap',
      'battlemap',
      'battlemap',
      'settlement',
    ]);
    expect(mapKindForSettlement('town', 'settlement', 'capital')).toBe('settlement');
  });

  it('ignores an unknown threshold', () => {
    expect(mapKindForSettlement('town', null, 'nonsense')).toBe('settlement');
  });
});
