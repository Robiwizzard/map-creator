import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from './projectStore';
import { createProject, openProject } from './projectIO';
import { createMap, undoActive, redoActive } from './mapActions';
import {
  addLayerInSession,
  baseLayers,
  ensureLayers,
  deleteLayerCommand,
  moveLayerCommand,
  renameLayerCommand,
  runLayerCommand,
  setLayerVisibilityCommand,
  setLayerVisibleCommand,
  targetLayer,
} from './layers';
import type { MapDoc } from './types';

const ids = (s: { rootMap: { levels: { layers: { id: string }[] }[] } }) =>
  s.rootMap.levels[0].layers.map((l) => l.id);
const WORLD = [
  'background',
  'terrain',
  'water',
  'borders',
  'roads',
  'symbols',
  'labels',
  'markers',
  'gm-notes',
];
const SETTLEMENT = [
  'background',
  'water',
  'streets',
  'blocks',
  'walls',
  'landmarks',
  'symbols',
  'labels',
  'markers',
  'gm-notes',
];

describe('layers', () => {
  it('adds the terrain, water, borders and roads layers to a continent saved without them', () => {
    const doc = {
      kind: 'continent',
      levels: [
        {
          id: 'ground',
          name: 'Ground',
          layers: ['background', 'symbols', 'labels', 'markers', 'gm-notes'].map((id) => ({
            id,
            name: id,
            type: id,
            base: true,
            visible: true,
            visibility: 'player',
          })),
        },
      ],
    } as unknown as MapDoc;
    ensureLayers(doc);
    expect(doc.levels[0].layers.map((l) => l.id)).toEqual(WORLD);
  });

  it('creates base layers per kind with default visibility', async () => {
    expect(baseLayers('battlemap').map((l) => l.id)).toEqual([
      'floor',
      'walls',
      'objects',
      'lights',
      'markers',
      'gm-notes',
    ]);
    expect(baseLayers('continent').map((l) => l.id)).toEqual(WORLD);
    expect(baseLayers('world').map((l) => l.id)).toEqual(WORLD);
    expect(baseLayers('settlement').map((l) => l.id)).toEqual(SETTLEMENT);
    const layers = baseLayers('battlemap');
    expect(layers.find((l) => l.id === 'gm-notes')!.visibility).toBe('gm');
    expect(layers.filter((l) => l.id !== 'gm-notes').every((l) => l.visibility === 'player')).toBe(
      true,
    );
    expect(layers.every((l) => l.visible && l.base)).toBe(true);

    const s = await createProject(new MemoryProjectStore(), 'W');
    expect(ids(s)).toEqual(WORLD);
    const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
    expect(s.maps.get(ref.id)!.levels[0].layers).toHaveLength(6);
  });

  it('rejects deleting, renaming or moving a base layer', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    const doc = s.rootMap;
    expect(() => deleteLayerCommand(s, doc, 'symbols')).toThrow();
    expect(() => renameLayerCommand(s, doc, 'symbols', 'x')).toThrow();
    expect(() => moveLayerCommand(s, doc, 'symbols', 0)).toThrow();
  });

  it('adds, renames, deletes custom layers and undoes them', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    const id = await addLayerInSession(s, 'world', 'Roads', { index: 2 });
    expect(ids(s)).toEqual([...WORLD.slice(0, 2), id, ...WORLD.slice(2)]);
    await runLayerCommand(s, 'world', (d) => renameLayerCommand(s, d, id, 'Trails'));
    expect(s.rootMap.levels[0].layers[2].name).toBe('Trails');
    await runLayerCommand(s, 'world', (d) => deleteLayerCommand(s, d, id));
    expect(ids(s)).not.toContain(id);
    undoActive(s, 'world');
    expect(ids(s)).toContain(id);
    undoActive(s, 'world');
    undoActive(s, 'world');
    expect(ids(s)).not.toContain(id);
    redoActive(s, 'world');
    expect(ids(s)).toContain(id);
  });

  it('reorder keeps base-layer relative order, and persists', async () => {
    const store = new MemoryProjectStore();
    const s = await createProject(store, 'W');
    const a = await addLayerInSession(s, 'world', 'A');
    const b = await addLayerInSession(s, 'world', 'B');
    await runLayerCommand(s, 'world', (d) => moveLayerCommand(s, d, a, 0));
    await runLayerCommand(s, 'world', (d) => moveLayerCommand(s, d, b, 3));
    const order = ids(s);
    expect(order.indexOf(a)).toBe(0);
    expect(order.indexOf(b)).toBe(3);
    expect(order.filter((i) => i !== a && i !== b)).toEqual(WORLD);
    expect(ids(await openProject(store))).toEqual(order);
  });

  it('toggles visible and visibility, undoable', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    await runLayerCommand(s, 'world', (d) => setLayerVisibleCommand(s, d, 'symbols', false));
    await runLayerCommand(s, 'world', (d) => setLayerVisibilityCommand(s, d, 'labels', 'gm'));
    const get = (i: string) => s.rootMap.levels[0].layers.find((l) => l.id === i)!;
    expect(get('symbols').visible).toBe(false);
    expect(get('labels').visibility).toBe('gm');
    undoActive(s, 'world');
    undoActive(s, 'world');
    expect(get('symbols').visible).toBe(true);
    expect(get('labels').visibility).toBe('player');
  });

  it('targetLayer uses the active layer when compatible, else the base layer', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    const id = await addLayerInSession(s, 'world', 'Mine');
    const level = s.rootMap.levels[0];
    expect(targetLayer(level, id, 'symbols').id).toBe(id);
    expect(targetLayer(level, 'symbols', 'symbols').id).toBe('symbols');
    expect(targetLayer(level, 'labels', 'symbols').id).toBe('symbols');
    expect(targetLayer(level, undefined, 'markers').id).toBe('markers');
  });

  it('fills base layers on old maps with empty layers', async () => {
    const store = new MemoryProjectStore();
    const s = await createProject(store, 'W');
    s.rootMap.levels[0].layers = [];
    s.markDirty('world');
    await s.save();
    expect(ids(await openProject(store))).toContain('gm-notes');
  });
});
