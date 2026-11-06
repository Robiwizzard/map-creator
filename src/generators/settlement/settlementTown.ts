import { DEFAULT_STREET_WIDTH, type StreetClass, type WardType } from '../../model/settlement';
import { LOT_BUILDING_TYPES, WARD_LOT_PROFILES, type WardLotProfile } from '../../model/lotTypes';
import {
  clipHalfPlane,
  distanceToPolyline,
  nearestOnSegment,
  polygonArea,
  polygonCentroid,
  segmentHit,
  segmentPolygonDistance,
  splitPolygon,
} from '../../model/settlementGeometry';
import type { PlainSettlement } from '../framework';
import type { Rng } from '../rng';

/**
 * Settlement generator II (ticket 40), run on the structure from ticket 39: a street network
 * (radial main roads from the plaza to the gates, ward boundaries as streets, alleys through
 * big blocks), blocks (ward pieces between streets, inset by the street half widths) and lots
 * (recursive frontage splitting; a lot with no street frontage is dropped). Own code.
 */

type Pt = [number, number];
type Landmark = NonNullable<PlainSettlement['landmarks']>[number];

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0];
const EPS = 1e-6;
/** Gap between a street edge and the lot/block next to it. */
const STREET_MARGIN = 0.03;
/** Free strip along the wall and next to the plaza. */
const WALL_SETBACK = 0.5;
const PLAZA_SETBACK = 0.25;
/** Extra clearance of lots from the river bank. */
const RIVER_MARGIN = 0.15;
/** Widest wedge between two radial streets (rad); wider gaps get extra streets. */
const MAX_WEDGE = 2.2;
const MIN_FRONTAGE = 0.7;
const MIN_LOT_AREA = 0.8;

/** First hit of the ray `origin + t * u` (t > 0) with the polygon boundary. */
export function rayHit(poly: Pt[], origin: Pt, u: Pt): Pt {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const den = u[0] * ey - u[1] * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((a[0] - origin[0]) * ey - (a[1] - origin[1]) * ex) / den;
    const s = ((a[0] - origin[0]) * u[1] - (a[1] - origin[1]) * u[0]) / den;
    if (t > 1e-9 && s >= -1e-9 && s <= 1 + 1e-9 && t < best) best = t;
  }
  const k = best === Infinity ? 0 : best;
  return [origin[0] + u[0] * k, origin[1] + u[1] * k];
}

/** A bridge landmark wherever a street segment crosses the river. */
export function bridgesFor(
  streets: { points: Pt[]; width: number }[],
  riverPts: Pt[],
  riverWidth: number,
  into: Landmark[],
): void {
  for (const st of streets) {
    for (let i = 0; i + 1 < st.points.length; i++) {
      for (let j = 0; j + 1 < riverPts.length; j++) {
        const hit = segmentHit(st.points[i], st.points[i + 1], riverPts[j], riverPts[j + 1]);
        if (!hit) continue;
        if (into.some((l) => l.type === 'bridge' && l.pos && dist(l.pos, hit) < 0.5)) continue;
        const len = dist(st.points[i], st.points[i + 1]) || 1;
        const ru: Pt = [
          (st.points[i + 1][0] - st.points[i][0]) / len,
          (st.points[i + 1][1] - st.points[i][1]) / len,
        ];
        const rv: Pt = [-ru[1], ru[0]];
        const hl = riverWidth / 2 + 0.4;
        const hw = st.width / 2 + 0.15;
        const at = (a: number, b: number): Pt => [
          hit[0] + ru[0] * a + rv[0] * b,
          hit[1] + ru[1] * a + rv[1] * b,
        ];
        into.push({
          type: 'bridge',
          pos: hit,
          points: [at(-hl, -hw), at(hl, -hw), at(hl, hw), at(-hl, hw)],
          visibility: 'player',
        } as Landmark);
      }
    }
  }
}

interface Net {
  key?: string;
  points: Pt[];
  width: number;
  cls: StreetClass;
}

