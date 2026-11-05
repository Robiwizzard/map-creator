import { describe, expect, it } from 'vitest';
import { rasterSizeFor } from './crispness';
import { isSvgFile, SvgTextureCache } from './svgTextures';

const flush = () => new Promise((r) => setTimeout(r, 0));

function make() {
  const changes: number[] = [];
  const disposed: string[] = [];
  const cache = new SvgTextureCache<string>({
    loadSvg: async () => '<svg xmlns="http://www.w3.org/2000/svg"/>',
    rasterize: async (_svg, px) => `tex${px}`,
    onChange: () => changes.push(1),
    dispose: (t) => disposed.push(t),
  });
  return { cache, changes, disposed };
}

describe('isSvgFile', () => {
  it('matches .svg case-insensitively', () => {
    expect(isSvgFile('mountain-01.svg')).toBe(true);
    expect(isSvgFile('A.SVG')).toBe(true);
    expect(isSvgFile('a.png')).toBe(false);
  });
});

describe('SvgTextureCache', () => {
  it('loads an SVG to a texture at the wanted size', async () => {
    const { cache } = make();
    expect(cache.get('own-ink/mountain', 128)).toBeUndefined();
    await flush();
    expect(cache.get('own-ink/mountain', 128)).toBe('tex128');
    expect(cache.rasterCount).toBe(1);
  });

  it('re-rasterises when the zoom crosses a bucket boundary, not within a bucket', async () => {
    const { cache, disposed } = make();
    const at = (zoom: number) => rasterSizeFor(1, zoom);
    expect(at(70)).toBe(at(100)); // same bucket
    expect(at(100)).not.toBe(at(200)); // next bucket
    cache.get('k', at(70));
    await flush();
    cache.get('k', at(100));
    expect(cache.rasterCount).toBe(1);
    // Across the boundary: the old bucket keeps showing until the new one is ready.
    expect(cache.get('k', at(200))).toBe('tex128');
    await flush();
    expect(cache.rasterCount).toBe(2);
    expect(cache.get('k', at(200))).toBe('tex256');
    expect(disposed).toEqual(['tex128']);
  });

  it('reports a failed load as no texture', async () => {
    const cache = new SvgTextureCache<string>({
      loadSvg: async () => Promise.reject(new Error('x')),
      rasterize: async () => 't',
      onChange: () => undefined,
    });
    cache.get('k', 64);
    await flush();
    expect(cache.get('k', 64)).toBeUndefined();
    expect(cache.rasterCount).toBe(0);
  });
});
