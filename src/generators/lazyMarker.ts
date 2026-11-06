import { t } from '../i18n';
import { composeCommands, type Command } from '../model/commands';
import { createMapCommand, deleteMapInSession, loadMap, targetMapId } from '../model/mapActions';
import { ProjectError, type ProjectSession } from '../model/projectIO';
import type { Grid, LazySpec, MapDoc, MapKind, Marker } from '../model/types';
import { polygonAreaFrom, rectArea, type Area } from './area';
import { GeneratorRun, type AnyGenerator, type AssetLookup } from './framework';
import {
  BUILDING_TYPES,
  buildingLayoutGenerator,
  type BuildingParams,
  type BuildingType,
} from './battlemap/buildingLayout';
import { caveGenerator, type CaveParams } from './battlemap/cave';
import { dungeonGenerator, type DungeonParams } from './battlemap/dungeon';
import { outdoorScatterGenerator, BIOMES, type ScatterParams } from './battlemap/outdoorScatter';
import { villageLayoutGenerator, type VillageParams } from './settlement/villageLayout';
import {
  settlementStructureGenerator,
  type SettlementStructureParams,
} from './settlement/settlementStructure';
import { isSettlementSize, mapKindForSettlement } from './sizeRule';

type P = [number, number];

/** Space kept around a translated footprint, in grid cells. */
export const FOOTPRINT_MARGIN = 2;

/** Levels per building type (extra floors above the ground floor, and a cellar). */
export const BUILDING_LEVEL_DEFAULTS: Record<
  BuildingType,
  { upperFloors: number; cellar: boolean }
> = {
  house: { upperFloors: 1, cellar: false },
  'tavern-inn': { upperFloors: 1, cellar: true },
  shop: { upperFloors: 1, cellar: false },
  smithy: { upperFloors: 0, cellar: false },
  temple: { upperFloors: 0, cellar: false },
  'keep-hall': { upperFloors: 1, cellar: true },
};

/** Accepts the current shape and the older `{ generator, type, footprint }` shape. */
export function normalizeLazy(raw: unknown): LazySpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { generator?: unknown; params?: unknown } & Record<string, unknown>;
  if (typeof r.generator !== 'string') return null;
  if (r.params && typeof r.params === 'object')
    return { generator: r.generator, params: r.params as Record<string, unknown> };
  const rest: Record<string, unknown> = { ...r };
  delete rest.generator;
  delete rest.params;
  return { generator: r.generator, params: rest };
}

/** Everything needed to run a lazy marker's generator on a fresh map. */
export interface LazyPlan {
  generator: AnyGenerator;
  params: Record<string, unknown>;
  area: Area;
  kind: MapKind;
}

/** What a handler may depend on besides the spec. */
interface PlanContext {
  grid: Grid;
  commercialSafeOnly: boolean;
  /** The marker being opened (settlements read its `sizeOverride`). */
  marker: Marker;
  /** Project setting: the largest settlement size that becomes a battlemap. */
  battlemapMaxSize?: string;
}

interface LazyHandler {
  plan(spec: LazySpec, ctx: PlanContext): LazyPlan;
}

/** Hamlets get fewer houses than villages. */
const VILLAGE_HOUSES: Record<string, number> = {
  hamlet: 6,
  village: 10,
  town: 14,
  city: 18,
  capital: 20,
};

function footprintOf(params: Record<string, unknown>): P[] {
  const fp = params.footprint;
  if (!Array.isArray(fp) || fp.length < 3) throw new ProjectError(t('lazy.error.unknown'));
  return fp.map((p): P => [Number(p[0]), Number(p[1])]);
}

/** Shift a footprint by whole cells so its corner sits `FOOTPRINT_MARGIN` cells from the origin. */
export function translateFootprint(fp: P[]): P[] {
  const dx = FOOTPRINT_MARGIN - Math.floor(Math.min(...fp.map((p) => p[0])));
  const dy = FOOTPRINT_MARGIN - Math.floor(Math.min(...fp.map((p) => p[1])));
  return fp.map((p): P => [p[0] + dx, p[1] + dy]);
}

