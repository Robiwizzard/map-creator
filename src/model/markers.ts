import { t } from '../i18n';
import type { Point } from '../editor/grid';
import { composeCommands, type Command } from './commands';
import { loadMap, createMapCommand, targetMapId } from './mapActions';
import { ProjectError, type ProjectSession } from './projectIO';
import type { MapDoc, MapKind, Marker } from './types';

export const MARKER_ICONS = ['pin', 'star', 'flag', 'diamond', 'tower'] as const;
export type MarkerIcon = (typeof MARKER_ICONS)[number];
export const DEFAULT_MARKER_ICON: MarkerIcon = 'pin';

function newId(taken: Set<string>): string {
  let id: string;
  do id = `marker-${Math.random().toString(36).slice(2, 9)}`;
  while (taken.has(id));
  return id;
}

/** Normalise a note link to "[[Title]]"; empty means no note. */
export function normalizeNote(note: string | null | undefined): string | null {
  const text = (note ?? '').trim();
  if (!text) return null;
  return /^\[\[.+\]\]$/.test(text) ? text : `[[${text.replace(/^\[\[|\]\]$/g, '')}]]`;
}

export { targetMapId };

export type MarkerPatch = Partial<
  Pick<Marker, 'label' | 'icon' | 'target' | 'note' | 'visibility'>
> & {
  /** null removes the property. */
  lazy?: Marker['lazy'] | null;
  sizeOverride?: Marker['sizeOverride'] | null;
};

function checkTarget(session: ProjectSession, target: string | null | undefined) {
  const id = targetMapId(target);
  if (id && !session.project.maps.some((m) => m.id === id))
    throw new ProjectError(t('markers.error.target'));
}

/**
 * One command editing the markers with `ids` in a single pass (throws when one is missing).
 * Undo restores the previous copies of the touched markers (or their positions on delete).
 */
function editMarkers(
  session: ProjectSession,
  doc: MapDoc,
  ids: string[],
  label: string,
  change: (m: Marker) => Marker | null,
): Command {
  const wanted = new Set(ids);
  const before = doc.markers
    .map((m, index) => ({ m: { ...m }, index }))
    .filter(({ m }) => wanted.has(m.id));
  if (!wanted.size || before.length !== wanted.size)
    throw new ProjectError(t('markers.error.missing'));
  return {
    label,
    do() {
      doc.markers = doc.markers.flatMap((m) => (wanted.has(m.id) ? (change(m) ?? []) : [m]));
      session.markDirty(doc.id);
    },
    undo() {
      const rest = doc.markers.filter((m) => !wanted.has(m.id));
      const kept = new Map(before.map(({ m }) => [m.id, m]));
      const out = [...rest];
      for (const { m, index } of before)
        out.splice(Math.min(index, out.length), 0, kept.get(m.id)!);
      doc.markers = out;
      session.markDirty(doc.id);
    },
  };
}

export interface AddMarkerOptions extends MarkerPatch {
  pos: Point;
}

/** Add a marker to the map's `markers` array (any grid type). */
export function addMarkerCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: AddMarkerOptions,
): Command & { markerId: string } {
  checkTarget(session, opts.target);
  const marker: Marker = {
    id: newId(new Set(doc.markers.map((m) => m.id))),
    pos: [opts.pos[0], opts.pos[1]],
    label: opts.label ?? '',
    icon: opts.icon ?? DEFAULT_MARKER_ICON,
    target: opts.target ?? null,
    note: normalizeNote(opts.note),
    visibility: opts.visibility ?? 'player',
  };
  return {
    markerId: marker.id,
    label: t('history.addMarker'),
    do() {
      doc.markers = [...doc.markers, { ...marker }];
      session.markDirty(doc.id);
    },
    undo() {
      doc.markers = doc.markers.filter((m) => m.id !== marker.id);
      session.markDirty(doc.id);
    },
  };
}

export async function placeMarkerInSession(
  session: ProjectSession,
  mapId: string,
  opts: AddMarkerOptions,
): Promise<string> {
  const doc = await loadMap(session, mapId);
  const cmd = addMarkerCommand(session, doc, opts);
  session.historyFor(mapId).execute(cmd);
  await session.save();
  return cmd.markerId;
}

export function moveMarkersCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { ids: string[]; delta: Point },
): Command {
  return editMarkers(session, doc, opts.ids, t('history.moveMarkers'), (m) => ({
    ...m,
    pos: [m.pos[0] + opts.delta[0], m.pos[1] + opts.delta[1]],
  }));
}

/** Edit label, icon, target, note or visibility. The target must be an existing map. */
export function setMarkerPropsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { ids: string[]; patch: MarkerPatch },
): Command {
  const patch: MarkerPatch = { ...opts.patch };
  if ('target' in patch) checkTarget(session, patch.target);
  if ('note' in patch) patch.note = normalizeNote(patch.note);
  return editMarkers(session, doc, opts.ids, t('history.setMarkerProps'), (m) => {
    const next = { ...m, ...patch } as Marker;
    // A target set by hand is a plain link: the lazy flow no longer owns it.
    if ('target' in patch && !('lazy' in patch)) {
      if (patch.target) delete next.lazy;
      delete next.lazyChild;
    }
    if (next.lazy === null || next.lazy === undefined) delete next.lazy;
    if (next.sizeOverride === null || next.sizeOverride === undefined) delete next.sizeOverride;
    return next;
  });
}

export const linkMarkerCommand = (
  session: ProjectSession,
  doc: MapDoc,
  markerId: string,
  target: string,
): Command => setMarkerPropsCommand(session, doc, { ids: [markerId], patch: { target } });

export const unlinkMarkerCommand = (
  session: ProjectSession,
  doc: MapDoc,
  markerId: string,
): Command => setMarkerPropsCommand(session, doc, { ids: [markerId], patch: { target: null } });

export function deleteMarkersCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { ids: string[] },
): Command {
  return editMarkers(session, doc, opts.ids, t('history.deleteMarkers'), () => null);
}

/**
 * Create a new child map of `mapId` (parent = this map) and link the marker to it, as one
 * undoable step on the project (tree) history. Returns the new map's id.
 */
export async function createChildMapFromMarkerInSession(
  session: ProjectSession,
  mapId: string,
  markerId: string,
  input: { name: string; kind: MapKind },
): Promise<string> {
  const doc = await loadMap(session, mapId);
  const create = createMapCommand(session, { ...input, parent: mapId });
  // The map must exist before the link is validated, so build the link after `do`.
  const link: Command = {
    label: t('history.setMarkerProps'),
    do() {
      setMarkerPropsCommand(session, doc, {
        ids: [markerId],
        patch: { target: create.ref.id },
      }).do();
    },
    undo() {
      // Restore through a fresh edit: the child map's removal handles the rest.
      const m = doc.markers.find((x) => x.id === markerId);
      if (m) m.target = prevTarget;
      session.markDirty(doc.id);
    },
  };
  const existing = doc.markers.find((m) => m.id === markerId);
  if (!existing) throw new ProjectError(t('markers.error.missing'));
  const prevTarget = existing.target ?? null;
  // A tree change: keep it on the project history, in order with other tree operations.
  session.projectHistory.execute(composeCommands(t('history.createChildMap'), [create, link]));
  await session.save();
  return create.ref.id;
}
