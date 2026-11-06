import { describe, expect, it } from 'vitest';
import { loadMap } from '../../model/mapActions';
import { createProject } from '../../model/projectIO';
import { MemoryProjectStore } from '../../model/projectStore';
import { decodeTerrain, type PlainWorld } from '../../model/world';
import { GeneratorRun } from '../framework';
import { clipPolyline, cropContinent, pointInPolygon, type CropMarker } from './continent';
import { continentRefineGenerator } from './continentGenerator';
import { createContinentFromRegion, cropSourceOf } from './continentCommand';
import { refineContinent } from './continentRefine';
import { generateWorld } from './pipeline';
import { worldGenerator } from './worldGenerator';
import { convertWorld } from './worldModel';

type Pt = [number, number];
const SEEDS = ['a', 'b', 'c', 'd', 'e', 'f'];
const SEA = 20;

function sourceOf(seed: string) {
  const w = convertWorld(generateWorld(seed, { cellsDesired: 2000, width: 1280, height: 720 }));
  const markers: CropMarker[] = w.burgs.map((b) => ({
    burg: b.burg,
    size: b.size,
    icon: b.capital ? 'star' : 'pin',
    target: null,
    note: null,
    visibility: 'player',
    pos: b.pos,
    name: b.name,
  }));
  return { w, src: { ...w, markers } };
}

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

function setup(seed: string, density?: number, roughness?: number) {
  const { w, src } = sourceOf(seed);
  const region = rect(w.terrain, 0.3 + (seed.charCodeAt(0) % 3) * 0.2, 0.4, 0.5);
  const crop = cropContinent(src, { region, seed, density });
  const refined = refineContinent(
    { ...crop.world, protect: crop.markers.map((m) => m.pos) },
    { scale: crop.scale, seed, roughness },
  );
  return { w, src, region, crop, refined };
}

// Independent helpers (not the code under test).
const segDist = (p: Pt, a: Pt, b: Pt): number => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const k = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
};
const lineDist = (p: Pt, lines: Pt[][]): number => {
  let best = Infinity;
  for (const l of lines)
    for (let i = 0; i + 1 < l.length; i++) best = Math.min(best, segDist(p, l[i], l[i + 1]));
  return best;
};
const closedLine = (c: { points: Pt[]; closed: boolean }): Pt[] =>
  c.closed ? [...c.points, c.points[0]] : c.points;
const lengthOf = (lines: Pt[][]): number =>
  lines.reduce(
    (s, l) => s + l.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - l[i][0], p[1] - l[i][1]), 0),
    0,
  );
const nearestCell = (d: ReturnType<typeof decodeTerrain>, p: Pt): number => {
  let best = 0;
  let bd = Infinity;
  for (let c = 0; c < d.count; c++) {
    const dd = (d.centers[2 * c] - p[0]) ** 2 + (d.centers[2 * c + 1] - p[1]) ** 2;
    if (dd < bd) [bd, best] = [dd, c];
  }
  return best;
};

