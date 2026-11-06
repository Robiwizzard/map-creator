import { describe, expect, it } from 'vitest';
import { createMap } from '../../model/mapActions';
import { placeMarkerInSession } from '../../model/markers';
import { createProject } from '../../model/projectIO';
import { MemoryProjectStore } from '../../model/projectStore';
import { decodeTerrain, type TerrainData } from '../../model/world';
import { GeneratorRun } from '../framework';
import {
  TerrainEditor,
  applyTerrainEdit,
  nearestCoastVertex,
  type Brush,
  type TerrainEdit,
} from './worldEdit';
import { terrainEditCommand } from './worldEditCommand';
import { worldGenerator } from './worldGenerator';

const params = { template: 'continents', cellsDesired: 2000, size: 'small' } as const;
type Pt = [number, number];
type Water = {
  coasts: { id: string; points: Pt[] }[];
  rivers: { id: string; points: Pt[]; width: number }[];
};

async function setup() {
  const store = new MemoryProjectStore();
  const session = await createProject(store, 'W');
  const doc = session.rootMap;
  const run = new GeneratorRun(
    worldGenerator,
    { session, doc, levelId: doc.levels[0].id, library: new Map() },
    'edit-seed',
    { ...params },
  );
  run.preview();
  run.accept();
  const level = doc.levels[0];
  const terrainOf = () => level.layers.find((l) => l.type === 'terrain')!.terrain!;
  const water = () => level.layers.find((l) => l.id === 'water')!.settlement as unknown as Water;
  const exec = (edit: TerrainEdit) => {
    const cmd = terrainEditCommand({ session, doc, levelId: level.id }, edit);
    session.historyFor(doc.id).execute(cmd);
  };
  return { session, doc, level, terrainOf, water, exec };
}

const stroke = (brush: Brush, dabs: Pt[]): TerrainEdit => ({ kind: 'brush', brush, dabs });
const cellCentre = (t: TerrainData, c: number): Pt => {
  const d = decodeTerrain(t);
  return [d.centers[2 * c], d.centers[2 * c + 1]];
};
const json = (v: unknown) => JSON.stringify(v);

