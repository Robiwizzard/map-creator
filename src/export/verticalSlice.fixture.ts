import { importBackgroundInSession } from '../model/background';
import { paintFloorInSession } from '../model/floor';
import { placeNoteInSession } from '../model/gmNotes';
import { addLevelInSession } from '../model/levels';
import { createChildMapFromMarkerInSession, placeMarkerInSession } from '../model/markers';
import { placeObjectInSession } from '../model/objects';
import { createProject, type ProjectSession } from '../model/projectIO';
import type { ProjectStore } from '../model/projectStore';
import { addOpeningCommand, addWallCommand, runWallInSession } from '../model/walls';

/** Strings that must never reach a player export of the vertical-slice project. */
export const GM_SECRETS = {
  marker: 'Smugglers Cellar Hatch',
  markerNote: 'GM Cellar Plans',
  noteText: 'The innkeeper is a vampire',
  assetAuthor: 'Secret Chest Artist',
  assetSource: 'secret-chest',
};

export interface SliceImages {
  world: Uint8Array;
  settlement: Uint8Array;
  /** Asset images, written to `assets/sample-pack/` next to `manifestText`. */
  assets: Record<string, Uint8Array>;
  manifestText: string;
}

const cells = (w: number, h: number) =>
  Array.from({ length: w * h }, (_, i) => `${i % w},${Math.floor(i / w)}`);

/**
 * Build the Phase 1 vertical slice with the real commands: World (image) -> marker -> Settlement
 * (image) -> marker -> Tavern battlemap with levels `ground` and `upper-1`.
 */
export async function buildVerticalSlice(
  store: ProjectStore,
  images: SliceImages,
): Promise<ProjectSession> {
  const s = await createProject(store, 'World');
  await store.mkdir('assets/sample-pack');
  await store.writeText('assets/sample-pack/manifest.json', images.manifestText);
  for (const [file, bytes] of Object.entries(images.assets)) {
    await store.writeBinary(`assets/sample-pack/${file}`, bytes);
  }

  await importBackgroundInSession(s, 'world', 'world.png', images.world);
  const hollow = await placeMarkerInSession(s, 'world', {
    pos: [-10, 5],
    label: 'Hollowbrook',
    visibility: 'player',
  });
  await createChildMapFromMarkerInSession(s, 'world', hollow, {
    name: 'Settlement',
    kind: 'settlement',
  });
  await placeMarkerInSession(s, 'world', {
    pos: [20, -15],
    label: `${GM_SECRETS.marker} (world)`,
    visibility: 'gm',
  });

  await importBackgroundInSession(s, 'settlement', 'settlement.png', images.settlement);
  const inn = await placeMarkerInSession(s, 'settlement', {
    pos: [0, 0],
    label: 'The Tavern',
    visibility: 'player',
  });
  await createChildMapFromMarkerInSession(s, 'settlement', inn, {
    name: 'Tavern',
    kind: 'battlemap',
  });

  const upper = await addLevelInSession(s, 'tavern', 'Upper 1');
  if (upper !== 'upper-1') throw new Error(`unexpected level id ${upper}`);
  for (const levelId of ['ground', 'upper-1']) {
    await paintFloorInSession(s, 'tavern', {
      levelId,
      cells: cells(6, 8),
      fill: { color: levelId === 'ground' ? '#8b6b45' : '#a58660' },
    });
    await runWallInSession(s, 'tavern', { levelId }, (doc, where) =>
      addWallCommand(s, doc, {
        ...where,
        points: [
          [0, 0],
          [6, 0],
          [6, 8],
          [0, 8],
        ],
        closed: true,
      }),
    );
    await runWallInSession(s, 'tavern', { levelId }, (doc, where) =>
      addOpeningCommand(s, doc, { ...where, point: [3, 8], kind: 'door' }),
    );
  }
  const place = (levelId: string, assetId: string, pos: [number, number], gm = false) =>
    placeObjectInSession(s, 'tavern', {
      levelId,
      category: 'object',
      assetId,
      pos,
      visibility: gm ? 'gm' : 'player',
    });
  await place('ground', 'sample/table', [2.5, 3.5]);
  await place('ground', 'sample/barrel', [5.5, 0.5]);
  await place('upper-1', 'sample/gm-chest', [1.5, 1.5], true);
  await placeNoteInSession(s, 'tavern', {
    levelId: 'ground',
    pos: [3, 1],
    text: GM_SECRETS.noteText,
  });
  await placeMarkerInSession(s, 'tavern', {
    pos: [5, 7],
    label: 'Stairs up',
    target: 'tavern#upper-1',
    visibility: 'player',
  });
  await placeMarkerInSession(s, 'tavern', {
    pos: [1, 7],
    label: GM_SECRETS.marker,
    note: `[[${GM_SECRETS.markerNote}]]`,
    visibility: 'gm',
  });
  await s.save();
  return s;
}
