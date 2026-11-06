import { t } from '../../i18n';
import { composeCommands, type Command } from '../../model/commands';
import { createMapCommand, loadMap } from '../../model/mapActions';
import { ProjectError, type ProjectSession } from '../../model/projectIO';
import { collectSettlement } from '../../model/settlement';
import type { MapDoc, Marker } from '../../model/types';
import { worldDataCommand } from './worldCommand';
import {
  DEFAULT_CONTINENT_DENSITY,
  cropContinent,
  type ContinentResult,
  type CropMarker,
  type CropSource,
} from './continent';

type Pt = [number, number];

export interface ContinentInput {
  name?: string;
  /** Polygon (a rectangle, or any simple polygon) in world map cell coordinates. */
  region: Pt[];
  density?: number;
}

/** What the world map holds, in the form the crop reads (burgs and points of interest as markers). */
export function cropSourceOf(worldDoc: MapDoc): CropSource {
  const level = worldDoc.levels[0];
  const terrain = level?.layers.find((l) => l.base && l.type === 'terrain')?.terrain;
  if (!terrain) throw new ProjectError(t('world.continent.noTerrain'));
  const s = collectSettlement(level.layers);
  const own = new Set(worldDoc.markers.flatMap((m) => (m.labelId ? [m.labelId] : [])));
  const labelText = new Map(s.labels.map((l) => [l.id, l.text]));
  const markers: CropMarker[] = worldDoc.markers
    .filter((m) => m.burg !== undefined || m.size || m.poi)
    .map((m) => ({
      burg: m.burg,
      size: m.size,
      poi: m.poi,
      icon: m.icon,
      target: m.target,
      note: m.note,
      visibility: m.visibility,
      linkArea: m.linkArea,
      sizeOverride: m.sizeOverride,
      levelId: m.levelId,
      pos: m.pos,
      name: (m.labelId ? labelText.get(m.labelId) : undefined) ?? m.label ?? '',
    }));
  return {
    terrain,
    coasts: s.coasts,
    lakes: s.waterBodies.filter((w) => w.kind === 'lake'),
    rivers: s.rivers,
    borders: s.borders,
    roads: s.roads,
    labels: s.labels.filter((l) => !own.has(l.id)),
    markers,
  };
}

function newId(prefix: string, taken: Set<string>): string {
  let id: string;
  do id = `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
  while (taken.has(id));
  taken.add(id);
  return id;
}

const centre = (region: Pt[]): Pt => {
  const xs = region.map((p) => p[0]);
  const ys = region.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
};

/**
 * "Create continent map" from a region: one command for the project (tree) history that creates
 * the child `continent` map, fills it from the crop and adds a marker with `linkArea` = region to
 * the world map that links to it. Undo removes all three together.
 */
export async function createContinentFromRegion(
  session: ProjectSession,
  worldMapId: string,
  input: ContinentInput,
): Promise<string> {
  const world = await loadMap(session, worldMapId);
  if (input.region.length < 3) throw new ProjectError(t('world.continent.noRegion'));
  const region = input.region.map((p): Pt => [p[0], p[1]]);
  const density = input.density ?? DEFAULT_CONTINENT_DENSITY;
  const src = cropSourceOf(world);
  let result: ContinentResult;
  try {
    result = cropContinent(src, { region, density, seed: world.seed ?? world.id });
  } catch {
    throw new ProjectError(t('world.continent.noCells'));
  }
  const name = input.name?.trim() || t('world.continentName');
  const create = createMapCommand(session, { name, kind: 'continent', parent: worldMapId });
  const childId = create.ref.id;
  const taken = new Set<string>();
  const ids = result.markers.map(() => newId('marker', taken));
  const regionMarkerId = newId('marker', new Set(world.markers.map((m) => m.id)));
  const markers: Marker[] = result.markers.map((m, i) => ({ ...m, id: ids[i] }));

  // Filled once. The create command keeps its map object across undo and redo, so later edits to
  // the continent survive them; undoing only removes the map with its content (as createMapCommand).
  let filled = false;
  const populate: Command = {
    label: t('history.createContinent'),
    do() {
      if (filled) return;
      const doc = session.maps.get(childId);
      if (!doc) throw new ProjectError(t('markers.error.missing'));
      doc.grid = { type: 'hex-flat', size: result.cellMiles, unit: 'mi' };
      doc.seed = world.seed ?? world.id;
      doc.source = { worldMapId, region };
      doc.generator = { id: 'continent', params: { density }, accepted: true };
      worldDataCommand({ session, doc, levelId: doc.levels[0].id }, result.world).do();
      doc.markers = markers.map((m) => ({ ...m }));
      session.markDirty(childId);
      filled = true;
    },
    undo() {
      // Nothing to do: the map goes with the create command and keeps its content for a redo.
    },
  };
  const link: Command = {
    label: t('history.setMarkerProps'),
    do() {
      const marker: Marker = {
        id: regionMarkerId,
        pos: centre(region),
        label: name,
        icon: 'flag',
        target: childId,
        note: null,
        linkArea: region.map((p): Pt => [p[0], p[1]]),
        visibility: 'player',
      };
      world.markers = [...world.markers, marker];
      session.markDirty(world.id);
    },
    undo() {
      world.markers = world.markers.filter((m) => m.id !== regionMarkerId);
      session.markDirty(world.id);
    },
  };
  // A tree change (map create) and its link in one step, on the project history.
  session.projectHistory.execute(
    composeCommands(t('history.createContinent'), [create, populate, link]),
  );
  await session.save();
  return childId;
}
