import { t } from '../../i18n';
import type { Command } from '../../model/commands';
import type { MarkerIcon } from '../../model/markers';
import type { ProjectSession } from '../../model/projectIO';
import type { SettlementContent } from '../../model/settlement';
import type { Layer, MapDoc, Marker } from '../../model/types';
import type { PlainBurg, PlainWorld } from '../../model/world';

const WORLD_KEYS = ['coasts', 'rivers', 'waterBodies', 'borders', 'roads', 'labels'] as const;
type WorldKey = (typeof WORLD_KEYS)[number];
const LAYER_OF: Record<WorldKey, string> = {
  coasts: 'water',
  rivers: 'water',
  waterBodies: 'water',
  borders: 'borders',
  roads: 'roads',
  labels: 'labels',
};

function uid(prefix: string, taken: Set<string>): string {
  let id: string;
  do id = `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
  while (taken.has(id));
  taken.add(id);
  return id;
}

/** Marker icon for a burg: capitals a star, cities a tower, other ports a flag, the rest a pin. */
function iconFor(b: PlainBurg): MarkerIcon {
  if (b.capital) return 'star';
  if (b.size === 'city') return 'tower';
  return b.port ? 'flag' : 'pin';
}

interface Built {
  content: Map<string, SettlementContent>;
  terrain: PlainWorld['terrain'];
  markers: Marker[];
}

function build(doc: MapDoc, w: PlainWorld): Built {
  const taken = new Set<string>([
    ...doc.markers.map((m) => m.id),
    ...doc.levels.flatMap((lv) =>
      lv.layers.flatMap((l) =>
        Object.values(l.settlement ?? {}).flatMap((a) => (a as { id: string }[]).map((i) => i.id)),
      ),
    ),
  ]);
  const content = new Map<string, SettlementContent>();
  const add = (key: WorldKey, item: object) => {
    const layerId = LAYER_OF[key];
    const c = content.get(layerId) ?? {};
    content.set(layerId, c);
    ((c as Record<string, unknown[]>)[key] ??= []).push(item);
  };
  for (const c of w.coasts)
    add('coasts', {
      id: uid('coast', taken),
      points: c.points,
      closed: c.closed,
      visibility: 'player',
    });
  for (const l of w.lakes)
    add('waterBodies', {
      id: uid('lake', taken),
      kind: 'lake',
      points: l.points,
      visibility: 'player',
    });
  for (const r of w.rivers)
    add('rivers', {
      id: uid('river', taken),
      points: r.points,
      width: r.width,
      visibility: 'player',
    });
  for (const b of w.borders)
    add('borders', {
      id: uid('border', taken),
      kind: b.kind,
      points: b.points,
      closed: b.closed,
      visibility: 'player',
    });
  for (const r of w.roads)
    add('roads', {
      id: uid('road', taken),
      group: r.group,
      points: r.points,
      visibility: 'player',
    });
  for (const l of w.labels)
    add('labels', {
      id: uid('label', taken),
      text: l.text,
      pos: l.pos,
      angle: l.angle,
      size: l.size,
      visibility: 'player',
    });
  const markers: Marker[] = w.burgs.map((b) => ({
    id: uid('marker', taken),
    burg: b.burg,
    size: b.size,
    pos: [b.pos[0], b.pos[1]],
    label: b.name,
    icon: iconFor(b),
    target: null,
    note: null,
    visibility: 'player',
  }));
  return { content, terrain: w.terrain, markers };
}

const isUserKey = (k: WorldKey): k is 'rivers' | 'labels' => k === 'rivers' || k === 'labels';

/** A generated burg marker the user edited or linked: re-accepting a world keeps it. */
const userTouched = (m: Marker): boolean =>
  !!(m.target || m.note || m.lazy || m.lazyChild || m.labelId || m.edited || m.sizeOverride);

type Saved = { terrain: Layer['terrain']; settlement: Layer['settlement'] };

/**
 * Writes a generated world into a level and the map's markers as one undoable step. Item ids are
 * made on the first run and reused on redo. A world replaces the previous generated world: the
 * terrain, the world vectors and labels, and the markers of generated burgs. What the user made
 * or changed stays: rivers and labels marked `user`, burgs and points of interest they placed,
 * and generated burgs they moved, renamed, linked, or gave a note or settlement. Each touched layer
 * is rewritten once from the layer found at run time; undo puts back exactly what was there.
 */
export function worldDataCommand(
  target: { session: ProjectSession; doc: MapDoc; levelId: string },
  world: PlainWorld,
): Command {
  const { session, doc, levelId } = target;
  let built: Built | undefined;
  let saved: Map<string, Saved> | undefined;
  let removed: { m: Marker; index: number }[] = [];
  const find = () => {
    const level = doc.levels.find((l) => l.id === levelId);
    if (!level) throw new Error(t('levels.error.missing'));
    return level;
  };
  return {
    label: t('generators.history.accept'),
    do: () => {
      const level = find();
      const b = (built ??= build(doc, world));
      const terrainLayer = level.layers.find((l) => l.base && l.type === 'terrain');
      if (!terrainLayer) throw new Error(t('layers.error.missing'));
      for (const id of b.content.keys())
        if (!level.layers.some((l) => l.id === id)) throw new Error(t('layers.error.missing'));
      const prev = new Map<string, Saved>();
      level.layers = level.layers.map((l) => {
        const isTerrain = l.id === terrainLayer.id;
        const keys = WORLD_KEYS.filter((k) => LAYER_OF[k] === l.id);
        if (!isTerrain && !keys.length) return l;
        prev.set(l.id, { terrain: l.terrain, settlement: l.settlement });
        const next: Layer = { ...l };
        if (isTerrain) next.terrain = b.terrain;
        if (keys.length) {
          const merged: SettlementContent = { ...(l.settlement ?? {}) };
          for (const k of keys) {
            const items = (b.content.get(l.id) as Record<string, unknown[]> | undefined)?.[k];
            // Rivers and labels the user drew or changed stay (ticket 50 carry-over).
            const mine = isUserKey(k)
              ? ((l.settlement?.[k] ?? []) as { user?: boolean }[]).filter((i) => i.user)
              : [];
            const all = [...mine, ...(items ?? [])];
            if (all.length) (merged as Record<string, unknown[]>)[k] = all;
            else delete merged[k];
          }
          next.settlement = merged;
        }
        return next;
      });
      saved = prev;
      removed = [];
      const kept: Marker[] = [];
      doc.markers.forEach((m, index) => {
        if (m.burg !== undefined && !userTouched(m)) removed.push({ m, index });
        else kept.push(m);
      });
      // A kept generated burg stands for its burg id: the new world does not add it again.
      const keptBurgs = new Set(kept.flatMap((m) => (m.burg !== undefined ? [m.burg] : [])));
      doc.markers = [
        ...kept,
        ...b.markers
          .filter((m) => m.burg === undefined || !keptBurgs.has(m.burg))
          .map((m) => ({ ...m })),
      ];
      session.markDirty(doc.id);
    },
    undo: () => {
      const level = find();
      const prev = saved;
      if (!prev || !built) return;
      level.layers = level.layers.map((l) => {
        const p = prev.get(l.id);
        if (!p) return l;
        const restored: Layer = { ...l };
        if (p.terrain === undefined) delete restored.terrain;
        else restored.terrain = p.terrain;
        if (p.settlement === undefined) delete restored.settlement;
        else restored.settlement = p.settlement;
        return restored;
      });
      const added = new Set(built.markers.map((m) => m.id));
      const out = doc.markers.filter((m) => !added.has(m.id));
      for (const { m, index } of removed) out.splice(Math.min(index, out.length), 0, m);
      doc.markers = out;
      session.markDirty(doc.id);
    },
  };
}

/** Temporary layers showing a generated world (burgs appear as name labels). Never touches the map. */
export function worldPreviewLayers(w: PlainWorld, prefix = 'preview-'): Layer[] {
  const taken = new Set<string>();
  const content = new Map<string, SettlementContent>();
  const add = (key: WorldKey, item: object) => {
    const layerId = LAYER_OF[key];
    const c = content.get(layerId) ?? {};
    content.set(layerId, c);
    ((c as Record<string, unknown[]>)[key] ??= []).push(item);
  };
  const vis = 'player';
  for (const c of w.coasts) add('coasts', { id: uid('pc', taken), ...c, visibility: vis });
  for (const l of w.lakes)
    add('waterBodies', { id: uid('pl', taken), kind: 'lake', ...l, visibility: vis });
  for (const r of w.rivers) add('rivers', { id: uid('pr', taken), ...r, visibility: vis });
  for (const b of w.borders) add('borders', { id: uid('pb', taken), ...b, visibility: vis });
  for (const r of w.roads) add('roads', { id: uid('pd', taken), ...r, visibility: vis });
  for (const l of w.labels) add('labels', { id: uid('pt', taken), ...l, visibility: vis });
  for (const b of w.burgs)
    add('labels', {
      id: uid('pn', taken),
      text: b.name,
      pos: [b.pos[0], b.pos[1] + 0.3],
      angle: 0,
      size: 0.4,
      visibility: vis,
    });
  const mk = (id: string, type: Layer['type']): Layer => ({
    id: `${prefix}${id}`,
    name: id,
    type,
    base: false,
    visible: true,
    visibility: 'player',
  });
  const layers: Layer[] = [{ ...mk('terrain', 'terrain'), terrain: w.terrain }];
  const types: Record<string, Layer['type']> = {
    water: 'water',
    borders: 'borders',
    roads: 'roads',
    labels: 'labels',
  };
  for (const [id, settlement] of content) layers.push({ ...mk(id, types[id]), settlement });
  return layers;
}
