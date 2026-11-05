import { Container, Graphics, Text } from 'pixi.js';
import {
  collectSettlement,
  hatchSegments,
  nearestWallDirection,
  type Landmark,
  type SettlementWall,
  type WardType,
} from '../model/settlement';
import type { Layer } from '../model/types';
import { INK_THEME } from './themes/ink';

type Pt = [number, number];

const flat = (pts: Pt[]) => pts.flatMap((p) => [p[0], p[1]]);
const INK = INK_THEME.inkColor;
const { thin, base, heavy } = INK_THEME.strokeWidth;
const WATER_FILL = 0xbfd0cc;
const WATER_RIPPLE = 0x6f8f90;
const ROAD_FILL = INK_THEME.parchmentColor;
const BLOCK_FILL = 0xd9c9a3;
const LOT_FILL = 0xcdb98d;

const WARD_FILL: Record<WardType, number> = {
  market: 0xe3d3a8,
  craft: 0xd6c19a,
  residential: 0xdccaa0,
  rich: 0xe8dcb8,
  slum: 0xc7b48a,
  docks: 0xcfc3a0,
  temple: 0xe0d0b0,
  military: 0xcbb995,
};

function polyline(g: Graphics, pts: Pt[]): Graphics {
  pts.forEach((p, i) => (i === 0 ? g.moveTo(p[0], p[1]) : g.lineTo(p[0], p[1])));
  return g;
}

function drawWater(g: Graphics, layers: ReturnType<typeof collectSettlement>): void {
  for (const w of layers.waterBodies) {
    if (w.points.length < 3) continue;
    g.poly(flat(w.points)).fill(WATER_FILL);
    g.poly(flat(w.points)).stroke({ width: base, color: INK, join: 'round' });
    // Ripple lines: short dashes along every other hatch row.
    for (const [x1, y1, x2, y2] of hatchSegments(w.points, 0.7, 0)) {
      const mx = (x1 + x2) / 2;
      const half = Math.min((x2 - x1) / 2, 0.8) * 0.6;
      if (half > 0.05) g.moveTo(mx - half, y1).lineTo(mx + half, y2);
    }
    g.stroke({ width: thin, color: WATER_RIPPLE });
  }
  for (const r of layers.rivers) {
    if (r.points.length < 2) continue;
    polyline(g, r.points).stroke({
      width: r.width + 2 * base,
      color: INK,
      cap: 'round',
      join: 'round',
    });
    polyline(g, r.points).stroke({
      width: r.width,
      color: WATER_FILL,
      cap: 'round',
      join: 'round',
    });
    // Ripples: a thin line along the middle, offset to both sides.
    for (const side of [-1, 1]) {
      const off = r.points.map((p, i): Pt => {
        const a = r.points[Math.max(0, i - 1)];
        const b = r.points[Math.min(r.points.length - 1, i + 1)];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const k = (side * r.width) / 4;
        return [p[0] - ((b[1] - a[1]) / len) * k, p[1] + ((b[0] - a[0]) / len) * k];
      });
      polyline(g, off).stroke({ width: thin, color: WATER_RIPPLE, alpha: 0.8 });
    }
  }
}

function drawWards(g: Graphics, s: ReturnType<typeof collectSettlement>): void {
  for (const w of s.wards) {
    if (w.points.length < 3) continue;
    g.poly(flat(w.points)).fill(WARD_FILL[w.wardType] ?? BLOCK_FILL);
    g.poly(flat(w.points)).stroke({ width: thin / 2, color: INK, alpha: 0.4, join: 'round' });
  }
}

function drawBlocks(g: Graphics, s: ReturnType<typeof collectSettlement>): void {
  for (const b of s.blocks) {
    if (b.points.length < 3) continue;
    g.poly(flat(b.points)).fill(BLOCK_FILL);
    g.poly(flat(b.points)).stroke({ width: thin, color: INK, join: 'round' });
  }
  for (const l of s.lots) {
    if (l.points.length < 3) continue;
    g.poly(flat(l.points)).fill(LOT_FILL);
    for (const [x1, y1, x2, y2] of hatchSegments(l.points, 0.25, 45))
      g.moveTo(x1, y1).lineTo(x2, y2);
    g.stroke({ width: thin / 2, color: INK, alpha: 0.7 });
    g.poly(flat(l.points)).stroke({ width: thin, color: INK, join: 'miter' });
  }
}

function drawStreets(g: Graphics, s: ReturnType<typeof collectSettlement>): void {
  // Casing first for every street, then the fills, so crossings merge cleanly.
  for (const st of s.streets) {
    if (st.points.length >= 2)
      polyline(g, st.points).stroke({
        width: st.width + 2 * thin,
        color: INK,
        cap: 'round',
        join: 'round',
      });
  }
  for (const st of s.streets) {
    if (st.points.length >= 2)
      polyline(g, st.points).stroke({
        width: st.width,
        color: ROAD_FILL,
        cap: 'round',
        join: 'round',
      });
  }
}

