import { DEFAULT_STREET_WIDTH, type WardType } from '../../model/settlement';
import {
  distanceToPolyline,
  pointInPolygon,
  polygonArea,
  polygonCentroid,
} from '../../model/settlementGeometry';
import {
  plainDataCommand,
  plainPreviewLayers,
  registerGenerator,
  type Generator,
  type PlainOutput,
  type PlainSettlement,
} from '../framework';
import type { Rng } from '../rng';

/**
 * Settlement generator I (ticket 39): the structural skeleton of a town. Own code: a convex
 * outline (hull of a jittered ring), optional shore cut, walls with gates and main roads, a
 * river with bridges, plaza, temple and citadel, and wards as a clipped Voronoi of the outline
 * (each ward is the outline cut by half-planes, so the wards tile the outline exactly).
 * Streets, blocks and lots come in ticket 40.
 */

export const SETTLEMENT_SIZES = ['hamlet', 'village', 'town', 'city', 'capital'] as const;
export type SettlementSize = (typeof SETTLEMENT_SIZES)[number];
export const COAST_SIDES = ['none', 'N', 'E', 'S', 'W'] as const;
export type CoastSide = (typeof COAST_SIDES)[number];

export interface SettlementStructureParams {
  size: SettlementSize;
  port: boolean;
  fortress: boolean;
  walls: boolean;
  river: boolean;
  coast: CoastSide;
  plaza: boolean;
  temple: boolean;
  citadel: boolean;
}

export type SettlementStructureOutput = PlainOutput & { settlement: PlainSettlement };

type Pt = [number, number];

/** Where the settlement is centred, in cells. */
export const SETTLEMENT_CENTER: Pt = [40, 40];
const RADIUS: Record<SettlementSize, number> = {
  hamlet: 8,
  village: 12,
  town: 18,
  city: 25,
  capital: 32,
};
export const GATE_COUNT: Record<SettlementSize, number> = {
  hamlet: 2,
  village: 2,
  town: 3,
  city: 4,
  capital: 5,
};
const WARD_COUNT: Record<SettlementSize, number> = {
  hamlet: 3,
  village: 5,
  town: 8,
  city: 12,
  capital: 16,
};
const COAST_DIR: Record<Exclude<CoastSide, 'none'>, Pt> = {
  N: [0, -1],
  E: [1, 0],
  S: [0, 1],
  W: [-1, 0],
};

const add = (a: Pt, b: Pt, k = 1): Pt => [a[0] + b[0] * k, a[1] + b[1] * k];
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const dir = (angle: number): Pt => [Math.cos(angle), Math.sin(angle)];

/** Convex hull (monotone chain), counter-clockwise in x-right/y-up terms. */
function convexHull(pts: Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Pt, a: Pt, b: Pt) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const build = (list: Pt[]) => {
    const h: Pt[] = [];
    for (const q of list) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...build(p), ...build([...p].reverse())];
}

/** Keep the part of a polygon where `f(p) <= 0` (f linear). Sutherland-Hodgman, one plane. */
function clipHalfPlane(poly: Pt[], f: (p: Pt) => number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const fa = f(a);
    const fb = f(b);
    if (fa <= 0) out.push(a);
    if (fa <= 0 !== fb <= 0) {
      const k = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
    }
  }
  return out;
}

/** Voronoi cell of `sites[i]` inside the convex `outline`. */
export function voronoiCell(outline: Pt[], sites: Pt[], i: number): Pt[] {
  let cell = outline;
  const a = sites[i];
  for (let j = 0; j < sites.length && cell.length >= 3; j++) {
    if (j === i) continue;
    const b = sites[j];
    const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const nx = b[0] - a[0];
    const ny = b[1] - a[1];
    cell = clipHalfPlane(cell, (p) => (p[0] - m[0]) * nx + (p[1] - m[1]) * ny);
  }
  return cell;
}

/** First hit of the ray `origin + t * u` (t > 0) with the polygon boundary. */
function rayHit(poly: Pt[], origin: Pt, u: Pt): Pt {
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
  return add(origin, u, best === Infinity ? 0 : best);
}

function segmentHit(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den;
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + rx * t, a[1] + ry * t] : null;
}

