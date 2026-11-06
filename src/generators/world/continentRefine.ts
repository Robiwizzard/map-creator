import { Delaunay } from 'd3-delaunay';
import { decodeTerrain, encodeTerrain, type PlainWorld, type TerrainData } from '../../model/world';
import { hashSeed } from '../rng';
import { MAJOR_RIVER_WIDTH, pointInPolygon } from './continent';
import { markupFeatures } from './features';
import { generateRivers } from './rivers';
import { SEA_LEVEL, type Point, type WorldClimateData, type WorldGrid } from './types';
import { chainSegments } from './worldModel';

/**
 * Continent refinement (ticket 52): noise detail on top of the ticket 51 crop, while the world's
 * facts stay put. Coast: cells near the world coast get fractal height noise, so cells flip between
 * land and sea, at most 1 world cell from the world coastline (checked on the finished coast, any
 * offending flip is undone). Major rivers (the copied ones) keep their ends and get meander detail
 * (subdivision plus bounded sideways noise). Minor rivers come from the ticket 46 river code run on
 * the fine mesh, ending in water, a major river, another river or the map edge. Biome borders move
 * by noise over the fine cells, less than 1 world cell. State borders, capitals, labels, roads and
 * lakes are untouched. Pure and seeded; continent coordinates, `scale` units per world cell.
 */

type Pt = [number, number];

export interface RefineSource {
  terrain: TerrainData;
  coasts: PlainWorld['coasts'];
  lakes: PlainWorld['lakes'];
  /** The major rivers (the crop's copies). */
  rivers: PlainWorld['rivers'];
  borders: PlainWorld['borders'];
  roads: PlainWorld['roads'];
  labels: PlainWorld['labels'];
  /** Burgs: the cells around them are left as they are. */
  protect: Pt[];
}

export interface RefineOptions {
  /** Continent units per world cell. */
  scale: number;
  seed: string;
  /** Strength of the coast noise, 0.5 to 2 (default 1). */
  roughness?: number;
}

/** Coast vertices stay closer than this to the world coast (world cells; the limit is 1). */
const COAST_LIMIT = 0.95;
/** Cells this close to the world coast (world cells) get height noise. */
const COAST_BAND = 0.5;
/** Height noise reach at the coast (height units; land cells at the coast sit at the sea level). */
const COAST_NOISE = 24;
/** Sideways noise offset of the finished coast polyline (world cells). */
const COAST_WIGGLE = 0.5;
/** Vertex spacing of the finished coast polyline (world cells). */
const COAST_STEP = 0.08;
/** Biome borders move by at most this (world cells). */
const BIOME_SHIFT = 0.5;
/** Major river meander: sideways reach (world cells) and vertex spacing (world cells). */
const MEANDER = 0.3;
const MEANDER_STEP = 0.07;
/** Flux a fine cell needs to carry a minor river. */
const MINOR_MIN_FLUX = 100;
const RAIN: Record<string, number> = {
  jungle: 8,
  swamp: 7,
  'temperate-forest': 6,
  'hills-mountains': 6,
  grassland: 5,
  volcanic: 4,
  'tundra-snow': 3,
  desert: 2,
};

const round2 = (v: number) => Math.round(v * 100) / 100 + 0;

function makeNoise(seed: string): (x: number, y: number) => number {
  const s = hashSeed(seed) | 0;
  const lattice = (ix: number, iy: number): number => {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ s;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return ((h >>> 0) / 4294967296) * 2 - 1;
  };
  const smooth = (f: number) => f * f * (3 - 2 * f);
  return (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const u = smooth(x - ix);
    const v = smooth(y - iy);
    const a = lattice(ix, iy) * (1 - u) + lattice(ix + 1, iy) * u;
    const b = lattice(ix, iy + 1) * (1 - u) + lattice(ix + 1, iy + 1) * u;
    return a * (1 - v) + b * v;
  };
}

/** Fractal noise in [-1, 1]; x, y in world cells, first octave about one world cell across. */
function fbm(noise: (x: number, y: number) => number, x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * f + o * 17.3, y * f - o * 9.7);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return Math.max(-1, Math.min(1, sum / norm));
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const k = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + k * dx), p[1] - (a[1] + k * dy));
}

function distToLines(p: Pt, lines: Pt[][]): number {
  let best = Infinity;
  for (const line of lines)
    for (let i = 0; i + 1 < line.length; i++) {
      const d = distToSegment(p, line[i], line[i + 1]);
      if (d < best) best = d;
    }
  return best;
}

