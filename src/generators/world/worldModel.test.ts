import { describe, expect, it, vi } from 'vitest';
import { ensureLayers, layerItemCount } from '../../model/layers';
import { loadMap } from '../../model/mapActions';
import { WORLD_DEFAULT_GRID, createProject, newMapDoc, openProject } from '../../model/projectIO';
import { MemoryProjectStore } from '../../model/projectStore';
import { filterForPlayer } from '../../model/visibility';
import { decodeTerrain, terrainSignature, type PlainWorld } from '../../model/world';
import { GeneratorRun } from '../framework';
import { createRng } from '../rng';
import { generateWorld } from './pipeline';
import { worldGenerator } from './worldGenerator';
import { chainSegments, convertWorld } from './worldModel';

const params = { template: 'continents', cellsDesired: 2000, size: 'small' } as const;

describe('chainSegments', () => {
  it('chains directed segments into an open path and a closed loop', () => {
    const r = chainSegments(
      [
        [1, 2],
        [2, 3],
        [10, 11],
        [11, 12],
        [12, 10],
      ],
      true,
    );
    expect(r.filter((p) => p.closed)).toHaveLength(1);
    expect(r.find((p) => !p.closed)!.path).toEqual([1, 2, 3]);
  });

  it('walks undirected segments either way', () => {
    const r = chainSegments(
      [
        [1, 2],
        [3, 2],
        [3, 4],
      ],
      false,
    );
    expect(r).toHaveLength(1);
    expect(r[0].path).toHaveLength(4);
  });
});

