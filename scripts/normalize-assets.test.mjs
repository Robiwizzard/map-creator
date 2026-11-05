import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { decodePng, encodePng, resizeImage } from './png.mjs';
import { footprintFor, normalizePack } from './normalize-lib.mjs';

const solid = (w, h, rgba) => {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(rgba, i * 4);
  return { width: w, height: h, data };
};
let dir;
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

function makePack(entry, files) {
  dir = mkdtempSync(join(tmpdir(), 'norm-'));
  for (const [name, img] of Object.entries(files)) writeFileSync(join(dir, name), encodePng(img));
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ assets: [entry] }));
  return dir;
}

describe('png codec', () => {
  it('round-trips RGBA and resizes with area averaging', () => {
    const img = solid(4, 4, [200, 100, 50, 255]);
    const back = decodePng(encodePng(img));
    expect(back.width).toBe(4);
    expect([...back.data.slice(0, 4)]).toEqual([200, 100, 50, 255]);
    const small = resizeImage(img, 2, 2);
    expect(small.width).toBe(2);
    expect([...small.data.slice(0, 4)]).toEqual([200, 100, 50, 255]);
  });
});

describe('normalize-assets', () => {
  it('rescales images (file and variants) to the target and updates pxPerCell and footprint', () => {
    const p = makePack(
      {
        id: 'x/table',
        file: 'table.png',
        category: 'object',
        footprint: [1, 1],
        pxPerCell: 140,
        variants: ['table-alt.png'],
      },
      {
        'table.png': solid(280, 140, [150, 100, 60, 255]),
        'table-alt.png': solid(280, 140, [90, 60, 40, 255]),
      },
    );
    const s = normalizePack(p, 70);
    expect(s.resized).toBe(2);
    const e = JSON.parse(readFileSync(join(p, 'manifest.json'), 'utf8')).assets[0];
    expect(e.pxPerCell).toBe(70);
    expect(e.footprint).toEqual([2, 1]);
    for (const f of ['table.png', 'table-alt.png']) {
      const img = decodePng(readFileSync(join(p, f)));
      expect([img.width, img.height]).toEqual([140, 70]);
    }
  });

  it('leaves a pack that is already at the target untouched', () => {
    const p = makePack(
      {
        id: 'x/a',
        file: 'a.png',
        category: 'object',
        footprint: [1, 1],
        pxPerCell: 70,
        variants: [],
      },
      { 'a.png': solid(70, 70, [1, 2, 3, 255]) },
    );
    expect(normalizePack(p, 70)).toMatchObject({ resized: 0, unchanged: 1 });
  });

  it('computes footprints in half cells', () => {
    expect(footprintFor(210, 70)).toBe(3);
    expect(footprintFor(100, 70)).toBe(1.5);
    expect(footprintFor(5, 70)).toBe(0.5);
  });
});
