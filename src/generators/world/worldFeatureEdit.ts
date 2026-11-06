import { t } from '../../i18n';
import { composeCommands, type Command } from '../../model/commands';
import { ProjectError, type ProjectSession } from '../../model/projectIO';
import type { SettlementContent } from '../../model/settlement';
import type { Layer, Level, MapDoc } from '../../model/types';
import { decodeTerrain, encodeArray, type Border, type TerrainData } from '../../model/world';
import { deriveBorders, diffBorders } from './worldBorders';

type Pt = [number, number];

/**
 * World feature edits (ticket 50): rivers, user marks, state/province brushes and renames. Every
 * command finds its level, layers and items at run time and changes only what it owns, so edits
 * made by other histories (markers on the project history, other items) are never overwritten.
 */

const BORDERS_LAYER = 'borders';

const levelOf = (doc: MapDoc, levelId: string): Level => {
  const level = doc.levels.find((l) => l.id === levelId);
  if (!level) throw new ProjectError(t('levels.error.missing'));
  return level;
};

type OwnKey = 'rivers' | 'labels';
type Item = { id: string; user?: boolean } & Record<string, unknown>;

/** Replace the layers `fn` returns a new object for; the rest keep their identity. */
function mapLayers(
  session: ProjectSession,
  doc: MapDoc,
  levelId: string,
  fn: (l: Layer) => Layer,
): void {
  const level = levelOf(doc, levelId);
  level.layers = level.layers.map(fn);
  session.markDirty(doc.id);
}

const listOf = (l: Layer, key: keyof SettlementContent) =>
  (l.settlement?.[key] ?? []) as unknown as Item[];

const withList = (l: Layer, key: keyof SettlementContent, list: unknown[]): Layer => ({
  ...l,
  settlement: { ...l.settlement, [key]: list } as Layer['settlement'],
});

/**
 * Change items of one kind by id. `change` returns the new item. Undo puts back each changed
 * item as it was at run time (by id), leaving the other items of the list alone.
 */
function patchItemsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId: string; key: OwnKey; ids: string[]; label: string },
  change: (item: Item) => Item,
): Command {
  const wanted = new Set(opts.ids);
  const present = new Set<string>();
  for (const l of levelOf(doc, opts.levelId).layers)
    for (const i of listOf(l, opts.key)) if (wanted.has(i.id)) present.add(i.id);
  if (present.size !== wanted.size || !wanted.size)
    throw new ProjectError(t('settlement.error.missing'));
  let prev = new Map<string, Item>();
  return {
    label: opts.label,
    do() {
      prev = new Map();
      mapLayers(session, doc, opts.levelId, (l) => {
        const list = listOf(l, opts.key);
        if (!list.some((i) => wanted.has(i.id))) return l;
        return withList(
          l,
          opts.key,
          list.map((i) => {
            if (!wanted.has(i.id)) return i;
            prev.set(i.id, i);
            return change(i);
          }),
        );
      });
    },
    undo() {
      const back = prev;
      mapLayers(session, doc, opts.levelId, (l) => {
        const list = listOf(l, opts.key);
        if (!list.some((i) => back.has(i.id))) return l;
        return withList(
          l,
          opts.key,
          list.map((i) => back.get(i.id) ?? i),
        );
      });
    },
  };
}

/** Width of a hand-drawn river from its length: 0.04 cells for a brook to 0.2 for a great river. */
export function autoRiverWidth(points: Pt[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++)
    len += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  return Math.round((0.04 + 0.16 * Math.sqrt(Math.min(1, len / 40))) * 100) / 100;
}

/**
 * Redraw one river: replace its vertices (and optionally its width). Only that river changes;
 * it is marked as the user's own, so re-accepting a generated world keeps it.
 */
export function redrawRiverCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId: string; id: string; points: Pt[]; width?: number },
): Command {
  if (opts.points.length < 2) throw new ProjectError(t('settlement.error.points', { count: 2 }));
  const points = opts.points.map((p): Pt => [p[0], p[1]]);
  return patchItemsCommand(
    session,
    doc,
    { levelId: opts.levelId, key: 'rivers', ids: [opts.id], label: t('history.redrawRiver') },
    (r) => ({
      ...r,
      points: points.map((p): Pt => [p[0], p[1]]),
      ...(opts.width !== undefined ? { width: Math.max(0.02, opts.width) } : {}),
      user: true,
    }),
  );
}

/**
 * Mark rivers / labels as the user's own (they survive re-accepting a generated world). The
 * items are looked up when the command runs, so it can follow a command that adds them. Ids that
 * are not rivers or labels, or are already marked, are skipped; undo unmarks only what it marked.
 */
