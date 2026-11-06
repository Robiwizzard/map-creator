import { describe, expect, it } from 'vitest';
import { createMap, loadMap, setGridInSession } from '../../model/mapActions';
import { createProject } from '../../model/projectIO';
import { MemoryProjectStore } from '../../model/projectStore';
import { ENTERABLE_LOT_TYPES } from '../../model/lotTypes';
import { lotFootprint, settlementToBattlemapScale } from '../../model/lotMarkers';
import { collectSettlement } from '../../model/settlement';
import {
  addSettlementItemCommand,
  deleteSettlementItemsCommand,
  runSettlementInSession,
  setSettlementPropsCommand,
} from '../../model/settlementEdit';
import { polygonArea } from '../../model/settlementGeometry';
import type { Grid, MapDoc } from '../../model/types';
import { GeneratorRun } from '../framework';
import { openLazyMarker } from '../lazyMarker';
import { createRng } from '../rng';
import { settlementStructureGenerator as gen } from './settlementStructure';

type Pt = [number, number];
const library = new Map() as never;

/** A town on a new settlement map; `grid` overrides the map's own grid (not the project's). */
async function town(grid?: Grid) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'Riverton', kind: 'settlement', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  if (grid) await setGridInSession(s, ref.id, grid);
  new GeneratorRun(gen, { session: s, doc, levelId: doc.levels[0].id, library }, 'lazy-seed', {
    ...gen.defaults,
    size: 'town',
    walls: true,
    river: true,
    streets: true,
  }).accept();
  return { s, doc, id: ref.id };
}
const lots = (doc: MapDoc) => collectSettlement(doc.levels[0].layers).lots;
const enterable = (doc: MapDoc) =>
  lots(doc).filter((l) => ENTERABLE_LOT_TYPES.includes(l.buildingType));