function drawWalls(g: Graphics, s: ReturnType<typeof collectSettlement>): void {
  const byId = new Map<string, SettlementWall>(s.walls.map((w) => [w.id, w]));
  for (const w of s.walls) {
    if (w.points.length < 2) continue;
    polyline(g, w.points);
    if (w.closed && w.points.length > 2) g.closePath();
    g.stroke({ width: heavy, color: INK, cap: 'round', join: 'round' });
  }
  for (const gate of s.gates) {
    const wall = byId.get(gate.wallId);
    const hit = wall && nearestWallDirection(wall, gate.pos);
    if (!hit) continue;
    const [dx, dy] = hit.dir;
    const along = 0.5;
    const across = heavy * 0.9;
    const [x, y] = hit.at;
    g.poly([
      x - dx * along - dy * across,
      y - dy * along + dx * across,
      x + dx * along - dy * across,
      y + dy * along + dx * across,
      x + dx * along + dy * across,
      y + dy * along - dx * across,
      x - dx * along + dy * across,
      y - dy * along - dx * across,
    ])
      .fill(ROAD_FILL)
      .stroke({ width: thin, color: INK });
  }
  for (const w of s.walls)
    for (const [x, y] of w.towers) {
      g.circle(x, y, heavy * 1.6)
        .fill(ROAD_FILL)
        .stroke({ width: base, color: INK });
    }
}

function drawLandmark(g: Graphics, l: Landmark): void {
  if (l.type === 'outline') {
    if (l.points && l.points.length >= 3)
      g.poly(flat(l.points)).stroke({ width: thin, color: INK, alpha: 0.6, join: 'round' });
    return;
  }
  if (l.type === 'bridge' && l.points && l.points.length >= 3) {
    g.poly(flat(l.points)).fill(ROAD_FILL).stroke({ width: base, color: INK, join: 'miter' });
    return;
  }
  if (l.points && l.points.length >= 3) {
    const fill = l.type === 'plaza' || l.type === 'market' ? ROAD_FILL : LOT_FILL;
    g.poly(flat(l.points)).fill(fill).stroke({ width: base, color: INK, join: 'round' });
  }
  if (!l.pos) return;
  const [x, y] = l.pos;
  switch (l.type) {
    case 'well':
      g.circle(x, y, 0.2).fill(WATER_FILL).stroke({ width: base, color: INK });
      break;
    case 'temple':
      g.poly([
        x - 0.15,
        y + 0.35,
        x - 0.15,
        y - 0.1,
        x,
        y - 0.4,
        x + 0.15,
        y - 0.1,
        x + 0.15,
        y + 0.35,
      ])
        .fill(INK_THEME.parchmentColor)
        .stroke({ width: base, color: INK, join: 'miter' });
      break;
    case 'citadel':
      g.rect(x - 0.4, y - 0.4, 0.8, 0.8)
        .fill(ROAD_FILL)
        .stroke({ width: base, color: INK });
      g.rect(x - 0.18, y - 0.18, 0.36, 0.36).fill(INK);
      break;
    case 'docks':
      g.rect(x - 0.5, y - 0.15, 1, 0.3)
        .fill(LOT_FILL)
        .stroke({ width: base, color: INK });
      break;
    case 'market':
      g.circle(x, y, 0.3).fill(ROAD_FILL).stroke({ width: base, color: INK });
      g.moveTo(x - 0.2, y)
        .lineTo(x + 0.2, y)
        .moveTo(x, y - 0.2)
        .lineTo(x, y + 0.2);
      g.stroke({ width: thin, color: INK });
      break;
    default:
      g.circle(x, y, 0.2).fill(INK);
  }
}

function addText(root: Container, text: string, pos: Pt, size: number, angle: number): void {
  if (!text) return;
  const label = new Text({
    text,
    style: {
      fontSize: 32,
      fill: INK,
      fontFamily: INK_THEME.labelFont.family,
      fontWeight: 'bold',
    },
  });
  label.scale.set(size / 32);
  label.anchor.set(0.5);
  label.position.set(pos[0], pos[1]);
  label.rotation = (angle * Math.PI) / 180;
  root.addChild(label);
}

/**
 * Settlement data drawn in the ink theme: water, blocks and lots, streets with casing, walls
 * with gates and towers, landmarks, labels. Shared by the canvas and the PNG export.
 * `layers` are the (already player-filtered, when exporting) layers of one level.
 */
export function buildSettlement(layers: Layer[] | undefined): Container {
  const root = new Container();
  const s = collectSettlement(layers);
  const g = new Graphics();
  drawWards(g, s);
  drawWater(g, s);
  drawBlocks(g, s);
  drawStreets(g, s);
  drawWalls(g, s);
  for (const l of s.landmarks) drawLandmark(g, l);
  root.addChild(g);
  for (const l of s.landmarks) {
    if (l.name && l.pos)
      addText(root, l.name, [l.pos[0], l.pos[1] + 0.7], INK_THEME.labelFont.size * 0.7, 0);
  }
  for (const l of s.labels) addText(root, l.text, l.pos, l.size, l.angle);
  return root;
}