describe('refineContinent', () => {
  it('adds detail: coastline >= 1.5x and river vertices >= 3x the world, over the whole density and roughness range', () => {
    const settings: [number | undefined, number | undefined][] = [
      [undefined, undefined],
      [4, 1],
      [4, 0.5],
      [16, 0.5],
      [36, 0.5],
      [36, 2],
    ];
    for (const seed of SEEDS)
      for (const [density, roughness] of settings) {
        const { w, region, crop, refined } = setup(seed, density, roughness);
        const s = crop.scale;
        const label = `${seed} d${density} r${roughness}`;
        // The world's own lines clipped to the region (not the crop's copies).
        const worldCoast = w.coasts.flatMap((c) =>
          clipPolyline(c.points, region, c.closed).map((p) => p.points),
        );
        const worldRivers = w.rivers.flatMap((r) =>
          clipPolyline(r.points, region, false).map((p) => p.points),
        );
        const coastLen = lengthOf(refined.coasts.map(closedLine));
        expect(coastLen / s, `coast ${label}`).toBeGreaterThanOrEqual(1.5 * lengthOf(worldCoast));
        const worldVerts = worldRivers.reduce((a, r) => a + r.length, 0);
        const verts = refined.rivers.reduce((a, r) => a + r.points.length, 0);
        expect(verts, `rivers ${label}`).toBeGreaterThanOrEqual(3 * worldVerts);
      }
  }, 120000);

  it('keeps the coast within 1 world cell, and biome borders within 1 world cell', () => {
    let moved = 0;
    for (const seed of SEEDS) {
      const { w, crop, refined } = setup(seed);
      const s = crop.scale;
      const worldCoast = crop.world.coasts.map(closedLine);
      for (const c of refined.coasts)
        for (const p of c.points) expect(lineDist(p, worldCoast)).toBeLessThanOrEqual(s);
      const d = decodeTerrain(refined.terrain);

      // Biome: a cell whose biome changed lies within 1 world cell of a world cell of that biome.
      const cd = decodeTerrain(crop.world.terrain);
      const wd = decodeTerrain(w.terrain);
      const polys = new Map<number, Pt[][]>();
      for (let k = 0; k < wd.count; k++) {
        const pts: Pt[] = [];
        for (let j = wd.starts[k]; j < wd.starts[k + 1]; j++)
          pts.push([wd.vertices[2 * wd.ring[j]], wd.vertices[2 * wd.ring[j] + 1]]);
        const list = polys.get(wd.biomes[k]) ?? [];
        list.push(pts);
        polys.set(wd.biomes[k], list);
      }
      for (let i = 0; i < d.count; i++) {
        if (d.biomes[i] === cd.biomes[i]) continue;
        const p: Pt = [
          crop.origin[0] + d.centers[2 * i] / s,
          crop.origin[1] + d.centers[2 * i + 1] / s,
        ];
        const near = (polys.get(d.biomes[i]) ?? []).some(
          (poly) => pointInPolygon(p, poly) || lineDist(p, [[...poly, poly[0]]]) <= 1,
        );
        expect(near, `cell ${i}`).toBe(true);
        moved++;
      }
    }
    expect(moved).toBeGreaterThan(50);
  });

  it('keeps the ticket 51 facts: capitals, major river ends, borders, labels, roads', () => {
    let capitals = 0;
    for (const seed of SEEDS) {
      const { crop, refined } = setup(seed);
      const d = decodeTerrain(refined.terrain);
      const cd = decodeTerrain(crop.world.terrain);
      expect(d.count).toBe(cd.count);
      expect(refined.terrain.seaLevel).toBe(crop.world.terrain.seaLevel);
      expect(refined.borders).toEqual(crop.world.borders);
      expect(refined.labels).toEqual(crop.world.labels);
      expect(refined.roads).toEqual(crop.world.roads);
      expect(refined.lakes).toEqual(crop.world.lakes);
      // Major rivers come first, with the same ends; the course stays within 0.35 world cells.
      const majors = crop.world.rivers;
      expect(refined.rivers.length).toBeGreaterThanOrEqual(majors.length);
      majors.forEach((m, i) => {
        const r = refined.rivers[i];
        expect(r.width).toBe(m.width);
        expect(r.points[0]).toEqual(m.points[0]);
        expect(r.points[r.points.length - 1]).toEqual(m.points[m.points.length - 1]);
        expect(r.points.length).toBeGreaterThanOrEqual(m.points.length);
        for (const p of r.points)
          expect(lineDist(p, [m.points])).toBeLessThanOrEqual(0.35 * crop.scale + 0.02);
      });
      // Capitals: their cell is still land and in the same state.
      for (const m of crop.markers.filter((x) => x.icon === 'star')) {
        const c = nearestCell(d, m.pos);
        expect(d.heights[c]).toBeGreaterThanOrEqual(SEA);
        expect(d.states[c]).toBe(cd.states[nearestCell(cd, m.pos)]);
        capitals++;
      }
    }
    expect(capitals).toBeGreaterThan(0);
  });

  it('minor rivers flow downhill and end in water, a major river, another river or the edge', () => {
    let minors = 0;
    const kinds = new Set<string>();
    for (const seed of SEEDS) {
      const { region, crop, refined } = setup(seed);
      const d = decodeTerrain(refined.terrain);
      const s = crop.scale;
      const majors = crop.world.rivers.length;
      const minor = refined.rivers.slice(majors);
      const majorPts = refined.rivers.slice(0, majors).flatMap((r) => r.points);
      const minMajorWidth = Math.min(...refined.rivers.slice(0, majors).map((r) => r.width), 1);
      const edge = region.map((p): Pt => [
        (p[0] - crop.origin[0]) * s,
        (p[1] - crop.origin[1]) * s,
      ]);
      const edgeLines = [[...edge, edge[0]]];
      for (const r of minor.filter((_, i) => i % 3 === 0)) {
        expect(r.width).toBeLessThan(minMajorWidth);
        const hs = r.points.map((p) => d.heights[nearestCell(d, p)]);
        for (let i = 1; i < hs.length; i++) expect(hs[i]).toBeLessThanOrEqual(hs[i - 1]);
        expect(hs[0]).toBeGreaterThanOrEqual(SEA); // starts on land, never in the sea
        const last = r.points[r.points.length - 1];
        const inWater = d.heights[nearestCell(d, last)] < SEA;
        const onMajor = majorPts.some((p) => p[0] === last[0] && p[1] === last[1]);
        const onOther = minor.some(
          (o) => o !== r && o.points.slice(0, -1).some((p) => p[0] === last[0] && p[1] === last[1]),
        );
        const atEdge = lineDist(last, edgeLines) <= 2;
        expect(inWater || onMajor || onOther || atEdge, `river end ${last}`).toBe(true);
        kinds.add(inWater ? 'water' : onMajor ? 'major' : onOther ? 'river' : 'edge');
        minors++;
      }
    }
    expect(minors).toBeGreaterThan(20);
    expect(kinds.has('water')).toBe(true);
  });

  it('is seeded: same seed repeats, another seed differs', () => {
    const { crop } = setup('a');
    const src = { ...crop.world, protect: [] as Pt[] };
    const a = refineContinent(src, { scale: crop.scale, seed: 'x' });
    const b = refineContinent(src, { scale: crop.scale, seed: 'x' });
    const c = refineContinent(src, { scale: crop.scale, seed: 'y' });
    expect(a.terrain).toEqual(b.terrain);
    expect(a.rivers).toEqual(b.rivers);
    expect(a.terrain.heights).not.toBe(c.terrain.heights);
  });
});

