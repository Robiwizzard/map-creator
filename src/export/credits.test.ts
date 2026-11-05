import { describe, expect, it } from 'vitest';
import { buildLibrary } from '../assets/library';
import { MemoryProjectStore } from '../model/projectStore';
import { createProject } from '../model/projectIO';
import { createMap } from '../model/mapActions';
import type { Layer, MapDoc, MapObject } from '../model/types';
import { collectCredits, formatCredits, licenseUrl } from './credits';

const entry = (id: string, license: string, author: string) => ({
  id,
  file: `${id}.png`,
  category: 'object',
  tags: [],
  footprint: [1, 1],
  pxPerCell: 64,
  license,
  author,
  source: `https://example.com/${author}`,
});
const library = buildLibrary([
  {
    origin: 'project',
    path: 'x/manifest.json',
    dir: 'x',
    text: JSON.stringify([
      entry('a-cc0', 'CC0-1.0', 'Zed'),
      entry('b-by', 'CC-BY-4.0', 'Ann'),
      entry('c-nc', 'CC-BY-NC-4.0', 'Bob'),
      entry('d-gm', 'CC-BY-4.0', 'Gus'),
    ]),
  },
]);

const obj = (id: string, assetId: string, visibility: 'gm' | 'player'): MapObject => ({
  id,
  assetId,
  pos: [0, 0],
  rotation: 0,
  scale: 1,
  flip: { x: false, y: false },
  visibility,
  layerId: 'objects',
});

async function map(): Promise<MapDoc> {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  const layers = doc.levels[0].layers;
  const objects = layers.find((l) => l.type === 'objects') as Layer;
  objects.objects = [
    obj('1', 'a-cc0', 'player'),
    obj('2', 'c-nc', 'player'),
    obj('3', 'd-gm', 'gm'),
  ];
  const floor = layers.find((l) => l.type === 'floor') as Layer;
  floor.cells = { '0,0': { fill: { assetId: 'b-by' } }, '1,0': { fill: { color: '#fff' } } };
  return doc;
}

describe('credits', () => {
  it('groups by license then author and adds the NC notice', async () => {
    const credits = collectCredits(await map(), library, { includeGm: true });
    expect(credits.map((c) => [c.license, c.author])).toEqual([
      ['CC-BY-4.0', 'Ann'],
      ['CC-BY-4.0', 'Gus'],
      ['CC-BY-NC-4.0', 'Bob'],
      ['CC0-1.0', 'Zed'],
    ]);
    const md = formatCredits(credits);
    expect(md).toContain('[CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)');
    expect(md).toContain('[CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/)');
    expect(md).toContain('https://creativecommons.org/licenses/by-nc/4.0/');
    expect(md).toContain('may only be used non-commercially');
  });

  it('excludes GM-only objects and layers when includeGm is false', async () => {
    const doc = await map();
    const credits = collectCredits(doc, library, { includeGm: false });
    expect(credits.flatMap((c) => c.assetIds)).toEqual(['b-by', 'c-nc', 'a-cc0']);
    doc.levels[0].layers.find((l) => l.type === 'objects')!.visibility = 'gm';
    const ids = collectCredits(doc, library, { includeGm: false }).flatMap((c) => c.assetIds);
    expect(ids).toEqual(['b-by']);
  });

  it('credits only player-visible marker icons when includeGm is false', async () => {
    const doc = await map();
    doc.levels[0].layers.find((l) => l.type === 'objects')!.objects = [];
    doc.levels[0].layers.find((l) => l.type === 'floor')!.cells = {};
    doc.markers = [
      { id: 'm1', pos: [0, 0], icon: 'a-cc0', visibility: 'player' },
      { id: 'm2', pos: [1, 0], icon: 'd-gm', visibility: 'gm' },
    ];
    const ids = () => collectCredits(doc, library, { includeGm: false }).flatMap((c) => c.assetIds);
    expect(ids()).toEqual(['a-cc0']);
    const markersLayer = doc.levels[0].layers.find((l) => l.type === 'markers');
    if (markersLayer) markersLayer.visibility = 'gm';
    else
      doc.levels[0].layers.push({
        id: 'markers',
        type: 'markers',
        visibility: 'gm',
      } as unknown as Layer);
    expect(ids()).toEqual([]);
    expect(
      collectCredits(doc, library, { includeGm: true })
        .flatMap((c) => c.assetIds)
        .sort(),
    ).toEqual(['a-cc0', 'd-gm']);
  });

  it('has no NC notice without NC assets and maps license URLs', async () => {
    const doc = await map();
    doc.levels[0].layers.find((l) => l.type === 'objects')!.objects!.splice(1, 1);
    expect(formatCredits(collectCredits(doc, library, { includeGm: true }))).not.toContain(
      'non-commercially',
    );
    expect(licenseUrl('user-supplied')).toBeUndefined();
  });
});