export function markUserItemsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId: string; ids: string[] },
): Command {
  const wanted = new Set(opts.ids);
  let marked = new Map<OwnKey, Set<string>>();
  const write = (on: boolean, only?: Map<OwnKey, Set<string>>) => {
    const done = new Map<OwnKey, Set<string>>();
    mapLayers(session, doc, opts.levelId, (l) => {
      let out = l;
      for (const key of ['rivers', 'labels'] as OwnKey[]) {
        const list = listOf(out, key);
        const hit = list.filter(
          (i) => wanted.has(i.id) && (only ? only.get(key)?.has(i.id) : !!i.user !== on),
        );
        if (!hit.length) continue;
        const set = done.get(key) ?? new Set<string>();
        for (const i of hit) set.add(i.id);
        done.set(key, set);
        out = withList(
          out,
          key,
          list.map((i) => {
            if (!set.has(i.id)) return i;
            const next = { ...i };
            if (on) next.user = true;
            else delete next.user;
            return next;
          }),
        );
      }
      return out;
    });
    return done;
  };
  return {
    label: t('history.editWorld'),
    do: () => {
      marked = write(true);
    },
    undo: () => {
      write(false, marked);
    },
  };
}

/**
 * An edit of world rivers / labels followed by marking the edited items as the user's own, as
 * one undo step. Ids that are not rivers or labels (or already marked) are skipped.
 */
export function userEditCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId: string; ids: string[] },
  edit: Command,
): Command {
  return composeCommands(edit.label, [edit, markUserItemsCommand(session, doc, opts)]);
}

// ---- states and provinces ----

export type RegionKind = 'state' | 'province';

export interface RegionBrush {
  kind: RegionKind;
  /** State or province id to paint (0 = neutral land / no province). */
  regionId: number;
  radius: number;
  dabs: Pt[];
}

interface CellChange {
  cell: number;
  state: [number, number];
  province: [number, number];
}

/**
 * Assign the land cells under a brush to a state or province. Painting a state clears a cell's
 * province unless the province belongs to that state; painting a province also gives the cell
 * the province's state. Water cells are never assigned. Returns a new terrain (the old object is
 * untouched) and the changed cells.
 */
export function assignRegion(
  terrain: TerrainData,
  brush: RegionBrush,
): { terrain: TerrainData; changes: CellChange[] } {
  const d = decodeTerrain(terrain);
  const prov =
    brush.kind === 'province' && brush.regionId > 0
      ? terrain.provinceList.find((p) => p.id === brush.regionId)
      : undefined;
  if (brush.kind === 'state' && brush.regionId > 0) {
    if (!terrain.stateList.some((s) => s.id === brush.regionId))
      throw new ProjectError(t('world.error.region'));
  } else if (brush.kind === 'province' && brush.regionId > 0 && !prov)
    throw new ProjectError(t('world.error.region'));
  const provinceState = new Map(terrain.provinceList.map((p) => [p.id, p.state ?? 0]));
  const states = new Uint16Array(d.states);
  const provinces = new Uint16Array(d.provinces);
  const changes: CellChange[] = [];
  const r2 = brush.radius * brush.radius;
  for (let c = 0; c < d.count; c++) {
    if (d.heights[c] < terrain.seaLevel) continue;
    const x = d.centers[2 * c];
    const y = d.centers[2 * c + 1];
    if (!brush.dabs.some((p) => (p[0] - x) ** 2 + (p[1] - y) ** 2 <= r2)) continue;
    let s = states[c];
    let p = provinces[c];
    if (brush.kind === 'state') {
      s = brush.regionId;
      if (p > 0 && provinceState.get(p) !== s) p = 0;
    } else {
      p = brush.regionId;
      if (prov) s = prov.state ?? s;
    }
    if (s === states[c] && p === provinces[c]) continue;
    changes.push({ cell: c, state: [states[c], s], province: [provinces[c], p] });
    states[c] = s;
    provinces[c] = p;
  }
  return {
    terrain: { ...terrain, states: encodeArray(states), provinces: encodeArray(provinces) },
    changes,
  };
}

/** The terrain with the changes written (forward) or reverted. A cell is only touched if it still holds the value being replaced. */
function writeCells(terrain: TerrainData, changes: CellChange[], forward: boolean): TerrainData {
  const d = decodeTerrain(terrain);
  const states = new Uint16Array(d.states);
  const provinces = new Uint16Array(d.provinces);
  for (const ch of changes) {
    const [sFrom, sTo] = forward ? ch.state : [ch.state[1], ch.state[0]];
    const [pFrom, pTo] = forward ? ch.province : [ch.province[1], ch.province[0]];
    if (states[ch.cell] === sFrom) states[ch.cell] = sTo;
    if (provinces[ch.cell] === pFrom) provinces[ch.cell] = pTo;
  }
  return { ...terrain, states: encodeArray(states), provinces: encodeArray(provinces) };
}

