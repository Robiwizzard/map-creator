import { describe, expect, it } from 'vitest';
import { createMap } from '../../model/mapActions';
import { createProject } from '../../model/projectIO';
import { MemoryProjectStore } from '../../model/projectStore';
import { LOT_BUILDING_TYPES, WARD_LOT_PROFILES } from '../../model/lotTypes';
import type { WardType } from '../../model/settlement';
import { GeneratorRun } from '../framework';
import { createRng } from '../rng';
import {
  settlementStructureGenerator as gen,
  type SettlementStructureParams,
} from './settlementStructure';

type Pt = [number, number];

function run(seed: string, over: Partial<SettlementStructureParams> = {}) {
  return gen.run({
    rng: createRng(seed),
    params: { ...gen.defaults, ...over },
    map: {} as never,
    library: new Map(),
    levelId: 'l',
    occupancy: {} as never,
  }).settlement;
}

// --- Independent geometry for the checks (not the generator's helpers).
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function segSeg(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den;
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
  return t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9
    ? [a[0] + rx * t, a[1] + ry * t]
    : null;
}

function ptSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return dist(p, [a[0] + dx * t, a[1] + dy * t]);
}

function inside(p: Pt, poly: Pt[]): boolean {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) r = !r;
  }
  return r;
}

/** Distance between a segment (the centre line of a street or river) and a polygon. */
function segPoly(a: Pt, b: Pt, poly: Pt[]): number {
  if (inside(a, poly) || inside(b, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const c = poly[i];
    const d = poly[(i + 1) % poly.length];
    if (segSeg(a, b, c, d)) return 0;
    best = Math.min(best, ptSeg(a, c, d), ptSeg(b, c, d), ptSeg(c, a, b), ptSeg(d, a, b));
  }
  return best;
}

type Out = NonNullable<ReturnType<typeof run>>;

/** Street graph rebuilt from the output geometry: planarised, plaza merged to one node. */
function pathExists(out: Out, from: Pt): boolean {
  const streets = out.streets!;
  const river = out.rivers?.[0].points as Pt[] | undefined;
  const bridges = out.landmarks!.filter((l) => l.type === 'bridge').map((l) => l.pos as Pt);
  const plaza = out.landmarks!.find((l) => l.type === 'plaza')!.points as Pt[];
  const pc: Pt = [
    plaza.reduce((s, p) => s + p[0], 0) / plaza.length,
    plaza.reduce((s, p) => s + p[1], 0) / plaza.length,
  ];
  const pr = Math.max(...plaza.map((p) => dist(p, pc))) + 1e-6;

  const segs: [Pt, Pt][] = [];
  for (const st of streets)
    for (let i = 0; i + 1 < st.points.length; i++)
      segs.push([st.points[i] as Pt, st.points[i + 1] as Pt]);
  // Split every segment at every crossing/touch with another one.
  const cuts: Pt[][] = segs.map((s) => [s[0], s[1]]);
  segs.forEach((s, i) =>
    segs.forEach((o, j) => {
      if (i === j) return;
      for (const q of [o[0], o[1]]) if (ptSeg(q, s[0], s[1]) < 1e-4) cuts[i].push(q);
      const h = segSeg(s[0], s[1], o[0], o[1]);
      if (h) cuts[i].push(h);
    }),
  );
  const nodes: Pt[] = [];
  const node = (p: Pt) => {
    if (dist(p, pc) <= pr) return 0; // the plaza is one node
    let i = nodes.findIndex((n) => dist(n, p) < 1e-3);
    if (i < 0) i = nodes.push(p) - 1;
    return i + 1;
  };
  const adj = new Map<number, Set<number>>();
  const link = (a: number, b: number) => {
    if (a === b) return;
    (adj.get(a) ?? adj.set(a, new Set()).get(a)!).add(b);
    (adj.get(b) ?? adj.set(b, new Set()).get(b)!).add(a);
  };
  segs.forEach((s, i) => {
    const pts = cuts[i].sort((p, q) => dist(p, s[0]) - dist(q, s[0]));
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k];
      const b = pts[k + 1];
      if (dist(a, b) < 1e-6) continue;
      // Crossing the river is allowed only on a bridge.
      let ok = true;
      if (river)
        for (let r = 0; r + 1 < river.length; r++) {
          const h = segSeg(a, b, river[r], river[r + 1]);
          if (h && !bridges.some((br) => dist(br, h) < 0.51)) ok = false;
        }
      if (ok) link(node(a), node(b));
    }
  });
  const start = node(from);
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length) {
    const n = stack.pop()!;
    if (n === 0) return true;
    for (const m of adj.get(n) ?? []) {
      if (seen.has(m)) continue;
      seen.add(m);
      stack.push(m);
    }
  }
  return false;
}

const SEEDS = Array.from({ length: 10 }, (_, i) => `town-${i}`);