/** Local feature handlers of a continent (ticket 53); marker `lazy.generator` values. */
export const FEATURE_GENERATORS = ['cave', 'ruins', 'camp', 'clearing'] as const;
export type FeatureGenerator = (typeof FEATURE_GENERATORS)[number];

/** Battlemap sizes (cells) of the feature maps. */
const CAMP_CELLS = 24;
const CLEARING_CELLS = 30;

/** The biome a feature was placed in, when it is one of the app's; else the handler's default. */
const biomeOf = (spec: LazySpec, fallback: string): string =>
  (BIOMES as readonly string[]).includes(spec.params.biome as string)
    ? (spec.params.biome as string)
    : fallback;

function scatterPlan(grid: Grid, params: ScatterParams, cells: number): LazyPlan {
  return {
    generator: outdoorScatterGenerator,
    params: params as unknown as Record<string, unknown>,
    area: rectArea([0, 0], [cells, cells], grid),
    kind: 'battlemap',
  };
}

const handlers: Record<string, LazyHandler> = {
  /** `params: { biome? }`. Cave generator; it has no biome input, so the biome is kept for reference. */
  cave: {
    plan(_spec, { grid, commercialSafeOnly }) {
      const params: CaveParams = { ...caveGenerator.defaults, commercialSafeOnly };
      return {
        generator: caveGenerator,
        params: params as unknown as Record<string, unknown>,
        area: rectArea([0, 0], [params.size, params.size], grid),
        kind: 'battlemap',
      };
    },
  },
  /** `params: { biome? }`. Dungeon generator with the `ruin` theme. */
  ruins: {
    plan(_spec, { grid, commercialSafeOnly }) {
      const params: DungeonParams = {
        ...dungeonGenerator.defaults,
        theme: 'ruin',
        commercialSafeOnly,
      };
      return {
        generator: dungeonGenerator,
        params: params as unknown as Record<string, unknown>,
        area: rectArea([0, 0], [params.size, params.size], grid),
        kind: 'battlemap',
      };
    },
  },
  /** `params: { biome? }`. Outdoor scatter on a small map: a clearing with tents and a campfire. */
  camp: {
    plan(spec, { grid, commercialSafeOnly }) {
      return scatterPlan(
        grid,
        {
          ...outdoorScatterGenerator.defaults,
          biome: biomeOf(spec, 'grassland'),
          density: 30,
          clearingCount: 1,
          clearingSize: 8,
          campProps: 5,
          commercialSafeOnly,
        },
        CAMP_CELLS,
      );
    },
  },
  /** `params: { biome? }`. Outdoor scatter with a larger clearing in the forest. */
  clearing: {
    plan(spec, { grid, commercialSafeOnly }) {
      return scatterPlan(
        grid,
        {
          ...outdoorScatterGenerator.defaults,
          biome: biomeOf(spec, 'temperate-forest'),
          density: 60,
          clearingCount: 1,
          clearingSize: 10,
          commercialSafeOnly,
        },
        CLEARING_CELLS,
      );
    },
  },
  building: {
    plan(spec, { grid, commercialSafeOnly }) {
      const type = (BUILDING_TYPES as readonly string[]).includes(spec.params.type as string)
        ? (spec.params.type as BuildingType)
        : 'house';
      const levels = BUILDING_LEVEL_DEFAULTS[type];
      const params: BuildingParams = {
        ...buildingLayoutGenerator.defaults,
        buildingType: type,
        commercialSafeOnly,
        upperFloors: Number(spec.params.upperFloors ?? levels.upperFloors),
        cellar: Boolean(spec.params.cellar ?? levels.cellar),
      };
      const area = polygonAreaFrom(translateFootprint(footprintOf(spec.params)), grid);
      return {
        generator: buildingLayoutGenerator,
        params: params as unknown as Record<string, unknown>,
        area,
        kind: 'battlemap',
      };
    },
  },
  /** `params: { size }`. The size rule (and the marker's override) picks the map kind. */
  settlement: {
    plan(spec, { grid, commercialSafeOnly, marker, battlemapMaxSize }) {
      const size = isSettlementSize(spec.params.size) ? spec.params.size : 'town';
      const kind = mapKindForSettlement(size, marker.sizeOverride, battlemapMaxSize);
      if (kind === 'battlemap') {
        const params: VillageParams = {
          ...villageLayoutGenerator.defaults,
          size: VILLAGE_HOUSES[size] ?? villageLayoutGenerator.defaults.size,
          biome: biomeOf(spec, villageLayoutGenerator.defaults.biome),
          commercialSafeOnly,
        };
        return {
          generator: villageLayoutGenerator,
          params: params as unknown as Record<string, unknown>,
          area: rectArea([0, 0], [params.widthCells, params.heightCells], grid),
          kind,
        };
      }
      const params: SettlementStructureParams = {
        ...settlementStructureGenerator.defaults,
        size,
        streets: true,
      };
      return {
        generator: settlementStructureGenerator,
        params: params as unknown as Record<string, unknown>,
        area: rectArea([0, 0], [80, 80], grid),
        kind,
      };
    },
  },
};

