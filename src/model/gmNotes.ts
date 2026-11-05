import { t } from '../i18n';
import type { Point } from '../editor/grid';
import type { Command } from './commands';
import { targetLayer } from './layers';
import { loadMap } from './mapActions';
import { ProjectError, type ProjectSession } from './projectIO';
import type { GmNote, Layer, MapDoc } from './types';

function newId(taken: Set<string>): string {
  let id: string;
  do id = `note-${Math.random().toString(36).slice(2, 9)}`;
  while (taken.has(id));
  return id;
}

function allNoteIds(doc: MapDoc): Set<string> {
  return new Set(
    doc.levels.flatMap((lv) => lv.layers.flatMap((l) => (l.notes ?? []).map((n) => n.id))),
  );
}

function levelOf(doc: MapDoc, levelId?: string) {
  const level = levelId ? doc.levels.find((l) => l.id === levelId) : doc.levels[0];
  if (!level) throw new ProjectError(t('levels.error.missing'));
  return level;
}

function setLayerNotes(
  session: ProjectSession,
  doc: MapDoc,
  levelId: string,
  data: Map<string, GmNote[]>,
) {
  const level = doc.levels.find((l) => l.id === levelId);
  if (!level) return;
  level.layers = level.layers.map((l) => {
    const notes = data.get(l.id);
    if (!notes) return l;
    return { ...l, notes: notes.length ? notes : undefined };
  });
  session.markDirty(doc.id);
}

/** One command rewriting the notes of every layer holding one of `ids` (plus `extraLayerId`). */
function notesCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; extraLayerId?: string },
  label: string,
  change: (notes: GmNote[]) => GmNote[],
): Command {
  const level = levelOf(doc, opts.levelId);
  const wanted = new Set(opts.ids);
  const found = new Set<string>();
  const before = new Map<string, GmNote[]>();
  const after = new Map<string, GmNote[]>();
  for (const layer of level.layers) {
    const notes = layer.notes ?? [];
    for (const n of notes) if (wanted.has(n.id)) found.add(n.id);
    if (!notes.some((n) => wanted.has(n.id)) && layer.id !== opts.extraLayerId) continue;
    before.set(layer.id, notes);
    after.set(layer.id, change(notes));
  }
  if (found.size !== wanted.size || (!opts.extraLayerId && wanted.size === 0))
    throw new ProjectError(t('notes.error.missing'));
  return {
    label,
    do: () => setLayerNotes(session, doc, level.id, after),
    undo: () => setLayerNotes(session, doc, level.id, before),
  };
}

export interface AddNoteOptions {
  levelId?: string;
  layerId: string;
  pos: Point;
  text?: string;
}

/** Add a GM note to a gm-notes (or custom) layer. */
export function addNoteCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: AddNoteOptions,
): Command & { noteId: string } {
  const level = levelOf(doc, opts.levelId);
  const layer = level.layers.find((l) => l.id === opts.layerId);
  if (!layer) throw new ProjectError(t('layers.error.missing'));
  if (layer.type !== 'gm-notes' && layer.type !== 'custom')
    throw new ProjectError(t('notes.error.layer'));
  const note: GmNote = {
    id: newId(allNoteIds(doc)),
    pos: [opts.pos[0], opts.pos[1]],
    text: opts.text ?? t('notes.defaultText'),
    visibility: 'gm',
  };
  const cmd = notesCommand(
    session,
    doc,
    { levelId: level.id, ids: [], extraLayerId: layer.id },
    t('history.addNote'),
    (notes) => [...notes, note],
  );
  return Object.assign(cmd, { noteId: note.id });
}

export async function placeNoteInSession(
  session: ProjectSession,
  mapId: string,
  opts: Omit<AddNoteOptions, 'layerId'> & { activeLayerId?: string },
): Promise<string> {
  const doc = await loadMap(session, mapId);
  const level = levelOf(doc, opts.levelId);
  const layer = targetLayer(level, opts.activeLayerId, 'gm-notes');
  const cmd = addNoteCommand(session, doc, { ...opts, levelId: level.id, layerId: layer.id });
  session.historyFor(mapId).execute(cmd);
  await session.save();
  return cmd.noteId;
}

export function moveNotesCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; delta: Point },
): Command {
  const ids = new Set(opts.ids);
  return notesCommand(session, doc, opts, t('history.moveNotes'), (notes) =>
    notes.map((n) =>
      ids.has(n.id) ? { ...n, pos: [n.pos[0] + opts.delta[0], n.pos[1] + opts.delta[1]] } : n,
    ),
  );
}

export function setNoteTextCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; text: string },
): Command {
  const ids = new Set(opts.ids);
  return notesCommand(session, doc, opts, t('history.setNoteText'), (notes) =>
    notes.map((n) => (ids.has(n.id) ? { ...n, text: opts.text } : n)),
  );
}

export function deleteNotesCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[] },
): Command {
  const ids = new Set(opts.ids);
  return notesCommand(session, doc, opts, t('history.deleteNotes'), (notes) =>
    notes.filter((n) => !ids.has(n.id)),
  );
}

/** All notes of the visible layers of a level. */
export function collectNotes(layers: Layer[] | undefined): GmNote[] {
  const out: GmNote[] = [];
  for (const l of layers ?? []) if (l.visible !== false) out.push(...(l.notes ?? []));
  return out;
}