interface BorderPlan {
  remove: { item: Border; index: number }[];
  add: Border[];
}

let borderSeq = 0;
const borderId = () => `border-${Date.now().toString(36)}${(borderSeq++).toString(36)}`;

const terrainLayerOf = (level: Level) => level.layers.find((l) => l.base && l.type === 'terrain');

/**
 * Paint cells with a state or province and redraw the borders as one undoable step. It owns the
 * state and province arrays of the terrain and the borders list, nothing else: heights and the
 * rest of the terrain come from the terrain found at run time, and only the borders that changed
 * are removed or added (the others keep their ids and settings). Undo reverts just the cells it
 * changed (and only where they still hold what it wrote) and the border differences.
 */
export function assignRegionCommand(
  target: { session: ProjectSession; doc: MapDoc; levelId: string },
  brush: RegionBrush,
): Command {
  const { session, doc, levelId } = target;
  let changes: CellChange[] | undefined;
  let plan: BorderPlan | undefined;
  return {
    label: t('history.assignRegion'),
    do() {
      const level = levelOf(doc, levelId);
      const layer = terrainLayerOf(level);
      if (!layer?.terrain) throw new ProjectError(t('layers.error.missing'));
      let next: TerrainData;
      if (!changes) {
        const done = assignRegion(layer.terrain, brush);
        changes = done.changes;
        next = done.terrain;
      } else next = writeCells(layer.terrain, changes, true);
      if (!plan) {
        const bordersLayer = level.layers.find((l) => l.id === BORDERS_LAYER);
        const existing = bordersLayer
          ? (listOf(bordersLayer, 'borders') as unknown as Border[])
          : [];
        const diff = diffBorders(existing, deriveBorders(next));
        plan = {
          remove: diff.remove.map((item) => ({ item, index: existing.indexOf(item) })),
          add: diff.add.map((b) => ({ ...b, id: borderId(), visibility: 'player' as const })),
        };
      }
      const p = plan;
      const gone = new Set(p.remove.map((r) => r.item.id));
      mapLayers(session, doc, levelId, (l) => {
        if (l.id === layer.id) return { ...l, terrain: next };
        if (l.id === BORDERS_LAYER && (p.remove.length || p.add.length)) {
          const kept = listOf(l, 'borders').filter((b) => !gone.has(b.id));
          return withList(l, 'borders', [...kept, ...p.add]);
        }
        return l;
      });
    },
    undo() {
      const level = levelOf(doc, levelId);
      const layer = terrainLayerOf(level);
      if (!layer?.terrain || !changes || !plan) return;
      const back = writeCells(layer.terrain, changes, false);
      const p = plan;
      const added = new Set(p.add.map((b) => b.id));
      mapLayers(session, doc, levelId, (l) => {
        if (l.id === layer.id) return { ...l, terrain: back };
        if (l.id === BORDERS_LAYER && (p.remove.length || p.add.length)) {
          const list = listOf(l, 'borders').filter((b) => !added.has(b.id));
          for (const r of [...p.remove].sort((a, b) => a.index - b.index))
            list.splice(Math.min(r.index, list.length), 0, r.item as unknown as Item);
          return withList(l, 'borders', list);
        }
        return l;
      });
    },
  };
}

/** Rename a state or province. Undo restores the old name (only if it still has the new one). */
export function renameRegionCommand(
  target: { session: ProjectSession; doc: MapDoc; levelId: string },
  opts: { kind: RegionKind; id: number; name: string },
): Command {
  const { session, doc, levelId } = target;
  const name = opts.name.trim();
  const key = opts.kind === 'state' ? 'stateList' : 'provinceList';
  const current = terrainLayerOf(levelOf(doc, levelId))?.terrain?.[key].find(
    (r) => r.id === opts.id,
  );
  if (!current) throw new ProjectError(t('world.error.region'));
  if (!name) throw new ProjectError(t('world.error.regionName'));
  let old = current.name;
  const set = (from: string | null, to: string) => {
    const layer = terrainLayerOf(levelOf(doc, levelId));
    const terrain = layer?.terrain;
    const rec = terrain?.[key].find((r) => r.id === opts.id);
    if (!layer || !terrain || !rec) return;
    if (from !== null && rec.name !== from) return;
    if (from === null) old = rec.name;
    const list = terrain[key].map((r) => (r.id === opts.id ? { ...r, name: to } : r));
    mapLayers(session, doc, levelId, (l) =>
      l.id === layer.id ? { ...l, terrain: { ...terrain, [key]: list } } : l,
    );
  };
  return {
    label: t('history.renameRegion'),
    do: () => set(null, name),
    undo: () => set(name, old),
  };
}
