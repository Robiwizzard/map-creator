import { describe, expect, it } from 'vitest';
import type { Command } from '../../model/commands';
import { setMarkerPropsCommand } from '../../model/markers';
import { createProject } from '../../model/projectIO';
import { MemoryProjectStore } from '../../model/projectStore';
import { settlementHit } from '../../editor/settlementHit';
import { collectSettlement } from '../../model/settlement';
import { addSettlementItemCommand, setSettlementPropsCommand } from '../../model/settlementEdit';
import { decodeTerrain, encodeArray, type Border } from '../../model/world';
import { GeneratorRun } from '../framework';
import { deriveBorders, diffBorders } from './worldBorders';
import {
  assignRegionCommand,
  autoRiverWidth,
  redrawRiverCommand,
  renameRegionCommand,
  userEditCommand,
} from './worldFeatureEdit';
import { worldGenerator } from './worldGenerator';
import {
  createContinentMapForMarker,
  createSettlementMapForMarker,
  deleteBurgsCommand,
  moveBurgsCommand,
  placeBurgCommand,
  placePoiCommand,
  renameBurgCommand,
} from './worldMarkerEdit';

const params = { template: 'continents', cellsDesired: 2000, size: 'small' } as const;
type Pt = [number, number];
type River = { id: string; points: Pt[]; width: number; user?: boolean };
type Label = { id: string; text: string; pos: Pt; angle: number; size: number; user?: boolean };
type Session = Awaited<ReturnType<typeof createProject>>;

function accept(session: Session, seed: string) {
  const doc = session.rootMap;
  const run = new GeneratorRun(
    worldGenerator,
    { session, doc, levelId: doc.levels[0].id, library: new Map() },
    seed,
    { ...params },
  );
  run.preview();
  run.accept();
}

async function setup() {
  const session = await createProject(new MemoryProjectStore(), 'W');
  const doc = session.rootMap;
  accept(session, 'feature-seed');
  const level = doc.levels[0];
  const layer = (id: string) => level.layers.find((l) => l.id === id)!;
  const terrainOf = () => level.layers.find((l) => l.type === 'terrain')!.terrain!;
  const rivers = () => (layer('water').settlement?.rivers ?? []) as unknown as River[];
  const labels = () => (layer('labels').settlement?.labels ?? []) as unknown as Label[];
  const borders = () => (layer('borders').settlement?.borders ?? []) as unknown as Border[];
  const history = () => session.historyFor(doc.id);
  const exec = (cmd: Command) => history().execute(cmd);
  const target = { session, doc, levelId: level.id };
  return { session, doc, level, terrainOf, rivers, labels, borders, exec, history, target };
}

const json = (v: unknown) => JSON.stringify(v);

describe('rivers', () => {
  it('redraw replaces only the edited river and undoes', async () => {
    const w = await setup();
    const before = w.rivers();
    expect(before.length).toBeGreaterThan(1);
    const points: Pt[] = [
      [1, 1],
      [2, 2],
      [3, 2.5],
    ];
    w.exec(redrawRiverCommand(w.session, w.doc, { levelId: w.level.id, id: before[1].id, points }));
    const after = w.rivers();
    expect(after).toHaveLength(before.length);
    expect(after[1].points).toEqual(points);
    expect(after[1].user).toBe(true);
    after.forEach((r, i) => {
      if (i !== 1) expect(r).toBe(before[i]);
    });
    w.history().undo();
    expect(json(w.rivers())).toBe(json(before));
    w.history().redo();
    expect(w.rivers()[1].points).toEqual(points);
  });

  it('a new river gets an automatic width that grows with its length', () => {
    const short = autoRiverWidth([
      [0, 0],
      [1, 0],
    ]);
    const long = autoRiverWidth([
      [0, 0],
      [30, 0],
    ]);
    expect(short).toBeGreaterThanOrEqual(0.04);
    expect(long).toBeGreaterThan(short);
    expect(long).toBeLessThanOrEqual(0.2);
  });
});

