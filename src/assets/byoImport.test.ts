import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from '../model/projectStore';
import {
  generateManifest,
  guessCategory,
  importPack,
  loadPackEntries,
  saveManifest,
  tokenize,
} from './byoImport';
import { buildLibrary, projectManifestSources } from './library';

function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const v = new DataView(b.buffer);
  v.setUint32(16, width);
  v.setUint32(20, height);
  return b;
}

const opts = { pack: 'Wall Pieces', pxPerCell: 70, license: 'user-supplied', author: 'Me' };

describe('generateManifest', () => {
  it('rounds footprint up with a 1x1 minimum', () => {
    const e = generateManifest(
      [
        { name: 'a.png', width: 70, height: 71 },
        { name: 'b.png', width: 10, height: 140 },
        { name: 'c.png', width: 210, height: 1 },
      ],
      opts,
    );
    expect(e.map((x) => x.footprint)).toEqual([
      [1, 2],
      [1, 2],
      [3, 1],
    ]);
  });
  it('fills id, tags and defaults', () => {
    const [e] = generateManifest([{ name: 'Oak_Table-big2.png', width: 70, height: 70 }], opts);
    expect(e).toMatchObject({
      id: 'user/Wall-Pieces/Oak_Table-big2',
      file: 'Oak_Table-big2.png',
      category: 'wall',
      tags: ['oak', 'table', 'big2'],
      biomes: ['any'],
      cultures: ['generic'],
      pxPerCell: 70,
      license: 'user-supplied',
    });
  });
});

describe('tokenize and category', () => {
  it('splits camelCase, punctuation and drops numbers', () => {
    expect(tokenize('woodenChair_02-left')).toEqual(['wooden', 'chair', 'left']);
  });
  it('defaults category to object', () => {
    expect(guessCategory('my stuff')).toBe('object');
    expect(guessCategory('Trees')).toBe('nature');
  });
});

describe('importPack', () => {
  it('copies PNGs, writes the manifest and appears in the library', async () => {
    const store = new MemoryProjectStore();
    const { dir } = await importPack(
      store,
      [
        { name: 'chair.png', data: png(70, 70) },
        { name: 'notes.txt', data: new Uint8Array(3) },
      ],
      { ...opts, pack: 'furniture' },
    );
    expect(dir).toBe('assets/furniture');
    expect(store.binaries.has('assets/furniture/chair.png')).toBe(true);
    expect(store.binaries.has('assets/furniture/notes.txt')).toBe(false);
    const lib = buildLibrary(await projectManifestSources(store));
    expect(lib.warnings).toEqual([]);
    expect(lib.assets.get('user/furniture/chair')?.origin).toBe('project');
  });
  it('requires license and author', async () => {
    const store = new MemoryProjectStore();
    const files = [{ name: 'a.png', data: png(1, 1) }];
    await expect(importPack(store, files, { ...opts, license: ' ' })).rejects.toThrow(/License/);
    await expect(importPack(store, files, { ...opts, author: '' })).rejects.toThrow(/Author/);
  });
  it('rejects re-importing into an existing pack and keeps manual edits', async () => {
    const store = new MemoryProjectStore();
    const first = await importPack(store, [{ name: 'a.png', data: png(70, 70) }], opts);
    await saveManifest(store, first.dir, [{ ...first.entries[0], tags: ['edited'] }]);
    const again = [
      { name: 'a.png', data: png(70, 70) },
      { name: 'b.png', data: png(70, 70) },
    ];
    await expect(importPack(store, again, opts)).rejects.toThrow(/already exists/);
    await expect(importPack(store, again, { ...opts, pack: `${opts.pack}  ` })).rejects.toThrow(
      /already exists/,
    );
    const kept = await loadPackEntries(store, first.dir);
    expect(kept).toHaveLength(1);
    expect(kept[0].tags).toEqual(['edited']);
    expect(store.binaries.has(`${first.dir}/b.png`)).toBe(false);
  });
  it('saves edits back to manifest.json', async () => {
    const store = new MemoryProjectStore();
    const { dir, entries } = await importPack(store, [{ name: 'a.png', data: png(70, 70) }], opts);
    await saveManifest(store, dir, [{ ...entries[0], tags: ['x'], footprint: [2, 3] }]);
    expect((await loadPackEntries(store, dir))[0]).toMatchObject({
      tags: ['x'],
      footprint: [2, 3],
    });
    await expect(saveManifest(store, dir, [{ ...entries[0], license: '' }])).rejects.toThrow();
  });
});