/**
 * A marker whose building is not accepted yet. `lazy` stays on the marker until then (even when
 * a pending map is linked), so an abandoned preview can always be opened again.
 */
export const isLazyMarker = (m: Marker | undefined): boolean => !!m && !!normalizeLazy(m.lazy);

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A provisional first click in Edit mode: the map exists, its building is not accepted yet. */
export interface PendingLazy {
  mapId: string;
  parentId: string;
  markerId: string;
  /** The create-map-and-link step on the project history; null when re-entered later. */
  command: Command | null;
  /** The parent map's newest history entry when the map was opened. */
  parentTop: Command | undefined;
  plan: LazyPlan;
}

export interface LazyOptions {
  library: AssetLookup;
  commercialSafeOnly?: boolean;
  /** View mode: generate and accept at once. Edit mode: leave a pending preview. */
  accept: boolean;
  seed?: string;
}

export interface LazyResult {
  mapId: string;
  created: boolean;
  pending?: PendingLazy;
}

/**
 * Link step: sets the marker's target and keeps `lazy` (cleared by `finalizeLazy` once the
 * building is accepted); undo puts the marker back exactly. It only touches that one marker.
 */
function linkLazyCommand(
  session: ProjectSession,
  doc: MapDoc,
  markerId: string,
  childId: string,
): Command {
  let before: Marker | undefined;
  return {
    label: t('history.setMarkerProps'),
    do() {
      doc.markers = doc.markers.map((m) => {
        if (m.id !== markerId) return m;
        before = m;
        return { ...m, target: childId, lazyChild: childId };
      });
      session.markDirty(doc.id);
    },
    undo() {
      if (!before) return;
      const prev = before;
      doc.markers = doc.markers.map((m) => (m.id === markerId ? prev : m));
      session.markDirty(doc.id);
    },
  };
}

/**
 * Open a marker. With a target: returns it. With `lazy` and no target: creates the child map
 * (named "<parent> - <label>"), links the marker, and generates the interior from the marker's
 * footprint. `accept` keeps the result; otherwise the run is left pending for the generator
 * panel. The map and link are one step on the project history. Returns null when the marker
 * has neither.
 */
