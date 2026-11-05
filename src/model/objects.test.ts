import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from './projectStore';
import { createProject, ProjectError } from './projectIO';
import { createMap, redoActive, undoActive } from './mapActions';
import { addLayerInSession, layerItemCount } from './layers';
import { composeCommands } from './commands';
import {
  addObjectCommand,
  deleteObjectsCommand,
  duplicateObjectsCommand,
  moveObjectsCommand,
  nextVariant,
  objectSize,
  placeObjectInSession,
  placementLayerType,
  rotateObjectsCommand,
  setObjectPropsCommand,
  snapObjectPos,
  variantFile,
} from './objects';
import { applyBox, applyClick, boxHits, boxOf, hitTest } from '../editor/selection';
import type { Grid, MapObject } from './types';

const square: Grid = { type: 'square', size: 5, unit: 'ft' };
const hex: Grid = { type: 'hex-flat', size: 5, unit: 'ft' };
const none: Grid = { type: 'none', size: 5, unit: 'ft' };

async function setup(kind: 'battlemap' | 'settlement' = 'battlemap') {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'B', kind, parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  const layer = (id: string) => doc.levels[0].layers.find((l) => l.id === id)!;
  return { s, id: ref.id, doc, layer };
}

const table = { footprint: [2, 1] as [number, number], variants: ['b.png', 'c.png'] };

describe('placement', () => {
  it('goes to objects on battlemaps and symbols elsewhere', async () => {
    expect(placementLayerType('nature', 'battlemap')).toBe('objects');
    expect(placementLayerType('decoration', 'settlement')).toBe('symbols');
    const b = await setup();
    const id = await placeObjectInSession(b.s, b.id, {
      assetId: 'a',
      category: 'object',
      pos: [3.3, 4.7],
    });
    const o = b.layer('objects').objects![0];
    expect(o).toMatchObject({
      id,
      assetId: 'a',
      pos: [3.3, 4.7],
      rotation: 0,
      scale: 1,
      flip: { x: false, y: false },
      visibility: 'player',
      layerId: 'objects',
    });
    const w = await setup('settlement');
    await placeObjectInSession(w.s, w.id, { assetId: 'a', category: 'nature', pos: [1, 1] });
    expect(w.layer('symbols').objects).toHaveLength(1);
  });

  it('uses the active custom layer and counts objects in layerItemCount', async () => {
    const b = await setup();
    const layerId = await addLayerInSession(b.s, b.id, 'Props');
    await placeObjectInSession(b.s, b.id, {
      assetId: 'a',
      category: 'object',
      pos: [0, 0],
      activeLayerId: layerId,
    });
    expect(b.layer(layerId).objects).toHaveLength(1);
    expect(layerItemCount(b.doc, layerId)).toBe(1);
  });

  it('rejects walls and floor layers', async () => {
    const b = await setup();
    expect(() =>
      addObjectCommand(b.s, b.doc, { layerId: 'walls', assetId: 'a', pos: [0, 0] }),
    ).toThrow(ProjectError);
  });

  it('free placement keeps the cursor point; snap on snaps corner (square) or centre (hex)', () => {
    const size = objectSize(table, 1);
    expect(size).toEqual([2, 1]);
    expect(snapObjectPos([3.3, 4.7], size, 0, square, false)).toEqual([3.3, 4.7]);
    // top-left corner (2.3, 4.2) -> vertex (2, 4); centre = (3, 4.5)
    expect(snapObjectPos([3.3, 4.7], size, 0, square, true)).toEqual([3, 4.5]);
    // rotated 90: footprint is 1 x 2
    expect(snapObjectPos([3.3, 4.7], size, 90, square, true)).toEqual([3.5, 5]);
    const c = snapObjectPos([0.3, 0.2], [1, 1], 0, hex, true);
    expect(c).not.toEqual([0.3, 0.2]);
    expect(snapObjectPos([0.3, 0.2], [1, 1], 0, hex, true)).toEqual(c);
    expect(snapObjectPos([0.3, 0.2], size, 0, none, true)).toEqual([0.3, 0.2]);
  });

  it('snaps through the session helper', async () => {
    const b = await setup();
    await placeObjectInSession(b.s, b.id, {
      assetId: 'a',
      category: 'object',
      pos: [3.3, 4.7],
      asset: table,
      snap: true,
    });
    expect(b.layer('objects').objects![0].pos).toEqual([3, 4.5]);
  });

  it('picks variants', () => {
    const a = { file: 'a.png', variants: ['b.png', 'c.png'] };
    expect(variantFile(a, 0)).toBe('a.png');
    expect(variantFile(a, 2)).toBe('c.png');
    expect(nextVariant(a, 2)).toBe(0);
    expect(nextVariant({ variants: [] }, 0)).toBe(0);
  });
});

async function withObjects() {
  const b = await setup();
  const layerId = await addLayerInSession(b.s, b.id, 'Props');
  const ids: string[] = [];
  for (const [layer, x] of [
    [undefined, 1],
    [undefined, 5],
    [layerId, 9],
  ] as const) {
    ids.push(
      await placeObjectInSession(b.s, b.id, {
        assetId: 'a',
        category: 'object',
        pos: [x, 2],
        activeLayerId: layer,
      }),
    );
  }
  const all = () => b.doc.levels[0].layers.flatMap((l) => l.objects ?? []);
  const byId = (id: string) => all().find((o) => o.id === id)!;
  return { ...b, ids, all, byId, layerId };
}

