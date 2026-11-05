import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from './projectStore';
import { createProject, ProjectError } from './projectIO';
import { createMap, deleteMapInSession, redoActive, undoActive } from './mapActions';
import { addLayerInSession, layerItemCount } from './layers';
import { composeCommands } from './commands';
import {
  addMarkerCommand,
  createChildMapFromMarkerInSession,
  deleteMarkersCommand,
  linkMarkerCommand,
  moveMarkersCommand,
  normalizeNote,
  placeMarkerInSession,
  setMarkerPropsCommand,
  unlinkMarkerCommand,
} from './markers';
import {
  collectNotes,
  deleteNotesCommand,
  moveNotesCommand,
  placeNoteInSession,
  setNoteTextCommand,
} from './gmNotes';
import { boxHits, boxOf, hitTest } from '../editor/selection';
import type { Grid } from './types';

async function setup(grid?: Grid) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  if (grid) doc.grid = grid;
  return { s, id: ref.id, doc };
}

describe('markers', () => {
  it('places a marker on every grid type, with undo/redo', async () => {
    for (const type of ['square', 'hex-pointy', 'none'] as const) {
      const b = await setup({ type, size: 5, unit: 'ft' });
      const id = await placeMarkerInSession(b.s, b.id, {
        pos: [2.5, 3.5],
        label: 'Gate',
        note: 'Gate house',
      });
      expect(b.doc.markers[0]).toMatchObject({
        id,
        pos: [2.5, 3.5],
        label: 'Gate',
        icon: 'pin',
        target: null,
        note: '[[Gate house]]',
        visibility: 'player',
      });
      undoActive(b.s, b.id);
      expect(b.doc.markers).toHaveLength(0);
      redoActive(b.s, b.id);
      expect(b.doc.markers).toHaveLength(1);
    }
  });

  it('normalises notes', () => {
    expect(normalizeNote('  ')).toBeNull();
    expect(normalizeNote('[[A]]')).toBe('[[A]]');
    expect(normalizeNote('A')).toBe('[[A]]');
  });

  it('links and unlinks to a map or level, rejecting unknown maps', async () => {
    const b = await setup();
    const id = await placeMarkerInSession(b.s, b.id, { pos: [0, 0] });
    const h = b.s.historyFor(b.id);
    h.execute(linkMarkerCommand(b.s, b.doc, id, 'world'));
    expect(b.doc.markers[0].target).toBe('world');
    h.execute(linkMarkerCommand(b.s, b.doc, id, `${b.id}#level-2`));
    expect(b.doc.markers[0].target).toBe(`${b.id}#level-2`);
    h.execute(unlinkMarkerCommand(b.s, b.doc, id));
    expect(b.doc.markers[0].target).toBeNull();
    h.undo();
    expect(b.doc.markers[0].target).toBe(`${b.id}#level-2`);
    expect(() => linkMarkerCommand(b.s, b.doc, id, 'nope')).toThrow(ProjectError);
    expect(() => addMarkerCommand(b.s, b.doc, { pos: [0, 0], target: 'nope' })).toThrow(
      ProjectError,
    );
  });

  it('edits, moves and deletes several markers in one undo step; throws for unknown ids', async () => {
    const b = await setup();
    const a = await placeMarkerInSession(b.s, b.id, { pos: [0, 0] });
    const c = await placeMarkerInSession(b.s, b.id, { pos: [5, 5] });
    const h = b.s.historyFor(b.id);
    h.execute(
      setMarkerPropsCommand(b.s, b.doc, {
        ids: [a, c],
        patch: { label: 'X', visibility: 'gm', icon: 'star' },
      }),
    );
    expect(b.doc.markers.map((m) => m.visibility)).toEqual(['gm', 'gm']);
    h.undo();
    expect(b.doc.markers.map((m) => m.visibility)).toEqual(['player', 'player']);
    h.execute(moveMarkersCommand(b.s, b.doc, { ids: [a, c], delta: [1, 2] }));
    expect(b.doc.markers[1].pos).toEqual([6, 7]);
    h.undo();
    h.execute(deleteMarkersCommand(b.s, b.doc, { ids: [a] }));
    expect(b.doc.markers.map((m) => m.id)).toEqual([c]);
    h.undo();
    expect(b.doc.markers.map((m) => m.id)).toEqual([a, c]);
    expect(() => deleteMarkersCommand(b.s, b.doc, { ids: ['nope'] })).toThrow(ProjectError);
    expect(() => deleteMarkersCommand(b.s, b.doc, { ids: [] })).toThrow(ProjectError);
    h.execute(composeCommands('x', [deleteMarkersCommand(b.s, b.doc, { ids: [a, c] })]));
    expect(b.doc.markers).toHaveLength(0);
  });

  it('creates a child map from a marker with the right parent and target; one undo step', async () => {
    const b = await setup();
    const id = await placeMarkerInSession(b.s, b.id, { pos: [1, 1], label: 'Cellar' });
    const childId = await createChildMapFromMarkerInSession(b.s, b.id, id, {
      name: 'Cellar',
      kind: 'battlemap',
    });
    const ref = b.s.project.maps.find((m) => m.id === childId)!;
    expect(ref).toMatchObject({ parent: b.id, kind: 'battlemap', name: 'Cellar' });
    expect(b.doc.markers[0].target).toBe(childId);
    b.s.projectHistory.undo();
    expect(b.s.project.maps.some((m) => m.id === childId)).toBe(false);
    expect(b.doc.markers[0].target).toBeNull();
    b.s.projectHistory.redo();
    expect(b.doc.markers[0].target).toBe(childId);
  });

  it('keeps the tree consistent when mixing child-from-marker with other tree changes', async () => {
    const check = (s: Awaited<ReturnType<typeof setup>>['s']) => {
      const ids = s.project.maps.map((m) => m.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const m of s.project.maps)
        if (m.parent && m.parent !== 'world') expect(ids).toContain(m.parent);
    };
    // Probe 1: grandchild under the new child, then undo on the parent map.
    const b = await setup();
    const id = await placeMarkerInSession(b.s, b.id, { pos: [1, 1] });
    const child = await createChildMapFromMarkerInSession(b.s, b.id, id, {
      name: 'C',
      kind: 'battlemap',
    });
    await createMap(b.s, { name: 'G', kind: 'battlemap', parent: child });
    undoActive(b.s, b.id);
    undoActive(b.s, b.id);
    check(b.s);
    // Probe 2: delete the child, undo, undo delete, redo.
    const c = await setup();
    const mid = await placeMarkerInSession(c.s, c.id, { pos: [1, 1] });
    const cc = await createChildMapFromMarkerInSession(c.s, c.id, mid, {
      name: 'C',
      kind: 'battlemap',
    });
    await deleteMapInSession(c.s, cc);
    undoActive(c.s, c.id);
    undoActive(c.s, c.id);
    redoActive(c.s, c.id);
    redoActive(c.s, c.id);
    c.s.projectHistory.undo();
    c.s.projectHistory.redo();
    check(c.s);
  });

  it('clears and restores "mapId#levelId" targets on map delete', async () => {
    const b = await setup();
    const other = await createMap(b.s, { name: 'O', kind: 'battlemap', parent: 'world' });
    const id = await placeMarkerInSession(b.s, b.id, { pos: [1, 1] });
    b.s.historyFor(b.id).execute(linkMarkerCommand(b.s, b.doc, id, `${other.id}#level-1`));
    await deleteMapInSession(b.s, other.id);
    expect(b.doc.markers[0].target).toBeNull();
    b.s.projectHistory.undo();
    expect(b.doc.markers[0].target).toBe(`${other.id}#level-1`);
  });

  it('clears targets when the target map is deleted', async () => {
    const b = await setup();
    const id = await placeMarkerInSession(b.s, b.id, { pos: [1, 1] });
    const childId = await createChildMapFromMarkerInSession(b.s, b.id, id, {
      name: 'C',
      kind: 'battlemap',
    });
    await deleteMapInSession(b.s, childId);
    expect(b.doc.markers[0].target).toBeNull();
  });

  it('is selectable by click and box', async () => {
    const b = await setup();
    const id = await placeMarkerInSession(b.s, b.id, { pos: [3, 3] });
    const d = {
      objects: [],
      walls: [],
      openings: [],
      markers: b.doc.markers,
      assets: () => undefined,
      px: 0.02,
    };
    expect(hitTest([3.1, 3], d)).toEqual({ kind: 'marker', id });
    expect(hitTest([6, 6], d)).toBeNull();
    expect(boxHits(boxOf([2, 2], [4, 4]), d)).toEqual([{ kind: 'marker', id }]);
  });
});

