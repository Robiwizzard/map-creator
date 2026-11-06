// Not ported: glue that runs the world steps in order (Azgaar's generation order: heightmap,
// features, temperature, precipitation, rivers, biomes).
import { assignBiomes } from './biomes';
import { markupFeatures } from './features';
import { generateGrid } from './grid';
import { generateWorldData } from './heightmap';
import type { HeightmapTemplateId } from './heightmapTemplates';
import { DEFAULT_CLIMATE, type WorldClimateOptions } from './options';
import { generatePrecipitation } from './precipitation';
import { generateRivers } from './rivers';
import { generateTemperature } from './temperature';
import type { WorldBiomeData, WorldClimateData, WorldData, WorldFeaturesData } from './types';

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
export function generateWorld(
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
