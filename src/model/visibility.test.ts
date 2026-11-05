import { describe, expect, it } from 'vitest';
import { breadcrumbs, filterForPlayer, parseTarget } from './visibility';
import type { Layer, MapDoc, Project } from './types';

const layer = (id: string, visibility: 'gm' | 'player', extra: Partial<Layer> = {}): Layer => ({
  id,
  name: id,
  type: 'custom',
  base: false,
  visible: true,
  visibility,
  ...extra,
});

const wall = (id: string, visibility: 'gm' | 'player') => ({
  id,
  points: [
    [0, 0],
    [1, 0],
  ] as [number, number][],
  closed: false,
  thickness: 0.1,
  style: 'solid' as const,
  visibility,
});

const doc = (): MapDoc => ({
  version: 1,
  id: 'm',
  kind: 'battlemap',
  name: 'M',
  parentChangedAt: null,
  grid: { type: 'square', size: 5, unit: 'ft' },
  markers: [
    { id: 'm1', pos: [0, 0], visibility: 'player' },
    { id: 'm2', pos: [1, 1], visibility: 'gm' },
  ],
  levels: [
    {
      id: 'l',
      name: 'L',
      layers: [
        layer('gmLayer', 'gm', { objects: [] }),
        layer('walls', 'player', {
          type: 'walls',
          walls: [wall('w1', 'player'), wall('w2', 'gm')],
          openings: [
            {
              id: 'o1',
              wallId: 'w1',
              segment: 0,
              t: 0.5,
              width: 1,
              kind: 'door',
              visibility: 'player',
            },
            {
              id: 'o2',
              wallId: 'w1',
              segment: 0,
              t: 0.2,
              width: 1,
              kind: 'secret-door',
              visibility: 'gm',
            },
            {
              id: 'o3',
              wallId: 'w2',
              segment: 0,
              t: 0.5,
              width: 1,
              kind: 'door',
              visibility: 'player',
            },
          ],
        }),
        layer('items', 'player', {
          objects: [
            {
              id: 'a',
              assetId: 'x',
              pos: [0, 0],
              rotation: 0,
              scale: 1,
              flip: { x: false, y: false },
              visibility: 'player',
              layerId: 'items',
            },
            {
              id: 'b',
              assetId: 'x',
              pos: [0, 0],
              rotation: 0,
              scale: 1,
              flip: { x: false, y: false },
              visibility: 'gm',
              layerId: 'items',
            },
          ],
          lights: [
            { id: 'p', pos: [0, 0], radius: 1, color: '#fff', intensity: 1, visibility: 'player' },
            { id: 'q', pos: [0, 0], radius: 1, color: '#fff', intensity: 1, visibility: 'gm' },
          ],
          notes: [{ id: 'n', pos: [0, 0], text: 't', visibility: 'gm' }],
        }),
      ],
    },
  ],
});

describe('filterForPlayer', () => {
  it('removes every gm item and layer, keeps player items', () => {
    const src = doc();
    const out = filterForPlayer(src);
    const layers = out.levels[0].layers;
    expect(layers.map((l) => l.id)).toEqual(['walls', 'items']);
    expect(layers[0].walls?.map((w) => w.id)).toEqual(['w1']);
    expect(layers[0].openings?.map((o) => o.id)).toEqual(['o1']);
    expect(layers[1].objects?.map((o) => o.id)).toEqual(['a']);
    expect(layers[1].lights?.map((o) => o.id)).toEqual(['p']);
    expect(layers[1].notes).toEqual([]);
    expect(out.markers.map((m) => m.id)).toEqual(['m1']);
  });

  it('drops all markers when a markers layer is gm', () => {
    const src = doc();
    src.levels[0].layers.push(layer('markers', 'gm', { type: 'markers', base: true }));
    expect(filterForPlayer(src).markers).toEqual([]);
  });

  it('does not modify its input', () => {
    const src = doc();
    filterForPlayer(src);
    expect(src).toEqual(doc());
  });
});

describe('breadcrumbs', () => {
  const project: Project = {
    version: 1,
    name: 'P',
    rootMap: 'w',
    grid: { type: 'square', size: 5, unit: 'ft' },
    maps: [
      { id: 'w', kind: 'world', file: 'w', name: 'World' },
      { id: 'c', kind: 'continent', parent: 'w', file: 'c', name: 'C' },
      { id: 't', kind: 'settlement', parent: 'c', file: 't', name: 'T' },
    ],
  };
  it('returns the chain from the root', () => {
    expect(breadcrumbs(project, 't').map((m) => m.id)).toEqual(['w', 'c', 't']);
    expect(breadcrumbs(project, 'w').map((m) => m.id)).toEqual(['w']);
    expect(breadcrumbs(project, 'nope')).toEqual([]);
  });
  it('parses targets', () => {
    expect(parseTarget('a#b')).toEqual({ mapId: 'a', levelId: 'b' });
    expect(parseTarget('a')).toEqual({ mapId: 'a', levelId: undefined });
  });
});
