import { describe, expect, it } from 'vitest';
import { loadMap } from '../../model/mapActions';
import { createProject } from '../../model/projectIO';
import { MemoryProjectStore } from '../../model/projectStore';
import { decodeTerrain } from '../../model/world';
import { GeneratorRun } from '../framework';
import { clipPolyline, cropContinent, pointInPolygon, type CropMarker } from './continent';
import { createContinentFromRegion, cropSourceOf } from './continentCommand';
import { generateWorld } from './pipeline';
import { worldGenerator } from './worldGenerator';
import { convertWorld } from './worldModel';

type Pt = [number, number];
const SEEDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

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

/** A rectangle covering a share of the world, in world cell coordinates. */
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

const square: Pt[] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];

describe('cropContinent geometry', () => {
  it('places the crop mesh at world scale: cells inside the region, coast between land and sea cells', () => {
    for (const seed of ['a', 'b', 'c']) {
      const { w, src } = sourceOf(seed);
      const region = rect(w.terrain, 0.3 + (seed.charCodeAt(0) % 3) * 0.2, 0.4, 0.5);
      for (const density of [4, 16]) {
        const crop = cropContinent(src, { region, seed, density });
        const t = decodeTerrain(crop.world.terrain);
        const s = crop.scale;
        const label = `${seed} d${density}`;
        // Cell centres mapped back to world coordinates lie in the region (about one fine cell of slack).
        const tol = 1.5 / Math.sqrt(density);
        const edges = region.map((p, i) => [p, region[(i + 1) % region.length]] as [Pt, Pt]);
        const edgeDist = (p: Pt) =>
          Math.min(
            ...edges.map(([a, b]) => {
              const dx = b[0] - a[0];
              const dy = b[1] - a[1];
              const k = Math.max(
                0,
                Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)),
              );
              return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
            }),
          );
        let outside = 0;
        for (let i = 0; i < t.count; i++) {
          const p: Pt = [
            crop.origin[0] + t.centers[2 * i] / s,
            crop.origin[1] + t.centers[2 * i + 1] / s,
          ];
          if (!pointInPolygon(p, region) && edgeDist(p) > tol) outside++;
        }
        expect(outside, `cells outside region ${label}`).toBe(0);
        // Every coast vertex has both a land and a sea cell centre within about 1 world cell.
        for (const c of crop.world.coasts)
          for (const p of c.points) {
            // Next to the region edge one side of the coast has no cells: not measured.
            if (edgeDist([crop.origin[0] + p[0] / s, crop.origin[1] + p[1] / s]) < 1.5) continue;
            let land = Infinity;
            let sea = Infinity;
            for (let i = 0; i < t.count; i++) {
              const dd = Math.hypot(t.centers[2 * i] - p[0], t.centers[2 * i + 1] - p[1]);
              if (t.heights[i] >= 20) land = Math.min(land, dd);
              else sea = Math.min(sea, dd);
            }
            expect(Math.max(land, sea), `coast vertex ${label}`).toBeLessThanOrEqual(1.25 * s);
          }
      }
    }
  }, 60000);
});

describe('clipPolyline', () => {
  it('cuts a line at the polygon edge', () => {
    const r = clipPolyline(
      [
        [-5, 5],
        [5, 5],
        [15, 5],
      ],
      square,
    );
    expect(r).toHaveLength(1);
    expect(r[0].points[0]).toEqual([0, 5]);
    expect(r[0].points[r[0].points.length - 1]).toEqual([10, 5]);
  });

  it('keeps a closed loop that lies inside, and cuts one that does not', () => {
    const inner: Pt[] = [
      [2, 2],
      [4, 2],
      [4, 4],
    ];
    expect(clipPolyline(inner, square, true)[0].closed).toBe(true);
    const over: Pt[] = [
      [5, 5],
      [15, 5],
      [15, 8],
    ];
    expect(clipPolyline(over, square, true).every((p) => !p.closed)).toBe(true);
  });
});