describe('GM notes', () => {
  it('places a gm-visibility note in the gm-notes layer, counted by layerItemCount', async () => {
    const b = await setup();
    const id = await placeNoteInSession(b.s, b.id, { pos: [2, 2], text: 'Trap here' });
    const layer = b.doc.levels[0].layers.find((l) => l.id === 'gm-notes')!;
    expect(layer.notes![0]).toEqual({ id, pos: [2, 2], text: 'Trap here', visibility: 'gm' });
    expect(layerItemCount(b.doc, 'gm-notes')).toBe(1);
    undoActive(b.s, b.id);
    expect(layerItemCount(b.doc, 'gm-notes')).toBe(0);
  });

  it('edits, moves and deletes across layers with undo; throws for unknown ids', async () => {
    const b = await setup();
    const custom = await addLayerInSession(b.s, b.id, 'Extra');
    const a = await placeNoteInSession(b.s, b.id, { pos: [0, 0] });
    const c = await placeNoteInSession(b.s, b.id, { pos: [4, 4], activeLayerId: custom });
    const h = b.s.historyFor(b.id);
    const notes = () => collectNotes(b.doc.levels[0].layers);
    h.execute(moveNotesCommand(b.s, b.doc, { ids: [a, c], delta: [1, 1] }));
    expect(notes().map((n) => n.pos)).toEqual([
      [1, 1],
      [5, 5],
    ]);
    h.undo();
    h.execute(setNoteTextCommand(b.s, b.doc, { ids: [a], text: 'Hi' }));
    expect(notes()[0].text).toBe('Hi');
    h.undo();
    h.execute(deleteNotesCommand(b.s, b.doc, { ids: [a, c] }));
    expect(notes()).toHaveLength(0);
    h.undo();
    expect(notes()).toHaveLength(2);
    expect(() => deleteNotesCommand(b.s, b.doc, { ids: ['nope'] })).toThrow(ProjectError);
  });

  it('is selectable by click', async () => {
    const b = await setup();
    const id = await placeNoteInSession(b.s, b.id, { pos: [3, 3] });
    const d = {
      objects: [],
      walls: [],
      openings: [],
      notes: collectNotes(b.doc.levels[0].layers),
      assets: () => undefined,
      px: 0.02,
    };
    expect(hitTest([3, 3.1], d)).toEqual({ kind: 'note', id });
  });
});
