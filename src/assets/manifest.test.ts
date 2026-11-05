import { describe, expect, it } from 'vitest';
import { parseManifest } from './manifest';
import { buildLibrary, projectManifestSources, searchAssets } from './library';
import { MemoryProjectStore } from '../model/projectStore';

const entry = (over: Record<string, unknown> = {}) => ({
  id: 'test/a',
  file: 'a.png',
  category: 'object',
  tags: ['table'],
  biomes: ['any'],
  cultures: ['generic'],
  footprint: [1, 1],
  pxPerCell: 70,
  variants: [],
  license: 'CC0-1.0',
  author: 'Me',
  source: '',
  ...over,
});
const text = (...e: unknown[]) => JSON.stringify({ assets: e });

describe('parseManifest', () => {
  it('accepts a valid entry', () => {
    const r = parseManifest(text(entry()), 'm.json');
    expect(r.warnings).toEqual([]);
    expect(r.entries[0]).toMatchObject({ id: 'test/a', footprint: [1, 1], pxPerCell: 70 });
  });
  it('rejects a missing license', () => {
    const r = parseManifest(text(entry({ license: undefined })), 'm.json');
    expect(r.entries).toEqual([]);
    expect(r.warnings).toEqual([{ code: 'missingLicense', manifest: 'm.json', id: 'test/a' }]);
  });
  it('rejects a missing author', () => {
    const r = parseManifest(text(entry({ author: '  ' })), 'm.json');
    expect(r.entries).toEqual([]);
    expect(r.warnings[0].code).toBe('missingAuthor');
  });
  it('rejects bad json and bad category', () => {
    expect(parseManifest('nope', 'm.json').warnings[0].code).toBe('invalid');
    expect(parseManifest(text(entry({ category: 'cake' })), 'm.json').warnings[0]).toMatchObject({
      code: 'invalid',
      field: 'category',
    });
  });
});

describe('library', () => {
  it('first duplicate id wins and warns', () => {
    const lib = buildLibrary([
      { origin: 'shipped', path: 'a/m.json', dir: 'a', text: text(entry({ author: 'First' })) },
      { origin: 'project', path: 'b/m.json', dir: 'b', text: text(entry({ author: 'Second' })) },
    ]);
    expect(lib.assets.size).toBe(1);
    expect(lib.assets.get('test/a')?.author).toBe('First');
    expect(lib.warnings).toEqual([{ code: 'duplicateId', manifest: 'b/m.json', id: 'test/a' }]);
  });
  it('finds project manifests at any depth', async () => {
    const store = new MemoryProjectStore();
    await store.writeText('assets/pack/manifest.json', text(entry({ id: 'user/pack/a' })));
    await store.writeText('assets/manifest.json', text(entry()));
    const src = await projectManifestSources(store);
    expect(src.map((s) => s.path).sort()).toEqual([
      'assets/manifest.json',
      'assets/pack/manifest.json',
    ]);
  });
  it('searches id and tags', () => {
    const lib = buildLibrary([
      {
        origin: 'shipped',
        path: 'm',
        dir: 'd',
        text: text(entry(), entry({ id: 'test/b', tags: ['tree'] })),
      },
    ]);
    const all = [...lib.assets.values()];
    expect(searchAssets(all, 'TREE').map((a) => a.id)).toEqual(['test/b']);
    expect(searchAssets(all, 'test/a').map((a) => a.id)).toEqual(['test/a']);
    expect(searchAssets(all, '')).toHaveLength(2);
  });
  it('loads the shipped dev placeholder pack without warnings', async () => {
    const { loadAssetLibrary } = await import('./library');
    const lib = await loadAssetLibrary();
    expect(lib.warnings).toEqual([]);
    expect(lib.assets.size).toBeGreaterThanOrEqual(5);
  });
});
