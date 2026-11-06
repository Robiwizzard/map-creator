import { describe, expect, it } from 'vitest';
import { loadMap } from '../../model/mapActions';
import { createProject } from '../../model/projectIO';
import { MemoryProjectStore } from '../../model/projectStore';
import { decodeTerrain, type PlainWorld } from '../../model/world';
import type { MapDoc, Marker } from '../../model/types';
import { GeneratorRun } from '../framework';
import { cancelLazy, openLazyMarker } from '../lazyMarker';
import { createContinentFromRegion } from './continentCommand';
import { continentFeaturesGenerator } from './continentFeaturesGenerator';
import { continentRefineGenerator } from './continentGenerator';
import { RIVER_BLOCK_WIDTH, segmentsCross } from './continentFeatures';
import { worldGenerator } from './worldGenerator';

type Pt = [number, number];

const asset = (id: string, category: string, tags: string[]) => [
  id,
  { id, category, tags, biomes: ['any'], footprint: [1, 1], variants: [], license: 'CC0-1.0' },
];
/** Fixture library: trees for forest symbols, a tent and a campfire for camps. */
const library = new Map<string, unknown>([
  asset('oak', 'symbol', ['tree']),
  asset('rock-prop', 'nature', ['tree']),
  asset('tent', 'object', ['tent']),
  asset('fire', 'object', ['campfire']),
] as [string, unknown][]) as never;

function rect(terrain: { bounds: number[] }, fx: number, fy: number, size: number): Pt[] {
  const [x0, y0, x1, y1] = terrain.bounds;
  const w = (x1 - x0) * size;
  const h = (y1 - y0) * size;
  const ax = x0 + (x1 - x0 - w) * fx;
  const ay = y0 + (y1 - y0 - h) * fy;
  return [
    [ax, ay],
    [ax + w, ay],
    [ax + w, ay + h],
    [ax, ay + h],
  ];
}

async function setupContinent(seed: string, fx = 0.5, density?: number) {
  const session = await createProject(new MemoryProjectStore(), 'W');
  const doc = session.rootMap;
  const run = new GeneratorRun(
    worldGenerator,
    { session, doc, levelId: doc.levels[0].id, library: new Map() },
    seed,
    { template: 'continents', cellsDesired: 2000, size: 'small' },
  );
  run.preview();
  run.accept();
  const terrain = doc.levels[0].layers.find((l) => l.type === 'terrain')!.terrain!;
  const id = await createContinentFromRegion(session, doc.id, {
    region: rect(terrain, fx, 0.5, 0.45),
    name: 'East',
    density,
  });
  const child = await loadMap(session, id);
  const target = { session, doc: child, levelId: child.levels[0].id, library };
  new GeneratorRun(continentRefineGenerator, target, `${seed}-r`).accept();
  return { session, child, target };
}

function addFeatures(c: Awaited<ReturnType<typeof setupContinent>>, seed: string) {
  new GeneratorRun(continentFeaturesGenerator, c.target, seed).accept();
}

interface Line {
  points: Pt[];
  group?: string;
  width?: number;
}
const layerItems = (doc: MapDoc, key: 'roads' | 'rivers'): Line[] =>
  doc.levels[0].layers.flatMap((l) => (l.settlement?.[key] ?? []) as unknown as Line[]);

const terrainOf = (doc: MapDoc) =>
  doc.levels[0].layers.find((l) => l.terrain)!.terrain as PlainWorld['terrain'];

const nearestCell = (d: ReturnType<typeof decodeTerrain>, p: Pt): number => {
  let best = 0;
  let bd = Infinity;
  for (let c = 0; c < d.count; c++) {
    const dd = (d.centers[2 * c] - p[0]) ** 2 + (d.centers[2 * c + 1] - p[1]) ** 2;
    if (dd < bd) [bd, best] = [dd, c];
  }
  return best;
};

const SEEDS = ['a', 'b', 'c'];

