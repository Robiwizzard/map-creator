import { afterEach, describe, expect, it, vi } from 'vitest';
import { History, type Command } from './commands';
import { Autosaver } from './autosave';
import { MemoryProjectStore } from './projectStore';
import { createProject } from './projectIO';
import {
  createMap,
  redoActive,
  undoActive,
  renameMapInSession,
  deleteMapInSession,
  setGridInSession,
} from './mapActions';
import { snapshotName, takeSnapshot } from './snapshot';
import type { MapDoc } from './types';

const addMarker = (doc: MapDoc, id: string): Command => ({
  label: `add ${id}`,
  do: () => void doc.markers.push({ id, pos: [1, 1], visibility: 'gm' }),
  undo: () => void doc.markers.pop(),
});

describe('History', () => {
  it('undo-all restores the original, redo restores the final state', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    const doc = s.rootMap;
    const original = structuredClone(doc);
    const h = new History();
    ['a', 'b', 'c'].forEach((id) => h.execute(addMarker(doc, id)));
    const final = structuredClone(doc);
    while (h.canUndo) h.undo();
    expect(doc).toEqual(original);
    while (h.canRedo) h.redo();
    expect(doc).toEqual(final);
  });

  it('a new command after undo clears redo', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    const h = new History();
    h.execute(addMarker(s.rootMap, 'a'));
    h.undo();
    expect(h.canRedo).toBe(true);
    h.execute(addMarker(s.rootMap, 'b'));
    expect(h.canRedo).toBe(false);
  });

  it('caps at 200 entries', () => {
    const h = new History();
    for (let i = 0; i < 250; i++) h.execute({ label: 'x', do() {}, undo() {} });
    let n = 0;
    while (h.undo()) n++;
    expect(n).toBe(200);
  });

  it('keeps separate history per map', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    const town = await createMap(s, { name: 'Town', kind: 'settlement', parent: 'world' });
    await renameMapInSession(s, 'world', 'Earth');
    await renameMapInSession(s, town.id, 'Big');
    undoActive(s, town.id);
    expect(s.maps.get(town.id)!.name).toBe('Town');
    expect(s.maps.get('world')!.name).toBe('Earth');
    redoActive(s, town.id);
    expect(s.maps.get(town.id)!.name).toBe('Big');
  });

  it('undoes and redoes map create and delete', async () => {
    const store = new MemoryProjectStore();
    const s = await createProject(store, 'W');
    const town = await createMap(s, { name: 'Town', kind: 'settlement', parent: 'world' });
    await deleteMapInSession(s, town.id);
    expect(s.project.maps).toHaveLength(1);
    undoActive(s, 'world');
    expect(s.project.maps).toHaveLength(2);
    expect(s.maps.has(town.id)).toBe(true);
    await s.save();
    expect(store.files.has(town.file)).toBe(true);
    undoActive(s, 'world');
    expect(s.project.maps).toHaveLength(1);
    await s.save();
    expect(store.files.has(town.file)).toBe(false);
  });
});

describe('project-level undo leaves other maps alone', () => {
  it('undoing a create keeps another map rename', async () => {
    const store = new MemoryProjectStore();
    const s = await createProject(store, 'W');
    const town = await createMap(s, { name: 'Town', kind: 'settlement', parent: 'world' });
    await renameMapInSession(s, 'world', 'Earth');
    undoActive(s, town.id);
    expect(s.project.maps.map((m) => m.id)).toEqual(['world']);
    expect(s.project.maps[0].name).toBe('Earth');
    await s.save();
    expect(s.maps.get('world')!.name).toBe('Earth');
    expect(JSON.stringify([...store.files.values()])).not.toContain('"name":"W"');
  });

  it('undoing a delete keeps edits on the linking map and restores its link', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    const town = await createMap(s, { name: 'Town', kind: 'settlement', parent: 'world' });
    const world = s.maps.get('world')!;
    world.markers.push({ id: 'm1', pos: [1, 1], target: town.id, visibility: 'gm' });
    await deleteMapInSession(s, town.id);
    expect(s.maps.get('world')).toBe(world);
    expect(world.markers[0].target).toBeNull();
    await renameMapInSession(s, 'world', 'Earth');
    undoActive(s, 'ghost');
    expect(s.project.maps.map((m) => m.id)).toEqual(['world', town.id]);
    expect(s.maps.get('world')).toBe(world);
    expect(world.name).toBe('Earth');
    expect(s.project.maps[0].name).toBe('Earth');
    expect(world.markers[0].target).toBe(town.id);
  });
});

describe('Autosaver', () => {
  afterEach(() => vi.useRealTimers());

  it('saves 2 s after the last change, debounced', async () => {
    vi.useFakeTimers();
    const store = new MemoryProjectStore();
    const s = await createProject(store, 'W');
    const a = new Autosaver(s);
    s.rootMap.name = 'One';
    s.markDirty('world');
    expect(a.status).toBe('unsaved');
    await vi.advanceTimersByTimeAsync(1500);
    s.rootMap.name = 'Two';
    s.markDirty('world');
    await vi.advanceTimersByTimeAsync(1500);
    expect(JSON.parse(store.files.get('maps/world.json')!).name).toBe('W');
    await vi.advanceTimersByTimeAsync(600);
    expect(JSON.parse(store.files.get('maps/world.json')!).name).toBe('Two');
    expect(a.status).toBe('saved');
  });

  it('flush saves immediately (app close)', async () => {
    vi.useFakeTimers();
    const store = new MemoryProjectStore();
    const s = await createProject(store, 'W');
    const a = new Autosaver(s);
    s.rootMap.name = 'Z';
    s.markDirty('world');
    await a.flush();
    expect(JSON.parse(store.files.get('maps/world.json')!).name).toBe('Z');
    expect(a.status).toBe('saved');
  });
});

describe('snapshot', () => {
  it('formats the folder name and copies project.json and maps/', async () => {
    expect(snapshotName(new Date(2026, 10, 5, 9, 3, 7))).toBe('2026-11-05_09-03-07');
    const store = new MemoryProjectStore();
    const s = await createProject(store, 'W');
    await createMap(s, { name: 'Town', kind: 'settlement', parent: 'world' });
    const name = await takeSnapshot(store, new Date(2026, 10, 5, 9, 3, 7));
    const root = `snapshots/${name}`;
    expect(store.files.get(`${root}/project.json`)).toBe(store.files.get('project.json'));
    expect(store.files.get(`${root}/maps/world.json`)).toBe(store.files.get('maps/world.json'));
    expect(store.files.has(`${root}/maps/settlement-town.json`)).toBe(true);
  });
});

describe('grid settings', () => {
  it('new maps default to the project grid (settlements: 10 m) and grid changes undo', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    const town = await createMap(s, { name: 'Town', kind: 'battlemap', parent: 'world' });
    const plan = await createMap(s, { name: 'Plan', kind: 'settlement', parent: 'world' });
    expect(s.maps.get(plan.id)!.grid).toEqual({ type: 'square', size: 10, unit: 'm' });
    expect(s.maps.get(town.id)!.grid).toEqual(s.project.grid);
    await setGridInSession(s, town.id, { type: 'hex-flat', size: 1, unit: 'mi', overlay: false });
    expect(s.maps.get(town.id)!.grid).toEqual({
      type: 'hex-flat',
      size: 1,
      unit: 'mi',
      overlay: false,
    });
    undoActive(s, town.id);
    expect(s.maps.get(town.id)!.grid).toEqual(s.project.grid);
    redoActive(s, town.id);
    expect(s.maps.get(town.id)!.grid.type).toBe('hex-flat');
  });
});
