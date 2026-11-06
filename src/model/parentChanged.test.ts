import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from './projectStore';
import { createProject, openProject } from './projectIO';
import { createMap, dismissParentChanged, loadMap, redoActive, undoActive } from './mapActions';
import { moveMarkersCommand, placeMarkerInSession } from './markers';
import { paintFloorCommand } from './floor';
import { affectedChildren } from './parentChanged';

async function setup() {
  const store = new MemoryProjectStore();
  const s = await createProject(store, 'W');
  const parent = await createMap(s, { name: 'Town', kind: 'battlemap', parent: 'world' });
  const child = await createMap(s, { name: 'Inn', kind: 'battlemap', parent: parent.id });
  const pdoc = await loadMap(s, parent.id);
  const mid = await placeMarkerInSession(s, parent.id, { pos: [20, 20], target: child.id });
  return { store, s, pdoc, parent, child, mid };
}

/** One painted floor cell at (x, y) on the Town map. */
const light = (s: Awaited<ReturnType<typeof setup>>['s'], pos: [number, number]) => {
  const doc = [...s.maps.values()].find((d) => d.name === 'Town')!;
  const layer = doc.levels[0].layers.find((l) => l.type === 'floor')!;
  return paintFloorCommand(s, doc, {
    layerId: layer.id,
    cells: [`${pos[0]},${pos[1]}`],
    fill: { color: '#ffffff' },
  });
};

describe('parent-changed flag', () => {
  it('flags the child for an edit inside the link area, not outside; undo does not clear it', async () => {
    const b = await setup();
    const h = b.s.historyFor(b.parent.id);
    h.execute(light(b.s, [100, 100]));
    expect(b.s.parentChanged.has(b.child.id)).toBe(false);
    expect(b.s.maps.get(b.child.id)!.parentChangedAt).toBeNull();
    const near = light(b.s, [21, 20]);
    h.execute(near);
    expect(typeof b.s.maps.get(b.child.id)!.parentChangedAt).toBe('string');
    expect(b.s.parentChanged.has(b.child.id)).toBe(true);
    h.undo();
    // undo re-flags (fresh timestamp), so only assert the flag is still set
    expect(typeof b.s.maps.get(b.child.id)!.parentChangedAt).toBe('string');
    expect(b.s.parentChanged.has(b.child.id)).toBe(true);
    expect(b.s.dirty.has(b.child.id)).toBe(true);
  });

  it('uses linkArea when set, and flags when the linking marker moves', async () => {
    const b = await setup();
    b.pdoc.markers[0].linkArea = [
      [50, 50],
      [60, 50],
      [60, 60],
      [50, 60],
    ];
    const h = b.s.historyFor(b.parent.id);
    h.execute(light(b.s, [21, 20])); // near the marker but outside linkArea
    expect(b.s.parentChanged.size).toBe(0);
    h.execute(light(b.s, [55, 55]));
    expect(b.s.parentChanged.has(b.child.id)).toBe(true);
    b.s.clearParentChanged(b.child.id);
    h.execute(moveMarkersCommand(b.s, b.pdoc, { ids: [b.mid], delta: [1, 0] }));
    expect(b.s.parentChanged.has(b.child.id)).toBe(true);
    await dismissParentChanged(b.s, b.child.id);
    expect(b.s.maps.get(b.child.id)!.parentChangedAt).toBeNull();
    expect(b.s.parentChanged.size).toBe(0);
    redoActive(b.s, b.parent.id);
  });

  it('flags an unloaded child in its file without changing anything else', async () => {
    const b = await setup();
    await b.s.save();
    const ref = b.s.project.maps.find((m) => m.id === b.child.id)!;
    const original = JSON.parse(await b.store.readText(ref.file));
    b.s.maps.delete(b.child.id);
    b.s.historyFor(b.parent.id).execute(light(b.s, [21, 20]));
    expect(b.s.isDirty).toBe(true);
    await b.s.save();
    const saved = JSON.parse(await b.store.readText(ref.file));
    expect(typeof saved.parentChangedAt).toBe('string');
    expect({ ...saved, parentChangedAt: null }).toEqual(original);
    const reopened = await openProject(b.store);
    expect(reopened.parentChanged.has(b.child.id)).toBe(true);
    undoActive(b.s, b.parent.id);
  });

  it('flags a child linked to the middle of a segment when a street vertex next to it moves', async () => {
    const b = await setup();
    const layer = b.pdoc.levels[0].layers[0];
    const street = {
      id: 'st1',
      kind: 'street',
      width: 1,
      points: [
        [0, 20],
        [40, 20],
        [80, 20],
      ],
    };
    layer.settlement = { ...(layer.settlement ?? {}), streets: [street] } as never;
    const flagged = affectedChildren(b.s, b.pdoc, () => {
      street.points = [
        [0, 20],
        [40, 50],
        [80, 20],
      ];
      (layer.settlement as { streets: unknown[] }).streets = [{ ...street }];
    });
    expect(flagged).toEqual([b.child.id]);
  });
});
