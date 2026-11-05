import { t } from '../i18n';
import { composeCommands, type Command } from './commands';
import { targetLayer } from './layers';
import { loadMap } from './mapActions';
import { ProjectError, type ProjectSession } from './projectIO';
import type { Layer, MapDoc, Opening, OpeningKind, Visibility, Wall } from './types';

type Pt = [number, number];

export const DEFAULT_WALL_THICKNESS = 0.15;
export const OPENING_KINDS: OpeningKind[] = ['door', 'double-door', 'window', 'secret-door'];

/** Doors default to 1 cell wide, double doors to 2; secret doors are GM-only by default. */
export function openingDefaults(kind: OpeningKind): { width: number; visibility: Visibility } {
  return {
    width: kind === 'double-door' ? 2 : 1,
    visibility: kind === 'secret-door' ? 'gm' : 'player',
  };
}

export function segmentCount(wall: Pick<Wall, 'points' | 'closed'>): number {
  const n = wall.points.length;
  if (n < 2) return 0;
  return wall.closed && n > 2 ? n : n - 1;
}

export function segmentEnds(wall: Pick<Wall, 'points' | 'closed'>, segment: number): [Pt, Pt] {
  return [wall.points[segment], wall.points[(segment + 1) % wall.points.length]];
}

export interface WallHit {
  wallId: string;
  segment: number;
  t: number;
  distance: number;
}

/** Nearest point on any wall segment to `point` (within `maxDistance` cells), or null. */
export function nearestOnWall(walls: Wall[], point: Pt, maxDistance = Infinity): WallHit | null {
  let best: WallHit | null = null;
  for (const wall of walls) {
    for (let i = 0; i < segmentCount(wall); i++) {
      const [a, b] = segmentEnds(wall, i);
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const raw = len2 === 0 ? 0 : ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / len2;
      const tt = Math.max(0, Math.min(1, raw));
      const distance = Math.hypot(point[0] - (a[0] + dx * tt), point[1] - (a[1] + dy * tt));
      if (distance <= maxDistance && (!best || distance < best.distance)) {
        best = { wallId: wall.id, segment: i, t: tt, distance };
      }
    }
  }
  return best;
}

/** The wall vertex nearest `point` within `maxDistance`, across all walls. */
export function nearestVertex(
  walls: Wall[],
  point: Pt,
  maxDistance: number,
): { wallId: string; index: number } | null {
  let best: { wallId: string; index: number } | null = null;
  let bestD = Infinity;
  for (const wall of walls) {
    for (let index = 0; index < wall.points.length; index++) {
      const p = wall.points[index];
      const d = Math.hypot(p[0] - point[0], p[1] - point[1]);
      if (d <= maxDistance && d < bestD) {
        bestD = d;
        best = { wallId: wall.id, index };
      }
    }
  }
  return best;
}

/** Keep the opening's gap inside its segment when the segment is long enough. */
export function clampOpeningT(wall: Wall, segment: number, tt: number, width: number): number {
  const [a, b] = segmentEnds(wall, segment);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len <= width) return 0.5;
  const half = width / 2 / len;
  return Math.max(half, Math.min(1 - half, tt));
}

/** End points of an opening's gap and the direction of its segment (for drawing symbols). */
export function openingGeometry(wall: Wall, o: Opening): { from: Pt; to: Pt; dir: Pt } {
  const [a, b] = segmentEnds(wall, o.segment);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const dir: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const cx = a[0] + (b[0] - a[0]) * o.t;
  const cy = a[1] + (b[1] - a[1]) * o.t;
  const h = o.width / 2;
  return {
    from: [cx - dir[0] * h, cy - dir[1] * h],
    to: [cx + dir[0] * h, cy + dir[1] * h],
    dir,
  };
}

/** Solid wall pieces of a wall with a gap cut out for every opening. */
export function wallSpans(wall: Wall, openings: Opening[]): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  for (let i = 0; i < segmentCount(wall); i++) {
    const [a, b] = segmentEnds(wall, i);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len === 0) continue;
    const gaps = openings
      .filter((o) => o.wallId === wall.id && o.segment === i)
      .map((o) => [Math.max(0, o.t - o.width / 2 / len), Math.min(1, o.t + o.width / 2 / len)])
      .sort((x, y) => x[0] - y[0]);
    const at = (tt: number): Pt => [a[0] + (b[0] - a[0]) * tt, a[1] + (b[1] - a[1]) * tt];
    let cur = 0;
    for (const [g0, g1] of gaps) {
      if (g0 > cur) out.push([at(cur), at(g0)]);
      cur = Math.max(cur, g1);
    }
    if (cur < 1) out.push([at(cur), at(1)]);
  }
  return out;
}

