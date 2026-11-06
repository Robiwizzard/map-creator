import { describe, expect, it } from 'vitest';
import { createMap } from '../../model/mapActions';
import { createProject } from '../../model/projectIO';
import { MemoryProjectStore } from '../../model/projectStore';
import { layerItemCount } from '../../model/layers';
import { filterForPlayer } from '../../model/visibility';
import { distanceToPolyline, pointInPolygon, polygonArea } from '../../model/settlementGeometry';
import { GeneratorRun } from '../framework';
import { createRng } from '../rng';
import {
  GATE_COUNT,
  settlementStructureGenerator as gen,
  type SettlementStructureParams,
} from './settlementStructure';

type Pt = [number, number];

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function run(seed: string, over: Partial<SettlementStructureParams> = {}) {
  const out = gen.run({
    rng: createRng(seed),
    params: { ...gen.defaults, ...over },
    map: {} as never,
    library: new Map(),
    levelId: 'l',
    occupancy: {} as never,
  });
  return out.settlement;
}

/** Area of the overlap of two convex polygons (clip a by every edge of b). */
function overlapArea(a: Pt[], b: Pt[]): number {
  const orient = Math.sign(
    b.reduce((s, p, i) => {
      const q = b[(i + 1) % b.length];
      return s + (p[0] * q[1] - q[0] * p[1]);
    }, 0),
  );
  let poly = a;
  for (let i = 0; i < b.length && poly.length >= 3; i++) {
    const p = b[i];
    const q = b[(i + 1) % b.length];
    const f = (r: Pt) => -orient * ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    const next: Pt[] = [];
    for (let k = 0; k < poly.length; k++) {
      const u = poly[k];
      const v = poly[(k + 1) % poly.length];
      const fu = f(u);
      const fv = f(v);
      if (fu <= 0) next.push(u);
      if (fu <= 0 !== fv <= 0) {
        const t = fu / (fu - fv);
        next.push([u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t]);
      }
    }
    poly = next;
  }
  return poly.length >= 3 ? polygonArea(poly) : 0;
}

const SEEDS = Array.from({ length: 10 }, (_, i) => `town-${i}`);

