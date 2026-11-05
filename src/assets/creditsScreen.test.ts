import { describe, expect, it } from 'vitest';
import { buildLibrary, loadAssetLibrary } from './library';
import { buildCreditsScreen } from './creditsScreen';
import { MemoryProjectStore } from '../model/projectStore';
import { createProject } from '../model/projectIO';
import { createMap } from '../model/mapActions';
import { exportLeafletNote } from '../export/leafletNote';
import type { Layer, MapObject } from '../model/types';

const entry = (id: string, license: string, author: string, source: string) => ({
  id,
  file: 'x.png',
  category: 'object',
  tags: id.startsWith('icons/') ? ['marker-icon'] : [],
  footprint: [1, 1],
  pxPerCell: 64,
  license,
  author,
  source,
});

// Test-only fixture packs: no real art.
const pack = (origin: 'shipped' | 'project', dir: string, ...e: ReturnType<typeof entry>[]) => ({
  origin,
  path: `${dir}/manifest.json`,
  dir,
  text: JSON.stringify(e),
});
const fixture = buildLibrary([
  pack('shipped', 'p/zero', entry('zero/a', 'CC0-1.0', 'Zero Author', 'https://example.test/zero')),
  pack('shipped', 'p/by', entry('by/a', 'CC-BY-4.0', 'By Author', 'https://example.test/by')),
  pack('shipped', 'p/nc', entry('nc/a', 'CC-BY-NC-4.0', 'Nc Author', 'https://example.test/nc')),
  pack(
    'shipped',
    'p/icons',
    entry('icons/pin', 'CC-BY-3.0', 'Icon Author', 'https://example.test/icon'),
  ),
  pack('project', 'assets/mine', entry('mine/a', 'user-supplied', 'My Own Name', '')),
]);

const obj = (id: string, assetId: string): MapObject => ({
  id,
  assetId,
  pos: [0, 0],
  rotation: 0,
  scale: 1,
  flip: { x: false, y: false },
  visibility: 'player',
  layerId: 'objects',
});

describe('credits screen', () => {
  it('groups shipped assets by author then license, skipping project assets', () => {
    const tree = buildCreditsScreen(fixture);
    expect(tree.map((a) => a.author)).toEqual([
      'By Author',
      'Icon Author',
      'Nc Author',
      'Zero Author',
    ]);
    const nc = tree.find((a) => a.author === 'Nc Author')!;
    expect(nc.licenses[0]).toMatchObject({ license: 'CC-BY-NC-4.0', assetCount: 1 });
    expect(nc.licenses[0].packs[0]).toEqual({
      pack: 'p/nc',
      sources: ['https://example.test/nc'],
      assetIds: ['nc/a'],
    });
  });

  it('lists every shipped manifest entry', async () => {
    const lib = await loadAssetLibrary();
    const shipped = [...lib.assets.values()].filter((a) => a.origin === 'shipped');
    expect(shipped.length).toBeGreaterThan(0);
    const listed = buildCreditsScreen(lib).flatMap((a) =>
      a.licenses.flatMap((l) => l.packs.flatMap((p) => p.assetIds)),
    );
    expect(listed.sort()).toEqual(shipped.map((a) => a.id).sort());
    for (const a of buildCreditsScreen(lib)) {
      expect(a.assetCount).toBe(
        a.licenses.reduce((n, l) => n + l.packs.reduce((m, p) => m + p.assetIds.length, 0), 0),
      );
    }
  });
});

describe('mixed-source export credits', () => {
  it('credits every pack with its license, the NC notice and the BYO author', async () => {
    const store = new MemoryProjectStore();
    const s = await createProject(store, 'W');
    const ref = await createMap(s, { name: 'Mixed', kind: 'battlemap', parent: 'world' });
    const doc = s.maps.get(ref.id)!;
    const objects = doc.levels[0].layers.find((l) => l.type === 'objects') as Layer;
    objects.objects = [obj('1', 'zero/a'), obj('2', 'by/a'), obj('3', 'nc/a'), obj('4', 'mine/a')];
    doc.markers = [{ id: 'm', pos: [1, 1], icon: 'icons/pin', visibility: 'player' }];
    await exportLeafletNote({
      project: s.project,
      map: doc,
      store,
      outStore: store,
      notesFolder: 'n',
      rasterize: async () => new Uint8Array([1]),
      library: fixture,
    });
    const md = await store.readText('n/Mixed.md');
    expect(md).toContain('### [CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/)');
    expect(md).toContain('- Zero Author');
    expect(md).toContain('### [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)');
    expect(md).toContain('- By Author');
    expect(md).toContain('### [CC-BY-NC-4.0](https://creativecommons.org/licenses/by-nc/4.0/)');
    expect(md).toContain('- Nc Author');
    expect(md).toContain('### [CC-BY-3.0](https://creativecommons.org/licenses/by/3.0/)');
    expect(md).toContain('- Icon Author');
    expect(md).toContain('### user-supplied\n\n- My Own Name');
    expect(md).toContain('may only be used non-commercially');
  });
});
