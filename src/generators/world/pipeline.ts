// Not ported: glue that runs the world steps in order (Azgaar's generation order: heightmap,
// features, temperature, precipitation, rivers, biomes, then population, cultures, burgs, states,
// routes, burg population, provinces, labels).
import { assignBiomes } from './biomes';
import { assignSizes, burgPopulation, placeBurgs } from './burgs';
import { generateCultures } from './cultures';
import { markupFeatures } from './features';
import { generateGrid } from './grid';
import { generateWorldData } from './heightmap';
import { placeLabels } from './labels';
import type { HeightmapTemplateId } from './heightmapTemplates';
import { DEFAULT_CLIMATE, type WorldClimateOptions } from './options';
import { waterName } from './placeholderNames';
import { generatePrecipitation } from './precipitation';
import { rankCells } from './population';
import { generateProvinces } from './provinces';
import { generateRivers } from './rivers';
import { generateRoutes, routeConnectivity } from './routes';
import { createRng } from '../rng';
import { DEFAULT_SOCIETY, type WorldSocietyOptions } from './societyOptions';
import { generateStates } from './states';
import { generateTemperature } from './temperature';
import type {
  WorldBiomeData,
  WorldClimateData,
  WorldData,
  WorldFeaturesData,
  WorldSocietyData,
} from './types';

/** Features, temperature and precipitation for a heightmapped world. */
export function addClimate(
  data: WorldData,
  options: WorldClimateOptions = DEFAULT_CLIMATE,
): WorldClimateData {
  const withFeatures: WorldFeaturesData = markupFeatures(data);
  const temp = generateTemperature(withFeatures, options);
  const prec = generatePrecipitation(withFeatures, temp, options);
  return { ...withFeatures, temp, prec };
}

/** A whole physical world from a seed: grid, heightmap, features, climate, rivers, biomes. */
export function generatePhysicalWorld(
  seed: string,
  template: HeightmapTemplateId,
  cellsDesired: number,
  width: number,
  height: number,
  options: WorldClimateOptions = DEFAULT_CLIMATE,
): WorldBiomeData {
  const grid = generateGrid(seed, cellsDesired, width, height);
  const base = generateWorldData(grid, template, seed);
  return assignBiomes(generateRivers(addClimate(base, options), options));
}

/** Everything `generateWorld` can be told; every field has a default. */
export interface WorldOptions {
  template: HeightmapTemplateId;
  /** Roughly this many Voronoi cells. */
  cellsDesired: number;
  width: number;
  height: number;
  climate: WorldClimateOptions;
  society: WorldSocietyOptions;
}

export const DEFAULT_WORLD_OPTIONS: WorldOptions = {
  template: 'continents',
  cellsDesired: 10000,
  width: 1920,
  height: 1080,
  climate: DEFAULT_CLIMATE,
  society: DEFAULT_SOCIETY,
};

/** Cultures, burgs, states, routes, provinces and labels on top of a physical world. */
export function addSociety(
  data: WorldBiomeData,
  seed: string,
  options: WorldSocietyOptions = DEFAULT_SOCIETY,
): WorldSocietyData {
  const ranking = rankCells(data);
  const { cultures, cultureIds } = generateCultures(
    data,
    ranking,
    options,
    createRng(`${seed}/cultures`),
  );
  const placed = placeBurgs(data, ranking, cultureIds, options, createRng(`${seed}/burgs`));
  const { burgs, burgIds } = placed;
  const { states, stateIds } = generateStates(
    data,
    ranking,
    cultures,
    cultureIds,
    burgs,
    burgIds,
    options,
    createRng(`${seed}/states`),
  );
  const routes = generateRoutes(data, burgs, burgIds);

  const connectivity = routeConnectivity(routes, data.heights.length);
  const popRng = createRng(`${seed}/population`);
  const populations: number[] = [0];
  for (const burg of burgs) {
    if (burg.i) {
      populations[burg.i] = burgPopulation(
        burg,
        ranking.suitability,
        connectivity[burg.cell],
        popRng,
      );
    }
  }
  assignSizes(burgs, populations);

  const { provinces, provinceIds } = generateProvinces(
    data,
    states,
    stateIds,
    burgs,
    burgIds,
    options,
    createRng(`${seed}/provinces`),
  );
  const labels = placeLabels(data, states, stateIds, provinces, provinceIds, (f) =>
    waterName(f.type === 'lake' ? 'lake' : 'ocean', f.i),
  );
  return {
    ...data,
    area: ranking.area,
    suitability: ranking.suitability,
    population: ranking.population,
    harbor: ranking.harbor,
    cultureIds,
    cultures,
    burgIds,
    burgs,
    stateIds,
    states,
    provinceIds,
    provinces,
    routes,
    labels,
  };
}

/** A whole world from a seed: physical geography and human geography. */
export function generateWorld(seed: string, options: Partial<WorldOptions> = {}): WorldSocietyData {
  const o = { ...DEFAULT_WORLD_OPTIONS, ...options };
  const physical = generatePhysicalWorld(
    seed,
    o.template,
    o.cellsDesired,
    o.width,
    o.height,
    o.climate,
  );
  return addSociety(physical, seed, o.society);
}