describe('states and provinces', () => {
  it('derived borders match the generated ones', async () => {
    const w = await setup();
    const diff = diffBorders(w.borders(), deriveBorders(w.terrainOf()));
    expect(diff.remove).toHaveLength(0);
    expect(diff.add).toHaveLength(0);
  });

  it('a brush reassigns land cells, redraws borders, and undo reverts only those cells', async () => {
    const w = await setup();
    const t0 = w.terrainOf();
    const d0 = decodeTerrain(t0);
    const ids = t0.stateList.filter((s) => s.id > 0).map((s) => s.id);
    expect(ids.length).toBeGreaterThan(1);
    const cell = [...d0.states].findIndex((s, c) => s === ids[0] && d0.heights[c] >= t0.seaLevel);
    const centre: Pt = [d0.centers[2 * cell], d0.centers[2 * cell + 1]];
    const bordersBefore = w.borders();
    w.exec(
      assignRegionCommand(w.target, {
        kind: 'state',
        regionId: ids[1],
        radius: 1.5,
        dabs: [centre],
      }),
    );
    const t1 = w.terrainOf();
    expect(t1).not.toBe(t0);
    const d1 = decodeTerrain(t1);
    expect(d1.states[cell]).toBe(ids[1]);
    expect([...d1.heights]).toEqual([...d0.heights]);
    const diff = diffBorders(w.borders(), deriveBorders(t1));
    expect(diff.remove).toHaveLength(0);
    expect(diff.add).toHaveLength(0);
    expect(json(w.borders())).not.toBe(json(bordersBefore));
    // The old terrain object is not edited in place.
    expect(decodeTerrain(t0).states[cell]).toBe(ids[0]);

    // A height change made in between survives the undo.
    const heights = new Uint8Array(d1.heights);
    heights[0] = heights[0] === 7 ? 8 : 7;
    const other = { ...t1, heights: encodeArray(heights) };
    w.level.layers = w.level.layers.map((l) =>
      l.type === 'terrain' ? { ...l, terrain: other } : l,
    );
    w.history().undo();
    const d2 = decodeTerrain(w.terrainOf());
    expect(d2.states[cell]).toBe(ids[0]);
    expect(d2.heights[0]).toBe(heights[0]);
    expect(json(w.borders())).toBe(json(bordersBefore));
  });

  it('painting a province gives the cell the province state; sea cells are skipped', async () => {
    const w = await setup();
    const t0 = w.terrainOf();
    const d0 = decodeTerrain(t0);
    const prov = t0.provinceList.find((p) => p.id > 0 && p.state)!;
    const sea = [...d0.heights].findIndex((h) => h < t0.seaLevel);
    const centre: Pt = [d0.centers[2 * sea], d0.centers[2 * sea + 1]];
    w.exec(
      assignRegionCommand(w.target, {
        kind: 'province',
        regionId: prov.id,
        radius: 3,
        dabs: [centre],
      }),
    );
    const d1 = decodeTerrain(w.terrainOf());
    for (let c = 0; c < d1.count; c++) {
      if (d1.heights[c] < t0.seaLevel) expect(d1.provinces[c]).toBe(d0.provinces[c]);
      else if (d1.provinces[c] === prov.id && d0.provinces[c] !== prov.id)
        expect(d1.states[c]).toBe(prov.state);
    }
  });

  it('renames a state and a province, undoable', async () => {
    const w = await setup();
    const state = w.terrainOf().stateList.find((s) => s.id > 0)!;
    const prov = w.terrainOf().provinceList.find((p) => p.id > 0)!;
    w.exec(renameRegionCommand(w.target, { kind: 'state', id: state.id, name: ' Valdoria ' }));
    w.exec(renameRegionCommand(w.target, { kind: 'province', id: prov.id, name: 'Northmark' }));
    const name = (list: 'stateList' | 'provinceList', id: number) =>
      w.terrainOf()[list].find((r) => r.id === id)!.name;
    expect(name('stateList', state.id)).toBe('Valdoria');
    expect(name('provinceList', prov.id)).toBe('Northmark');
    w.history().undo();
    w.history().undo();
    expect(name('stateList', state.id)).toBe(state.name);
    expect(name('provinceList', prov.id)).toBe(prov.name);
    expect(() =>
      renameRegionCommand(w.target, { kind: 'state', id: state.id, name: ' ' }),
    ).toThrow();
  });
});