describe('settlement structure generator', () => {
  it.each(SEEDS)('walled river town %s has a consistent skeleton', (seed) => {
    const out = run(seed, { size: 'town', walls: true, river: true });
    const outline = out.landmarks!.find((l) => l.type === 'outline')!.points as Pt[];
    const plaza = out.landmarks!.find((l) => l.type === 'plaza')!.points as Pt[];
    const wall = out.walls![0];
    const wallPts = wall.points as Pt[];

    // Closed wall enclosing the plaza.
    expect(wall.closed).toBe(true);
    expect(wallPts.length).toBeGreaterThanOrEqual(3);
    for (const q of plaza) expect(pointInPolygon(q, wallPts)).toBe(true);

    // Every gate lies on the wall; count follows the size; each has a main road.
    expect(out.gates).toHaveLength(GATE_COUNT.town);
    for (const g of out.gates!) {
      expect(distanceToPolyline(g.pos as Pt, wallPts, true)).toBeLessThan(1e-6);
      const road = out.streets!.find((s) => s.key === g.roadKey)!;
      expect(road.class).toBe('main');
      expect(road.points.some((q) => dist(q as Pt, g.pos as Pt) < 1e-9)).toBe(true);
    }

    // The river crosses the outline.
    const river = out.rivers![0].points as Pt[];
    expect(river.some((q) => pointInPolygon(q, outline))).toBe(true);
    expect(river.some((q) => !pointInPolygon(q, outline))).toBe(true);

    // Wards tile the inside: same total area, no pairwise overlap, all within the outline.
    const wards = out.wards!.map((w) => w.points as Pt[]);
    const inner = polygonArea(outline);
    const total = wards.reduce((s, w) => s + polygonArea(w), 0);
    expect(Math.abs(total - inner) / inner).toBeLessThan(0.001);
    for (let i = 0; i < wards.length; i++)
      for (let j = i + 1; j < wards.length; j++)
        expect(overlapArea(wards[i], wards[j])).toBeLessThan(inner * 1e-6);
    for (const w of wards)
      for (const q of w)
        expect(pointInPolygon(q, outline) || distanceToPolyline(q, outline, true) < 1e-6).toBe(
          true,
        );

    // Bridges sit where a road meets the river.
    for (const b of out.landmarks!.filter((l) => l.type === 'bridge')) {
      expect(distanceToPolyline(b.pos as Pt, river)).toBeLessThan(1e-6);
      expect(
        out.streets!.some((s) => distanceToPolyline(b.pos as Pt, s.points as Pt[]) < 1e-6),
      ).toBe(true);
    }
    const types = out.wards!.map((w) => w.wardType);
    for (const ty of ['market', 'temple', 'military']) expect(types).toContain(ty);
  });

  it('is deterministic per seed and differs between seeds', () => {
    expect(run('a')).toEqual(run('a'));
    expect(run('a')).not.toEqual(run('b'));
  });

  it('puts the citadel on the wall for a fortress and adds docks for a port', () => {
    const f = run('f', { fortress: true });
    const c = f.landmarks!.find((l) => l.type === 'citadel')!;
    expect(distanceToPolyline(c.pos as Pt, f.walls![0].points as Pt[], true)).toBeLessThan(1e-6);

    const port = run('p', { port: true, coast: 'S' });
    expect(port.waterBodies![0].kind).toBe('coast');
    expect(port.landmarks!.some((l) => l.type === 'docks')).toBe(true);
    expect(port.wards!.some((w) => w.wardType === 'docks')).toBe(true);
    const outline = port.landmarks!.find((l) => l.type === 'outline')!.points as Pt[];
    for (const q of port.waterBodies![0].points as Pt[])
      expect(pointInPolygon(q, outline)).toBe(false);
  });

  it('skips walls and gates when walls are off, and supports every size', () => {
    const o = run('w', { walls: false });
    expect(o.walls).toBeUndefined();
    expect(o.gates).toBeUndefined();
    expect(o.streets!.length).toBeGreaterThan(0);
    for (const size of ['hamlet', 'village', 'city', 'capital'] as const)
      expect(run('s', { size }).wards!.length).toBeGreaterThanOrEqual(3);
  });

  it('accepts as one undoable step onto the right layers, then undoes exactly', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    const ref = await createMap(s, { name: 'T', kind: 'settlement', parent: 'world' });
    const doc = s.maps.get(ref.id)!;
    const levelId = doc.levels[0].id;
    const before = JSON.stringify(doc.levels);
    const r = new GeneratorRun(gen, { session: s, doc, levelId, library: new Map() }, 'seed-1', {
      ...gen.defaults,
      streets: false,
    });
    r.preview();
    expect(r.previewLayers().length).toBeGreaterThan(0);
    expect(JSON.stringify(doc.levels)).toBe(before);
    r.accept();
    const layer = (id: string) => doc.levels[0].layers.find((l) => l.id === id)!;
    expect(layer('walls').settlement!.walls).toHaveLength(1);
    const g = layer('walls').settlement!.gates!;
    expect(g[0].wallId).toBe(layer('walls').settlement!.walls![0].id);
    expect(layer('streets').settlement!.streets!.some((x) => x.id === g[0].roadId)).toBe(true);
    expect(layer('blocks').settlement!.wards!.length).toBeGreaterThan(2);
    expect(layer('water').settlement!.rivers).toHaveLength(1);
    expect(layerItemCount(doc, 'blocks')).toBe(layer('blocks').settlement!.wards!.length);
    expect(doc.seed).toBe('seed-1');
    const player = filterForPlayer(doc).levels[0].layers.find((l) => l.id === 'blocks')!;
    expect(player.settlement!.wards).toHaveLength(layer('blocks').settlement!.wards!.length);
    s.historyFor(doc.id).undo();
    expect(JSON.stringify(doc.levels)).toBe(before);
    s.historyFor(doc.id).redo();
    expect(layer('walls').settlement!.walls).toHaveLength(1);
  });
});