describe('convertWorld', () => {
  const data = generateWorld('model-test', { cellsDesired: 2000, width: 1280, height: 720 });
  const plain = convertWorld(data);

  it('stores the cell heights and biomes compactly and exactly', () => {
    const d = decodeTerrain(plain.terrain);
    expect(d.count).toBe(data.heights.length);
    expect([...d.heights]).toEqual([...data.heights]);
    expect([...d.biomes]).toEqual([...data.biome]);
    expect([...d.states]).toEqual([...data.stateIds]);
    expect([...d.provinces]).toEqual([...data.provinceIds]);
    expect([...d.cultures]).toEqual([...data.cultureIds]);
    expect(plain.terrain.stateList).toHaveLength(data.states.length);
    expect(plain.terrain.provinceList.find((p) => p.id > 0)?.state).toBeGreaterThan(0);
    expect(d.starts[d.count]).toBe(d.ring.length);
    expect(typeof plain.terrain.heights).toBe('string');
  });

  it('turns every named burg into a burg record and keeps the vectors', () => {
    expect(plain.burgs).toHaveLength(data.burgs.filter((b) => b.i > 0 && b.name).length);
    expect(plain.rivers.length).toBeGreaterThan(0);
    expect(plain.coasts.length).toBeGreaterThan(0);
    expect(plain.borders.length).toBeGreaterThan(0);
    expect(plain.roads.length).toBeGreaterThan(0);
    expect(plain.labels.length).toBe(data.labels.length);
  });

  it('centres the world on the origin, in cell units', () => {
    const [x0, y0, x1, y1] = plain.terrain.bounds;
    expect(Math.abs(x0 + x1)).toBeLessThan(2);
    expect(Math.abs(y0 + y1)).toBeLessThan(2);
    // Edge cells reach a little past the map's edge.
    expect(x1 - x0).toBeGreaterThan(1280 / 24 - 1);
    expect(x1 - x0).toBeLessThan(1280 / 24 + 4);
  });

  it('keeps land on the left of every coast', () => {
    const d = decodeTerrain(plain.terrain);
    const c = [...plain.coasts].sort((a, b) => b.points.length - a.points.length)[0];
    let land = 0;
    let total = 0;
    for (let i = 0; i + 1 < c.points.length; i += 5) {
      const [a, b] = [c.points[i], c.points[i + 1]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      // Left of the walking direction on a y-down screen is (dy, -dx).
      const mx = (a[0] + b[0]) / 2 + ((b[1] - a[1]) / len) * 0.05;
      const my = (a[1] + b[1]) / 2 - ((b[0] - a[0]) / len) * 0.05;
      let best = 0;
      let bd = Infinity;
      for (let k = 0; k < d.count; k++) {
        const dd = (d.centers[2 * k] - mx) ** 2 + (d.centers[2 * k + 1] - my) ** 2;
        if (dd < bd) [bd, best] = [dd, k];
      }
      total++;
      if (d.heights[best] >= plain.terrain.seaLevel) land++;
    }
    expect(land / total).toBeGreaterThan(0.8);
  });
});

async function newWorld() {
  const store = new MemoryProjectStore();
  const session = await createProject(store, 'W');
  return { store, session, doc: session.rootMap };
}

function runFor(session: Awaited<ReturnType<typeof newWorld>>['session'], seed: string) {
  const doc = session.rootMap;
  return new GeneratorRun(
    worldGenerator,
    { session, doc, levelId: doc.levels[0].id, library: new Map() },
    seed,
    { ...params },
  );
}

function accept(session: Awaited<ReturnType<typeof newWorld>>['session'], seed: string) {
  const run = runFor(session, seed);
  run.preview();
  run.accept();
}

describe('Generate world', () => {
  it('previews without touching the map, then writes terrain, vectors and burg markers', async () => {
    const { session, doc } = await newWorld();
    const run = runFor(session, 'w1');
    run.preview();
    expect(run.previewLayers().some((l) => l.terrain)).toBe(true);
    expect(doc.markers).toHaveLength(0);
    expect(doc.levels[0].layers.every((l) => !l.terrain)).toBe(true);
    run.accept();
    const layers = doc.levels[0].layers;
    const terrain = layers.find((l) => l.type === 'terrain')!;
    expect(terrain.terrain!.count).toBeGreaterThan(1000);
    const water = layers.find((l) => l.id === 'water')!.settlement!;
    expect(water.coasts!.length).toBeGreaterThan(0);
    expect(water.rivers!.length).toBeGreaterThan(0);
    expect(layers.find((l) => l.id === 'borders')!.settlement!.borders!.length).toBeGreaterThan(0);
    expect(layers.find((l) => l.id === 'roads')!.settlement!.roads!.length).toBeGreaterThan(0);
    expect(layers.find((l) => l.id === 'labels')!.settlement!.labels!.length).toBeGreaterThan(0);
    expect(doc.markers.length).toBeGreaterThan(5);
    for (const m of doc.markers) {
      expect(m.target).toBeNull();
      expect(m.visibility).toBe('player');
      expect(m.label).toBeTruthy();
      expect(m.size).toBeTruthy();
      expect(m.burg).toBeGreaterThan(0);
    }
    expect(doc.generator).toMatchObject({ id: 'world', accepted: true });
    expect(layerItemCount(doc, 'terrain')).toBe(terrain.terrain!.count);
  });

  it('is one undo step: undo restores the map exactly, redo reuses the ids', async () => {
    const { session, doc } = await newWorld();
    const before = JSON.stringify(doc);
    accept(session, 'w2');
    const after = JSON.stringify(doc);
    expect(after).not.toBe(before);
    const h = session.historyFor(doc.id);
    h.undo();
    expect(JSON.stringify(doc)).toBe(before);
    h.redo();
    expect(JSON.stringify(doc)).toBe(after);
    expect(h.canUndo).toBe(true);
  });

  it('accepting another world replaces the first (and undo brings it back)', async () => {
    const { session, doc } = await newWorld();
    doc.markers.push({
      id: 'mine',
      pos: [0, 0],
      label: 'Mine',
      target: null,
      visibility: 'player',
    });
    accept(session, 'w3');
    const first = JSON.stringify(doc);
    const burgs = doc.markers.filter((m) => m.burg !== undefined);
    accept(session, 'w4');
    expect(doc.markers.filter((m) => m.id === 'mine')).toHaveLength(1);
    expect(doc.markers.every((m) => m.id === 'mine' || m.burg !== undefined)).toBe(true);
    const second = doc.markers.filter((m) => m.burg !== undefined);
    expect(second.length).toBeLessThan(burgs.length + second.length);
    expect(second.map((m) => m.id).some((id) => burgs.some((b) => b.id === id))).toBe(false);
    session.historyFor(doc.id).undo();
    expect(JSON.stringify(doc)).toBe(first);
  });

  it('gives the same output for the same seed', () => {
    const make = (seed: string) =>
      worldGenerator.run({
        rng: createRng(seed),
        params: { ...params },
        map: {} as never,
        library: new Map(),
        levelId: 'ground',
        occupancy: {} as never,
      }).world as PlainWorld;
    expect(make('same').terrain.heights).toBe(make('same').terrain.heights);
    expect(make('same').terrain.heights).not.toBe(make('other').terrain.heights);
  });

  it('round-trips through save and load without regenerating', async () => {
    const { store, session, doc } = await newWorld();
    accept(session, 'w5');
    await session.save();
    const markerCount = doc.markers.length;
    const riverCount = doc.levels[0].layers.find((l) => l.id === 'water')!.settlement!.rivers!
      .length;
    const heights = decodeTerrain(
      doc.levels[0].layers.find((l) => l.type === 'terrain')!.terrain!,
    ).heights;

    const spy = vi.spyOn(worldGenerator, 'run');
    const reopened = await openProject(store);
    const loaded = await loadMap(reopened, 'world');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(loaded.markers).toHaveLength(markerCount);
    expect(loaded.levels[0].layers.find((l) => l.id === 'water')!.settlement!.rivers).toHaveLength(
      riverCount,
    );
    const savedTerrain = doc.levels[0].layers.find((l) => l.type === 'terrain')!.terrain!;
    const before = decodeTerrain(savedTerrain);
    const again = decodeTerrain(
      loaded.levels[0].layers.find((l) => l.type === 'terrain')!.terrain!,
    );
    expect([...again.heights]).toEqual([...heights]);
    expect([...again.states]).toEqual([...before.states]);
    expect([...again.provinces]).toEqual([...before.provinces]);
    expect(
      loaded.levels[0].layers.find((l) => l.type === 'terrain')!.terrain!.provinceList,
    ).toEqual(savedTerrain.provinceList);
    expect(loaded).toEqual(doc);
  });

  it('sets the hex overlay on a world map that still has the plain default grid', async () => {
    const { session, doc } = await newWorld();
    expect(doc.grid).toMatchObject(WORLD_DEFAULT_GRID);
    doc.grid = { type: 'square', size: 5, unit: 'ft' };
    accept(session, 'w6');
    expect(doc.grid).toMatchObject({ type: 'hex-flat', unit: 'mi' });
    session.historyFor(doc.id).undo();
    expect(doc.grid).toMatchObject({ type: 'square', size: 5, unit: 'ft' });
  });
});

describe('world layers and visibility', () => {
  it('adds the world base layers to older world maps in order', () => {
    const doc = newMapDoc({ id: 'w', kind: 'world', name: 'W' }, WORLD_DEFAULT_GRID);
    doc.levels[0].layers = doc.levels[0].layers.filter(
      (l) => !['terrain', 'water', 'borders', 'roads'].includes(l.type),
    );
    ensureLayers(doc);
    expect(doc.levels[0].layers.map((l) => l.type)).toEqual([
      'background',
      'terrain',
      'water',
      'borders',
      'roads',
      'symbols',
      'labels',
      'markers',
      'gm-notes',
    ]);
  });

  it('drops GM-only world items for players; a changed terrain changes its signature', async () => {
    const { session, doc } = await newWorld();
    accept(session, 'w7');
    const borders = doc.levels[0].layers.find((l) => l.id === 'borders')!;
    borders.settlement!.borders![0].visibility = 'gm';
    const n = borders.settlement!.borders!.length;
    const player = filterForPlayer(doc).levels[0].layers.find((l) => l.id === 'borders')!;
    expect(player.settlement!.borders).toHaveLength(n - 1);

    const t = doc.levels[0].layers.find((l) => l.type === 'terrain')!.terrain!;
    const heights = decodeTerrain(t).heights.slice();
    heights[0] = heights[0] === 50 ? 51 : 50;
    const changed = { ...t, heights: btoa(String.fromCharCode(...heights)) };
    expect(terrainSignature(changed)).not.toBe(terrainSignature(t));
  });
});