describe('burgs and points of interest', () => {
  it('moving a burg moves its marker and its label in one undoable step', async () => {
    const w = await setup();
    const place = placeBurgCommand(w.session, w.doc, {
      levelId: w.level.id,
      name: 'Oakvale',
      size: 'town',
      pos: [5, 5],
    });
    w.exec(place);
    const marker = () => w.doc.markers.find((m) => m.id === place.markerId)!;
    const label = () => w.labels().find((l) => l.id === place.labelId)!;
    expect(label().text).toBe('Oakvale');
    w.exec(
      moveBurgsCommand(w.session, w.doc, {
        levelId: w.level.id,
        ids: [place.markerId],
        delta: [2, -1],
      }),
    );
    expect(marker().pos).toEqual([7, 4]);
    expect(label().pos[0]).toBe(7);
    expect(label().pos[1]).toBeCloseTo(4.4);
    w.history().undo();
    expect(marker().pos).toEqual([5, 5]);
    expect(label().pos[0]).toBe(5);
    expect(label().pos[1]).toBeCloseTo(5.4);
    w.history().undo();
    expect(w.doc.markers.some((m) => m.id === place.markerId)).toBe(false);
    expect(w.labels().some((l) => l.id === place.labelId)).toBe(false);
  });

  it('undoing a move keeps a note set meanwhile and clears the edited flag', async () => {
    const w = await setup();
    const m = w.doc.markers.find((x) => x.burg !== undefined)!;
    const orig: Pt = [m.pos[0], m.pos[1]];
    w.exec(moveBurgsCommand(w.session, w.doc, { levelId: w.level.id, ids: [m.id], delta: [1, 1] }));
    expect(w.doc.markers.find((x) => x.id === m.id)!.edited).toBe(true);
    w.doc.markers = w.doc.markers.map((x) => (x.id === m.id ? { ...x, note: '[[Keep]]' } : x));
    w.history().undo();
    const back = w.doc.markers.find((x) => x.id === m.id)!;
    expect(back.pos).toEqual(orig);
    expect(back.note).toBe('[[Keep]]');
    expect(back.edited).toBeUndefined();
  });

  it('renames, deletes and restores a burg with its label; places a POI', async () => {
    const w = await setup();
    const place = placeBurgCommand(w.session, w.doc, {
      levelId: w.level.id,
      name: 'Oakvale',
      size: 'village',
      pos: [1, 1],
    });
    w.exec(place);
    w.exec(
      renameBurgCommand(w.session, w.doc, {
        levelId: w.level.id,
        id: place.markerId,
        name: 'Elmwood',
      }),
    );
    expect(w.labels().find((l) => l.id === place.labelId)!.text).toBe('Elmwood');
    w.history().undo();
    expect(w.labels().find((l) => l.id === place.labelId)!.text).toBe('Oakvale');
    const count = w.labels().length;
    w.exec(deleteBurgsCommand(w.session, w.doc, { levelId: w.level.id, ids: [place.markerId] }));
    expect(w.labels()).toHaveLength(count - 1);
    expect(w.doc.markers.some((m) => m.id === place.markerId)).toBe(false);
    w.history().undo();
    expect(w.labels()).toHaveLength(count);
    expect(w.doc.markers.some((m) => m.id === place.markerId)).toBe(true);

    const poi = placePoiCommand(w.session, w.doc, { type: 'cave', name: 'Deep Hole', pos: [3, 3] });
    w.exec(poi);
    expect(w.doc.markers.find((m) => m.id === poi.markerId)).toMatchObject({
      poi: 'cave',
      label: 'Deep Hole',
    });
    expect(() =>
      placePoiCommand(w.session, w.doc, { type: 'castle' as never, pos: [0, 0] }),
    ).toThrow();
  });
});

describe('settlement and continent maps from a marker', () => {
  async function burg(size: 'town' | 'hamlet') {
    const w = await setup();
    const place = placeBurgCommand(w.session, w.doc, {
      levelId: w.level.id,
      name: 'Oakvale',
      size,
      pos: [0, 0],
    });
    w.exec(place);
    return { w, id: place.markerId };
  }
  const kindOf = (s: Session, id: string) => s.project.maps.find((m) => m.id === id)!.kind;
  const opts = { library: new Map() as never, accept: true };

  it('a town marker yields a settlement child, a hamlet marker a battlemap child', async () => {
    const town = await burg('town');
    const r = await createSettlementMapForMarker(town.w.session, town.w.doc.id, town.id, opts);
    expect(kindOf(town.w.session, r!.mapId)).toBe('settlement');
    expect(town.w.doc.markers.find((m) => m.id === town.id)!.target).toBe(r!.mapId);
    const hamlet = await burg('hamlet');
    const r2 = await createSettlementMapForMarker(
      hamlet.w.session,
      hamlet.w.doc.id,
      hamlet.id,
      opts,
    );
    expect(kindOf(hamlet.w.session, r2!.mapId)).toBe('battlemap');
  });

  it('refuses a marker linked by hand and a marker without a size', async () => {
    const b = await burg('town');
    const cont = await createContinentMapForMarker(b.w.session, b.w.doc.id, b.id);
    await expect(
      createSettlementMapForMarker(b.w.session, b.w.doc.id, b.id, opts),
    ).rejects.toThrow();
    expect(b.w.doc.markers.find((m) => m.id === b.id)!.target).toBe(cont);
    const poi = placePoiCommand(b.w.session, b.w.doc, { type: 'ruins', pos: [1, 1] });
    b.w.exec(poi);
    await expect(
      createSettlementMapForMarker(b.w.session, b.w.doc.id, poi.markerId, opts),
    ).rejects.toThrow();
  });

  it('creates an empty linked continent map', async () => {
    const b = await burg('town');
    const id = await createContinentMapForMarker(b.w.session, b.w.doc.id, b.id, 'Eastern lands');
    expect(kindOf(b.w.session, id)).toBe('continent');
    expect(b.w.session.project.maps.find((m) => m.id === id)!.parent).toBe(b.w.doc.id);
    expect(b.w.doc.markers.find((m) => m.id === b.id)!.target).toBe(id);
  });
});