describe('settlement streets, blocks and lots', () => {
  it.each(SEEDS)('walled river town %s is connected, with sound lots', (seed) => {
    const out = run(seed, { size: 'town', walls: true, river: true })!;
    const river = out.rivers![0];

    // A street path leads from every gate to the plaza, crossing the river only on bridges.
    expect(out.gates!.length).toBeGreaterThanOrEqual(2);
    for (const g of out.gates!) expect(pathExists(out, g.pos as Pt)).toBe(true);
    expect(out.landmarks!.some((l) => l.type === 'bridge')).toBe(true);
    expect(out.streets!.some((s) => s.class === 'street')).toBe(true);

    expect(out.blocks!.length).toBeGreaterThan(3);
    expect(out.lots!.length).toBeGreaterThan(20);
    // Blocks keep clear of the river, so the water stays visible under them.
    for (const block of out.blocks!)
      for (let i = 0; i + 1 < river.points.length; i++)
        expect(
          segPoly(river.points[i] as Pt, river.points[i + 1] as Pt, block.points as Pt[]),
        ).toBeGreaterThanOrEqual(river.width / 2 - 1e-6);
    const blockKeys = new Set(out.blocks!.map((b) => b.key));
    for (const lot of out.lots!) {
      expect(lot.buildingType).not.toBe('');
      expect(LOT_BUILDING_TYPES).toContain(lot.buildingType);
      expect(blockKeys.has(lot.blockKey)).toBe(true);
      const poly = lot.points as Pt[];

      // No overlap with a street (buffered by half its width) or the river.
      let touches = false;
      for (const st of out.streets!) {
        for (let i = 0; i + 1 < st.points.length; i++) {
          const d = segPoly(st.points[i] as Pt, st.points[i + 1] as Pt, poly);
          expect(d).toBeGreaterThanOrEqual(st.width / 2 - 1e-6);
          if (d <= st.width / 2 + 0.1) touches = true;
        }
      }
      expect(touches).toBe(true);
      for (let i = 0; i + 1 < river.points.length; i++)
        expect(segPoly(river.points[i] as Pt, river.points[i + 1] as Pt, poly)).toBeGreaterThan(
          river.width / 2,
        );
    }

    // Landmarks take their own lots.
    for (const ty of ['temple', 'keep-hall', 'market-hall'])
      expect(out.lots!.filter((l) => l.buildingType === ty)).toHaveLength(1);
  });

  it('is deterministic per seed', () => {
    expect(run('d1')).toEqual(run('d1'));
    expect(run('d1')).not.toEqual(run('d2'));
  });

  it('generates a city in under 3 s', () => {
    const t0 = performance.now();
    const out = run('perf', { size: 'city' })!;
    const ms = performance.now() - t0;
    console.log(`city generation: ${ms.toFixed(0)} ms, ${out.lots!.length} lots`);
    expect(out.lots!.length).toBeGreaterThan(100);
    expect(ms).toBeLessThan(3000);
  });

  it('works for every size, with a coast and without a plaza or river', () => {
    for (const size of ['hamlet', 'village', 'town', 'city', 'capital'] as const) {
      const out = run('sz', { size })!;
      expect(out.lots!.length).toBeGreaterThan(0);
    }
    const port = run('p', { port: true, coast: 'S', river: false, plaza: false })!;
    expect(port.lots!.length).toBeGreaterThan(10);
    expect(port.lots!.some((l) => l.buildingType === 'warehouse')).toBe(true);
  });

  it('leaves out streets and lots when the option is off', () => {
    const out = run('s', { streets: false })!;
    expect(out.lots).toBeUndefined();
    expect(out.blocks).toBeUndefined();
  });

  it('has a distribution for every ward type, using known building types', () => {
    const wards: WardType[] = [
      'market',
      'craft',
      'residential',
      'rich',
      'slum',
      'docks',
      'temple',
      'military',
    ];
    for (const w of wards) {
      const p = WARD_LOT_PROFILES[w];
      expect(p.lotWidth).toBeGreaterThan(0);
      for (const ty of Object.keys(p.types)) expect(LOT_BUILDING_TYPES).toContain(ty);
    }
  });

  it('accepts onto the blocks layer with lots pointing at their blocks, and undoes', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    const ref = await createMap(s, { name: 'T', kind: 'settlement', parent: 'world' });
    const doc = s.maps.get(ref.id)!;
    const levelId = doc.levels[0].id;
    const before = JSON.stringify(doc.levels);
    const r = new GeneratorRun(gen, { session: s, doc, levelId, library: new Map() }, 'seed-1');
    r.preview();
    r.accept();
    const blocks = doc.levels[0].layers.find((l) => l.id === 'blocks')!.settlement!;
    expect(blocks.lots!.length).toBeGreaterThan(10);
    const ids = new Set(blocks.blocks!.map((b) => b.id));
    for (const lot of blocks.lots!) expect(ids.has(lot.blockId)).toBe(true);
    s.historyFor(doc.id).undo();
    expect(JSON.stringify(doc.levels)).toBe(before);
  });

  it('gives a clear error on a map that is not a settlement', async () => {
    const s = await createProject(new MemoryProjectStore(), 'W');
    const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
    const doc = s.maps.get(ref.id)!;
    const r = new GeneratorRun(gen, {
      session: s,
      doc,
      levelId: doc.levels[0].id,
      library: new Map(),
    });
    expect(() => r.preview()).toThrow(/does not work on this kind of map/);
  });
});
