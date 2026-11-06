import { composeCommands } from '../../model/commands';
import { setGridCommand } from '../../model/mapActions';
import { DEFAULT_GRID, WORLD_DEFAULT_GRID } from '../../model/projectIO';
import { t } from '../../i18n';
import {
  plainDataCommand,
  plainPreviewLayers,
  registerGenerator,
  type Generator,
  type PlainOutput,
} from '../framework';
import { HEIGHTMAP_TEMPLATE_IDS, type HeightmapTemplateId } from './heightmapTemplates';
import { generateWorld } from './pipeline';
import { convertWorld } from './worldModel';

/** Map sizes in world units (a map cell is 24 units, so 1920 x 1080 is 80 x 45 cells). */
export const WORLD_SIZES = {
  small: { width: 1280, height: 720 },
  medium: { width: 1920, height: 1080 },
  large: { width: 2560, height: 1440 },
} as const;
export type WorldSize = keyof typeof WORLD_SIZES;

export interface WorldParams {
  template: HeightmapTemplateId;
  /** Roughly this many Voronoi cells. */
  cellsDesired: number;
  size: WorldSize;
}

export const worldGenerator: Generator<WorldParams, PlainOutput> = {
  id: 'world',
  mapKinds: ['world'],
  nameKey: 'generators.world.name',
  paramsSchema: [
    {
      key: 'template',
      labelKey: 'generators.world.template',
      type: 'select',
      options: HEIGHTMAP_TEMPLATE_IDS.map((id) => ({
        value: id,
        labelKey: `generators.world.template.${id}`,
      })),
    },
    {
      key: 'cellsDesired',
      labelKey: 'generators.world.cells',
      type: 'number',
      min: 1000,
      max: 20000,
      step: 500,
    },
    {
      key: 'size',
      labelKey: 'generators.world.size',
      type: 'select',
      options: (Object.keys(WORLD_SIZES) as WorldSize[]).map((s) => ({
        value: s,
        labelKey: `generators.world.size.${s}`,
      })),
    },
  ],
  defaults: { template: 'continents', cellsDesired: 10000, size: 'medium' },
  run: ({ rng, params }) => {
    const size = WORLD_SIZES[params.size] ?? WORLD_SIZES.medium;
    const template = HEIGHTMAP_TEMPLATE_IDS.includes(params.template)
      ? params.template
      : 'continents';
    const cellsDesired = Math.min(20000, Math.max(1000, Math.round(params.cellsDesired) || 10000));
    // The pipeline wants a seed string; the run's seed decides it, so the same seed repeats.
    const seed = `world-${rng.int(0, 2 ** 31 - 1)}`;
    const world = generateWorld(seed, { template, cellsDesired, ...size });
    return { world: convertWorld(world) };
  },
  toCommand: (out, target) => {
    const data = plainDataCommand(target, out);
    const g = target.doc.grid;
    // A world map still on the plain default grid gets the world's hex overlay, in the same undo step.
    const untouched =
      g.type === DEFAULT_GRID.type && g.size === DEFAULT_GRID.size && g.unit === DEFAULT_GRID.unit;
    return untouched
      ? composeCommands(t('generators.history.accept'), [
          data,
          setGridCommand(target.session, target.doc, {
            ...target.doc.grid,
            ...WORLD_DEFAULT_GRID,
          }),
        ])
      : data;
  },
  preview: (out, target) => plainPreviewLayers(target.doc, out),
};

registerGenerator(worldGenerator);