describe('continent refine generator', () => {
  async function setupContinent() {
    const session = await createProject(new MemoryProjectStore(), 'W');
    const doc = session.rootMap;
    const run = new GeneratorRun(
      worldGenerator,
      { session, doc, levelId: doc.levels[0].id, library: new Map() },
      'cont-seed',
      { template: 'continents', cellsDesired: 2000, size: 'small' },
    );
    run.preview();
    run.accept();
    const terrain = doc.levels[0].layers.find((l) => l.type === 'terrain')!.terrain!;
    const id = await createContinentFromRegion(session, doc.id, {
      region: rect(terrain, 0.5, 0.5, 0.4),
      name: 'East',
    });
    const child = await loadMap(session, id);
    return { session, child };
  }

  const terrainOf = (m: { levels: { layers: { terrain?: unknown }[] }[] }) =>
    m.levels[0].layers.find((l) => l.terrain)!.terrain as PlainWorld['terrain'];

  it('previews, accepts as one undo step, keeps the burg markers, and re-rolls by seed', async () => {
    const { session, child } = await setupContinent();
    const target = { session, doc: child, levelId: child.levels[0].id, library: new Map() };
    const markers = child.markers.map((m) => ({ ...m }));
    expect(markers.length).toBeGreaterThan(0);
    const before = terrainOf(child);
    const run = new GeneratorRun(continentRefineGenerator, target, 'seed-1');
    run.preview();
    expect(run.previewLayers().length).toBeGreaterThan(0);
    expect(terrainOf(child)).toBe(before); // preview does not touch the map
    const first = run.output!.world!.terrain.heights;
    run.setSeed('seed-2');
    expect(run.preview().world!.terrain.heights).not.toBe(first);
    run.accept();
    expect(terrainOf(child)).not.toBe(before);
    expect(child.markers).toEqual(markers);
    expect(child.generator?.id).toBe('continent-refine');
    // Refining twice would drift from the world: refused.
    expect(() => new GeneratorRun(continentRefineGenerator, target, 'again').preview()).toThrow();
    session.historyFor(child.id).undo();
    expect(terrainOf(child)).toBe(before);
    expect(child.markers).toEqual(markers);
    session.historyFor(child.id).redo();
    expect(terrainOf(child)).not.toBe(before);
    expect(child.markers).toEqual(markers);
  });

  it('refuses a world map', async () => {
    const session = await createProject(new MemoryProjectStore(), 'W');
    const doc = session.rootMap;
    const run = new GeneratorRun(continentRefineGenerator, {
      session,
      doc,
      levelId: doc.levels[0].id,
      library: new Map(),
    });
    expect(() => run.preview()).toThrow();
  });

  it('keeps later continent edits across undo and redo of the create (ticket 51 carry-over)', async () => {
    const { session, child } = await setupContinent();
    child.markers = [...child.markers, { ...child.markers[0], id: 'mine', label: 'Mine' }];
    expect(cropSourceOf(child).markers.length).toBeGreaterThan(0);
    session.projectHistory.undo();
    session.projectHistory.redo();
    expect(session.maps.get(child.id)!.markers.some((m) => m.id === 'mine')).toBe(true);
  });
});