interface Edge {
  a: number;
  b: number;
  p: number;
  q: number;
}

export function refineContinent(src: RefineSource, opts: RefineOptions): PlainWorld {
  const { scale } = opts;
  const roughness = Math.min(2, Math.max(0.5, opts.roughness ?? 1));
  const t = src.terrain;
  const d = decodeTerrain(t);
  const n = d.count;
  const sea = SEA_LEVEL;
  const V = d.vertices.length / 2;
  const centerOf = (i: number): Pt => [d.centers[2 * i], d.centers[2 * i + 1]];
  const del = new Delaunay(d.centers);

  // ---- mesh adjacency ----
  const edges = new Map<number, Edge>();
  for (let c = 0; c < n; c++) {
    const s = d.starts[c];
    const len = d.starts[c + 1] - s;
    for (let k = 0; k < len; k++) {
      const u = d.ring[s + k];
      const w = d.ring[s + ((k + 1) % len)];
      const key = u < w ? u * V + w : w * V + u;
      const e = edges.get(key);
      if (e) e.b = c;
      else edges.set(key, { a: c, b: -1, p: u, q: w });
    }
  }
  const nb: number[][] = Array.from({ length: n }, () => []);
  const border = new Uint8Array(n);
  for (const e of edges.values()) {
    if (e.b < 0) border[e.a] = 1;
    else {
      nb[e.a].push(e.b);
      nb[e.b].push(e.a);
    }
  }

  const h0 = d.heights;
  const land0 = (i: number) => h0[i] >= sea;
  const wc = scale;
  const noiseCoast = makeNoise(`${opts.seed}/coast`);
  const noiseBiome = makeNoise(`${opts.seed}/biome`);
  const noiseBiomeY = makeNoise(`${opts.seed}/biome-y`);
  const noise = makeNoise(`${opts.seed}/meander`);
  const coastLines = src.coasts.map((c) => (c.closed ? [...c.points, c.points[0]] : c.points));

  // Cells within a few hops of a land/water boundary are the only ones the coast noise can reach.
  const hops = new Int16Array(n).fill(-1);
  let frontier: number[] = [];
  for (let i = 0; i < n; i++)
    if (nb[i].some((j) => land0(j) !== land0(i))) {
      hops[i] = 0;
      frontier.push(i);
    }
  for (let hop = 1; hop <= 6 && frontier.length; hop++) {
    const next: number[] = [];
    for (const i of frontier)
      for (const j of nb[i])
        if (hops[j] < 0) {
          hops[j] = hop;
          next.push(j);
        }
    frontier = next;
  }
  const coastDist = new Float32Array(n).fill(-1);
  const distToCoast = (i: number): number => {
    if (coastDist[i] < 0) coastDist[i] = distToLines(centerOf(i), coastLines);
    return coastDist[i];
  };

  // Cells kept as they are: around burgs and river ends, and inside lakes.
  const protectedCell = new Uint8Array(n);
  const keepPts: Pt[] = [...src.protect];
  for (const r of src.rivers) {
    if (r.points.length < 2) continue;
    keepPts.push(r.points[0], r.points[r.points.length - 1]);
  }
  for (const p of keepPts)
    for (let i = 0; i < n; i++)
      if (Math.hypot(d.centers[2 * i] - p[0], d.centers[2 * i + 1] - p[1]) <= 0.6 * wc)
        protectedCell[i] = 1;

  // ---- coast noise ----
  const hNew = new Float32Array(h0);
  const flipped = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (hops[i] < 0 || protectedCell[i]) continue;
    const dist = distToCoast(i);
    if (dist >= COAST_BAND * wc) continue;
    if (src.lakes.some((l) => pointInPolygon(centerOf(i), l.points))) continue;
    const w = 1 - (dist / (COAST_BAND * wc)) ** 2;
    const nz = fbm(noiseCoast, d.centers[2 * i] / wc, d.centers[2 * i + 1] / wc);
    const hN = h0[i] + nz * COAST_NOISE * roughness * w;
    const isLand = hN >= sea;
    hNew[i] = isLand ? Math.max(hN, sea) : Math.min(hN, sea - 1);
    if (isLand !== land0(i)) flipped[i] = 1;
  }
  const heightsOf = () => Uint8Array.from(hNew, (v) => Math.max(0, Math.min(100, Math.round(v))));

  const grid = {
    seed: '',
    width: 0,
    height: 0,
    cellsDesired: n,
    spacing: 0,
    cellsX: 0,
    cellsY: 0,
    boundary: [],
    points: Array.from({ length: n }, (_, i) => centerOf(i) as Point),
    cells: { v: [], c: nb, b: border, i: new Uint32Array(n) },
    vertices: { p: [], v: [], c: [] },
  } as unknown as WorldGrid;

  // Oceans are the water bodies that border a world coast; the rest are lakes.
  const classify = (heights: Uint8Array) => {
    const feat = markupFeatures({ grid, heights });
    const near = new Map<number, number>();
    const shore = new Map<number, number>();
    for (let i = 0; i < n; i++) {
      if (heights[i] >= sea || !nb[i].some((j) => heights[j] >= sea)) continue;
      const fid = feat.featureIds[i];
      shore.set(fid, (shore.get(fid) ?? 0) + 1);
      if (distToCoast(i) <= 0.75 * wc) near.set(fid, (near.get(fid) ?? 0) + 1);
    }
    // An ocean has most of its shore on the world coast; lakes are drawn from the lake outlines.
    const ocean = new Set<number>();
    for (const [fid, count] of shore) if ((near.get(fid) ?? 0) >= count / 2) ocean.add(fid);
    for (const f of feat.features) {
      if (f.i === 0 || f.land) continue;
      if (ocean.has(f.i)) {
        f.type = 'ocean';
        continue;
      }
      f.type = 'lake';
      const shore = new Set<number>();
      for (let i = 0; i < n; i++)
        if (feat.featureIds[i] === f.i) for (const j of nb[i]) if (heights[j] >= sea) shore.add(j);
      f.shoreline = [...shore];
      f.height = shore.size
        ? Math.round((Math.min(...[...shore].map((c) => heights[c])) - 0.1) * 100) / 100
        : sea;
    }
    return { feat, ocean };
  };

  const farEdge = (e: Edge): boolean =>
    [e.p, e.q].some(
      (v) => distToLines([d.vertices[2 * v], d.vertices[2 * v + 1]], coastLines) > COAST_LIMIT * wc,
    );

  // Undo flips that would put a coast vertex more than the limit from the world coast.
  let heights = heightsOf();
  let cls = classify(heights);
  for (let round = 0; round < 6; round++) {
    let reverted = 0;
    for (const e of edges.values()) {
      if (e.b < 0 || heights[e.a] >= sea === heights[e.b] >= sea) continue;
      const water = heights[e.a] >= sea ? e.b : e.a;
      if (!cls.ocean.has(cls.feat.featureIds[water])) continue;
      if (!farEdge(e)) continue;
      for (const c of [e.a, e.b])
        if (flipped[c]) {
          flipped[c] = 0;
          hNew[c] = h0[c];
          reverted++;
        }
    }
    if (!reverted) break;
    heights = heightsOf();
    cls = classify(heights);
  }
  const lands = (i: number) => heights[i] >= sea;

  // ---- fields: flipped cells copy a cell of their new kind, biome borders get noise ----
  const biomes = new Uint8Array(d.biomes);
  const states = new Uint16Array(d.states);
  const provinces = new Uint16Array(d.provinces);
  const cultures = new Uint16Array(d.cultures);
  for (let i = 0; i < n; i++) {
    if (lands(i) === land0(i)) continue;
    const want = lands(i);
    const seen = new Set<number>([i]);
    let layer = [i];
    let donor = -1;
    for (let depth = 0; depth < 6 && donor < 0; depth++) {
      const next: number[] = [];
      for (const c of layer)
        for (const j of nb[c]) {
          if (seen.has(j)) continue;
          seen.add(j);
          if (land0(j) === want) {
            if (donor < 0) donor = j;
          } else next.push(j);
        }
      layer = next;
    }
    if (donor >= 0) {
      biomes[i] = d.biomes[donor];
      states[i] = d.states[donor];
      provinces[i] = d.provinces[donor];
      cultures[i] = d.cultures[donor];
    }
  }
  for (let i = 0; i < n; i++) {
    if (!land0(i) || !lands(i)) continue;
    const x = d.centers[2 * i] / wc;
    const y = d.centers[2 * i + 1] / wc;
    const sx = (x + BIOME_SHIFT * fbm(noiseBiome, x, y, 3)) * wc;
    const sy = (y + BIOME_SHIFT * fbm(noiseBiomeY, x, y, 3)) * wc;
    const q = del.find(sx, sy, i);
    if (land0(q)) biomes[i] = d.biomes[q];
  }

  // ---- coast polylines from the finished cells ----
  const segs: [number, number][] = [];
  for (const e of edges.values()) {
    if (e.b < 0 || lands(e.a) === lands(e.b)) continue;
    const landCell = lands(e.a) ? e.a : e.b;
    const water = lands(e.a) ? e.b : e.a;
    if (!cls.ocean.has(cls.feat.featureIds[water])) continue;
    // Not on the world coast (a shore the world draws as a lake): not a coast here either.
    if (farEdge(e)) continue;
    const [px, py] = [d.vertices[2 * e.p], d.vertices[2 * e.p + 1]];
    const [qx, qy] = [d.vertices[2 * e.q], d.vertices[2 * e.q + 1]];
    const [cx, cy] = centerOf(landCell);
    const cross = (qx - px) * (cy - py) - (qy - py) * (cx - px);
    segs.push(cross < 0 ? [e.p, e.q] : [e.q, e.p]);
  }
  const vertexPoint = (v: number): Pt => [round2(d.vertices[2 * v]), round2(d.vertices[2 * v + 1])];
  // The cell-edge chain gets a midpoint on every edge, and every point a sideways noise offset
  // (kept inside the coast limit), so the coast is not a straight-edged cell outline.
  const noiseEdge = makeNoise(`${opts.seed}/coast-edge`);
  const wiggle = (pts: Pt[], closed: boolean): Pt[] => {
    // Fixed spacing in world cells, so the detail does not depend on the fine cell size.
    const dense: Pt[] = [];
    pts.forEach((p, i) => {
      dense.push(p);
      const q = pts[i + 1] ?? (closed ? pts[0] : undefined);
      if (!q) return;
      const k = Math.max(2, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (COAST_STEP * wc)));
      for (let j = 1; j < k; j++)
        dense.push([p[0] + ((q[0] - p[0]) * j) / k, p[1] + ((q[1] - p[1]) * j) / k]);
    });
    const m = dense.length;
    return dense.map((p, i) => {
      if (!closed && (i === 0 || i === m - 1)) return [round2(p[0]), round2(p[1])];
      const a = dense[(i - 1 + m) % m];
      const b = dense[(i + 1) % m];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / len;
      const ny = (b[0] - a[0]) / len;
      let amp =
        fbm(noiseEdge, (p[0] / wc) * 6, (p[1] / wc) * 6, 3) *
        COAST_WIGGLE *
        wc *
        (0.7 + 0.3 * roughness);
      for (let k = 0; k < 5; k++) {
        const q: Pt = [p[0] + nx * amp, p[1] + ny * amp];
        if (distToLines(q, coastLines) <= COAST_LIMIT * wc) return [round2(q[0]), round2(q[1])];
        amp /= 2;
      }
      return [round2(p[0]), round2(p[1])];
    });
  };
  const coasts: PlainWorld['coasts'] = chainSegments(segs, true)
    .map(({ path, closed }) => ({
      points: wiggle((closed ? path.slice(0, -1) : path).map(vertexPoint), closed),
      closed,
    }))
    .filter((p) => p.points.length >= 3);

  // ---- major rivers: meanders ----
  const meander = (pts: Pt[]): Pt[] => {
    const step = MEANDER_STEP * wc;
    const dense: Pt[] = [pts[0]];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let j = 1; j <= k; j++)
        dense.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
    }
    const arc = [0];
    for (let i = 1; i < dense.length; i++)
      arc.push(
        arc[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]),
      );
    const total = arc[arc.length - 1];
    const landAt = (p: Pt) => lands(del.find(p[0], p[1]));
    return dense.map((p, i) => {
      const taper = Math.min(1, arc[i] / wc, (total - arc[i]) / wc);
      if (i === 0 || i === dense.length - 1 || taper <= 0) return [round2(p[0]), round2(p[1])];
      const a = dense[i - 1];
      const b = dense[i + 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / len;
      const ny = (b[0] - a[0]) / len;
      let amp = fbm(noise, p[0] / wc, p[1] / wc, 3) * MEANDER * wc * taper * roughness;
      amp = Math.max(-MEANDER * wc, Math.min(MEANDER * wc, amp));
      const wasLand = landAt(p);
      for (let k = 0; k < 4; k++) {
        const q: Pt = [p[0] + nx * amp, p[1] + ny * amp];
        if (!wasLand || landAt(q)) return [round2(q[0]), round2(q[1])];
        amp /= 2;
      }
      return [round2(p[0]), round2(p[1])];
    });
  };
  const majors = src.rivers.map((r) => ({
    points: r.points.length >= 2 ? meander(r.points) : r.points.map((p): Pt => [p[0], p[1]]),
    width: r.width,
  }));
  // The fine cell each major vertex lies in (nearest centre): minor rivers end there.
  const majorCell = new Map<number, Pt>();
  for (const r of majors)
    for (const p of r.points) {
      const c = del.find(p[0], p[1]);
      if (!majorCell.has(c)) majorCell.set(c, p);
    }

  // ---- minor rivers: the ticket 46 river code on the fine mesh ----
  const prec = new Uint8Array(n);
  for (let i = 0; i < n; i++) prec[i] = RAIN[t.biomeNames[biomes[i]] ?? ''] ?? 4;
  const data: WorldClimateData = {
    grid,
    heights,
    featureIds: cls.feat.featureIds,
    distance: cls.feat.distance,
    haven: cls.feat.haven,
    features: cls.feat.features,
    temp: new Int8Array(n).fill(15),
    prec,
  };
  const flowed = generateRivers(data, undefined, { minFlux: MINOR_MIN_FLUX });
  const h = flowed.heights; // depressions filled: rivers only run downhill on it

  interface Minor {
    cells: number[];
    end: 'water' | 'edge' | 'major' | 'cell';
    join?: Pt;
    mean: number;
  }
  const minors: Minor[] = [];
  for (const r of flowed.rivers) {
    let cells = r.cells.slice();
    // A lake outflow starts in the lake; the river starts at its shore, so it never climbs.
    while (cells.length > 1 && cells[0] >= 0 && h[cells[0]] < sea) cells = cells.slice(1);
    const out: number[] = [];
    let end: Minor['end'] = 'cell';
    let join: Pt | undefined;
    for (const c of cells) {
      if (c < 0) {
        end = 'edge';
        break;
      }
      if (h[c] < sea) {
        out.push(c);
        end = 'water';
        break;
      }
      const m = majorCell.get(c);
      if (m) {
        join = m;
        end = 'major';
        break;
      }
      out.push(c);
    }
    if (end === 'cell' && out.length && border[out[out.length - 1]]) end = 'edge';
    if (out.length + (join ? 1 : 0) < 2) continue;
    minors.push({
      cells: out,
      end,
      join,
      mean: Math.min(1, Math.max(0, (r.width + r.sourceWidth) / 2)),
    });
  }
  // A river that ends on another river needs that river to carry on through the cell.
  let kept = minors;
  for (let again = true; again;) {
    again = false;
    const through = new Map<number, number>();
    kept.forEach((m, k) => m.cells.slice(0, -1).forEach((c) => through.set(c, k)));
    const next = kept.filter((m, k) => {
      if (m.end !== 'cell') return true;
      const owner = through.get(m.cells[m.cells.length - 1]);
      return owner !== undefined && owner !== k;
    });
    if (next.length !== kept.length) again = true;
    kept = next;
  }
  const minorCap = 0.8 * MAJOR_RIVER_WIDTH * wc * 0.4;
  const minorRivers: PlainWorld['rivers'] = kept.map((m) => {
    const pts = m.cells.map((c): Pt => [round2(d.centers[2 * c]), round2(d.centers[2 * c + 1])]);
    if (m.join) pts.push(m.join);
    return { points: pts, width: round2(Math.min(minorCap, 0.02 + 0.08 * Math.sqrt(m.mean))) };
  });

  const terrain = encodeTerrain({
    centers: d.centers,
    heights: Uint8Array.from(h, (v) => Math.floor(v)),
    biomes,
    states,
    provinces,
    cultures,
    stateList: t.stateList,
    provinceList: t.provinceList,
    cultureList: t.cultureList,
    seaLevel: t.seaLevel,
    biomeNames: t.biomeNames,
    vertices: d.vertices,
    starts: d.starts,
    ring: d.ring,
  });
  return {
    terrain,
    coasts,
    lakes: src.lakes,
    rivers: [...majors, ...minorRivers],
    borders: src.borders,
    roads: src.roads,
    labels: src.labels,
    burgs: [],
  };
}
