import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from './projectStore';
import { createProject } from './projectIO';
import { addMap, buildTree, deleteMap, renameMap, slugify } from './tree';
import { createMap, deleteMapInSession, loadMap, renameMapInSession } from './mapActions';
import type { MapDoc, Project } from './types';

const base = (): Project => ({
  version: 1,
  name: 'P',
  rootMap: 'world',
  maps: [{ id: 'world', kind: 'world', file: 'maps/world.json', name: 'P' }],
  grid: { type: 'square', size: 5, unit: 'ft' },
});

describe('tree operations', () => {
  it('slugifies and adds a child with a stable id, suffixing on collision', () => {
    expect(slugify('Ye Olde Inn!')).toBe('ye-olde-inn');
    const a = addMap(base(), { name: 'Tavern', kind: 'battlemap', parent: 'world' });
    expect(a.ref).toMatchObject({ id: 'tavern', kind: 'battlemap', parent: 'world' });
    expect(a.ref.file).toBe('maps/battlemap-tavern.json');
    const b = addMap(a.project, { name: 'Tavern', kind: 'settlement', parent: 'tavern' });
    expect(b.ref.id).not.toBe('tavern');
    expect(b.ref.id.startsWith('tavern-')).toBe(true);
    expect(b.project.maps).toHaveLength(3);
  });

  it('renames only the display name', () => {
    const a = addMap(base(), { name: 'Tavern', kind: 'battlemap', parent: 'world' });
    const p = renameMap(a.project, 'tavern', 'Inn');
    const ref = p.maps.find((m) => m.id === 'tavern')!;
    expect(ref).toMatchObject({ id: 'tavern', name: 'Inn', file: 'maps/battlemap-tavern.json' });
  });

  it('deletes with re-parenting and marker un-linking; root is protected', () => {
    let p = addMap(base(), { name: 'Town', kind: 'settlement', parent: 'world' }).project;
    p = addMap(p, { name: 'Inn', kind: 'battlemap', parent: 'town' }).project;
    const doc = (id: string, target?: string): MapDoc => ({
      version: 1,
      id,
      kind: 'world',
      name: id,
      parentChangedAt: null,
      grid: p.grid,
      levels: [],
      markers: [{ id: 'm', pos: [0, 0], target, visibility: 'gm' }],
    });
    const docs = [doc('world', 'town'), doc('inn', 'inn')];
    const r = deleteMap(p, docs, 'town');
    expect(r.project.maps.map((m) => m.id)).toEqual(['world', 'inn']);
    expect(r.project.maps.find((m) => m.id === 'inn')!.parent).toBe('world');
    expect(r.docs.find((d) => d.id === 'world')!.markers[0].target).toBeNull();
    expect(r.docs.find((d) => d.id === 'inn')!.markers[0].target).toBe('inn');
    expect(() => deleteMap(p, docs, 'world')).toThrow();
  });

  it('builds a tree by parent', () => {
    let p = addMap(base(), { name: 'Town', kind: 'settlement', parent: 'world' }).project;
    p = addMap(p, { name: 'Inn', kind: 'battlemap', parent: 'town' }).project;
    const [root] = buildTree(p);
    expect(root.ref.id).toBe('world');
    expect(root.children[0].children[0].ref.id).toBe('inn');
  });
});

describe('session map actions', () => {
  it('creates, renames, deletes files and persists', async () => {
    const store = new MemoryProjectStore();
    const s = await createProject(store, 'W');
    const town = await createMap(s, { name: 'Town', kind: 'settlement', parent: 'world' });
    expect(store.files.has('maps/settlement-town.json')).toBe(true);
    await renameMapInSession(s, town.id, 'Big Town');
    expect(JSON.parse(store.files.get('maps/settlement-town.json')!).name).toBe('Big Town');
    expect(JSON.parse(store.files.get('project.json')!).maps[1].name).toBe('Big Town');
    s.rootMap.markers.push({ id: 'm', pos: [1, 1], target: town.id, visibility: 'gm' });
    await deleteMapInSession(s, town.id);
    expect(store.files.has('maps/settlement-town.json')).toBe(false);
    expect(JSON.parse(store.files.get('maps/world.json')!).markers[0].target).toBeNull();
    expect((await loadMap(s, 'world')).id).toBe('world');
  });
});