describe('object commands', () => {
  it('multi-select move across layers is one undoable command', async () => {
    const t = await withObjects();
    t.s.historyFor(t.id).execute(moveObjectsCommand(t.s, t.doc, { ids: t.ids, delta: [2, -1] }));
    expect(t.ids.map((i) => t.byId(i).pos)).toEqual([
      [3, 1],
      [7, 1],
      [11, 1],
    ]);
    undoActive(t.s, t.id);
    expect(t.ids.map((i) => t.byId(i).pos)).toEqual([
      [1, 2],
      [5, 2],
      [9, 2],
    ]);
    redoActive(t.s, t.id);
    expect(t.byId(t.ids[2]).pos).toEqual([11, 1]);
    expect(t.byId(t.ids[2]).layerId).toBe(t.layerId);
  });

  it('throws instead of recording an empty command for unknown ids', async () => {
    const t = await withObjects();
    expect(() => moveObjectsCommand(t.s, t.doc, { ids: ['nope'], delta: [1, 1] })).toThrow(
      ProjectError,
    );
    expect(() => deleteObjectsCommand(t.s, t.doc, { ids: [] })).toThrow(ProjectError);
    expect(() =>
      moveObjectsCommand(t.s, t.doc, { ids: [t.ids[0], 'nope'], delta: [1, 1] }),
    ).toThrow(ProjectError);
  });

  it('rotate, props, duplicate and delete are undoable', async () => {
    const t = await withObjects();
    const h = t.s.historyFor(t.id);
    h.execute(rotateObjectsCommand(t.s, t.doc, { ids: [t.ids[0]], degrees: 90 }));
    h.execute(rotateObjectsCommand(t.s, t.doc, { ids: [t.ids[0]], degrees: 285 }));
    expect(t.byId(t.ids[0]).rotation).toBe(15);
    h.execute(
      setObjectPropsCommand(t.s, t.doc, {
        ids: [t.ids[0]],
        patch: { visibility: 'gm', scale: 2, variant: 1 },
      }),
    );
    expect(t.byId(t.ids[0])).toMatchObject({ visibility: 'gm', scale: 2, variant: 1 });
    const dup = duplicateObjectsCommand(t.s, t.doc, { ids: [t.ids[2]] });
    h.execute(dup);
    expect(t.all()).toHaveLength(4);
    expect(t.byId(dup.newIds[0])).toMatchObject({ pos: [10, 3], layerId: t.layerId });
    h.execute(deleteObjectsCommand(t.s, t.doc, { ids: [t.ids[1], dup.newIds[0]] }));
    expect(t.all()).toHaveLength(2);
    undoActive(t.s, t.id);
    expect(t.all()).toHaveLength(4);
    undoActive(t.s, t.id);
    undoActive(t.s, t.id);
    expect(t.byId(t.ids[0])).toMatchObject({ visibility: 'player', scale: 1 });
  });

  it('composes with other commands as one step', async () => {
    const t = await withObjects();
    const h = t.s.historyFor(t.id);
    h.execute(
      composeCommands('both', [
        deleteObjectsCommand(t.s, t.doc, { ids: [t.ids[0]] }),
        deleteObjectsCommand(t.s, t.doc, { ids: [t.ids[2]] }),
      ]),
    );
    expect(t.all()).toHaveLength(1);
    undoActive(t.s, t.id);
    expect(t.all()).toHaveLength(3);
  });
});

describe('selection model', () => {
  const mk = (id: string, x: number, y: number, rotation = 0): MapObject => ({
    id,
    assetId: 'a',
    pos: [x, y],
    rotation,
    scale: 1,
    flip: { x: false, y: false },
    visibility: 'player',
    layerId: 'objects',
  });
  const objects = [mk('o1', 1, 1), mk('o2', 5, 1), mk('o3', 5.2, 1)];
  const data = { objects, walls: [], openings: [], assets: () => undefined, px: 0.02 };

  it('click, shift-click and box select', () => {
    const hit = hitTest([1.2, 1.2], data);
    expect(hit).toEqual({ kind: 'object', id: 'o1' });
    expect(hitTest([5.2, 1], data)).toEqual({ kind: 'object', id: 'o3' });
    expect(hitTest([20, 20], data)).toBeNull();
    let sel = applyClick([], hit, false);
    sel = applyClick(sel, { kind: 'object', id: 'o2' }, true);
    expect(sel.map((s) => s.id)).toEqual(['o1', 'o2']);
    sel = applyClick(sel, { kind: 'object', id: 'o1' }, true);
    expect(sel.map((s) => s.id)).toEqual(['o2']);
    expect(applyClick(sel, null, false)).toEqual([]);
    const boxed = boxHits(boxOf([4, 0], [7, 2]), data);
    expect(boxed.map((s) => s.id)).toEqual(['o2', 'o3']);
    expect(applyBox([{ kind: 'object', id: 'o1' }], boxed, true)).toHaveLength(3);
  });

  it('hits rotated objects by their rotated outline', () => {
    const long = [{ ...mk('r', 0, 0, 90) }];
    const d = { ...data, objects: long, assets: () => table };
    expect(hitTest([0, 0.9], d)).toEqual({ kind: 'object', id: 'r' });
    expect(hitTest([0.9, 0], d)).toBeNull();
  });
});