describe('continent local features', () => {
  it('places seeded, biome-aware features; minor roads stay on land and join the network', async () => {
    const seen: Record<string, number> = {};
    for (const seed of SEEDS) {
      const c = await setupContinent(seed);
      const roadsBefore = layerItems(c.child, 'roads');
      const markersBefore = c.child.markers.length;
      addFeatures(c, `${seed}-f`);
      const t = terrainOf(c.child);
      const d = decodeTerrain(t);
      const lazies = c.child.markers.filter((m) => m.lazy);
      expect(c.child.markers.length).toBeGreaterThan(markersBefore);
      for (const m of lazies) {
        const kind = m.lazy!.generator;
        seen[kind] = (seen[kind] ?? 0) + 1;
        const cell = nearestCell(d, m.pos);
        const biome = t.biomeNames[d.biomes[cell]];
        expect(d.heights[cell], `${seed} ${m.label}`).toBeGreaterThanOrEqual(t.seaLevel);
        expect(m.lazy!.params.biome).toBe(biome);
        if (kind === 'cave') expect(['hills-mountains', 'volcanic']).toContain(biome);
        if (kind === 'clearing') expect(['temperate-forest', 'jungle']).toContain(biome);
      }
      // Forest symbols: tree objects only.
      const objs = c.child.levels[0].layers.flatMap((l) => l.objects ?? []);
      expect(objs.length).toBeGreaterThan(0);
      expect(objs.every((o) => o.assetId === 'oak')).toBe(true);
      // Same seed, same placement.
      const again = await setupContinent(seed);
      addFeatures(again, `${seed}-f`);
      expect(again.child.markers.filter((m) => m.lazy).map((m) => m.pos)).toEqual(
        lazies.map((m) => m.pos),
      );

      // Minor roads: new trails only; every vertex on land, no segment over a wide river.
      const all = layerItems(c.child, 'roads');
      const minor = all.filter((r) => !roadsBefore.some((o) => o.points === r.points));
      expect(minor.length).toBeGreaterThan(0);
      const wide = layerItems(c.child, 'rivers').filter((r) => (r.width ?? 0) >= RIVER_BLOCK_WIDTH);
      for (const r of minor) {
        for (const p of r.points)
          expect(d.heights[nearestCell(d, p)]).toBeGreaterThanOrEqual(t.seaLevel);
        for (let i = 0; i + 1 < r.points.length; i++)
          for (const w of wide)
            for (let j = 0; j + 1 < w.points.length; j++)
              expect(
                segmentsCross(r.points[i], r.points[i + 1], w.points[j], w.points[j + 1]),
              ).toBe(false);
      }
      // Connectivity (independent union-find over shared vertices).
      const parent = new Map<string, string>();
      const key = (p: Pt) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
      const find = (k: string): string => {
        if (!parent.has(k)) parent.set(k, k);
        let r = k;
        while (parent.get(r) !== r) r = parent.get(r)!;
        parent.set(k, r);
        return r;
      };
      for (const r of all)
        for (let i = 0; i + 1 < r.points.length; i++)
          parent.set(find(key(r.points[i])), find(key(r.points[i + 1])));
      const villages = lazies.filter((m) => m.lazy!.generator === 'settlement');
      expect(villages.length).toBeGreaterThan(1);
      const worldNodes = roadsBefore
        .filter((r) => r.group !== 'searoutes')
        .flatMap((r) => r.points.map(key));
      for (const v of villages)
        expect(parent.has(key(v.pos)), `${seed} village on a road`).toBe(true);
      if (worldNodes.length) {
        const worldRoots = new Set(worldNodes.map(find));
        for (const v of villages) expect(worldRoots.has(find(key(v.pos)))).toBe(true);
      } else expect(new Set(villages.map((v) => find(key(v.pos)))).size).toBe(1);
    }
    for (const k of ['settlement', 'cave', 'ruins', 'camp'])
      expect(seen[k] ?? 0, `kind ${k}`).toBeGreaterThan(0);
  }, 240000);

  it('spacing scales with a non-default density, after the refinement', async () => {
    const c = await setupContinent('a', 0.5, 36);
    expect(c.child.generator?.id).toBe('continent-refine');
    addFeatures(c, 'a-f');
    const pts = c.child.markers.filter((m) => m.lazy).map((m) => m.pos);
    expect(pts.length).toBeGreaterThan(3);
    let min = Infinity;
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++)
        min = Math.min(min, Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]));
    // At density 36 one world cell is 6 continent cells; features keep at least 0.8 of it apart.
    expect(min).toBeGreaterThanOrEqual(0.8 * 6 - 1e-6);
  }, 240000);

  it('every lazy marker resolves in View mode to a child map of the expected kind', async () => {
    const wantGen: Record<string, string> = {
      cave: 'cave',
      ruins: 'dungeon',
      camp: 'outdoor-scatter',
      clearing: 'outdoor-scatter',
    };
    for (const seed of SEEDS) {
      const c = await setupContinent(seed, 0.4);
      addFeatures(c, `${seed}-g`);
      const lazies = c.child.markers.filter((m) => m.lazy);
      expect(lazies.length).toBeGreaterThan(3);
      for (const m0 of lazies) {
        const spec = m0.lazy!;
        const r = await openLazyMarker(c.session, c.child.id, m0.id, {
          library,
          accept: true,
          seed: 'x',
        });
        expect(r, m0.label).not.toBeNull();
        const m = c.child.markers.find((x) => x.id === m0.id) as Marker;
        expect(m.target).toBe(r!.mapId);
        expect(m.lazy).toBeUndefined();
        const child = c.session.maps.get(r!.mapId)!;
        // Accepted generator data: map-scope runs record `generator`, local ones an `areaRuns` entry.
        const run = child.generator ?? child.areaRuns?.[0];
        expect(child.generator?.accepted || !!child.areaRuns?.length, m0.label).toBe(true);
        const town = spec.generator === 'settlement' && spec.params.size === 'town';
        expect(child.kind).toBe(town ? 'settlement' : 'battlemap');
        if (wantGen[spec.generator])
          expect(run && 'id' in run ? run.id : (run as { generator: string }).generator).toBe(
            wantGen[spec.generator],
          );
        if (
          ['settlement', 'camp', 'clearing'].includes(spec.generator) &&
          child.kind === 'battlemap'
        )
          expect(run?.params?.biome, `${m0.label} biome reaches the generator`).toBe(
            spec.params.biome,
          );
        if (spec.generator === 'ruins')
          expect(child.areaRuns?.[0]?.params?.theme ?? child.generator?.params?.theme).toBe('ruin');
      }
      expect(
        c.child.markers.some((m) => m.lazy || (m.lazy === undefined && m.target === null && m.poi)),
      ).toBe(false);
    }
  }, 240000);

  it('Edit mode: a camp previews with tents and can be cancelled', async () => {
    const c = await setupContinent('a');
    const id = 'hand-camp';
    c.child.markers = [
      ...c.child.markers,
      {
        id,
        pos: [0, 0],
        label: 'Camp',
        target: null,
        visibility: 'player',
        lazy: { generator: 'camp', params: { biome: 'grassland' } },
      },
    ];
    const r = await openLazyMarker(c.session, c.child.id, id, {
      library,
      accept: false,
      seed: 's',
    });
    const pending = r!.pending!;
    expect(pending).toBeTruthy();
    const kid = c.session.maps.get(r!.mapId)!;
    const out = new GeneratorRun(
      pending.plan.generator,
      { session: c.session, doc: kid, levelId: kid.levels[0].id, library, area: pending.plan.area },
      's',
      pending.plan.params,
    ).preview() as { objects: { assetId: string }[] };
    expect(out.objects.some((o) => o.assetId === 'tent')).toBe(true);
    expect(out.objects.some((o) => o.assetId === 'fire')).toBe(true);
    expect(await cancelLazy(c.session, pending)).toBe(true);
    const m = c.child.markers.find((x) => x.id === id)!;
    expect(m.target).toBeNull();
    expect(m.lazy?.generator).toBe('camp');
    expect(c.session.project.maps.some((x) => x.id === r!.mapId)).toBe(false);
  }, 120000);

  it('runs once, undoes marker by marker, and blocks a later refinement', async () => {
    const c = await setupContinent('b');
    const before = c.child.markers.map((m) => m.id);
    const roads = layerItems(c.child, 'roads').length;
    addFeatures(c, 'b-f');
    expect(c.child.generator?.id).toBe('continent-features');
    expect(() =>
      new GeneratorRun(continentFeaturesGenerator, c.target, 'again').preview(),
    ).toThrow();
    expect(() => new GeneratorRun(continentRefineGenerator, c.target, 'again').preview()).toThrow();
    c.session.historyFor(c.child.id).undo();
    expect(c.child.markers.map((m) => m.id)).toEqual(before);
    expect(layerItems(c.child, 'roads').length).toBe(roads);
    c.session.historyFor(c.child.id).redo();
    expect(c.child.markers.length).toBeGreaterThan(before.length);
    const world = c.session.rootMap;
    expect(() =>
      new GeneratorRun(continentFeaturesGenerator, {
        session: c.session,
        doc: world,
        levelId: world.levels[0].id,
        library,
      }).preview(),
    ).toThrow();
  }, 120000);
});
