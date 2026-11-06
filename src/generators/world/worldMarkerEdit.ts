import { t } from '../../i18n';
import { composeCommands, type Command } from '../../model/commands';
import { loadMap } from '../../model/mapActions';
import {
  createChildMapFromMarkerInSession,
  setMarkerPropsCommand,
  type MarkerIcon,
} from '../../model/markers';
import { ProjectError, type ProjectSession } from '../../model/projectIO';
import type { Layer, Level, MapDoc, Marker, PoiType } from '../../model/types';
import { openLazyMarker, type LazyOptions, type LazyResult } from '../lazyMarker';
import type { SettlementSize } from '../settlement/settlementStructure';

type Pt = [number, number];

/**
 * Settlements (burgs) and points of interest on a world map (ticket 50). A burg is a marker
 * with a `size`; its name is carried by a label item on the labels layer (`Marker.labelId`) when
 * the user placed it, or by the marker's own label when the generator did. Moving, renaming and
 * deleting a burg change the marker and its label item in one undoable command. Commands look
 * the marker and the label up by id at run time and write only the fields they own, because
 * markers are also changed by the project history (links, notes).
 */

export const POI_TYPES: readonly PoiType[] = ['ruins', 'cave', 'camp', 'dungeon', 'landmark'];

const POI_ICON: Record<PoiType, MarkerIcon> = {
  ruins: 'diamond',
  cave: 'diamond',
  camp: 'flag',
  dungeon: 'tower',
  landmark: 'star',
};

const LABELS_LAYER = 'labels';
/** Height of a burg name and its distance below the marker, in cells. */
export const BURG_LABEL_SIZE = 0.5;
export const BURG_LABEL_OFFSET = 0.4;

export const isPoiType = (v: unknown): v is PoiType =>
  (POI_TYPES as readonly unknown[]).includes(v);

type LabelItem = {
  id: string;
  text: string;
  pos: Pt;
  angle: number;
  size: number;
  visibility: 'gm' | 'player';
  user?: boolean;
};

const levelOf = (doc: MapDoc, levelId: string): Level => {
  const level = doc.levels.find((l) => l.id === levelId);
  if (!level) throw new ProjectError(t('levels.error.missing'));
  return level;
};

const labelsOf = (l: Layer): LabelItem[] => (l.settlement?.labels ?? []) as unknown as LabelItem[];

/** Rewrite the labels list of the layers `fn` changes; other layers keep their identity. */
function mapLabels(
  session: ProjectSession,
  doc: MapDoc,
  levelId: string,
  fn: (labels: LabelItem[], layer: Layer) => LabelItem[] | null,
): void {
  const level = levelOf(doc, levelId);
  level.layers = level.layers.map((l) => {
    const next = fn(labelsOf(l), l);
    if (!next) return l;
    return { ...l, settlement: { ...l.settlement, labels: next } as Layer['settlement'] };
  });
  session.markDirty(doc.id);
}

