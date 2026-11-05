import { describe, expect, it } from 'vitest';
import { MAX_RASTER_PX, MIN_RASTER_PX, rasterSizeFor } from './crispness';

describe('rasterSizeFor', () => {
  it('rounds up to a power of two covering the on-screen size', () => {
    expect(rasterSizeFor(1, 70)).toBe(128);
    expect(rasterSizeFor(1, 64)).toBe(64);
    expect(rasterSizeFor(2, 70, 2)).toBe(512);
  });
  it('grows with zoom and is clamped', () => {
    expect(rasterSizeFor(1, 560)).toBeGreaterThan(rasterSizeFor(1, 70));
    expect(rasterSizeFor(1, 1)).toBe(MIN_RASTER_PX);
    expect(rasterSizeFor(100, 1000)).toBe(MAX_RASTER_PX);
  });
});
