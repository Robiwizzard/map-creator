import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from './projectStore';
import { ProjectError, createProject, openProject, serialize } from './projectIO';
import { clearLastProject, getLastProject, setLastProject } from './lastProject';

describe('project I/O', () => {
  it('creates the §2.2 layout', async () => {
    const store = new MemoryProjectStore();
    await createProject(store, 'My World');
    expect([...store.files.keys()].sort()).toEqual(['maps/world.json', 'project.json']);
    for (const d of ['assets', 'exports', 'snapshots', 'maps'])
      expect(store.dirs.has(d)).toBe(true);
    const project = JSON.parse(store.files.get('project.json')!);
    expect(project).toMatchObject({ version: 1, name: 'My World', rootMap: 'world' });
    expect(project.maps[0]).toMatchObject({ id: 'world', kind: 'world', file: 'maps/world.json' });
  });

  it('round-trips create -> edit -> save -> load with deep equality', async () => {
    const store = new MemoryProjectStore();
    const a = await createProject(store, 'My World');
    a.rootMap.markers.push({ id: 'm1', pos: [12, 8.5], label: 'X', visibility: 'player' });
    a.markDirty('world');
    await a.save();
    const b = await openProject(store);
    expect(b.project).toEqual(a.project);
    expect(b.rootMap).toEqual(a.rootMap);
    expect(a.dirty.size).toBe(0);
  });

  it('writes only dirty maps and formats JSON with stable key order', async () => {
    const store = new MemoryProjectStore();
    const s = await createProject(store, 'W');
    const before = store.files.get('maps/world.json')!;
    store.files.set('maps/world.json', 'sentinel');
    await s.save();
    expect(store.files.get('maps/world.json')).toBe('sentinel');
    expect(
      before.startsWith('{\n  "version": 1,\n  "id": "world",\n  "kind": "world",\n  "name"'),
    ).toBe(true);
    expect(serialize({ b: 1, a: 2 })).toBe('{\n  "a": 2,\n  "b": 1\n}\n');
  });

  it('gives a clear error for higher or unknown versions', async () => {
    const store = new MemoryProjectStore();
    await createProject(store, 'W');
    store.files.set('project.json', JSON.stringify({ version: 2 }));
    await expect(openProject(store)).rejects.toThrow(ProjectError);
    await expect(openProject(store)).rejects.toThrow(/Update Map Creator/);
    store.files.set('project.json', JSON.stringify({ name: 'x' }));
    await expect(openProject(store)).rejects.toThrow(/unknown version/);
  });

  it('remembers the last project', () => {
    const mem = new Map<string, string>();
    const kv = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
    expect(getLastProject(kv)).toBeNull();
    setLastProject(kv, 'D:/W');
    expect(getLastProject(kv)).toBe('D:/W');
    clearLastProject(kv);
    expect(getLastProject(kv)).toBeNull();
  });
});