/** Walls and openings of every visible layer, for rendering and hit tests. */
export function collectWalls(layers: Layer[] | undefined): { walls: Wall[]; openings: Opening[] } {
  const walls: Wall[] = [];
  const openings: Opening[] = [];
  for (const l of layers ?? []) {
    if (l.visible === false) continue;
    walls.push(...(l.walls ?? []));
    openings.push(...(l.openings ?? []));
  }
  return { walls, openings };
}

function newId(prefix: string, taken: Set<string>): string {
  let id: string;
  do id = `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
  while (taken.has(id));
  return id;
}

interface Where {
  levelId?: string;
  layerId: string;
}

function findLevel(doc: MapDoc, where: Where) {
  // Settlement maps have their own walls (settlementEdit.ts): battlemap wall tools stay out.
  if (doc.kind !== 'battlemap') throw new ProjectError(t('walls.error.battlemap'));
  const level = where.levelId ? doc.levels.find((l) => l.id === where.levelId) : doc.levels[0];
  const layer = level?.layers.find((l) => l.id === where.layerId);
  if (!level || !layer) throw new ProjectError(t('layers.error.missing'));
  if (layer.type !== 'walls' && layer.type !== 'custom') {
    throw new ProjectError(t('walls.error.layer'));
  }
  return { level, layer };
}

/** Replace a layer's walls/openings (layer commands replace layer objects, so look it up afresh). */
function setWallData(
  session: ProjectSession,
  doc: MapDoc,
  levelId: string,
  layerId: string,
  data: { walls: Wall[]; openings: Opening[] },
) {
  const level = doc.levels.find((l) => l.id === levelId)!;
  level.layers = level.layers.map((l) =>
    l.id === layerId
      ? {
          ...l,
          walls: data.walls.length ? data.walls : undefined,
          openings: data.openings.length ? data.openings : undefined,
        }
      : l,
  );
  session.markDirty(doc.id);
}

function wallCommand(
  session: ProjectSession,
  doc: MapDoc,
  where: Where,
  label: string,
  change: (data: { walls: Wall[]; openings: Opening[] }) => {
    walls: Wall[];
    openings: Opening[];
  },
): Command {
  const { level, layer } = findLevel(doc, where);
  const before = { walls: layer.walls ?? [], openings: layer.openings ?? [] };
  const after = change(before);
  return {
    label,
    do: () => setWallData(session, doc, level.id, where.layerId, after),
    undo: () => setWallData(session, doc, level.id, where.layerId, before),
  };
}

/** The id of the walls/custom layer that holds `wallId` on the level; throws when none does. */
function wallLayerId(doc: MapDoc, where: Where, wallId: string): string {
  const level = where.levelId ? doc.levels.find((l) => l.id === where.levelId) : doc.levels[0];
  if (!level) throw new ProjectError(t('levels.error.missing'));
  const layer = level.layers.find((l) => l.walls?.some((w) => w.id === wallId));
  if (!layer) throw new ProjectError(t('walls.error.noWall'));
  return layer.id;
}

function allIds(doc: MapDoc, pick: (l: Layer) => { id: string }[] | undefined): Set<string> {
  return new Set(
    doc.levels.flatMap((lv) => lv.layers.flatMap((l) => pick(l) ?? [])).map((x) => x.id),
  );
}

export function addWallCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: Where & {
    points: Pt[];
    closed?: boolean;
    thickness?: number;
    visibility?: Visibility;
    textureId?: string;
  },
): Command & { wallId: string } {
  if (opts.points.length < 2) throw new ProjectError(t('walls.error.points'));
  const wall: Wall = {
    id: newId(
      'wall',
      allIds(doc, (l) => l.walls),
    ),
    points: opts.points.map((p): Pt => [p[0], p[1]]),
    closed: !!opts.closed && opts.points.length > 2,
    thickness: opts.thickness ?? DEFAULT_WALL_THICKNESS,
    style: 'solid',
    ...(opts.textureId ? { textureId: opts.textureId } : {}),
    visibility: opts.visibility ?? 'player',
  };
  const cmd = wallCommand(session, doc, opts, t('history.addWall'), (d) => ({
    walls: [...d.walls, wall],
    openings: d.openings,
  }));
  return Object.assign(cmd, { wallId: wall.id });
}

/** Set (or clear, with `undefined`) the wall-texture style of one wall; undoable. */
export function setWallTextureCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: Where & { wallId: string; textureId: string | undefined },
): Command {
  const where = { ...opts, layerId: wallLayerId(doc, opts, opts.wallId) };
  return wallCommand(session, doc, where, t('history.wallTexture'), (d) => ({
    walls: d.walls.map((w) => {
      if (w.id !== opts.wallId) return w;
      const next: Wall = { ...w, textureId: opts.textureId };
      if (!opts.textureId) delete next.textureId;
      return next;
    }),
    openings: d.openings,
  }));
}

/** Delete a wall together with its openings (both come back on undo). */
export function deleteWallCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: Where & { wallId: string },
): Command {
  const where = { ...opts, layerId: wallLayerId(doc, opts, opts.wallId) };
  return wallCommand(session, doc, where, t('history.deleteWall'), (d) => ({
    walls: d.walls.filter((w) => w.id !== opts.wallId),
    openings: d.openings.filter((o) => o.wallId !== opts.wallId),
  }));
}

/** Delete several walls (and their openings) as one undo step, even across layers. */
export function deleteWallsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; wallIds: string[] },
): Command {
  const byLayer = new Map<string, Set<string>>();
  for (const wallId of opts.wallIds) {
    const layerId = wallLayerId(doc, { levelId: opts.levelId, layerId: '' }, wallId);
    byLayer.set(layerId, (byLayer.get(layerId) ?? new Set()).add(wallId));
  }
  const cmds = [...byLayer].map(([layerId, ids]) =>
    wallCommand(session, doc, { levelId: opts.levelId, layerId }, t('history.deleteWall'), (d) => ({
      walls: d.walls.filter((w) => !ids.has(w.id)),
      openings: d.openings.filter((o) => !ids.has(o.wallId)),
    })),
  );
  return composeCommands(t('history.deleteWall'), cmds);
}

/**
 * Move one wall vertex. Openings reference a segment index and `t`, so they stay attached to
 * the same segment and follow it as its end points move.
 */
export function moveVertexCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: Where & { wallId: string; index: number; to: Pt },
): Command {
  const where = { ...opts, layerId: wallLayerId(doc, opts, opts.wallId) };
  return wallCommand(session, doc, where, t('history.moveVertex'), (d) => ({
    walls: d.walls.map((w) =>
      w.id === opts.wallId && opts.index >= 0 && opts.index < w.points.length
        ? {
            ...w,
            points: w.points.map((p, i): Pt => (i === opts.index ? [opts.to[0], opts.to[1]] : p)),
          }
        : w,
    ),
    openings: d.openings,
  }));
}

/** Place a door/window on the wall segment nearest `point`; throws when no wall is close. */
export function addOpeningCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: Where & {
    point: Pt;
    kind: OpeningKind;
    maxDistance?: number;
    width?: number;
    visibility?: Visibility;
  },
): Command & { openingId: string } {
  findLevel(doc, opts);
  const level = opts.levelId ? doc.levels.find((l) => l.id === opts.levelId)! : doc.levels[0];
  const walls = level.layers.flatMap((l) => (l.visible === false ? [] : (l.walls ?? [])));
  const hit = nearestOnWall(walls, opts.point, opts.maxDistance ?? 0.5);
  if (!hit) throw new ProjectError(t('walls.error.noWall'));
  const wall = walls.find((w) => w.id === hit.wallId)!;
  const where = { ...opts, layerId: wallLayerId(doc, opts, hit.wallId) };
  const defaults = openingDefaults(opts.kind);
  const width = opts.width ?? defaults.width;
  const opening: Opening = {
    id: newId(
      'opening',
      allIds(doc, (l) => l.openings),
    ),
    wallId: hit.wallId,
    segment: hit.segment,
    t: clampOpeningT(wall, hit.segment, hit.t, width),
    width,
    kind: opts.kind,
    visibility: opts.visibility ?? defaults.visibility,
  };
  const cmd = wallCommand(session, doc, where, t('history.addOpening'), (d) => ({
    walls: d.walls,
    openings: [...d.openings, opening],
  }));
  return Object.assign(cmd, { openingId: opening.id });
}

export function deleteOpeningCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: Where & { openingId: string },
): Command {
  return wallCommand(session, doc, opts, t('history.deleteOpening'), (d) => ({
    walls: d.walls,
    openings: d.openings.filter((o) => o.id !== opts.openingId),
  }));
}

/** Run a wall command on the walls layer the tool should write into, and save. */
export async function runWallInSession<R extends Command>(
  session: ProjectSession,
  mapId: string,
  opts: { levelId?: string; activeLayerId?: string },
  build: (doc: MapDoc, where: Where) => R,
): Promise<R> {
  const doc = await loadMap(session, mapId);
  const level = opts.levelId ? doc.levels.find((l) => l.id === opts.levelId) : doc.levels[0];
  if (!level) throw new ProjectError(t('levels.error.missing'));
  const layer = targetLayer(level, opts.activeLayerId, 'walls');
  const cmd = build(doc, { levelId: level.id, layerId: layer.id });
  session.historyFor(mapId).execute(cmd);
  await session.save();
  return cmd;
}