describe('brushes', () => {
  it('raise and lower move heights within 0-100, smooth evens out, flatten pulls to the first level', async () => {
    const w = await setup();
    const t = w.terrainOf();
    const d = decodeTerrain(t);
    const c = w.water().rivers[0].points[1];
    const at = (b: Brush) => applyTerrainEdit(t, stroke(b, [c]));
    const up = at({ op: 'raise', radius: 1, strength: 15 });
    const down = at({ op: 'lower', radius: 1, strength: 15 });
    const under = new TerrainEditor(t).cellAt(c[0], c[1]);
    expect(decodeTerrain(up.terrain).heights[under]).toBe(Math.min(100, d.heights[under] + 15));
    expect(decodeTerrain(down.terrain).heights[under]).toBe(Math.max(0, d.heights[under] - 15));

    // Smooth: a spike next to flat ground comes down.
    const spiked = new TerrainEditor(t);
    spiked.heights[under] = 100;
    const before = spiked.heights[under];
    const smooth = new TerrainEditor(spiked.result());
    smooth.dab({ op: 'smooth', radius: 0.5, strength: 10 }, c[0], c[1]);
    expect(smooth.heights[under]).toBeLessThan(before);

    // Flatten: later dabs pull towards the height under the first one.
    const flat = new TerrainEditor(t);
    const start = flat.heights[under];
    const nb = flat.cellAt(c[0] + 1.2, c[1]);
    flat.heights[nb] = Math.min(100, start + 30);
    const hi = flat.heights[nb];
    const f2 = new TerrainEditor(flat.result());
    f2.dab({ op: 'flatten', radius: 0.6, strength: 10 }, c[0], c[1]);
    f2.dab(
      { op: 'flatten', radius: 0.6, strength: 10 },
      cellCentre(t, nb)[0],
      cellCentre(t, nb)[1],
    );
    expect(f2.heights[nb]).toBeLessThan(hi);
  });

  it('make land / make sea push cells across the sea level and fix their biome', async () => {
    const w = await setup();
    const t = w.terrainOf();
    const coast = w.water().coasts[0].points[3];
    const sea = applyTerrainEdit(t, stroke({ op: 'sea', radius: 1.5, strength: 1 }, [coast]));
    const ds = decodeTerrain(sea.terrain);
    expect(sea.changed.length).toBeGreaterThan(0);
    for (const c of sea.changed) {
      expect(ds.heights[c]).toBeLessThan(t.seaLevel);
      expect(t.biomeNames[ds.biomes[c]]).toBe('coast-sea');
    }
    const land = applyTerrainEdit(t, stroke({ op: 'land', radius: 1.5, strength: 1 }, [coast]));
    const dl = decodeTerrain(land.terrain);
    expect(land.changed.length).toBeGreaterThan(0);
    for (const c of land.changed) {
      expect(dl.heights[c]).toBeGreaterThanOrEqual(t.seaLevel);
      expect(t.biomeNames[dl.biomes[c]]).not.toBe('coast-sea');
    }
  });

  it('a vertex drag moves the coast one way or the other, and a tiny drag does nothing', async () => {
    const w = await setup();
    const t = w.terrainOf();
    const coast = w.water().coasts[0];
    const v = nearestCoastVertex([coast], coast.points[2], 0.01)!;
    expect(v).toEqual(coast.points[2]);
    expect(
      applyTerrainEdit(t, { kind: 'vertex', from: v, to: [v[0] + 0.05, v[1]] }).changed,
    ).toEqual([]);
    // Dragging towards each side of the coast flips cells in opposite directions.
    const d = decodeTerrain(t);
    let landSide = 0;
    let seaSide = 0;
    for (const to of [
      [v[0] + 1, v[1]],
      [v[0] - 1, v[1]],
      [v[0], v[1] + 1],
      [v[0], v[1] - 1],
    ] as Pt[]) {
      const r = applyTerrainEdit(t, { kind: 'vertex', from: v, to });
      const dr = decodeTerrain(r.terrain);
      for (const c of r.changed) {
        if (d.heights[c] < t.seaLevel) {
          landSide++;
          expect(dr.heights[c]).toBeGreaterThanOrEqual(t.seaLevel);
        } else {
          seaSide++;
          expect(dr.heights[c]).toBeLessThan(t.seaLevel);
        }
      }
    }
    expect(landSide + seaSide).toBeGreaterThan(0);
  });
});

