import { importBackgroundInSession } from '../model/background';
import { paintFloorInSession } from '../model/floor';
import { placeNoteInSession } from '../model/gmNotes';
import { addLevelInSession } from '../model/levels';
import { createChildMapFromMarkerInSession, placeMarkerInSession } from '../model/markers';
import { loadMap } from '../model/mapActions';
import { placeObjectInSession } from '../model/objects';
import { SETTLEMENT_KEYS, type SettlementContent } from '../model/settlement';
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
  settlementLabel: 'Thieves Guild Hideout',
  settlementStreet: 'secret-tunnel',
};

export interface SliceImages {
  world: Uint8Array;
  settlement: Uint8Array;
  /** Asset images, written to `assets/sample-pack/` next to `manifestText`. */
  assets: Record<string, Uint8Array>;
  manifestText: string;
}

type Pt = [number, number];
const rect = (x1: number, y1: number, x2: number, y2: number): Pt[] => [
  [x1, y1],
  [x2, y1],
  [x2, y2],
  [x1, y2],
];

/**
 * Hand-made fixture settlement (ticket 37): a walled town on a river with a lake, a plaza,
 * streets, blocks and lots, plus GM-only items (a secret tunnel and a label) that must never be exported.
 */
export function fixtureSettlement(): SettlementContent {
  const wall = rect(-30, -20, 30, 20);
  return {
    waterBodies: [
      {
        id: 'lake-1',
        kind: 'lake',
        points: [
          [34, -12],
          [44, -14],
          [46, -4],
          [38, 0],
          [33, -5],
        ],
        visibility: 'player',
      },
    ],
    rivers: [
      {
        id: 'river-1',
        points: [
          [-50, 28],
          [-20, 26],
          [0, 30],
          [25, 27],
          [50, 31],
        ],
        width: 2,
        visibility: 'player',
      },
    ],
    blocks: [
      { id: 'block-1', points: rect(-26, -16, -4, -2), visibility: 'player' },
      { id: 'block-2', points: rect(4, -16, 26, -2), visibility: 'player' },
      { id: 'block-3', points: rect(-26, 6, -4, 16), visibility: 'player' },
    ],
    lots: [
      {
        id: 'lot-1',
        points: rect(-26, -16, -15, -2),
        buildingType: 'house',
        blockId: 'block-1',
        visibility: 'player',
      },
      {
        id: 'lot-2',
        points: rect(-15, -16, -4, -2),
        buildingType: 'smithy',
        blockId: 'block-1',
        visibility: 'player',
      },
      {
        id: 'lot-3',
        points: rect(4, -16, 15, -2),
        buildingType: 'house',
        blockId: 'block-2',
        visibility: 'player',
      },
      {
        id: 'lot-4',
        points: rect(15, -16, 26, -2),
        buildingType: 'tavern',
        blockId: 'block-2',
        visibility: 'player',
      },
      {
        id: 'lot-5',
        points: rect(-26, 6, -4, 16),
        buildingType: 'house',
        blockId: 'block-3',
        visibility: 'player',
      },
    ],
    streets: [
      {
        id: 'street-main',
        points: [
          [0, 20],
          [0, 4],
          [0, -20],
        ],
        width: 0.9,
        class: 'main',
        visibility: 'player',
      },
      {
        id: 'street-cross',
        points: [
          [-30, 2],
          [-12, 2],
          [12, 2],
          [30, 2],
        ],
        width: 0.6,
        class: 'street',
        visibility: 'player',
      },
      {
        id: 'street-alley',
        points: [
          [-10, -2],
          [-10, 6],
        ],
        width: 0.3,
        class: 'alley',
        visibility: 'player',
      },
      {
        id: GM_SECRETS.settlementStreet,
        points: [
          [8, 6],
          [8, 24],
        ],
        width: 0.3,
        class: 'alley',
        visibility: 'gm',
      },
    ],
    walls: [
      {
        id: 'wall-1',
        points: wall,
        closed: true,
        towers: wall,
        visibility: 'player',
      },
    ],
    gates: [
      {
        id: 'gate-south',
        wallId: 'wall-1',
        pos: [0, 20],
        roadId: 'street-main',
        visibility: 'player',
      },
      {
        id: 'gate-west',
        wallId: 'wall-1',
        pos: [-30, 2],
        roadId: 'street-cross',
        visibility: 'player',
      },
    ],
    landmarks: [
      {
        id: 'plaza-1',
        type: 'plaza',
        name: 'Market Square',
        points: rect(-3, 3, 3, 9),
        pos: [0, 6],
        visibility: 'player',
      },
      { id: 'temple-1', type: 'temple', name: 'Temple', pos: [20, 10], visibility: 'player' },
      { id: 'well-1', type: 'well', pos: [-8, 10], visibility: 'player' },
    ],
    labels: [
      {
        id: 'label-town',
        text: 'Hollowbrook',
        pos: [0, -22.5],
        angle: 0,
        size: 1.4,
        visibility: 'player',
      },
      {
        id: 'label-river',
        text: 'River Mere',
        pos: [-30, 24.5],
        angle: -4,
        size: 0.9,
        visibility: 'player',
      },
      {
        id: 'label-gm',
        text: GM_SECRETS.settlementLabel,
        pos: [18, 20],
        angle: 0,
        size: 0.6,
        visibility: 'gm',
      },
    ],
  };
}

const cells = (w: number, h: number) =>
  Array.from({ length: w * h }, (_, i) => `${i % w},${Math.floor(i / w)}`);

/** Put settlement items on the matching base layers of the map's first level. */
async function addSettlementContent(
  s: ProjectSession,
  mapId: string,
  content: SettlementContent,
): Promise<void> {
  const doc = await loadMap(s, mapId);
  const layerFor: Record<keyof SettlementContent, string> = {
    walls: 'walls',
    gates: 'walls',
    streets: 'streets',
    blocks: 'blocks',
    wards: 'blocks',
    lots: 'blocks',
    landmarks: 'landmarks',
    rivers: 'water',
    waterBodies: 'water',
    labels: 'labels',
    coasts: 'water',
    borders: 'borders',
    roads: 'roads',
  };
  for (const k of SETTLEMENT_KEYS) {
    const layer = doc.levels[0].layers.find((l) => l.id === layerFor[k]);
    if (!layer || !content[k]) continue;
    layer.settlement ??= {};
    (layer.settlement as Record<string, unknown>)[k] = content[k];
  }
  s.markDirty(mapId);
}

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
  await addSettlementContent(s, 'settlement', fixtureSettlement());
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
