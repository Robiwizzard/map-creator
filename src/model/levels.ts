import { t } from '../i18n';
import type { Command } from './commands';
import { baseLayers } from './layers';
import { loadMap } from './mapActions';
import { ProjectError, type ProjectSession } from './projectIO';
import type { Level, MapDoc } from './types';

/** Stable slug for a level id: lowercase letters, digits and dashes, unique among `taken`. */
export function levelSlug(name: string, taken: string[]): string {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'level';
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

function levelIndex(doc: MapDoc, levelId: string): number {
  const i = doc.levels.findIndex((l) => l.id === levelId);
  if (i < 0) throw new ProjectError(t('levels.error.missing'));
  return i;
}

function levelsCommand(
  session: ProjectSession,
  doc: MapDoc,
  label: string,
  change: (levels: Level[]) => Level[],
): Command {
  const prev = doc.levels;
  const next = change([...doc.levels]);
  const apply = (levels: Level[]) => {
    doc.levels = [...levels];
    session.markDirty(doc.id);
  };
  return { label, do: () => apply(next), undo: () => apply(prev) };
}

/** Add a level above the others (or at `index`, 0 = lowest). Battlemaps only. */
export function addLevelCommand(
  session: ProjectSession,
  doc: MapDoc,
  name: string,
  opts: { index?: number } = {},
): Command & { levelId: string } {
  if (doc.kind !== 'battlemap') throw new ProjectError(t('levels.error.battlemapOnly'));
  const levelId = levelSlug(
    name,
    doc.levels.map((l) => l.id),
  );
  const level: Level = { id: levelId, name, layers: baseLayers(doc.kind) };
  const cmd = levelsCommand(session, doc, t('history.addLevel'), (levels) => {
    const at = Math.max(0, Math.min(opts.index ?? levels.length, levels.length));
    levels.splice(at, 0, level);
    return levels;
  });
  return Object.assign(cmd, { levelId });
}

export function renameLevelCommand(
  session: ProjectSession,
  doc: MapDoc,
  levelId: string,
  name: string,
): Command {
  levelIndex(doc, levelId);
  return levelsCommand(session, doc, t('history.renameLevel'), (levels) =>
    levels.map((l) => (l.id === levelId ? { ...l, name } : l)),
  );
}

export function deleteLevelCommand(session: ProjectSession, doc: MapDoc, levelId: string): Command {
  levelIndex(doc, levelId);
  if (doc.levels.length <= 1) throw new ProjectError(t('levels.error.last'));
  return levelsCommand(session, doc, t('history.deleteLevel'), (levels) =>
    levels.filter((l) => l.id !== levelId),
  );
}

/** Move a level to `toIndex` (0 = lowest). */
export function moveLevelCommand(
  session: ProjectSession,
  doc: MapDoc,
  levelId: string,
  toIndex: number,
): Command {
  levelIndex(doc, levelId);
  return levelsCommand(session, doc, t('history.moveLevel'), (levels) => {
    const from = levels.findIndex((l) => l.id === levelId);
    const [level] = levels.splice(from, 1);
    levels.splice(Math.max(0, Math.min(toIndex, levels.length)), 0, level);
    return levels;
  });
}

/** The level drawn under `levelId`, if any. */
export function levelBelow(doc: MapDoc, levelId: string): Level | undefined {
  const i = doc.levels.findIndex((l) => l.id === levelId);
  return i > 0 ? doc.levels[i - 1] : undefined;
}

/** Run a level command on a map's history and save. */
export async function runLevelCommand(
  session: ProjectSession,
  mapId: string,
  build: (doc: MapDoc) => Command,
): Promise<void> {
  const doc = await loadMap(session, mapId);
  session.historyFor(mapId).execute(build(doc));
  await session.save();
}

export async function addLevelInSession(
  session: ProjectSession,
  mapId: string,
  name: string,
  opts?: { index?: number },
): Promise<string> {
  const doc = await loadMap(session, mapId);
  const cmd = addLevelCommand(session, doc, name, opts);
  session.historyFor(mapId).execute(cmd);
  await session.save();
  return cmd.levelId;
}