describe('cropContinent', () => {
  it('subdivides the cropped cells 16x, keeps capitals and major river ends', () => {
    let riversChecked = 0;
    let capitalsChecked = 0;
    for (const seed of SEEDS) {
      const { w, src } = sourceOf(seed);
      const region = rect(w.terrain, 0.3 + (seed.charCodeAt(0) % 3) * 0.2, 0.4, 0.5);
      const r = cropContinent(src, { region, seed });
      const wd = decodeTerrain(w.terrain);
      // Independent count of world cells in the region.
      let worldCells = 0;
      for (let c = 0; c < wd.count; c++)
        if (pointInPolygon([wd.centers[2 * c], wd.centers[2 * c + 1]], region)) worldCells++;
      expect(worldCells).toBeGreaterThan(50);
      expect(r.worldCells).toBe(worldCells);
      expect(r.world.terrain.count).toBeGreaterThanOrEqual(16 * worldCells);

      const toWorld = (p: Pt): Pt => [r.origin[0] + p[0] / r.scale, r.origin[1] + p[1] / r.scale];
      const xs = region.map((p) => p[0]);
      const ys = region.map((p) => p[1]);
      const sizeX = Math.max(...xs) - Math.min(...xs);
      const sizeY = Math.max(...ys) - Math.min(...ys);
      const rel = (p: Pt) => [(p[0] - Math.min(...xs)) / sizeX, (p[1] - Math.min(...ys)) / sizeY];

      // Capitals: same relative position within half a world cell.
      for (const b of w.burgs.filter((b) => b.capital && pointInPolygon(b.pos, region))) {
        const m = r.markers.find((x) => x.burg === b.burg);
        expect(m, `capital ${b.burg}`).toBeDefined();
        const a = rel(b.pos);
        const c = rel(toWorld(m!.pos));
        expect(Math.abs(a[0] - c[0]) * sizeX).toBeLessThanOrEqual(0.5);
        expect(Math.abs(a[1] - c[1]) * sizeY).toBeLessThanOrEqual(0.5);
        capitalsChecked++;
      }

      // Major rivers crossing the region end within a world cell of where they cross its border.
      const edges = region.map((p, i): [Pt, Pt] => [p, region[(i + 1) % region.length]]);
      const distToBorder = (p: Pt) =>
        Math.min(
          ...edges.map(([a, b]) => {
            const dx = b[0] - a[0];
            const dy = b[1] - a[1];
            const k = Math.max(
              0,
              Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)),
            );
            return Math.hypot(p[0] - (a[0] + k * dx), p[1] - (a[1] + k * dy));
          }),
        );
      const ends = r.world.rivers.flatMap((rv) => [rv.points[0], rv.points[rv.points.length - 1]]);
      for (const rv of w.rivers.filter((x) => x.width >= 0.08)) {
        const ins = rv.points.map((p) => pointInPolygon(p, region));
        for (let i = 0; i + 1 < ins.length; i++) {
          if (ins[i] === ins[i + 1]) continue;
          // The crossing: the point of the segment nearest the region border.
          const a = rv.points[i];
          const b = rv.points[i + 1];
          let best: Pt = a;
          let bd = Infinity;
          for (let k = 0; k <= 200; k++) {
            const p: Pt = [a[0] + ((b[0] - a[0]) * k) / 200, a[1] + ((b[1] - a[1]) * k) / 200];
            const dd = distToBorder(p);
            if (dd < bd) [bd, best] = [dd, p];
          }
          const near = ends.some((e) => {
            const we = toWorld(e);
            return Math.hypot(we[0] - best[0], we[1] - best[1]) <= 1;
          });
          expect(near, `river crossing at ${best}`).toBe(true);
          riversChecked++;
        }
      }
      // And every copied river end is on the border or was a river end of the world.
      for (const e of ends) {
        const we = toWorld(e);
        const onBorder = distToBorder(we) <= 1;
        const worldEnd = w.rivers.some((rv) =>
          [rv.points[0], rv.points[rv.points.length - 1]].some(
            (p) => Math.hypot(p[0] - we[0], p[1] - we[1]) <= 1,
          ),
        );
        expect(onBorder || worldEnd).toBe(true);
      }
    }
    expect(riversChecked).toBeGreaterThan(0);
    expect(capitalsChecked).toBeGreaterThan(0);
  });

  it('keeps facts: land stays land, ids come from the world cell, links are copied', () => {
    const { w, src } = sourceOf('facts');
    const region = rect(w.terrain, 0.5, 0.5, 0.9);
    const linkedBurg = src.markers.find((m) => pointInPolygon(m.pos, region))!;
    linkedBurg.target = 'some-map';
    const r = cropContinent(src, { region, seed: 'facts' });
    const t = decodeTerrain(r.world.terrain);
    const wd = decodeTerrain(w.terrain);
    expect(r.world.terrain.seaLevel).toBe(w.terrain.seaLevel);
    for (let i = 0; i < t.count; i += 7) {
      const wp: Pt = [
        r.origin[0] + t.centers[2 * i] / r.scale,
        r.origin[1] + t.centers[2 * i + 1] / r.scale,
      ];
      let near = 0;
      let nd = Infinity;
      for (let c = 0; c < wd.count; c++) {
        const dd = Math.hypot(wd.centers[2 * c] - wp[0], wd.centers[2 * c + 1] - wp[1]);
        if (dd < nd) [nd, near] = [dd, c];
      }
      expect(t.states[i]).toBe(wd.states[near]);
      expect(t.biomes[i]).toBe(wd.biomes[near]);
      expect(t.heights[i] >= w.terrain.seaLevel).toBe(wd.heights[near] >= w.terrain.seaLevel);
    }
    expect(r.markers.find((m) => m.burg === linkedBurg.burg)?.target).toBe('some-map');
  });

  it('is deterministic', () => {
    const { w, src } = sourceOf('det');
    const region = rect(w.terrain, 0.5, 0.5, 0.4);
    const a = cropContinent(src, { region, seed: 's' });
    const b = cropContinent(src, { region, seed: 's' });
    expect(a.world.terrain.heights).toBe(b.world.terrain.heights);
  });
});

