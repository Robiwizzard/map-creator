// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/physical/biomes-generator.ts (biomesMatrix, define, getId, isWetland), commit
// 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function over WorldRiversData; Azgaar's 13 biome ids are mapped onto this app's
// biome vocabulary in one table (FMG_TO_APP_BIOME); the biome editing helpers, names, colours,
// habitability and icon weights are left out.
import { SEA_LEVEL, type WorldBiomeData, type WorldRiversData } from './types';

/** The app's biome vocabulary (ticket 23). `WorldBiomeData.biome` holds indices into this list. */
export const WORLD_BIOMES = [
  'temperate-forest',
  'grassland',
  'hills-mountains',
  'desert',
  'swamp',
  'tundra-snow',
  'jungle',
  'coast-sea',
  'volcanic',
] as const;

export type WorldBiome = (typeof WORLD_BIOMES)[number];

/** Index of an app biome name in WORLD_BIOMES. */
export const biomeIndex = (name: WorldBiome): number => WORLD_BIOMES.indexOf(name);

/**
 * The one mapping table: Azgaar's biome id (index) -> app biome.
 * 0 Marine, 1 Hot desert, 2 Cold desert, 3 Savanna, 4 Grassland, 5 Tropical seasonal forest,
 * 6 Temperate deciduous forest, 7 Tropical rainforest, 8 Temperate rainforest, 9 Taiga, 10 Tundra,
 * 11 Glacier, 12 Wetland.
 */
export const FMG_TO_APP_BIOME: readonly WorldBiome[] = [
  'coast-sea',
  'desert',
  'desert',
  'grassland',
  'grassland',
  'jungle',
  'temperate-forest',
  'jungle',
  'temperate-forest',
  'temperate-forest',
  'tundra-snow',
  'tundra-snow',
  'swamp',
];

/** Azgaar has no relief biomes. Tall land becomes hills-mountains (glaciers stay snow) and peaks volcanic. */
export const HILLS_MOUNTAINS_MIN_HEIGHT = 60;
export const VOLCANIC_MIN_HEIGHT = 90;
const FMG_GLACIER = 11;

// hot <-> cold [>19 C; <-4 C]; dry <-> wet
const BIOMES_MATRIX = [
  [1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 10],
  [3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 9, 9, 9, 9, 10, 10, 10],
  [5, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 9, 9, 9, 9, 9, 10, 10, 10],
  [5, 6, 6, 6, 6, 6, 6, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 9, 9, 9, 9, 9, 9, 10, 10, 10],
  [7, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 9, 9, 9, 9, 9, 9, 9, 10, 10],
];

function isWetland(moisture: number, temperature: number, height: number): boolean {
  if (temperature <= -2) return false;
  if (moisture > 40 && height < 25) return true; // near coast
  if (moisture > 24 && height > 24 && height < 60) return true; // off coast
  return false;
}

/** Azgaar's biome id for a cell. */
export function fmgBiomeId(
  moisture: number,
  temperature: number,
  height: number,
  hasRiver: boolean,
): number {
  if (height < SEA_LEVEL) return 0;
  if (temperature < -5) return FMG_GLACIER;
  if (temperature >= 25 && !hasRiver && moisture < 8) return 1;
  if (isWetland(moisture, temperature, height)) return 12;
  const moistureBand = Math.min((moisture / 5) | 0, 4);
  const temperatureBand = Math.min(Math.max(20 - temperature, 0), 25);
  return BIOMES_MATRIX[moistureBand][temperatureBand];
}

/** The app biome for an Azgaar biome id at a given height. */
export function appBiome(fmgId: number, height: number): WorldBiome {
  if (fmgId === 0) return 'coast-sea';
  if (height >= VOLCANIC_MIN_HEIGHT) return 'volcanic';
  if (height >= HILLS_MOUNTAINS_MIN_HEIGHT && fmgId !== FMG_GLACIER) return 'hills-mountains';
  return FMG_TO_APP_BIOME[fmgId];
}

/** Assign a biome to every cell: water is coast-sea, land comes from moisture and temperature. */
export function assignBiomes(data: WorldRiversData): WorldBiomeData {
  const { heights, temp, prec, flux, riverIds } = data;
  const neighbors = data.grid.cells.c;
  const n = heights.length;
  const fmgBiome = new Uint8Array(n);
  const biome = new Uint8Array(n);

  const moistureOf = (cell: number): number => {
    let moisture = prec[cell];
    if (riverIds[cell]) moisture += Math.max(flux[cell] / 10, 2);
    const around = neighbors[cell]
      .filter((nb) => heights[nb] >= SEA_LEVEL)
      .map((nb) => prec[nb])
      .concat([moisture]);
    return Math.round(4 + around.reduce((a, b) => a + b, 0) / around.length);
  };

  for (let cell = 0; cell < n; cell++) {
    const height = heights[cell];
    const moisture = height < SEA_LEVEL ? 0 : moistureOf(cell);
    const id = fmgBiomeId(moisture, temp[cell], height, Boolean(riverIds[cell]));
    fmgBiome[cell] = id;
    biome[cell] = biomeIndex(appBiome(id, height));
  }
  return { ...data, fmgBiome, biome };
}
