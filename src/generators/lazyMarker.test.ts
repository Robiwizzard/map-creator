import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from '../model/projectStore';
import { createProject } from '../model/projectIO';
import { createMap, undoActive } from '../model/mapActions';
import { placeMarkerInSession, setMarkerPropsCommand } from '../model/markers';
import type { Marker } from '../model/types';
import {
  cancelLazy,
  finalizeLazy,
  normalizeLazy,
  openLazyMarker,
  translateFootprint,
} from './lazyMarker';

import './battlemap/buildingLayout';

const FOOTPRINT: [number, number][] = [
  [40, 30],
  [48, 30],
  [48, 38],
  [40, 38],
];
const library = new Map() as never;

async function setup(lazy?: unknown) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'Harrowmere', kind: 'settlement', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  const id = await placeMarkerInSession(s, ref.id, { pos: [44, 34], label: 'tavern-inn' });
  doc.markers[0].lazy = (lazy ?? {
    generator: 'building',
    params: { type: 'tavern-inn', footprint: FOOTPRINT },
  }) as Marker['lazy'];
  return { s, doc, parentId: ref.id, id };
}

describe('lazy building interiors', () => {
  it('View mode: first click creates one map, links it, clears lazy; second click adds nothing', async () => {
    const b = await setup();
    const before = b.s.project.maps.length;
    const r = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: true });
    expect(r?.created).toBe(true);
    expect(b.s.project.maps).toHaveLength(before + 1);
    const ref = b.s.project.maps.find((m) => m.id === r!.mapId)!;
    expect(ref).toMatchObject({
      parent: b.parentId,
      kind: 'battlemap',
      name: 'Harrowmere – Tavern-inn',
    });
    expect(b.doc.markers[0].target).toBe(r!.mapId);
    expect(b.doc.markers[0].lazy).toBeUndefined();
    const child = b.s.maps.get(r!.mapId)!;
    expect(child.levels.length).toBeGreaterThan(1); // tavern: upper floor and cellar
    const walls = child.levels.flatMap((l) => l.layers.flatMap((x) => x.walls ?? []));
    expect(walls.length).toBeGreaterThan(0);
    // The building sits near the origin, not at the parent's coordinates.
    const xs = walls.flatMap((w) => w.points.map((p) => p[0]));
    expect(Math.min(...xs)).toBeLessThan(6);
    expect(child.areaRuns).toHaveLength(1);

    const again = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: true });
    expect(again).toMatchObject({ mapId: r!.mapId, created: false });
    expect(b.s.project.maps).toHaveLength(before + 1);
    expect(b.s.maps.get(r!.mapId)!.areaRuns).toHaveLength(1);
  });

  it('Edit mode: pending preview; Cancel deletes the map and restores the marker exactly', async () => {
    const b = await setup();
    const orig = structuredClone(b.doc.markers[0]);
    const before = b.s.project.maps.length;
    const r = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: false });
    expect(r?.pending).toBeTruthy();
    expect(b.s.maps.get(r!.mapId)!.areaRuns).toBeUndefined();
    expect(b.doc.markers[0].lazy).toBeTruthy(); // kept until Accept
    expect(await cancelLazy(b.s, r!.pending!)).toBe(true);
    expect(b.s.project.maps).toHaveLength(before);
    expect(b.s.maps.has(r!.mapId)).toBe(false);
    expect(b.doc.markers[0]).toEqual(orig);
    // No history entry is left that could redo or undo the cancelled map.
    expect(b.s.projectHistory.canRedo).toBe(false);
    undoActive(b.s, b.parentId);
    expect(b.s.project.maps.some((m) => m.id === r!.mapId)).toBe(false);
  });

  it('undoing the creation on the project history restores the marker', async () => {
    const b = await setup();
    const orig = structuredClone(b.doc.markers[0]);
    const r = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: true });
    b.s.projectHistory.undo();
    expect(b.s.maps.has(r!.mapId)).toBe(false);
    expect(b.doc.markers[0]).toEqual(orig);
  });

  it('reads the older lazy shape and ignores plain markers', async () => {
    expect(normalizeLazy({ generator: 'building', type: 'shop', footprint: FOOTPRINT })).toEqual({
      generator: 'building',
      params: { type: 'shop', footprint: FOOTPRINT },
    });
    const b = await setup({ generator: 'building', type: 'shop', footprint: FOOTPRINT });
    const r = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: true });
    expect(r?.created).toBe(true);
    const plain = await setup();
    delete plain.doc.markers[0].lazy;
    expect(await openLazyMarker(plain.s, plain.parentId, plain.id, { library, accept: true })).toBe(
      null,
    );
  });

  it('translates the footprint near the origin by whole cells', () => {
    const t = translateFootprint(FOOTPRINT);
    expect(Math.min(...t.map((p) => p[0]))).toBe(2);
    expect(Math.min(...t.map((p) => p[1]))).toBe(2);
  });

  it('an abandoned pending map is picked up again by a later click', async () => {
    const b = await setup();
    const id2 = await placeMarkerInSession(b.s, b.parentId, { pos: [60, 34], label: 'house' });
    b.doc.markers[1].lazy = {
      generator: 'building',
      params: { type: 'house', footprint: FOOTPRINT },
    };
    const r1 = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: false });
    await openLazyMarker(b.s, b.parentId, id2, { library, accept: false }); // first one is dropped
    expect(b.doc.markers[0].lazy).toBeTruthy();
    const again = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: false });
    expect(again).toMatchObject({ mapId: r1!.mapId, created: false });
    expect(again!.pending).toBeTruthy();
    const view = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: true });
    expect(view!.mapId).toBe(r1!.mapId);
    expect(b.s.maps.get(r1!.mapId)!.areaRuns).toHaveLength(1);
    expect(b.doc.markers[0].lazy).toBeUndefined();
    await finalizeLazy(b.s, b.parentId, id2);
    expect(b.doc.markers[1].lazy).toBeUndefined();
  });

  it('Cancel after other edits deletes the map as a normal step and keeps history sound', async () => {
    const b = await setup();
    const r = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: false });
    const y = await createMap(b.s, { name: 'Y', kind: 'battlemap', parent: r!.mapId });
    expect(await cancelLazy(b.s, r!.pending!)).toBe(false);
    for (const m of b.s.project.maps) {
      if (m.parent)
        expect(b.s.project.maps.some((p) => p.id === m.parent) || m.parent === 'world').toBe(true);
    }
    expect(b.s.project.maps.some((m) => m.id === y.id)).toBe(true);
    expect(b.doc.markers[0].lazy).toBeTruthy();
    expect(b.doc.markers[0].target ?? null).toBeNull();

    const c = await setup();
    const r2 = await openLazyMarker(c.s, c.parentId, c.id, { library, accept: false });
    c.s
      .historyFor(c.parentId)
      .execute(setMarkerPropsCommand(c.s, c.doc, { ids: [c.id], patch: { label: 'Inn' } }));
    expect(await cancelLazy(c.s, r2!.pending!)).toBe(false);
    undoActive(c.s, c.parentId);
    expect(c.doc.markers[0].lazy).toBeTruthy(); // still buildable
    const reopened = await openLazyMarker(c.s, c.parentId, c.id, { library, accept: true });
    expect(c.s.maps.get(reopened!.mapId)!.areaRuns).toHaveLength(1);
  });
});

describe('lazy marker after undo and redo of an accepted create', () => {
  it('opens the finished child without a pending preview and keeps the footprint as linkArea', async () => {
    const b = await setup();
    const r = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: true });
    expect(b.doc.markers[0].linkArea).toEqual(FOOTPRINT);
    b.s.projectHistory.undo();
    b.s.projectHistory.redo();
    b.doc.markers[0].lazy = {
      generator: 'building',
      params: { type: 'tavern-inn', footprint: FOOTPRINT },
    };
    const again = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: false });
    expect(again).toMatchObject({ mapId: r!.mapId, created: false });
    expect(again!.pending).toBeUndefined();
    expect(b.doc.markers[0].lazy).toBeUndefined();
  });
});