/** Put a vertex at `p` into every net that passes through it (not near an existing vertex). */
function insertVertex(nets: Net[], p: Pt): void {
  for (const n of nets) {
    for (let i = 0; i + 1 < n.points.length; i++) {
      const a = n.points[i];
      const b = n.points[i + 1];
      if (nearestOnSegment(p, a, b).distance >= EPS) continue;
      if (dist(p, a) >= EPS && dist(p, b) >= EPS) n.points.splice(i + 1, 0, [p[0], p[1]]);
      break;
    }
  }
}

interface Front {
  a: Pt;
  n: Pt;
  off: number;
}
const frontDist = (p: Pt, f: Front) => (p[0] - f.a[0]) * f.n[0] + (p[1] - f.a[1]) * f.n[1] - f.off;

function frontEdges(poly: Pt[], fronts: Front[]) {
  const out: { a: Pt; b: Pt; len: number; f: Front }[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const f = fronts.find(
      (x) => Math.abs(frontDist(a, x)) < EPS && Math.abs(frontDist(b, x)) < EPS,
    );
    if (f) out.push({ a, b, len: dist(a, b), f });
  }
  return out;
}

function signedArea(poly: Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return a;
}

interface Piece {
  poly: Pt[];
  ward: number;
}

/**
 * Adds streets, blocks, lots (and re-computed bridges) to the structure `s` in place. Main
 * roads keep their keys, so gates still point at them.
 */
