import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from '../model/projectStore';
import { createProject } from '../model/projectIO';
import { createMap } from '../model/mapActions';
import { placeMarkerInSession, setMarkerPropsCommand } from '../model/markers';
import type { Marker } from '../model/types';
import { cancelLazy, openLazyMarker } from './lazyMarker';

const library = new Map() as never;

async function setup(size: string, extra: Partial<Marker> = {}, maxSize?: string) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  if (maxSize) s.project = { ...s.project, battlemapMaxSize: maxSize };
  const ref = await createMap(s, { name: 'Continent', kind: 'continent', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  const id = await placeMarkerInSession(s, ref.id, { pos: [10, 10], label: 'Oakvale' });
  Object.assign(doc.markers[0], { lazy: { generator: 'settlement', params: { size } }, ...extra });
  return { s, doc, parentId: ref.id, id };
}

const kindOf = (b: Awaited<ReturnType<typeof setup>>, id: string) =>
  b.s.project.maps.find((m) => m.id === id)!.kind;

describe('lazy settlement marker', () => {
  it('village size creates a battlemap with the village generator', async () => {
    const b = await setup('village');
    const r = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: true });
    expect(kindOf(b, r!.mapId)).toBe('battlemap');
    expect(b.s.maps.get(r!.mapId)!.generator?.id).toBe('village-layout');
    expect(b.doc.markers[0].target).toBe(r!.mapId);
    expect(b.doc.markers[0].lazy).toBeUndefined();
  });

  it('town size creates a settlement map with the settlement generator', async () => {
    const b = await setup('town');
    const r = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: true });
    expect(kindOf(b, r!.mapId)).toBe('settlement');
    expect(b.s.maps.get(r!.mapId)!.generator?.id).toBe('settlement-structure');
  });

  it('the marker override beats the rule, both ways', async () => {
    const big = await setup('city', { sizeOverride: 'battlemap' });
    const r1 = await openLazyMarker(big.s, big.parentId, big.id, { library, accept: true });
    expect(kindOf(big, r1!.mapId)).toBe('battlemap');
    const small = await setup('hamlet', { sizeOverride: 'settlement' });
    const r2 = await openLazyMarker(small.s, small.parentId, small.id, { library, accept: true });
    expect(kindOf(small, r2!.mapId)).toBe('settlement');
  });

  it('the project threshold applies', async () => {
    const b = await setup('town', {}, 'city');
    const r = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: true });
    expect(kindOf(b, r!.mapId)).toBe('battlemap');
  });

  it('Edit mode previews and Cancel restores the marker', async () => {
    const b = await setup('town');
    const orig = structuredClone(b.doc.markers[0]);
    const r = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: false });
    expect(r!.pending).toBeTruthy();
    expect(await cancelLazy(b.s, r!.pending!)).toBe(true);
    expect(b.doc.markers[0]).toEqual(orig);
  });

  it('marker patch sets and clears lazy and sizeOverride', async () => {
    const b = await setup('town');
    setMarkerPropsCommand(b.s, b.doc, {
      ids: [b.id],
      patch: { lazy: null, sizeOverride: 'battlemap' },
    }).do();
    expect(b.doc.markers[0].lazy).toBeUndefined();
    expect(b.doc.markers[0].sizeOverride).toBe('battlemap');
    setMarkerPropsCommand(b.s, b.doc, { ids: [b.id], patch: { sizeOverride: null } }).do();
    expect('sizeOverride' in b.doc.markers[0]).toBe(false);
  });
});

describe('lazy settlement marker, abandoned preview', () => {
  it('recreates the child when the override changes its kind', async () => {
    const b = await setup('village');
    const r1 = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: false });
    expect(kindOf(b, r1!.mapId)).toBe('battlemap');
    Object.assign(b.doc.markers[0], { sizeOverride: 'settlement' });
    const r2 = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: false });
    expect(kindOf(b, r2!.mapId)).toBe('settlement');
    expect(r2!.pending?.plan.kind).toBe('settlement');
    expect(b.s.project.maps.some((m) => m.id === r1!.mapId && r1!.mapId !== r2!.mapId)).toBe(false);
  });
});

describe('lazy settlement marker linked by hand', () => {
  const sizes: [string, string][] = [
    ['town', 'same kind'],
    ['village', 'different kind'],
  ];
  for (const [size, what] of sizes) {
    for (const accept of [true, false]) {
      it(`${what}, ${accept ? 'View' : 'Edit'} mode: neither previews into nor deletes that map`, async () => {
        const b = await setup(size);
        const mine = await createMap(b.s, {
          name: 'My town',
          kind: 'settlement',
          parent: b.parentId,
        });
        setMarkerPropsCommand(b.s, b.doc, { ids: [b.id], patch: { target: mine.id } }).do();
        // Even data that still carries `lazy` with a foreign target is a plain link.
        Object.assign(b.doc.markers[0], { lazy: { generator: 'settlement', params: { size } } });
        const r = await openLazyMarker(b.s, b.parentId, b.id, { library, accept });
        expect(r).toEqual({ mapId: mine.id, created: false });
        expect(b.s.project.maps.some((m) => m.id === mine.id)).toBe(true);
        expect(b.s.maps.get(mine.id)!.areaRuns?.length ?? 0).toBe(0);
      });
    }
  }

  it('setting a target clears lazy', async () => {
    const b = await setup('town');
    const mine = await createMap(b.s, { name: 'My town', kind: 'settlement', parent: b.parentId });
    setMarkerPropsCommand(b.s, b.doc, { ids: [b.id], patch: { target: mine.id } }).do();
    expect(b.doc.markers[0].lazy).toBeUndefined();
  });

  it('the lazy-created marker survives undo/redo of the create step and cancel', async () => {
    const b = await setup('town');
    const r = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: false });
    expect(b.doc.markers[0].lazyChild).toBe(r!.mapId);
    b.s.projectHistory.undo();
    expect(b.doc.markers[0].lazyChild).toBeUndefined();
    b.s.projectHistory.redo();
    expect(b.doc.markers[0].lazyChild).toBe(r!.mapId);
    const again = await openLazyMarker(b.s, b.parentId, b.id, { library, accept: false });
    expect(again!.mapId).toBe(r!.mapId);
    expect(again!.pending).toBeTruthy();
  });
});