describe('createContinentFromRegion', () => {
  async function setup() {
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
    return { session, doc };
  }

  it('creates the map, source and linking marker in one undo step on the project history', async () => {
    const { session, doc } = await setup();
    const terrain = doc.levels[0].layers.find((l) => l.type === 'terrain')!.terrain!;
    const region = rect(terrain, 0.5, 0.5, 0.4);
    const markersBefore = doc.markers.length;
    const id = await createContinentFromRegion(session, doc.id, { region, name: 'East' });
    const child = await loadMap(session, id);
    expect(child.kind).toBe('continent');
    expect(child.source).toEqual({ worldMapId: doc.id, region });
    expect(session.project.maps.find((m) => m.id === id)!.parent).toBe(doc.id);
    expect(
      child.levels[0].layers.find((l) => l.type === 'terrain')?.terrain?.count,
    ).toBeGreaterThan(0);
    const marker = doc.markers.find((m) => m.target === id)!;
    expect(marker.linkArea).toEqual(region);
    expect(doc.markers).toHaveLength(markersBefore + 1);
    const copied = child.markers.length;
    expect(cropSourceOf(child).markers.length).toBe(copied);

    // One step: undo removes map and marker; redo brings both back.
    expect(session.projectHistory.undo()).toBeTruthy();
    expect(session.project.maps.some((m) => m.id === id)).toBe(false);
    expect(doc.markers).toHaveLength(markersBefore);
    expect(session.projectHistory.redo()).toBeTruthy();
    expect(session.project.maps.some((m) => m.id === id)).toBe(true);
    expect(doc.markers.find((m) => m.target === id)).toBeDefined();
    expect(session.maps.get(id)!.markers).toHaveLength(copied);
  });
});
