import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from './projectStore';
import { createProject, openProject } from './projectIO';
import { redoActive, undoActive } from './mapActions';
import { importBackgroundInSession, readImageSize, scaleBackgroundInSession } from './background';

function png(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}

describe('background images', () => {
  it('reads PNG and JPEG sizes, rejects others', () => {
    expect(readImageSize(png(200, 100))).toEqual({ width: 200, height: 100 });
    const jpg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 50, 1, 0, 3, 0, 0, 0, 0, 0, 0,
    ]);
    expect(readImageSize(jpg)).toEqual({ width: 256, height: 50 });
    expect(readImageSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('imports into assets/backgrounds, persists, and undoes', async () => {
    const store = new MemoryProjectStore();
    const s = await createProject(store, 'W');
    await importBackgroundInSession(s, 'world', 'C:\\x\\map.png', png(400, 200));
    const bg = s.rootMap.background!;
    expect(bg.file).toBe('assets/backgrounds/map.png');
    expect(bg).toMatchObject({ widthCells: 100, heightCells: 50 });
    expect(store.binaries.has(bg.file)).toBe(true);
    expect((await openProject(store)).rootMap.background).toEqual(bg);
    undoActive(s, 'world');
    expect(s.rootMap.background).toBeUndefined();
    redoActive(s, 'world');
    expect(s.rootMap.background).toEqual(bg);
  });

  it('rescales keeping aspect ratio, undoable', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    await importBackgroundInSession(s, 'world', 'a.png', png(400, 200));
    await scaleBackgroundInSession(s, 'world', 40);
    expect(s.rootMap.background).toMatchObject({ widthCells: 40, heightCells: 20 });
    undoActive(s, 'world');
    expect(s.rootMap.background).toMatchObject({ widthCells: 100, heightCells: 50 });
  });

  it('rejects non-images without changing the map', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    await expect(
      importBackgroundInSession(s, 'world', 'a.txt', new Uint8Array(30)),
    ).rejects.toThrow();
    expect(s.rootMap.background).toBeUndefined();
  });
});
