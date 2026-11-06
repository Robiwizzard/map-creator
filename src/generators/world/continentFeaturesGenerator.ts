import { t } from '../../i18n';
import { isCommercialSafe } from '../../assets/browse';
import type { AssetEntry } from '../../assets/manifest';
import { composeCommands, type Command } from '../../model/commands';
import { ProjectError } from '../../model/projectIO';
import type { Layer, Marker, PoiType } from '../../model/types';
import {
  plainDataCommand,
  plainPreviewLayers,
  registerGenerator,
  type Generator,
  type GeneratorTarget,
  type PlainObject,
  type PlainOutput,
} from '../framework';
import { DEFAULT_CONTINENT_DENSITY } from './continent';
import { cropSourceOf } from './continentCommand';
import { placeFeatures, type LocalFeature } from './continentFeatures';

export interface ContinentFeaturesParams {
  villages: number;
  ruins: number;
  caves: number;
  camps: number;
  clearings: number;
  /** Tree clusters on forest biomes (symbols, no marker). */
  forests: number;
  /** Only use commercial-safe assets (the app also filters the library it passes in). */
  commercialSafeOnly: boolean;
}

export interface ContinentFeaturesOutput extends PlainOutput {
  features: LocalFeature[];
  minorRoads: [number, number][][];
  warnings: string[];
}

/** Id recorded on a map that got its local features; they are not generated twice. */
export const CONTINENT_FEATURES_ID = 'continent-features';

/** Lazy generator (ticket 35 handler) for each feature kind. */
const LAZY_OF: Record<LocalFeature['kind'], string> = {
  village: 'settlement',
  ruins: 'ruins',
  cave: 'cave',
  camp: 'camp',
  clearing: 'clearing',
};
const POI: Partial<Record<LocalFeature['kind'], PoiType>> = {
  ruins: 'ruins',
  cave: 'cave',
  camp: 'camp',
};
const ICON: Record<LocalFeature['kind'], string> = {
  village: 'pin',
  ruins: 'diamond',
  cave: 'diamond',
  camp: 'flag',
  clearing: 'flag',
};

const featureName = (f: LocalFeature, n: number): string =>
  `${t(`generators.continentFeatures.kind.${f.kind === 'village' ? (f.size ?? 'village') : f.kind}`)} ${n}`;

const count = (v: unknown, max: number) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));

type TreeAsset = Pick<AssetEntry, 'tags' | 'biomes' | 'category' | 'license' | 'commercialUse'>;

const field = (key: keyof ContinentFeaturesParams, max: number) => ({
  key,
  labelKey: `generators.continentFeatures.${key}`,
  type: 'number' as const,
  min: 0,
  max,
});

/**
 * Local features of a continent as its own generator (ticket 53): villages (with size) joined by
 * minor roads, ruins, caves, camps and forest clearings as lazy markers, plus tree clusters on
 * forests. Separate from `continent-refine` so the refinement stays a pure terrain step; run it
 * after the refinement (the refinement is refused once features exist). Runs once; undo to re-roll.
 */
export const continentFeaturesGenerator: Generator<
  ContinentFeaturesParams,
  ContinentFeaturesOutput
> = {
  id: CONTINENT_FEATURES_ID,
  mapKinds: ['continent'],
  nameKey: 'generators.continentFeatures.name',
  paramsSchema: [
    field('villages', 60),
    field('ruins', 30),
    field('caves', 30),
    field('camps', 30),
    field('clearings', 30),
    field('forests', 200),
  ],
  defaults: {
    villages: 10,
    ruins: 3,
    caves: 3,
    camps: 3,
    clearings: 2,
    forests: 30,
    commercialSafeOnly: false,
  },
  run: ({ rng, params, map, library }) => {
    if (map.generator?.id === CONTINENT_FEATURES_ID)
      throw new ProjectError(t('generators.continentFeatures.done'));
    const src = cropSourceOf(map);
    // Continent cells per world cell, from the grid (24 miles per world cell / cell size), which
    // survives the refinement (that one replaces `map.generator`).
    const cellMiles = Number(map.grid.size);
    const scale = cellMiles > 0 ? 24 / cellMiles : Math.sqrt(DEFAULT_CONTINENT_DENSITY);
    const result = placeFeatures(
      {
        terrain: src.terrain,
        lakes: src.lakes,
        rivers: src.rivers,
        roads: src.roads,
        taken: map.markers.map((m) => m.pos),
      },
      {
        scale,
        rng,
        counts: {
          villages: count(params.villages, 60),
          ruins: count(params.ruins, 30),
          caves: count(params.caves, 30),
          camps: count(params.camps, 30),
          clearings: count(params.clearings, 30),
        },
        forests: count(params.forests, 200),
      },
    );
    const warnings: string[] = [];
    const objects: PlainObject[] = [];
    const trees = [...library.entries()]
      .map(([id, a]) => ({ id, a: a as unknown as TreeAsset }))
      .filter(
        ({ a }) =>
          a.category === 'symbol' &&
          (a.tags ?? []).some((g) => g === 'tree' || g === 'forest') &&
          (!params.commercialSafeOnly || isCommercialSafe(a)),
      )
      .sort((x, y) => (x.id < y.id ? -1 : 1));
    for (const spot of result.forestSpots) {
      const pool = trees.filter(({ a }) =>
        (a.biomes ?? []).some((b) => b === spot.biome || b === 'any'),
      );
      if (!pool.length) continue;
      const k = rng.int(4, 8);
      for (let i = 0; i < k; i++) {
        const ang = rng.range(0, Math.PI * 2);
        const r = rng.range(0, 0.5) * scale;
        const pick = rng.pick(pool);
        objects.push({
          assetId: pick.id,
          pos: [spot.pos[0] + Math.cos(ang) * r, spot.pos[1] + Math.sin(ang) * r],
        });
      }
    }
    if (result.forestSpots.length && objects.length === 0)
      warnings.push(t('generators.continentFeatures.noTrees'));
    if (warnings.length) console.warn(warnings.join(' '));
    return { features: result.features, minorRoads: result.minorRoads, objects, warnings };
  },
  toCommand: (out, target: GeneratorTarget): Command => {
    const cmds: Command[] = [];
    if (out.objects?.length) cmds.push(plainDataCommand(target, { objects: out.objects }));
    if (out.minorRoads.length) cmds.push(roadsCommand(target, out.minorRoads));
    if (out.features.length) cmds.push(markersCommand(target, out.features));
    return composeCommands(t('generators.history.accept'), cmds);
  },
  preview: (out, target) => {
    const layers: Layer[] = out.objects?.length
      ? plainPreviewLayers(target.doc, { objects: out.objects })
      : [];
    const mk = (id: string, type: Layer['type']): Layer => ({
      id: `preview-${id}`,
      name: id,
      type,
      base: false,
      visible: true,
      visibility: 'player',
    });
    layers.push({
      ...mk('roads', 'roads'),
      settlement: {
        roads: out.minorRoads.map((points, i) => ({
          id: `preview-road-${i}`,
          group: 'trails' as const,
          points,
          visibility: 'player' as const,
        })),
      },
    });
    if (out.features.length)
      layers.push({
        ...mk('labels', 'labels'),
        settlement: {
          labels: out.features.map((f, i) => ({
            id: `preview-feature-${i}`,
            text: featureName(f, i + 1),
            pos: [f.pos[0], f.pos[1] + 0.3] as [number, number],
            angle: 0,
            size: 0.4,
            visibility: 'player' as const,
          })),
        },
      });
    return layers;
  },
};

