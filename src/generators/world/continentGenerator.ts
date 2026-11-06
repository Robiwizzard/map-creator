import { t } from '../../i18n';
import { composeCommands, type Command } from '../../model/commands';
import { ProjectError } from '../../model/projectIO';
import type { MapDoc, Marker } from '../../model/types';
import {
  registerGenerator,
  type Generator,
  type GeneratorTarget,
  type PlainOutput,
} from '../framework';
import { worldDataCommand, worldPreviewLayers } from './worldCommand';
import { DEFAULT_CONTINENT_DENSITY } from './continent';
import { cropSourceOf } from './continentCommand';
import { refineContinent } from './continentRefine';

export interface ContinentRefineParams {
  /** Strength of the coast noise (0.5 to 2). */
  roughness: number;
}

/** Id recorded on a map whose crop was refined; a refined map is not refined again. */
export const CONTINENT_REFINE_ID = 'continent-refine';

/** The continent's own scale: continent cells per world cell, from the crop's recorded density. */
function scaleOf(doc: MapDoc): number {
  const density = Number(doc.generator?.params?.density);
  return Math.sqrt(density > 0 ? density : DEFAULT_CONTINENT_DENSITY);
}

/**
 * Noise refinement of a cropped continent map (ticket 52), as a generator with preview, re-roll
 * and one undoable accept. It reads the map's own crop (ticket 51), so the seed alone decides the
 * result. The copied burg markers stay exactly as they are.
 */
export const continentRefineGenerator: Generator<ContinentRefineParams, PlainOutput> = {
  id: CONTINENT_REFINE_ID,
  mapKinds: ['continent'],
  nameKey: 'generators.continent.name',
  paramsSchema: [
    {
      key: 'roughness',
      labelKey: 'generators.continent.roughness',
      type: 'number',
      min: 0.5,
      max: 2,
      step: 0.1,
    },
  ],
  defaults: { roughness: 1 },
  run: ({ rng, params, map }) => {
    if (map.generator?.id === 'continent-features')
      throw new ProjectError(t('generators.continent.featuresFirst'));
    if (map.generator?.id === CONTINENT_REFINE_ID)
      throw new ProjectError(t('generators.continent.refined'));
    const src = cropSourceOf(map);
    const roughness = Math.min(2, Math.max(0.5, Number(params.roughness) || 1));
    const world = refineContinent(
      {
        terrain: src.terrain,
        coasts: src.coasts,
        lakes: src.lakes,
        rivers: src.rivers,
        borders: src.borders,
        roads: src.roads,
        labels: src.labels,
        protect: src.markers.map((m) => m.pos),
      },
      { scale: scaleOf(map), seed: `continent-${rng.int(0, 2 ** 31 - 1)}`, roughness },
    );
    return { world };
  },
  toCommand: (out, target: GeneratorTarget): Command => {
    if (!out.world) throw new ProjectError(t('generators.continent.refined'));
    const inner = worldDataCommand(target, out.world);
    const { doc, session } = target;
    let before: Marker[] = [];
    let after: Marker[] = [];
    // The fill replaces generated burg markers (the world has none here): keep the copies as they were.
    const keep: Command = {
      label: inner.label,
      do() {
        before = doc.markers;
        inner.do();
        after = doc.markers;
        doc.markers = before;
        session.markDirty(doc.id);
      },
      undo() {
        doc.markers = after;
        inner.undo();
      },
    };
    return composeCommands(t('generators.history.accept'), [keep]);
  },
  preview: (out) => (out.world ? worldPreviewLayers(out.world) : []),
};

registerGenerator(continentRefineGenerator);