/** Distance from a point to a polygon: 0 inside, else to its boundary. */
const distToPoly = (p: Pt, poly: Pt[]) =>
  pointInPolygon(p, poly) ? 0 : distanceToPolyline(p, poly, true);

function makeOutline(rng: Rng, R: number, fortress: boolean): Pt[] {
  const n = 20;
  const jitter = fortress ? 0.04 : 0.14;
  const a0 = rng.range(0, Math.PI * 2);
  const ring: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + ((i + rng.range(-0.25, 0.25)) * Math.PI * 2) / n;
    ring.push(add(SETTLEMENT_CENTER, dir(a), R * (1 + jitter * rng.range(-1, 1))));
  }
  return convexHull(ring);
}

function assignWards(
  cells: Pt[][],
  p: SettlementStructureParams,
  military: Pt | null,
  waterDistance: ((q: Pt) => number) | null,
): WardType[] {
  const types: (WardType | null)[] = cells.map(() => null);
  const centers = cells.map((c) => polygonCentroid(c));
  const byDistance = (from: Pt, idx: number[]) =>
    [...idx].sort((a, b) => dist(centers[a], from) - dist(centers[b], from));
  const free = () => cells.map((_, i) => i).filter((i) => types[i] === null);
  types[0] = 'market';
  if (military) {
    const j = free().sort(
      (a, b) => distToPoly(military, cells[a]) - distToPoly(military, cells[b]),
    )[0];
    if (j !== undefined) types[j] = 'military';
  }
  if (p.temple) {
    const j = byDistance(SETTLEMENT_CENTER, free())[0];
    if (j !== undefined) types[j] = 'temple';
  }
  if (p.port && waterDistance && free().length > 1) {
    const j = free().sort((a, b) => waterDistance(centers[a]) - waterDistance(centers[b]))[0];
    types[j] = 'docks';
  }
  const rest = byDistance(SETTLEMENT_CENTER, free());
  const rich = Math.ceil(rest.length * 0.2);
  const slum = rest.length >= 4 ? Math.ceil(rest.length * 0.2) : 0;
  rest.forEach((idx, k) => {
    if (k < rich) types[idx] = 'rich';
    else if (k >= rest.length - slum) types[idx] = 'slum';
    else types[idx] = k % 2 === 0 ? 'residential' : 'craft';
  });
  return types as WardType[];
}

export const settlementStructureGenerator: Generator<
  SettlementStructureParams,
  SettlementStructureOutput