describe('re-accepting a generated world keeps the user work', () => {
  it('keeps user rivers and labels, placed and edited burgs, and replaces the rest', async () => {
    const w = await setup();
    const lvl = w.level.id;
    const add = addSettlementItemCommand(w.session, w.doc, {
      levelId: lvl,
      spec: {
        kind: 'river',
        points: [
          [0, 0],
          [1, 1],
        ],
        width: 0.1,
      },
    });
    w.exec(userEditCommand(w.session, w.doc, { levelId: lvl, ids: [add.itemId] }, add));
    const redrawn = w.rivers().find((r) => r.id !== add.itemId)!;
    w.exec(
      redrawRiverCommand(w.session, w.doc, {
        levelId: lvl,
        id: redrawn.id,
        points: [
          [4, 4],
          [5, 5],
        ],
      }),
    );
    const [l1, l2] = w.labels();
    w.exec(
      userEditCommand(
        w.session,
        w.doc,
        { levelId: lvl, ids: [l1.id] },
        setSettlementPropsCommand(w.session, w.doc, {
          levelId: lvl,
          ids: [l1.id],
          patch: { text: 'Mine' },
        }),
      ),
    );
    const gen = w.doc.markers.filter((m) => m.burg !== undefined);
    expect(gen.length).toBeGreaterThan(2);
    w.exec(
      setMarkerPropsCommand(w.session, w.doc, { ids: [gen[0].id], patch: { note: 'Capital' } }),
    );
    w.exec(moveBurgsCommand(w.session, w.doc, { levelId: lvl, ids: [gen[1].id], delta: [1, 0] }));
    const placed = placeBurgCommand(w.session, w.doc, {
      levelId: lvl,
      name: 'New',
      size: 'town',
      pos: [9, 9],
    });
    w.exec(placed);

    accept(w.session, 'second-seed');

    expect(w.rivers().some((r) => r.id === add.itemId)).toBe(true);
    expect(w.rivers().some((r) => r.id === redrawn.id)).toBe(true);
    expect(w.rivers().filter((r) => r.user)).toHaveLength(2);
    expect(w.labels().find((l) => l.id === l1.id)!.text).toBe('Mine');
    expect(w.labels().some((l) => l.id === l2.id)).toBe(false);
    expect(w.labels().some((l) => l.id === placed.labelId)).toBe(true);
    const ids = new Set(w.doc.markers.map((m) => m.id));
    expect(ids.has(gen[0].id)).toBe(true);
    expect(ids.has(gen[1].id)).toBe(true);
    expect(ids.has(gen[2].id)).toBe(false);
    expect(ids.has(placed.markerId)).toBe(true);
    const burgIds = w.doc.markers.filter((m) => m.burg !== undefined).map((m) => m.burg);
    expect(new Set(burgIds).size).toBe(burgIds.length);
    // Undo puts the first world back.
    w.history().undo();
    expect(w.doc.markers.some((m) => m.id === gen[2].id)).toBe(true);
  });
});

describe('settlement tools on a world map', () => {
  it('hit-tests world rivers and labels, and edits a label (text, angle, size)', async () => {
    const w = await setup();
    const set = collectSettlement(w.level.layers);
    // Labels are on top; some point of a river is still free to hit.
    expect(w.rivers().some((r) => r.points.some((p) => settlementHit(p, set, 0.05) === r.id))).toBe(
      true,
    );
    const label = w.labels()[0];
    expect(w.labels().map((l) => l.id)).toContain(settlementHit(label.pos, set, 0.05));

    w.exec(
      userEditCommand(
        w.session,
        w.doc,
        { levelId: w.level.id, ids: [label.id] },
        setSettlementPropsCommand(w.session, w.doc, {
          levelId: w.level.id,
          ids: [label.id],
          patch: { text: 'Renamed', angle: 30, size: 2 },
        }),
      ),
    );
    expect(w.labels()[0]).toMatchObject({ text: 'Renamed', angle: 30, size: 2, user: true });
    w.history().undo();
    expect(w.labels()[0]).toMatchObject({ text: label.text, angle: label.angle });
    expect(w.labels()[0].user).toBeUndefined();
  });
});
