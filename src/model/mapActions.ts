import { t } from '../i18n';
import { ProjectError, newMapDoc, readMapFile, type ProjectSession } from './projectIO';
import { addMap, deleteMap, renameMap, type NewMapInput } from './tree';
import type { MapDoc, MapRef } from './types';

/** Return a loaded map, reading it from the store on first use. */
export async function loadMap(session: ProjectSession, id: string): Promise<MapDoc> {
  const cached = session.maps.get(id);
  if (cached) return cached;
  const ref = session.project.maps.find((m) => m.id === id);
  if (!ref) throw new ProjectError(t('project.error.missingFile', { file: id }));
  const doc = await readMapFile(session.store, ref.file);
  session.maps.set(id, doc);
  return doc;
}

export async function createMap(session: ProjectSession, input: NewMapInput): Promise<MapRef> {
  const { project, ref } = addMap(session.project, input);
  session.project = project;
  session.maps.set(ref.id, newMapDoc(ref, project.grid));
  session.markDirty(ref.id);
  await session.save();
  return ref;
}

export async function renameMapInSession(
  session: ProjectSession,
  id: string,
  name: string,
): Promise<void> {
  session.project = renameMap(session.project, id, name);
  const doc = await loadMap(session, id);
  doc.name = name;
  session.markDirty(id);
  await session.save();
}

export async function deleteMapInSession(session: ProjectSession, id: string): Promise<void> {
  // Markers in any map may point at the deleted one, so every map must be loaded.
  const docs = await Promise.all(session.project.maps.map((m) => loadMap(session, m.id)));
  const result = deleteMap(session.project, docs, id);
  session.project = result.project;
  for (const d of result.docs) {
    if (d !== session.maps.get(d.id)) {
      session.maps.set(d.id, d);
      session.markDirty(d.id);
    }
  }
  session.maps.delete(id);
  session.dirty.delete(id);
  await session.save();
  await session.store.remove(result.removed.file);
}