> = {
  id: 'settlement-structure',
  nameKey: 'generators.settlement.name',
  paramsSchema: [
    {
      key: 'size',
      labelKey: 'generators.settlement.size',
      type: 'select',
      options: SETTLEMENT_SIZES.map((v) => ({
        value: v,
        labelKey: `generators.settlement.size.${v}`,
      })),
    },
    { key: 'port', labelKey: 'generators.settlement.port', type: 'boolean' },
    { key: 'fortress', labelKey: 'generators.settlement.fortress', type: 'boolean' },
    { key: 'walls', labelKey: 'generators.settlement.walls', type: 'boolean' },
    { key: 'river', labelKey: 'generators.settlement.river', type: 'boolean' },
    {
      key: 'coast',
      labelKey: 'generators.settlement.coast',
      type: 'select',
      options: COAST_SIDES.map((v) => ({ value: v, labelKey: `generators.settlement.coast.${v}` })),
    },
    { key: 'plaza', labelKey: 'generators.settlement.plaza', type: 'boolean' },
    { key: 'temple', labelKey: 'generators.settlement.temple', type: 'boolean' },
    { key: 'citadel', labelKey: 'generators.settlement.citadel', type: 'boolean' },
  ],
  defaults: {
    size: 'town',
    port: false,
    fortress: false,
    walls: true,
    river: true,
    coast: 'none',
    plaza: true,
    temple: true,
    citadel: true,
  },
  run({ rng, params: p }) {
    const R = RADIUS[p.size];
    const C = SETTLEMENT_CENTER;
    const s: PlainSettlement = {};
    const landmarks: NonNullable<PlainSettlement['landmarks']> = [];

    // Outline, cut by the shore when there is a coast.
    let outline = makeOutline(rng.fork('outline'), R, p.fortress);
    let shore: [Pt, Pt] | null = null;
    if (p.coast !== 'none') {
      const d = COAST_DIR[p.coast];
      const limit = C[0] * d[0] + C[1] * d[1] + R * 0.6;
      outline = clipHalfPlane(outline, (q) => q[0] * d[0] + q[1] * d[1] - limit);
      const tan: Pt = [-d[1], d[0]];
      const onShore = outline
        .filter((q) => Math.abs(q[0] * d[0] + q[1] * d[1] - limit) < 1e-7)
        .sort((a, b) => a[0] * tan[0] + a[1] * tan[1] - (b[0] * tan[0] + b[1] * tan[1]));
      if (onShore.length >= 2) {
        const lo = onShore[0];
        const hi = onShore[onShore.length - 1];
        shore = [lo, hi];
        s.waterBodies = [
          {
            kind: 'coast',
            points: [
              add(lo, tan, -R),
              add(hi, tan, R),
              add(add(hi, tan, R), d, R * 1.2),
              add(add(lo, tan, -R), d, R * 1.2),
            ],
          },
        ];
      }
    }
    landmarks.push({ type: 'outline', points: outline });

    // River: a meandering line past the centre, offset so it misses the plaza.
    let riverPts: Pt[] | null = null;
    const riverWidth = 0.8 + R * 0.05;
    if (p.river) {
      const r = rng.fork('river');
      const phi = r.range(0, Math.PI);
      const u = dir(phi);
      const v: Pt = [-u[1], u[0]];
      const off = (r.chance(0.5) ? 1 : -1) * R * r.range(0.3, 0.5);
      const amp = R * 0.04;
      const ph = r.range(0, Math.PI * 2);
      riverPts = [];
      const L = R * 1.7;
      for (let q = -L; q <= L + 1e-9; q += 1.5) {
        const o = off + amp * Math.sin((q * Math.PI * 2) / (R * 1.2) + ph);
        riverPts.push(add(add(C, u, q), v, o));
      }
      s.rivers = [{ points: riverPts, width: riverWidth }];
    }

    // Plaza.
    const plazaR = 0.8 + R * 0.05;
    if (p.plaza) {
      const pts: Pt[] = [];
      for (let i = 0; i < 8; i++) pts.push(add(C, dir((i * Math.PI) / 4 + Math.PI / 8), plazaR));
      landmarks.push({ type: 'plaza', points: pts });
    }

    // Gates and main roads (also without walls: the roads still leave the outline).
    const g = rng.fork('gates');
    const n = GATE_COUNT[p.size];
    const base = g.range(0, Math.PI * 2);
    const step = (Math.PI * 2) / n;
    const coastAngle =
      p.coast === 'none' ? null : Math.atan2(COAST_DIR[p.coast][1], COAST_DIR[p.coast][0]);
    const angleGap = (a: number, b: number) =>
      Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    const gateAngles: number[] = [];
    for (let k = 0; k < n; k++) {
      const a = base + k * step + g.range(-0.15, 0.15) * step;
      if (coastAngle !== null && angleGap(a, coastAngle) < 0.95) continue;
      gateAngles.push(a);
    }
    const ext = Math.max(3, R * 0.2);
    const gatePos: Pt[] = [];
    s.streets = [];
    if (p.walls) {
      s.walls = [
        {
          key: 'wall',
          points: outline,
          closed: true,
          towers: p.fortress
            ? outline.flatMap((q, i): Pt[] => {
                const nx = outline[(i + 1) % outline.length];
                return [q, [(q[0] + nx[0]) / 2, (q[1] + nx[1]) / 2]];
              })
            : [...outline],
        },
      ];
      s.gates = [];
    }
    const startR = p.plaza ? plazaR : 0.5;
    gateAngles.forEach((a, i) => {
      const u = dir(a);
      const at = rayHit(outline, C, u);
      gatePos.push(at);
      const key = `road-${i}`;
      s.streets!.push({
        key,
        points: [add(C, u, startR), at, add(at, u, ext)],
        width: DEFAULT_STREET_WIDTH.main,
        class: 'main',
      });
      if (p.walls) s.gates!.push({ wallKey: 'wall', pos: at, roadKey: key });
    });

    // Bridges where a road crosses the river.
    if (riverPts) {
      for (const st of s.streets) {
        for (let i = 0; i + 1 < st.points.length; i++) {
          for (let j = 0; j + 1 < riverPts.length; j++) {
            const hit = segmentHit(st.points[i], st.points[i + 1], riverPts[j], riverPts[j + 1]);
            if (!hit) continue;
            if (landmarks.some((l) => l.type === 'bridge' && l.pos && dist(l.pos, hit) < 0.5))
              continue;
            const len = dist(st.points[i], st.points[i + 1]) || 1;
            const ru: Pt = [
              (st.points[i + 1][0] - st.points[i][0]) / len,
              (st.points[i + 1][1] - st.points[i][1]) / len,
            ];
            const rv: Pt = [-ru[1], ru[0]];
            const hl = riverWidth / 2 + 0.4;
            const hw = st.width / 2 + 0.15;
            landmarks.push({
              type: 'bridge',
              pos: hit,
              points: [
                add(add(hit, ru, -hl), rv, -hw),
                add(add(hit, ru, hl), rv, -hw),
                add(add(hit, ru, hl), rv, hw),
                add(add(hit, ru, -hl), rv, hw),
              ],
            });
          }
        }
      }
    }

    // Citadel: at the edge, away from the river and the gates; on the wall for a fortress.
    let citadelPos: Pt | null = null;
    if (p.citadel) {
      const cr = rng.fork('citadel');
      const a0 = cr.range(0, Math.PI * 2);
      let bestScore = -1;
      for (let k = 0; k < 24; k++) {
        const a = a0 + (k * Math.PI * 2) / 24;
        const edge = rayHit(outline, C, dir(a));
        const pos: Pt = p.fortress ? edge : add(C, add(edge, C, -1), 0.8);
        const score = Math.min(
          riverPts ? distanceToPolyline(pos, riverPts) : Infinity,
          ...gatePos.map((q) => dist(q, pos)),
          R * 4,
        );
        if (score > bestScore) {
          bestScore = score;
          citadelPos = pos;
        }
      }
      if (citadelPos) landmarks.push({ type: 'citadel', pos: citadelPos });
    }

    // Wards: Voronoi of seeds inside the outline; the first seed is the centre (market).
    const w = rng.fork('wards');
    const count = WARD_COUNT[p.size];
    const area = polygonArea(outline);
    const xs = outline.map((q) => q[0]);
    const ys = outline.map((q) => q[1]);
    const sites: Pt[] = [C];
    let minDist = 0.6 * Math.sqrt(area / count);
    while (sites.length < count) {
      let placed = false;
      for (let tries = 0; tries < 300 && !placed; tries++) {
        const q: Pt = [
          w.range(Math.min(...xs), Math.max(...xs)),
          w.range(Math.min(...ys), Math.max(...ys)),
        ];
        if (pointInPolygon(q, outline) && sites.every((o) => dist(o, q) >= minDist)) {
          sites.push(q);
          placed = true;
        }
      }
      if (!placed) minDist *= 0.8;
    }
    const cells = sites.map((_, i) => voronoiCell(outline, sites, i));
    const waterDistance = shore
      ? (q: Pt) => distanceToPolyline(q, [shore![0], shore![1]])
      : riverPts
        ? (q: Pt) => distanceToPolyline(q, riverPts)
        : null;
    const types = assignWards(cells, p, citadelPos, waterDistance);
    s.wards = cells.map((points, i) => ({ points, wardType: types[i] }));
    const temple = types.indexOf('temple');
    if (temple >= 0) landmarks.push({ type: 'temple', pos: polygonCentroid(cells[temple]) });

    if (p.port && shore)
      landmarks.push({
        type: 'docks',
        pos: [(shore[0][0] + shore[1][0]) / 2, (shore[0][1] + shore[1][1]) / 2],
      });
    else if (p.port && riverPts) {
      const j = types.indexOf('docks');
      if (j >= 0) {
        const c = polygonCentroid(cells[j]);
        const nearest = [...riverPts].sort((a, b) => dist(a, c) - dist(b, c))[0];
        landmarks.push({ type: 'docks', pos: nearest });
      }
    }

    s.landmarks = landmarks;
    if (!s.streets.length) delete s.streets;
    return { settlement: s };
  },
  toCommand: (out, target) => plainDataCommand(target, out),
  preview: (out, target) => plainPreviewLayers(target.doc, out),
};

registerGenerator(settlementStructureGenerator);