export function buildStreetsAndLots(
  rng: Rng,
  s: PlainSettlement,
  center: Pt,
  plazaR: number | null,
): void {
  const landmarks = s.landmarks ?? [];
  const outline = landmarks.find((l) => l.type === 'outline')?.points as Pt[] | undefined;
  const wards = s.wards ?? [];
  if (!outline || !wards.length) return;
  const startR = plazaR ?? 0.5;
  const C = center;

  // --- Radial streets: the main roads, plus extra ones so no wedge is wider than MAX_WEDGE.
  const TAU = Math.PI * 2;
  const norm = (a: number) => ((a % TAU) + TAU) % TAU;
  const mains = (s.streets ?? []).filter((st) => st.class === 'main');
  const rays: { angle: number; main?: (typeof mains)[number] }[] = mains.map((m) => ({
    angle: norm(Math.atan2(m.points[1][1] - m.points[0][1], m.points[1][0] - m.points[0][0])),
    main: m,
  }));
  rays.sort((a, b) => a.angle - b.angle);
  if (!rays.length) rays.push({ angle: 0 });
  const radials: typeof rays = [];
  rays.forEach((r, i) => {
    radials.push(r);
    const next = i + 1 < rays.length ? rays[i + 1].angle : rays[0].angle + TAU;
    const gap = next - r.angle;
    const k = Math.ceil(gap / MAX_WEDGE);
    for (let j = 1; j < k; j++) radials.push({ angle: norm(r.angle + (gap * j) / k) });
  });
  const radialNets: Net[] = radials.map((r) => {
    if (r.main)
      return {
        key: r.main.key,
        points: r.main.points.map((p): Pt => [p[0], p[1]]),
        width: r.main.width,
        cls: 'main',
      };
    const u: Pt = [Math.cos(r.angle), Math.sin(r.angle)];
    return {
      points: [[C[0] + u[0] * startR, C[1] + u[1] * startR], rayHit(outline, C, u)],
      width: DEFAULT_STREET_WIDTH.street,
      cls: 'street',
    };
  });

  // --- Ward boundaries inside the outline are streets (shared vertices are merged).
  const verts: Pt[] = [];
  const canon = (p: Pt): number => {
    let i = verts.findIndex((v) => dist(v, p) < 1e-5);
    if (i < 0) i = verts.push(p) - 1;
    return i;
  };
  const seen = new Set<string>();
  const wardNets: Net[] = [];
  for (const w of wards) {
    for (let i = 0; i < w.points.length; i++) {
      const a = w.points[i] as Pt;
      const b = w.points[(i + 1) % w.points.length] as Pt;
      if (dist(a, b) < EPS) continue;
      if (distanceToPolyline([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], outline, true) < EPS) continue;
      const ia = canon(a);
      const ib = canon(b);
      const key = ia < ib ? `${ia}-${ib}` : `${ib}-${ia}`;
      if (ia === ib || seen.has(key)) continue;
      seen.add(key);
      wardNets.push({
        points: [[...verts[ia]], [...verts[ib]]],
        width: DEFAULT_STREET_WIDTH.street,
        cls: 'street',
      });
    }
  }
  const nets: Net[] = [...radialNets, ...wardNets];

  // Junctions: put vertices where radial streets cross ward boundaries.
  const hits: Pt[] = [];
  for (const r of radialNets)
    for (let i = 0; i + 1 < r.points.length; i++)
      for (const w of wardNets) {
        const h = segmentHit(r.points[i], r.points[i + 1], w.points[0], w.points[1]);
        if (h) hits.push(h);
      }
  for (const h of hits) insertVertex(nets, h);

  // --- Pieces: each ward cut by the wedges between radial streets, minus the plaza side.
  let pieces: Piece[] = [];
  const angles = radials.map((r) => r.angle);
  wards.forEach((w, wi) => {
    angles.forEach((a1, k) => {
      const a2 = k + 1 < angles.length ? angles[k + 1] : angles[0] + TAU;
      if (a2 - a1 < 1e-6) return;
      const u1: Pt = [Math.cos(a1), Math.sin(a1)];
      const u2: Pt = [Math.cos(a2), Math.sin(a2)];
      const bis: Pt = [Math.cos((a1 + a2) / 2), Math.sin((a1 + a2) / 2)];
      const rel = (p: Pt): Pt => [p[0] - C[0], p[1] - C[1]];
      let poly = w.points as Pt[];
      poly = clipHalfPlane(poly, (p) => -cross(u1, rel(p)));
      if (poly.length >= 3) poly = clipHalfPlane(poly, (p) => -cross(rel(p), u2));
      if (poly.length >= 3)
        poly = clipHalfPlane(poly, (p) => startR - (rel(p)[0] * bis[0] + rel(p)[1] * bis[1]));
      if (poly.length >= 3 && polygonArea(poly) > 0.5) pieces.push({ poly, ward: wi });
    });
  });

  // --- The river is a block boundary: cut a strip of half width + margin out of every piece.
  const river = s.rivers?.[0];
  if (river) {
    for (let i = 0; i + 1 < river.points.length; i++) {
      const a = river.points[i] as Pt;
      const b = river.points[i + 1] as Pt;
      const len = dist(a, b);
      if (len < EPS) continue;
      const r = river.width / 2 + RIVER_MARGIN;
      const u: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      const nv: Pt = [-u[1], u[0]];
      const along = (q: Pt) => (q[0] - a[0]) * u[0] + (q[1] - a[1]) * u[1];
      const side = (q: Pt) => (q[0] - a[0]) * nv[0] + (q[1] - a[1]) * nv[1];
      // Outside tests of the four edges of the strip (segment extended by r at both ends).
      const outs: ((q: Pt) => number)[] = [
        (q) => -along(q) - r,
        (q) => along(q) - len - r,
        (q) => -side(q) - r,
        (q) => side(q) - r,
      ];
      const next: Piece[] = [];
      for (const p of pieces) {
        if (segmentPolygonDistance(a, b, p.poly) >= r * 1.5) {
          next.push(p);
          continue;
        }
        let rest = p.poly;
        for (const o of outs) {
          const outside = clipHalfPlane(rest, (q) => -o(q));
          if (outside.length >= 3 && polygonArea(outside) > 0.5)
            next.push({ poly: outside, ward: p.ward });
          rest = clipHalfPlane(rest, o);
          if (rest.length < 3) break;
        }
      }
      pieces = next;
    }
  }

  // --- Alleys: big pieces are cut in two; the cut becomes an alley.
  const profile = (wi: number): WardLotProfile =>
    WARD_LOT_PROFILES[wards[wi].wardType] ?? WARD_LOT_PROFILES.residential;
  const alleyRng = rng.fork('alleys');
  const cut = (p: Piece, depth: number): Piece[] => {
    if (depth > 4 || polygonArea(p.poly) <= profile(p.ward).blockMax) return [p];
    let bi = 0;
    let best = -1;
    p.poly.forEach((a, i) => {
      const l = dist(a, p.poly[(i + 1) % p.poly.length]);
      if (l > best) {
        best = l;
        bi = i;
      }
    });
    const a = p.poly[bi];
    const b = p.poly[(bi + 1) % p.poly.length];
    const t = alleyRng.range(0.4, 0.6);
    const m: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const perp: Pt = [-(b[1] - a[1]), b[0] - a[0]];
    const res = splitPolygon(p.poly, m, [m[0] + perp[0], m[1] + perp[1]]);
    if (!res) return [p];
    const [c1, c2] = res;
    const ends: [Pt, Pt] = [c1[0], c1[c1.length - 1]];
    if (dist(ends[0], ends[1]) < 1) return [p];
    nets.push({
      points: [ends[0], ends[1]],
      width: DEFAULT_STREET_WIDTH.alley,
      cls: 'alley',
    });
    insertVertex(nets, ends[0]);
    insertVertex(nets, ends[1]);
    return [
      ...cut({ poly: c1, ward: p.ward }, depth + 1),
      ...cut({ poly: c2, ward: p.ward }, depth + 1),
    ];
  };
  pieces = pieces.flatMap((p) => cut(p, 0));

  // --- Blocks: pieces inset by the half width of the street along each edge.
  const segs = nets.flatMap((n) =>
    n.points.slice(0, -1).map((a, i) => ({ a, b: n.points[i + 1], width: n.width })),
  );
  interface Block {
    poly: Pt[];
    fronts: Front[];
    ward: number;
  }
  const blocks: Block[] = [];
  for (const p of pieces) {
    const sign = signedArea(p.poly) >= 0 ? 1 : -1;
    let poly = p.poly;
    const fronts: Front[] = [];
    for (let i = 0; i < p.poly.length; i++) {
      const a = p.poly[i];
      const b = p.poly[(i + 1) % p.poly.length];
      const len = dist(a, b);
      if (len < 1e-9) continue;
      const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const n: Pt = [(-(b[1] - a[1]) * sign) / len, ((b[0] - a[0]) * sign) / len];
      const street = segs.find((g) => nearestOnSegment(mid, g.a, g.b).distance < 1e-5);
      let off: number;
      if (street) off = street.width / 2 + STREET_MARGIN;
      else if (distanceToPolyline(mid, outline, true) < 1e-5) off = WALL_SETBACK;
      else off = PLAZA_SETBACK;
      const f: Front = { a, n, off };
      if (street) fronts.push(f);
      poly = clipHalfPlane(poly, (q) => -frontDist(q, f));
      if (poly.length < 3) break;
    }
    if (poly.length < 3 || polygonArea(poly) < 1) continue;
    blocks.push({ poly, fronts, ward: p.ward });
  }

  // --- Lots: recursive frontage splitting.
  const lotRng = rng.fork('lots');
  interface RawLot {
    poly: Pt[];
    block: number;
    ward: number;
  }
  const raw: RawLot[] = [];
  const split = (
    poly: Pt[],
    fronts: Front[],
    prof: WardLotProfile,
    depth: number,
    bi: number,
    wi: number,
  ) => {
    const fe = frontEdges(poly, fronts);
    if (fe.reduce((n, e) => n + e.len, 0) < MIN_FRONTAGE) return;
    if (polygonArea(poly) < MIN_LOT_AREA) return;
    const e = fe.reduce((best, x) => (x.len > best.len ? x : best));
    const depthD = Math.max(...poly.map((q) => frontDist(q, e.f)));
    if (depth < 8 && depthD > prof.lotDepth * 1.6) {
      const along: Pt = [-e.f.n[1], e.f.n[0]];
      const p0: Pt = [e.a[0] + e.f.n[0] * prof.lotDepth, e.a[1] + e.f.n[1] * prof.lotDepth];
      const res = splitPolygon(poly, p0, [p0[0] + along[0], p0[1] + along[1]]);
      if (res) {
        // Keep the side with the frontage; the back part stays a courtyard.
        const front = res
          .map((c) => ({ c, fr: frontEdges(c, fronts).reduce((n, x) => n + x.len, 0) }))
          .sort((x, y) => y.fr - x.fr)[0].c;
        split(front, fronts, prof, depth + 1, bi, wi);
        return;
      }
    }
    if (depth < 10 && e.len > prof.lotWidth * 1.6) {
      const t = lotRng.range(0.42, 0.58);
      const m: Pt = [e.a[0] + (e.b[0] - e.a[0]) * t, e.a[1] + (e.b[1] - e.a[1]) * t];
      const res = splitPolygon(poly, m, [m[0] + e.f.n[0], m[1] + e.f.n[1]]);
      if (res) {
        for (const c of res) split(c, fronts, prof, depth + 1, bi, wi);
        return;
      }
    }
    raw.push({ poly, block: bi, ward: wi });
  };
  blocks.forEach((b, bi) => split(b.poly, b.fronts, profile(b.ward), 0, bi, b.ward));

  // Lots keep clear of every street and of the river.
  const clear = (poly: Pt[]) => {
    const xs = poly.map((q) => q[0]);
    const ys = poly.map((q) => q[1]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const near = (a: Pt, b: Pt, r: number) =>
      Math.max(a[0], b[0]) + r >= box[0] &&
      Math.min(a[0], b[0]) - r <= box[2] &&
      Math.max(a[1], b[1]) + r >= box[1] &&
      Math.min(a[1], b[1]) - r <= box[3];
    for (const g of segs)
      if (near(g.a, g.b, g.width) && segmentPolygonDistance(g.a, g.b, poly) < g.width / 2)
        return false;
    if (river)
      for (let i = 0; i + 1 < river.points.length; i++) {
        const a = river.points[i] as Pt;
        const b = river.points[i + 1] as Pt;
        const r = river.width / 2 + RIVER_MARGIN;
        if (near(a, b, r) && segmentPolygonDistance(a, b, poly) < r) return false;
      }
    return true;
  };
  const lots = raw.filter((l) => clear(l.poly));

  // --- Building types: landmarks claim their own lots, the rest follow the ward distribution.
  const types: string[] = new Array(lots.length).fill('');
  const centroids = lots.map((l) => polygonCentroid(l.poly));
  const wardsOf = (wt: WardType) => wards.flatMap((w, i) => (w.wardType === wt ? [i] : []));
  const claim = (wardIdx: number[], pos: Pt | undefined, type: string) => {
    if (!pos) return;
    const pick = (restrict: boolean) =>
      lots
        .map((_, i) => i)
        .filter((i) => !types[i] && (!restrict || wardIdx.includes(lots[i].ward)))
        .sort((x, y) => dist(centroids[x], pos) - dist(centroids[y], pos))[0];
    const i = pick(true) ?? pick(false);
    if (i !== undefined) types[i] = type;
  };
  const lm = (type: string) => landmarks.find((l) => l.type === type)?.pos as Pt | undefined;
  claim(wardsOf('temple'), lm('temple'), 'temple');
  claim(wardsOf('military'), lm('citadel'), 'keep-hall');
  claim(wardsOf('market'), C, 'market-hall');
  const typeRng = rng.fork('types');
  lots.forEach((l, i) => {
    if (types[i]) return;
    const w = Object.entries(profile(l.ward).types);
    let r = typeRng.next() * w.reduce((n, [, x]) => n + x, 0);
    types[i] = w.find(([, x]) => (r -= x) < 0)?.[0] ?? w[w.length - 1][0];
  });
  for (const ty of types)
    if (!LOT_BUILDING_TYPES.includes(ty)) throw new Error(`Unknown lot type ${ty}`);

  // --- Output.
  const out: NonNullable<PlainSettlement['streets']> = [];
  for (const n of nets)
    if (n.key) out.push({ key: n.key, points: n.points, width: n.width, class: n.cls });
  let k = 0;
  for (const n of nets) {
    if (n.key) continue;
    for (let i = 0; i + 1 < n.points.length; i++)
      out.push({
        key: `street-${k++}`,
        points: [n.points[i], n.points[i + 1]],
        width: n.width,
        class: n.cls,
      });
  }
  s.streets = out;
  s.blocks = blocks.map((b, i) => ({ key: `block-${i}`, points: b.poly }));
  s.lots = lots.map((l, i) => ({
    blockKey: `block-${l.block}`,
    points: l.poly,
    buildingType: types[i],
  }));
  if (river) {
    s.landmarks = landmarks.filter((l) => l.type !== 'bridge');
    bridgesFor(out, river.points as Pt[], river.width, s.landmarks);
  }
}