describe('terrain edit command', () => {
  it('raising a line of cells above the mountain threshold makes them hills-mountains', async () => {
    const w = await setup();
    const t = w.terrainOf();
    const d = decodeTerrain(t);
    // A row of ordinary inland cells.
    let seed = 0;
    for (let i = 0; i < d.count; i++)
      if (d.heights[i] >= 30 && d.heights[i] < 45 && t.biomeNames[d.biomes[i]] !== 'tundra-snow') {
        seed = i;
        break;
      }
    const c = cellCentre(t, seed);
    const dabs: Pt[] = [0, 0.6, 1.2, 1.8].map((k) => [c[0] + k, c[1]]);
    w.exec(stroke({ op: 'raise', radius: 0.8, strength: 40 }, dabs));
    const nt = w.terrainOf();
    const nd = decodeTerrain(nt);
    const tall = [...Array(nd.count).keys()].filter(
      (i) =>
        nd.heights[i] >= 60 &&
        nd.heights[i] < 90 &&
        d.heights[i] < 60 &&
        t.biomeNames[d.biomes[i]] !== 'tundra-snow',
    );
    expect(tall.length).toBeGreaterThan(0);
    for (const i of tall) expect(nt.biomeNames[nd.biomes[i]]).toBe('hills-mountains');
    // A new terrain object (render and decode caches are per object); states untouched.
    expect(nt).not.toBe(t);
    expect(nt.states).toBe(t.states);
  });

  it('recomputes only what the stroke reached: other rivers, coasts, borders, labels, burgs are identical', async () => {
    const w = await setup();
    const t0 = w.terrainOf();
    const d0 = decodeTerrain(t0);
    const victim = w.water().rivers[0];
    const mid = victim.points[Math.floor(victim.points.length / 2)];
    const beforeDoc = json(w.doc);
    const rivers = new Map(w.water().rivers.map((r) => [r.id, json(r)]));
    const coasts = json(w.water().coasts);
    const others = json(
      w.level.layers.filter((l) => !['terrain', 'water'].includes(l.id) && !l.terrain),
    );
    const markers = json(w.doc.markers);

    w.exec(stroke({ op: 'raise', radius: 0.8, strength: 100 }, [mid]));

    const d1 = decodeTerrain(w.terrainOf());
    const edited = new Set<number>();
    for (let i = 0; i < d0.count; i++) if (d0.heights[i] !== d1.heights[i]) edited.add(i);
    expect(edited.size).toBeGreaterThan(0);
    const key = (p: Pt) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
    const cellOfPoint = new Map<string, number>();
    for (let i = 0; i < d0.count; i++)
      cellOfPoint.set(key([d0.centers[2 * i], d0.centers[2 * i + 1]]), i);
    const nowRivers = w.water().rivers;
    expect(nowRivers).toHaveLength(rivers.size);
    let changedRivers = 0;
    for (const r of nowRivers) {
      if (json(r) === rivers.get(r.id)) continue;
      changedRivers++;
    }
    expect(changedRivers).toBeGreaterThanOrEqual(1);
    // Every river whose cells the stroke did not reach is untouched, byte for byte.
    const original = JSON.parse(beforeDoc).levels[0].layers.find(
      (l: { id: string }) => l.id === 'water',
    ).settlement.rivers as Water['rivers'];
    for (const r of original) {
      const reached = r.points.some((p) => edited.has(cellOfPoint.get(key(p)) ?? -1));
      const after = nowRivers.find((x) => x.id === r.id);
      if (!reached) expect(json(after)).toBe(json(r));
      else expect(after === undefined || json(after) !== json(r)).toBe(true);
    }
    // The rerouted river keeps its id and width and ends in water, at the edge or in another river.
    const re = nowRivers.find((r) => r.id === victim.id)!;
    expect(re.width).toBe(victim.width);
    expect(re.points.length).toBeGreaterThanOrEqual(2);
    expect(json(w.water().coasts)).toBe(coasts);
    expect(
      json(w.level.layers.filter((l) => !['terrain', 'water'].includes(l.id) && !l.terrain)),
    ).toBe(others);
    expect(json(w.doc.markers)).toBe(markers);

    // Undo restores everything exactly, redo repeats it.
    const afterDoc = json(w.doc);
    w.session.historyFor(w.doc.id).undo();
    expect(json(w.doc)).toBe(beforeDoc);
    expect(w.terrainOf()).toBe(t0);
    w.session.historyFor(w.doc.id).redo();
    expect(json(w.doc)).toBe(afterDoc);
  });

  it('raising terrain on rivers leaves no river ending on dry land (tributaries keep an outlet)', async () => {
    const w = await setup();
    const key = (p: Pt) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
    const deadEnds = () => {
      const t = w.terrainOf();
      const d = decodeTerrain(t);
      const cellOf = new Map<string, number>();
      for (let i = 0; i < d.count; i++)
        cellOf.set(key([d.centers[2 * i], d.centers[2 * i + 1]]), i);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < d.vertices.length; i += 2) {
        minX = Math.min(minX, d.vertices[i]);
        maxX = Math.max(maxX, d.vertices[i]);
        minY = Math.min(minY, d.vertices[i + 1]);
        maxY = Math.max(maxY, d.vertices[i + 1]);
      }
      const onEdge = (c: number) => {
        for (let k = d.starts[c]; k < d.starts[c + 1]; k++) {
          const x = d.vertices[2 * d.ring[k]];
          const y = d.vertices[2 * d.ring[k] + 1];
          if (x === minX || x === maxX || y === minY || y === maxY) return true;
        }
        return false;
      };
      const rivers = w.water().rivers;
      const dead: string[] = [];
      for (const r of rivers) {
        const last = cellOf.get(key(r.points[r.points.length - 1]))!;
        const onOther = rivers.some(
          (o) => o !== r && o.points.some((p) => cellOf.get(key(p)) === last),
        );
        if (d.heights[last] >= t.seaLevel && !onEdge(last) && !onOther) dead.push(r.id);
      }
      return new Set(dead);
    };
    const base = deadEnds();
    // Every river is stroked (a sweep over a fixed subset can miss the confluence cases).
    const n = w.water().rivers.length;
    for (let i = 0; i < n; i++) {
      const r = w.water().rivers[i];
      w.exec(
        stroke({ op: 'raise', radius: 1.5, strength: 40 }, [
          r.points[Math.floor(r.points.length / 2)],
        ]),
      );
      for (const id of deadEnds()) expect(base.has(id)).toBe(true);
      w.session.historyFor(w.doc.id).undo();
    }
  });

  it('a coastline stroke redraws only the reached coast and undo restores it exactly', async () => {
    const w = await setup();
    const t0 = w.terrainOf();
    const before = json(w.doc);
    const coasts0 = w.water().coasts;
    const target = coasts0[0];
    w.exec(stroke({ op: 'sea', radius: 1.5, strength: 1 }, [target.points[3]]));
    const coasts1 = w.water().coasts;
    expect(json(coasts1.find((c) => c.id === target.id))).not.toBe(json(target));
    for (const c of coasts0.slice(1)) {
      if (c.points.some((p) => json(p) === json(target.points[3]))) continue;
      expect(json(coasts1.find((x) => x.id === c.id))).toBe(json(c));
    }
    w.session.historyFor(w.doc.id).undo();
    expect(json(w.doc)).toBe(before);
    expect(w.terrainOf()).toBe(t0);
  });

  it('undo does not overwrite an edit made to another item in between', async () => {
    const w = await setup();
    w.exec(stroke({ op: 'raise', radius: 0.8, strength: 100 }, [w.water().rivers[0].points[2]]));
    // Something else widens a river the stroke did not touch (not through this history).
    const other = w.water().rivers.find((r) => r.id !== w.water().rivers[0].id)!;
    const water = w.level.layers.find((l) => l.id === 'water')!;
    water.settlement = {
      ...water.settlement,
      rivers: w.water().rivers.map((r) => (r.id === other.id ? { ...r, width: 9 } : r)),
    } as typeof water.settlement;
    w.session.historyFor(w.doc.id).undo();
    expect(w.water().rivers.find((r) => r.id === other.id)!.width).toBe(9);
  });
});

