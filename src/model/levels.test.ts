import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from './projectStore';
import { createProject, openProject } from './projectIO';
import { createMap, loadMap, undoActive, redoActive } from './mapActions';
import {
  addLevelInSession,
  deleteLevelCommand,
  levelBelow,
  levelSlug,
  moveLevelCommand,
  renameLevelCommand,
  runLevelCommand,
} from './levels';

async function battle() {
  const store = new MemoryProjectStore();
  const s = await createProject(store, 'W');
  const ref = await createMap(s, { name: 'Tavern', kind: 'battlemap', parent: 'world' });
  return { store, s, id: ref.id, doc: s.maps.get(ref.id)! };
}
const ids = (d: { levels: { id: string }[] }) => d.levels.map((l) => l.id);

describe('levels', () => {
  it('slugs are stable and unique', () => {
    expect(levelSlug('Upper 1', [])).toBe('upper-1');
    expect(levelSlug('Cellar', ['cellar'])).toBe('cellar-2');
    expect(levelSlug('!!!', [])).toBe('level');
  });

  it('adds a level with base layers, undoable', async () => {
    const { s, id, doc } = await battle();
    const lid = await addLevelInSession(s, id, 'Upper 1');
    expect(lid).toBe('upper-1');
    expect(ids(doc)).toEqual(['ground', 'upper-1']);
    expect(doc.levels[1].layers.map((l) => l.id)).toEqual(doc.levels[0].layers.map((l) => l.id));
    undoActive(s, id);
    expect(ids(doc)).toEqual(['ground']);
    redoActive(s, id);
    expect(ids(doc)).toEqual(['ground', 'upper-1']);
  });

  it('rejects adding levels to non-battlemaps', async () => {
    const { s } = await battle();
    await expect(addLevelInSession(s, s.rootMap.id, 'X')).rejects.toThrow();
  });

  it('renames, reorders and deletes with undo; keeps the last level', async () => {
    const { s, id, doc } = await battle();
    await addLevelInSession(s, id, 'Upper');
    await addLevelInSession(s, id, 'Cellar', { index: 0 });
    expect(ids(doc)).toEqual(['cellar', 'ground', 'upper']);
    expect(levelBelow(doc, 'ground')!.id).toBe('cellar');
    expect(levelBelow(doc, 'cellar')).toBeUndefined();

    await runLevelCommand(s, id, (d) => renameLevelCommand(s, d, 'upper', 'Attic'));
    expect(doc.levels[2].name).toBe('Attic');
    expect(doc.levels[2].id).toBe('upper');
    undoActive(s, id);
    expect(doc.levels[2].name).toBe('Upper');

    await runLevelCommand(s, id, (d) => moveLevelCommand(s, d, 'upper', 0));
    expect(ids(doc)).toEqual(['upper', 'cellar', 'ground']);
    undoActive(s, id);
    expect(ids(doc)).toEqual(['cellar', 'ground', 'upper']);

    await runLevelCommand(s, id, (d) => deleteLevelCommand(s, d, 'ground'));
    expect(ids(doc)).toEqual(['cellar', 'upper']);
    undoActive(s, id);
    expect(ids(doc)).toEqual(['cellar', 'ground', 'upper']);

    await runLevelCommand(s, id, (d) => deleteLevelCommand(s, d, 'cellar'));
    await runLevelCommand(s, id, (d) => deleteLevelCommand(s, d, 'ground'));
    expect(() => deleteLevelCommand(s, doc, 'upper')).toThrow();
  });

  it('persists levels through save and reopen', async () => {
    const { store, s, id } = await battle();
    await addLevelInSession(s, id, 'Upper');
    await runLevelCommand(s, id, (d) => renameLevelCommand(s, d, 'upper', 'Loft'));
    const doc = await loadMap(await openProject(store), id);
    expect(doc.levels.map((l) => [l.id, l.name])).toEqual([
      ['ground', 'Ground'],
      ['upper', 'Loft'],
    ]);
  });
});
