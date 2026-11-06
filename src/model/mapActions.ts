import { t } from '../i18n';
import type { Command } from './commands';
import {
  ProjectError,
  CONTINENT_DEFAULT_GRID,
  SETTLEMENT_DEFAULT_GRID,
  WORLD_DEFAULT_GRID,
  newMapDoc,
  readMapFile,
  type ProjectSession,
} from './projectIO';
import { addMap, deleteMap, renameMap, type NewMapInput } from './tree';
import type { Grid, MapDoc, MapRef } from './types';

/** Map id of a marker target ("mapId" or "mapId#levelId"). */
export const targetMapId = (target: string | null | undefined): string | null =>
  target ? target.split('#')[0] : null;

/** Return a loaded map, reading it from the store on first use. */
export async function loadMap(session: ProjectSession, id: string): Promise<MapDoc> {
  const cached = session.maps.get(id);
  if (cached) return cached;
  const ref = session.project.maps.find((m) => m.id === id);
  if (!ref) throw new ProjectError(t('project.error.missingFile', { file: id }));
  const doc = await readMapFile(session.store, ref.file);
  const pending = session.pendingFlags.get(id);
  if (pending) {
    doc.parentChangedAt = pending;
    session.pendingFlags.delete(id);
    session.dirty.add(id);
  }
  session.maps.set(id, doc);
  return doc;
}

/** Dismiss the parent-changed badge. Not an undo step; the map's content is untouched. */
export async function dismissParentChanged(session: ProjectSession, id: string): Promise<void> {
  await loadMap(session, id);
  session.clearParentChanged(id);
  await session.save();
}

export function createMapCommand(
  session: ProjectSession,
  input: NewMapInput,
): Command & {
  ref: MapRef;
} {
  const { project: next, ref } = addMap(session.project, input);
  // Settlement plans are drawn in lots and streets: default to 10 m cells, so generated
  // buildings (ticket 42) get viable interiors instead of the 5 ft project grid.
  // World maps get the hex-flat mile overlay (ticket 48).
  const doc = newMapDoc(
    ref,
    input.kind === 'settlement'
      ? SETTLEMENT_DEFAULT_GRID
      : input.kind === 'world'
        ? WORLD_DEFAULT_GRID
        : input.kind === 'continent'
          ? CONTINENT_DEFAULT_GRID
          : next.grid,
  );
  return {
    ref,
    label: t('history.createMap', { name: input.name }),
    do() {
      session.project = { ...session.project, maps: [...session.project.maps, ref] };
      session.maps.set(ref.id, doc);
      session.pendingRemove.delete(ref.file);
      session.markDirty(ref.id);
      session.markProjectDirty();
    },
    undo() {
      session.project = {
        ...session.project,
        maps: session.project.maps.filter((m) => m.id !== ref.id),
      };
      session.maps.delete(ref.id);
      session.dirty.delete(ref.id);
      session.pendingRemove.add(ref.file);
      session.markProjectDirty();
    },
  };
}

export function renameMapCommand(session: ProjectSession, doc: MapDoc, name: string): Command {
  const prev = doc.name;
  const apply = (n: string) => {
    session.project = renameMap(session.project, doc.id, n);
    doc.name = n;
    session.markDirty(doc.id);
    session.markProjectDirty();
  };
  return {
    label: t('history.renameMap', { name }),
    do: () => apply(name),
    undo: () => apply(prev),
  };
}

export function setGridCommand(session: ProjectSession, doc: MapDoc, grid: Grid): Command {
  const prev = doc.grid;
  const next = { ...grid };
  const apply = (g: Grid) => {
    doc.grid = { ...g };
    session.markDirty(doc.id);
  };
  return {
    label: t('history.setGrid'),
    do: () => apply(next),
    undo: () => apply(prev),
  };
}

export function deleteMapCommand(session: ProjectSession, id: string): Command {
  let removed: MapRef;
  let index = 0;
  let removedDoc: MapDoc | undefined;
  let reparented: string[] = [];
  let cleared: { mapId: string; markers: { id: string; target: string | null | undefined }[] }[] =
    [];
  return {
    label: t('history.deleteMap'),
    do() {
      // Markers in any map may point at the deleted one; callers load every map first.
      const project = session.project;
      index = project.maps.findIndex((m) => m.id === id);
      const result = deleteMap(project, [], id);
      removed = result.removed;
      reparented = project.maps.filter((m) => m.parent === id).map((m) => m.id);
      session.project = result.project;
      cleared = [];
      for (const [mapId, d] of session.maps) {
        if (mapId === id) continue;
        const hit = d.markers.filter((mk) => targetMapId(mk.target) === id);
        if (!hit.length) continue;
        cleared.push({ mapId, markers: hit.map((mk) => ({ id: mk.id, target: mk.target })) });
        for (const mk of hit) mk.target = null;
        session.markDirty(mapId);
      }
      removedDoc = session.maps.get(id);
      session.maps.delete(id);
      session.dirty.delete(id);
      session.pendingRemove.add(removed.file);
      session.markProjectDirty();
    },
    undo() {
      const maps = session.project.maps.map((m) =>
        reparented.includes(m.id) ? { ...m, parent: id } : m,
      );
      maps.splice(Math.min(index, maps.length), 0, removed);
      session.project = { ...session.project, maps };
      for (const { mapId, markers } of cleared) {
        const d = session.maps.get(mapId);
        if (!d) continue;
        for (const mk of d.markers) {
          const orig = markers.find((x) => x.id === mk.id);
          if (orig) mk.target = orig.target;
        }
        session.markDirty(mapId);
      }
      if (removedDoc) session.maps.set(id, removedDoc);
      session.markDirty(id);
      session.pendingRemove.delete(removed.file);
      session.markProjectDirty();
    },
  };
}

export async function createMap(session: ProjectSession, input: NewMapInput): Promise<MapRef> {
  const cmd = createMapCommand(session, input);
  session.projectHistory.execute(cmd);
  await session.save();
  return cmd.ref;
}

export async function renameMapInSession(
  session: ProjectSession,
  id: string,
  name: string,
): Promise<void> {
  const doc = await loadMap(session, id);
  session.historyFor(id).execute(renameMapCommand(session, doc, name));
  await session.save();
}

export async function deleteMapInSession(session: ProjectSession, id: string): Promise<void> {
  await Promise.all(session.project.maps.map((m) => loadMap(session, m.id)));
  session.projectHistory.execute(deleteMapCommand(session, id));
  await session.save();
}

export async function setGridInSession(
  session: ProjectSession,
  id: string,
  grid: Grid,
): Promise<void> {
  const doc = await loadMap(session, id);
  session.historyFor(id).execute(setGridCommand(session, doc, grid));
  await session.save();
}

/** Undo on the active map; if it has nothing to undo, undo the last tree operation. */
export function undoActive(session: ProjectSession, mapId: string): boolean {
  const h = session.historyFor(mapId);
  if (h.canUndo) return !!h.undo();
  return !!session.projectHistory.undo();
}

export function redoActive(session: ProjectSession, mapId: string): boolean {
  const h = session.historyFor(mapId);
  if (h.canRedo) return !!h.redo();
  return !!session.projectHistory.redo();
}