/** Appends minor roads to the map's roads layer; undo puts the layer's content back. */
function roadsCommand(target: GeneratorTarget, roads: [number, number][][]): Command {
  const { session, doc, levelId } = target;
  let ids: string[] | undefined;
  let before: Layer['settlement'];
  let had = false;
  const find = () => {
    const level = doc.levels.find((l) => l.id === levelId);
    const layer = level?.layers.find((l) => l.type === 'roads');
    if (!level || !layer) throw new Error(t('layers.error.missing'));
    return { level, layer };
  };
  const swap = (id: string, next: (l: Layer) => Layer) => {
    const { level } = find();
    level.layers = level.layers.map((l) => (l.id === id ? next(l) : l));
    session.markDirty(doc.id);
  };
  return {
    label: t('generators.history.accept'),
    do() {
      const { layer } = find();
      const made = (ids ??= roads.map(() => `road-${Math.random().toString(36).slice(2, 9)}`));
      had = layer.settlement !== undefined;
      before = layer.settlement;
      swap(layer.id, (l) => ({
        ...l,
        settlement: {
          ...(l.settlement ?? {}),
          roads: [
            ...(l.settlement?.roads ?? []),
            ...roads.map((points, i) => ({
              id: made[i],
              group: 'trails' as const,
              points,
              visibility: 'player' as const,
            })),
          ],
        },
      }));
    },
    undo() {
      const { layer } = find();
      swap(layer.id, (l) => {
        const next = { ...l };
        if (had) next.settlement = before;
        else delete next.settlement;
        return next;
      });
    },
  };
}

/** Adds the feature markers, each lazy; undo removes exactly those (per marker, no list snapshot). */
function markersCommand(target: GeneratorTarget, features: LocalFeature[]): Command {
  const { session, doc } = target;
  let made: Marker[] | undefined;
  const build = (): Marker[] => {
    const taken = new Set(doc.markers.map((m) => m.id));
    const nth: Record<string, number> = {};
    return features.map((f) => {
      let id: string;
      do id = `marker-${Math.random().toString(36).slice(2, 9)}`;
      while (taken.has(id));
      taken.add(id);
      nth[f.kind] = (nth[f.kind] ?? 0) + 1;
      const poi = POI[f.kind];
      const m: Marker = {
        id,
        pos: [f.pos[0], f.pos[1]],
        label: featureName(f, nth[f.kind]),
        icon: ICON[f.kind],
        target: null,
        note: null,
        visibility: 'player',
        ...(f.size ? { size: f.size } : {}),
        ...(poi ? { poi } : {}),
        lazy: {
          generator: LAZY_OF[f.kind],
          params: f.size ? { size: f.size, biome: f.biome } : { biome: f.biome },
        },
      };
      return m;
    });
  };
  return {
    label: t('generators.history.accept'),
    do() {
      made ??= build();
      doc.markers = [...doc.markers, ...made.map((m) => ({ ...m }))];
      session.markDirty(doc.id);
    },
    undo() {
      const ids = new Set((made ?? []).map((m) => m.id));
      doc.markers = doc.markers.filter((m) => !ids.has(m.id));
      session.markDirty(doc.id);
    },
  };
}

registerGenerator(continentFeaturesGenerator);
