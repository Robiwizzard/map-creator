import { describe, expect, it } from 'vitest';
import type { Layer } from './types';
import { hideWorldContent } from './world';

const layer = (over: Partial<Layer>): Layer => ({
  id: 'x',
  name: 'x',
  type: 'water',
  base: true,
  visible: true,
  visibility: 'player',
  ...over,
});

describe('hideWorldContent', () => {
  it('drops terrain and the world vectors but keeps other content, without touching the input', () => {
    const terrain = { count: 0 } as unknown as Layer['terrain'];
    const water = layer({
      settlement: {
        coasts: [{ id: 'c', points: [], closed: false, visibility: 'player' }],
        rivers: [{ id: 'r', points: [], width: 1, visibility: 'player' }],
        streets: [],
      },
    } as Partial<Layer>);
    const land = layer({ id: 'terrain', type: 'terrain', terrain });
    const plain = layer({ id: 'floor', type: 'floor' });
    const out = hideWorldContent([land, water, plain]);
    expect(out[0].terrain).toBeUndefined();
    expect(out[1].settlement?.coasts).toBeUndefined();
    expect(out[1].settlement?.rivers).toBeUndefined();
    expect(out[1].settlement?.streets).toEqual([]);
    expect(out[2]).toBe(plain);
    expect(land.terrain).toBe(terrain);
    expect(water.settlement?.coasts).toHaveLength(1);
  });
});