export async function openLazyMarker(
  session: ProjectSession,
  parentId: string,
  markerId: string,
  opts: LazyOptions,
): Promise<LazyResult | null> {
  const parent = await loadMap(session, parentId);
  const marker = parent.markers.find((m) => m.id === markerId);
  if (!marker) throw new ProjectError(t('markers.error.missing'));
  const existing = targetMapId(marker.target);
  const linked = !!existing && session.project.maps.some((m) => m.id === existing);
  const spec = normalizeLazy(marker.lazy);
  if (linked && !spec) return { mapId: existing!, created: false };
  // Linked by hand (not created by this lazy flow): a plain link, never previewed into or deleted.
  if (linked && marker.lazyChild !== existing) return { mapId: existing!, created: false };
  if (!spec) return null;
  const handler = handlers[spec.generator];
  if (!handler) throw new ProjectError(t('lazy.error.unknown'));

  const plan = handler.plan(spec, {
    grid: session.project.grid,
    commercialSafeOnly: opts.commercialSafeOnly ?? false,
    marker,
    battlemapMaxSize: session.project.battlemapMaxSize,
  });
  const parentTop = session.historyFor(parentId).last;
  let reuse = linked;
  if (linked) {
    // An earlier preview was never accepted or cancelled: pick it up again, unless its map kind
    // no longer matches what the marker now asks for (size or override changed).
    const prev = await loadMap(session, existing!);
    const generated = !!prev.areaRuns?.length || !!prev.generator?.accepted;
    if (!generated && prev.kind !== plan.kind) {
      await deleteMapInSession(session, existing!);
      reuse = false;
    }
  }
  if (reuse) {
    const child = await loadMap(session, existing!);
    const pending: PendingLazy = {
      mapId: child.id,
      parentId,
      markerId,
      command: null,
      parentTop,
      plan,
    };
    // Already generated (an accepted create was undone and redone): just finish it, no new preview.
    if (child.areaRuns?.length || child.generator?.accepted) {
      await finalizeLazy(session, parentId, markerId);
      return { mapId: child.id, created: false };
    }
    if (!opts.accept) return { mapId: child.id, created: false, pending };
    runPlan(session, child, plan, opts, pending);
    await finalizeLazy(session, parentId, markerId);
    return { mapId: child.id, created: false };
  }
  const label = marker.label?.trim() || String(spec.params.type ?? spec.generator);
  const create = createMapCommand(session, {
    name: `${parent.name} – ${capitalise(label)}`,
    kind: plan.kind,
    parent: parentId,
  });
  const command = composeCommands(t('history.createChildMap'), [
    create,
    linkLazyCommand(session, parent, markerId, create.ref.id),
  ]);
  session.projectHistory.execute(command);
  const child = await loadMap(session, create.ref.id);
  const pending: PendingLazy = { mapId: child.id, parentId, markerId, command, parentTop, plan };
  if (!opts.accept) {
    await session.save();
    return { mapId: child.id, created: true, pending };
  }
  runPlan(session, child, plan, opts, pending);
  await finalizeLazy(session, parentId, markerId);
  return { mapId: child.id, created: true };
}

function runPlan(
  session: ProjectSession,
  child: MapDoc,
  plan: LazyPlan,
  opts: LazyOptions,
  pending: PendingLazy,
): void {
  try {
    new GeneratorRun(
      plan.generator,
      { session, doc: child, levelId: child.levels[0].id, library: opts.library, area: plan.area },
      opts.seed,
      plan.params,
    ).accept();
  } catch (e) {
    void cancelLazy(session, pending);
    throw e;
  }
}

/**
 * The building is accepted: drop `lazy` from the marker (not an undo step) and save. Its
 * footprint stays on the marker as `linkArea`, the area the child map depends on.
 */
export async function finalizeLazy(
  session: ProjectSession,
  parentId: string,
  markerId: string,
): Promise<void> {
  const parent = await loadMap(session, parentId);
  parent.markers = parent.markers.map((m) => {
    if (m.id !== markerId) return m;
    const next = { ...m };
    const fp = normalizeLazy(m.lazy)?.params.footprint;
    if (!next.linkArea && Array.isArray(fp) && fp.length >= 3)
      next.linkArea = fp.map((p): P => [Number(p[0]), Number(p[1])]);
    delete next.lazy;
    delete next.lazyChild;
    return next;
  });
  session.markDirty(parentId);
  await session.save();
}

/**
 * Edit-mode Cancel. When nothing else was recorded since the map was opened, the creation step
 * is discarded and the marker restored exactly (returns true). Otherwise discarding it would
 * leave later history entries pointing at the deleted map, so the map is removed with a normal
 * delete-map step (returns false); the marker keeps `lazy` and can be opened again.
 */
export async function cancelLazy(session: ProjectSession, pending: PendingLazy): Promise<boolean> {
  const ph = session.projectHistory;
  const parentH = session.historyFor(pending.parentId);
  const clean =
    !!pending.command &&
    ph.last === pending.command &&
    !ph.canRedo &&
    parentH.last === pending.parentTop &&
    !parentH.canRedo;
  if (clean && ph.discard(pending.command!)) {
    session.histories.delete(pending.mapId);
    await session.save();
    return true;
  }
  if (session.project.maps.some((m) => m.id === pending.mapId))
    await deleteMapInSession(session, pending.mapId);
  return false;
}