describe('settlement lazy building markers', () => {
  it('adds a lazy marker per enterable lot in the same undo step', async () => {
    const { s, doc, id } = await town();
    const en = enterable(doc);
    expect(en.length).toBeGreaterThan(10);
    expect(doc.markers).toHaveLength(en.length);
    for (const l of en) {
      const m = doc.markers.find((x) => x.lotId === l.id)!;
      expect(m.lazy!.generator).toBe('building');
      expect(m.lazy!.params.type).toBe(l.buildingType);
    }
    expect(en.some((l) => l.buildingType === 'temple')).toBe(true);
    s.historyFor(id).undo();
    expect(doc.markers).toHaveLength(0);
    expect(lots(doc)).toHaveLength(0);
    s.historyFor(id).redo();
    expect(doc.markers).toHaveLength(en.length);
  });

  it('5 random enterable lots each open a battlemap matching building type and area', async () => {
    const { s, doc, id } = await town();
    const rng = createRng('pick');
    const picks = rng.shuffle(enterable(doc)).slice(0, 5);
    expect(picks).toHaveLength(5);
    const k = settlementToBattlemapScale(doc.grid);
    for (const lot of picks) {
      const m = doc.markers.find((x) => x.lotId === lot.id)!;
      const r = await openLazyMarker(s, id, m.id, { library, accept: true, seed: 'b' });
      const child = await loadMap(s, r!.mapId);
      expect(child.kind).toBe('battlemap');
      expect((child.areaRuns![0].params as { buildingType: string }).buildingType).toBe(
        lot.buildingType,
      );
      const want = polygonArea(lot.points) * k * k;
      const marker = doc.markers.find((x) => x.id === m.id)!;
      expect(Math.abs(polygonArea(marker.linkArea!) - want) / want).toBeLessThan(0.1);
      const outer = child.levels[0].layers.flatMap((l) => l.walls ?? []).find((w) => w.closed)!;
      expect(Math.abs(polygonArea(outer.points as Pt[]) - want) / want).toBeLessThan(0.1);
    }
  });

  it('converts units: metres scale to 5-ft cells, non-length units assume 5 ft', () => {
    const sq: Pt[] = [
      [0, 0],
      [4, 0],
      [4, 4],
      [0, 4],
    ];
    const g = (unit: string, size: number) => ({ type: 'square' as const, size, unit });
    expect(polygonArea(lotFootprint(sq, g('m', 1.5)))).toBeCloseTo(
      16 * ((1.5 * 3.28084) / 5) ** 2,
      1,
    );
    expect(polygonArea(lotFootprint(sq, g('cells', 1)))).toBeCloseTo(16, 5);
  });

  it('uses the settlement map grid, not the project grid', async () => {
    const { s, doc, id } = await town({ type: 'square', size: 4, unit: 'm' });
    expect(s.project.grid.unit).toBe('ft');
    const lot = enterable(doc)[0];
    const m = doc.markers.find((x) => x.lotId === lot.id)!;
    const k = (4 * 3.28084) / 5;
    expect(polygonArea(m.lazy!.params.footprint as Pt[])).toBeCloseTo(
      polygonArea(lot.points) * k * k,
      1,
    );
    const r = await openLazyMarker(s, id, m.id, { library, accept: true, seed: 'b' });
    const child = await loadMap(s, r!.mapId);
    const outer = child.levels[0].layers.flatMap((l) => l.walls ?? []).find((w) => w.closed)!;
    const want = polygonArea(lot.points) * k * k;
    expect(Math.abs(polygonArea(outer.points as Pt[]) - want) / want).toBeLessThan(0.1);
  });

  it('a new settlement map gets a metres grid and its town has viable interiors', async () => {
    const { s, doc, id } = await town();
    expect(doc.grid).toEqual({ type: 'square', size: 10, unit: 'm' });
    expect(s.project.grid.unit).toBe('ft');
    let n = 0;
    for (const m of [...doc.markers].slice(0, 12)) {
      const r = await openLazyMarker(s, id, m.id, { library, accept: false });
      const child = await loadMap(s, r!.mapId);
      const plan = r!.pending!.plan;
      const out = new GeneratorRun(
        plan.generator,
        { session: s, doc: child, levelId: child.levels[0].id, library, area: plan.area },
        'q',
        plan.params,
      ).preview() as { warnings?: string[] };
      const bad = (out.warnings ?? []).filter((w) => /small|could not be joined/i.test(w));
      expect(bad).toEqual([]);
      n++;
    }
    expect(n).toBeGreaterThan(5);
  });

  it('undoing a lot edit keeps markers other histories changed meanwhile', async () => {
    const { s, doc, id } = await town();
    const [a, b] = enterable(doc);
    await runSettlementInSession(s, id, (d) =>
      setSettlementPropsCommand(s, d, { ids: [a.id], patch: { buildingType: 'smithy' } }),
    );
    const mb = doc.markers.find((x) => x.lotId === b.id)!;
    const r = await openLazyMarker(s, id, mb.id, { library, accept: true, seed: 'b' });
    expect(doc.markers.find((x) => x.id === mb.id)!.target).toBe(r!.mapId);
    s.historyFor(id).undo();
    const after = doc.markers.find((x) => x.id === mb.id)!;
    expect(after.target).toBe(r!.mapId);
    expect(after.lazy).toBeFalsy();
  });

  it('hand-drawn lots follow the building type, undoably', async () => {
    const { s, doc, id } = await town();
    const block = collectSettlement(doc.levels[0].layers).blocks[0];
    const pts: Pt[] = block.points.slice(0, 3) as Pt[];
    const add = await runSettlementInSession(s, id, (d) =>
      addSettlementItemCommand(s, d, {
        spec: { kind: 'lot', points: pts, buildingType: 'yard', blockId: block.id },
      }),
    );
    const mine = () => doc.markers.filter((m) => m.lotId === add.itemId);
    expect(mine()).toHaveLength(0);
    const set = (buildingType: string) =>
      runSettlementInSession(s, id, (d) =>
        setSettlementPropsCommand(s, d, { ids: [add.itemId], patch: { buildingType } }),
      );
    await set('shop');
    expect(mine()).toHaveLength(1);
    expect(mine()[0].lazy!.params.type).toBe('shop');
    await set('smithy');
    expect(mine()).toHaveLength(1);
    expect(mine()[0].lazy!.params.type).toBe('smithy');
    await set('ruin');
    expect(mine()).toHaveLength(0);
    s.historyFor(id).undo();
    expect(mine()[0].lazy!.params.type).toBe('smithy');
  });

  it('keeps a generated marker when the lot changes or is deleted', async () => {
    const { s, doc, id } = await town();
    const lot = enterable(doc)[0];
    const m = doc.markers.find((x) => x.lotId === lot.id)!;
    const r = await openLazyMarker(s, id, m.id, { library, accept: true });
    await runSettlementInSession(s, id, (d) =>
      setSettlementPropsCommand(s, d, { ids: [lot.id], patch: { buildingType: 'ruin' } }),
    );
    const kept = doc.markers.find((x) => x.id === m.id)!;
    expect(kept.target).toBe(r!.mapId);
    await runSettlementInSession(s, id, (d) =>
      deleteSettlementItemsCommand(s, d, { ids: [lot.id] }),
    );
    expect(doc.markers.find((x) => x.id === m.id)!.target).toBe(r!.mapId);
    // an ungenerated one goes with its lot
    const other = enterable(doc)[0];
    await runSettlementInSession(s, id, (d) =>
      deleteSettlementItemsCommand(s, d, { ids: [other.id] }),
    );
    expect(doc.markers.some((x) => x.lotId === other.id)).toBe(false);
  });
});