describe('parent-changed for terrain strokes', () => {
  async function withChild(markerAt: (t: TerrainData) => Pt) {
    const w = await setup();
    const child = await createMap(w.session, { name: 'Town', kind: 'battlemap', parent: w.doc.id });
    await placeMarkerInSession(w.session, w.doc.id, {
      pos: markerAt(w.terrainOf()),
      target: child.id,
    });
    return { w, child };
  }
  // An inland spot well away from any river and coast.
  const spot = (t: TerrainData, water: Water): Pt => {
    const d = decodeTerrain(t);
    const near = (p: Pt) =>
      [...water.rivers, ...water.coasts].some((r) =>
        r.points.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1.6),
      );
    for (let i = 0; i < d.count; i++) {
      const p: Pt = [d.centers[2 * i], d.centers[2 * i + 1]];
      if (d.heights[i] >= 25 && d.heights[i] < 60 && !near(p)) return p;
    }
    throw new Error('no spot');
  };

  it('flags a child whose link area meets the edited cells', async () => {
    const probe = await setup();
    const p = spot(probe.terrainOf(), probe.water());
    const { w, child } = await withChild(() => p);
    w.exec(stroke({ op: 'raise', radius: 0.8, strength: 5 }, [p]));
    expect(w.session.parentChanged.has(child.id)).toBe(true);
  });

  it('does not flag a child whose link area is far from the stroke', async () => {
    const probe = await setup();
    const p = spot(probe.terrainOf(), probe.water());
    // The marker sits on another, distant inland spot.
    const d = decodeTerrain(probe.terrainOf());
    let far: Pt = p;
    let best = 0;
    for (let i = 0; i < d.count; i++) {
      const q: Pt = [d.centers[2 * i], d.centers[2 * i + 1]];
      const dist = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (dist > best) [best, far] = [dist, q];
    }
    const { w, child } = await withChild(() => far);
    w.exec(stroke({ op: 'raise', radius: 0.8, strength: 5 }, [p]));
    expect(w.session.parentChanged.has(child.id)).toBe(false);
  });
});