function newId(prefix: string, taken: Set<string>): string {
  let id: string;
  do id = `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
  while (taken.has(id));
  taken.add(id);
  return id;
}

function takenIds(doc: MapDoc): Set<string> {
  const ids = new Set(doc.markers.map((m) => m.id));
  for (const lv of doc.levels)
    for (const l of lv.layers)
      for (const list of Object.values(l.settlement ?? {}))
        for (const i of list as { id: string }[]) ids.add(i.id);
  return ids;
}

const shift = (p: Pt, d: Pt): Pt => [p[0] + d[0], p[1] + d[1]];

// ---- place ----

export interface NewBurg {
  levelId: string;
  name: string;
  size: SettlementSize;
  pos: Pt;
  capital?: boolean;
}

/** Place a burg: a marker plus a label item with its name. Undo removes both. */
export function placeBurgCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: NewBurg,
): Command & { markerId: string; labelId: string } {
  levelOf(doc, opts.levelId);
  const name = opts.name.trim();
  if (!name) throw new ProjectError(t('world.error.burgName'));
  const taken = takenIds(doc);
  const markerId = newId('marker', taken);
  const labelId = newId('label', taken);
  const marker: Marker = {
    id: markerId,
    size: opts.size,
    pos: [opts.pos[0], opts.pos[1]],
    label: '',
    labelId,
    icon: opts.capital ? 'star' : opts.size === 'city' ? 'tower' : 'pin',
    target: null,
    note: null,
    visibility: 'player',
  };
  const label: LabelItem = {
    id: labelId,
    text: name,
    pos: [opts.pos[0], opts.pos[1] + BURG_LABEL_OFFSET],
    angle: 0,
    size: BURG_LABEL_SIZE,
    visibility: 'player',
    user: true,
  };
  return Object.assign(
    {
      label: t('history.placeBurg'),
      do() {
        const level = levelOf(doc, opts.levelId);
        const layer = level.layers.find((l) => l.id === LABELS_LAYER);
        if (!layer) throw new ProjectError(t('layers.error.missing'));
        doc.markers = [...doc.markers, { ...marker }];
        mapLabels(session, doc, opts.levelId, (labels, l) =>
          l.id === LABELS_LAYER ? [...labels, { ...label }] : null,
        );
      },
      undo() {
        doc.markers = doc.markers.filter((m) => m.id !== markerId);
        mapLabels(session, doc, opts.levelId, (labels) =>
          labels.some((x) => x.id === labelId) ? labels.filter((x) => x.id !== labelId) : null,
        );
      },
    },
    { markerId, labelId },
  );
}

export interface NewPoi {
  type: PoiType;
  name?: string;
  pos: Pt;
}

/** Place a point of interest: a marker with a `poi` type. */
export function placePoiCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: NewPoi,
): Command & { markerId: string } {
  if (!isPoiType(opts.type)) throw new ProjectError(t('world.error.poiType'));
  const markerId = newId('marker', takenIds(doc));
  const marker: Marker = {
    id: markerId,
    poi: opts.type,
    pos: [opts.pos[0], opts.pos[1]],
    label: opts.name?.trim() ?? '',
    icon: POI_ICON[opts.type],
    target: null,
    note: null,
    visibility: 'player',
  };
  return Object.assign(
    {
      label: t('history.placePoi'),
      do() {
        doc.markers = [...doc.markers, { ...marker }];
        session.markDirty(doc.id);
      },
      undo() {
        doc.markers = doc.markers.filter((m) => m.id !== markerId);
        session.markDirty(doc.id);
      },
    },
    { markerId },
  );
}

// ---- move, rename, resize, delete ----

function requireMarkers(doc: MapDoc, ids: string[]): void {
  if (!ids.length || ids.some((id) => !doc.markers.some((m) => m.id === id)))
    throw new ProjectError(t('markers.error.missing'));
}

/**
 * Move markers by a delta, taking each burg's label item with it. A generated burg that is moved
 * is marked `edited`, so re-accepting a world keeps it. Undo moves everything back by the
 * opposite delta and restores the `edited` flag.
 */
export function moveBurgsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId: string; ids: string[]; delta: Pt },
): Command {
  requireMarkers(doc, opts.ids);
  const wanted = new Set(opts.ids);
  const back: Pt = [-opts.delta[0], -opts.delta[1]];
  let moved = {
    ids: new Set<string>(),
    labels: new Set<string>(),
    flags: new Map<string, boolean | undefined>(),
  };
  const run = (delta: Pt, restore?: Map<string, boolean | undefined>) => {
    doc.markers = doc.markers.map((m) => {
      if (!moved.ids.has(m.id)) return m;
      const next: Marker = { ...m, pos: shift(m.pos, delta) };
      if (restore) {
        if (restore.get(m.id) === undefined) delete next.edited;
        else next.edited = restore.get(m.id);
      } else if (m.burg !== undefined) next.edited = true;
      return next;
    });
    const labels = moved.labels;
    mapLabels(session, doc, opts.levelId, (list) =>
      list.some((x) => labels.has(x.id))
        ? list.map((x) => (labels.has(x.id) ? { ...x, pos: shift(x.pos, delta) } : x))
        : null,
    );
    session.markDirty(doc.id);
  };
  return {
    label: t('history.moveBurgs'),
    do() {
      const flags = new Map<string, boolean | undefined>();
      const ids = new Set<string>();
      const labels = new Set<string>();
      for (const m of doc.markers)
        if (wanted.has(m.id)) {
          ids.add(m.id);
          flags.set(m.id, m.edited);
          if (m.labelId) labels.add(m.labelId);
        }
      moved = { ids, labels, flags };
      run(opts.delta);
    },
    undo() {
      run(back, moved.flags);
    },
  };
}

/** Rename a burg or point of interest: its label item when it has one, else the marker label. */
export function renameBurgCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId: string; id: string; name: string },
): Command {
  requireMarkers(doc, [opts.id]);
  const name = opts.name.trim();
  if (!name) throw new ProjectError(t('world.error.burgName'));
  let before: { marker: string | undefined; label: string | undefined; edited?: boolean };
  let labelId: string | undefined;
  const apply = (text: string | undefined, labelText: string | undefined, edited?: boolean) => {
    doc.markers = doc.markers.map((m) => {
      if (m.id !== opts.id) return m;
      const next: Marker = { ...m };
      if (labelText === undefined) next.label = text;
      if (m.burg !== undefined) {
        if (edited === undefined) delete next.edited;
        else next.edited = edited;
      }
      return next;
    });
    if (labelId && labelText !== undefined)
      mapLabels(session, doc, opts.levelId, (list) =>
        list.some((x) => x.id === labelId)
          ? list.map((x) => (x.id === labelId ? { ...x, text: labelText } : x))
          : null,
      );
    session.markDirty(doc.id);
  };
  return {
    label: t('history.renameBurg'),
    do() {
      const m = doc.markers.find((x) => x.id === opts.id);
      if (!m) return;
      labelId = m.labelId;
      const item = labelId
        ? levelOf(doc, opts.levelId)
            .layers.flatMap(labelsOf)
            .find((x) => x.id === labelId)
        : undefined;
      before = { marker: m.label, label: item?.text, edited: m.edited };
      if (item) apply(undefined, name, true);
      else apply(name, undefined, true);
    },
    undo() {
      if (!before) return;
      if (before.label !== undefined) apply(undefined, before.label, before.edited);
      else apply(before.marker, undefined, before.edited);
    },
  };
}

/** Change a burg's settlement size (decides which map kind "Create settlement map" makes). */
export function setBurgSizeCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { id: string; size: SettlementSize },
): Command {
  requireMarkers(doc, [opts.id]);
  let before: SettlementSize | undefined;
  const set = (size: SettlementSize | undefined) => {
    doc.markers = doc.markers.map((m) => {
      if (m.id !== opts.id) return m;
      const next = { ...m };
      if (size === undefined) delete next.size;
      else next.size = size;
      return next;
    });
    session.markDirty(doc.id);
  };
  return {
    label: t('history.setBurgSize'),
    do() {
      before = doc.markers.find((m) => m.id === opts.id)?.size;
      set(opts.size);
    },
    undo: () => set(before),
  };
}

/** Delete markers and the label items they own. Undo puts both back where they were. */
export function deleteBurgsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId: string; ids: string[] },
): Command {
  requireMarkers(doc, opts.ids);
  const wanted = new Set(opts.ids);
  let removed: { m: Marker; index: number }[] = [];
  let removedLabels: { item: LabelItem; layerId: string; index: number }[] = [];
  return {
    label: t('history.deleteBurgs'),
    do() {
      removed = [];
      doc.markers.forEach((m, index) => {
        if (wanted.has(m.id)) removed.push({ m, index });
      });
      doc.markers = doc.markers.filter((m) => !wanted.has(m.id));
      const labelIds = new Set(removed.flatMap((r) => (r.m.labelId ? [r.m.labelId] : [])));
      removedLabels = [];
      for (const l of levelOf(doc, opts.levelId).layers)
        labelsOf(l).forEach((item, index) => {
          if (labelIds.has(item.id)) removedLabels.push({ item, layerId: l.id, index });
        });
      mapLabels(session, doc, opts.levelId, (list) =>
        list.some((x) => labelIds.has(x.id)) ? list.filter((x) => !labelIds.has(x.id)) : null,
      );
      session.markDirty(doc.id);
    },
    undo() {
      const out = [...doc.markers];
      for (const { m, index } of removed) out.splice(Math.min(index, out.length), 0, m);
      doc.markers = out;
      mapLabels(session, doc, opts.levelId, (list, layer) => {
        const mine = removedLabels.filter((r) => r.layerId === layer.id);
        if (!mine.length) return null;
        const next = [...list];
        for (const r of mine) next.splice(Math.min(r.index, next.length), 0, r.item);
        return next;
      });
      session.markDirty(doc.id);
    },
  };
}

// ---- linking ----

/** "Create continent map…": an empty continent map under this one, linked from the marker. */
export function createContinentMapForMarker(
  session: ProjectSession,
  mapId: string,
  markerId: string,
  name?: string,
): Promise<string> {
  const doc = session.maps.get(mapId);
  const marker = doc?.markers.find((m) => m.id === markerId);
  const title = name?.trim() || marker?.label?.trim() || t('world.continentName');
  return createChildMapFromMarkerInSession(session, mapId, markerId, {
    name: title,
    kind: 'continent',
  });
}

/**
 * "Create settlement map…": the marker becomes a lazy settlement of its size and the lazy flow
 * (ticket 41) creates the child map - a village battlemap or a settlement map, by the project's
 * size rule and the marker's own override - and links it. A marker the user linked by hand to a
 * map is not touched. Returns what `openLazyMarker` returns.
 */
export async function createSettlementMapForMarker(
  session: ProjectSession,
  mapId: string,
  markerId: string,
  opts: LazyOptions,
): Promise<LazyResult | null> {
  const doc = await loadMap(session, mapId);
  const marker = doc.markers.find((m) => m.id === markerId);
  if (!marker) throw new ProjectError(t('markers.error.missing'));
  if (!marker.size) throw new ProjectError(t('world.error.notSettlement'));
  const linked = !!marker.target && session.project.maps.some((m) => m.id === marker.target);
  // Linked by hand, or already generated: a plain link the lazy flow does not own.
  if (linked && marker.lazyChild !== marker.target)
    throw new ProjectError(t('world.error.alreadyLinked'));
  if (!marker.lazy) {
    const set = setMarkerPropsCommand(session, doc, {
      ids: [markerId],
      patch: { lazy: { generator: 'settlement', params: { size: marker.size } } },
    });
    session.historyFor(mapId).execute(composeCommands(t('history.setMarkerProps'), [set]));
  }
  return openLazyMarker(session, mapId, markerId, opts);
}
