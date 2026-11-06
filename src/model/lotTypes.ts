import data from './lotBuildingTypes.json';
import wardData from './wardLotDistributions.json';

/** Building types of a lot: enterable ones match src/generators/battlemap/buildingTypes.json. */
export const ENTERABLE_LOT_TYPES: readonly string[] = data.enterable;
export const NON_ENTERABLE_LOT_TYPES: readonly string[] = data.nonEnterable;
export const LOT_BUILDING_TYPES: readonly string[] = [...data.enterable, ...data.nonEnterable];
export const DEFAULT_LOT_TYPE = 'house';

/** Lot shape and building-type weights per ward type (data file). */
export interface WardLotProfile {
  /** Target frontage and depth of a lot, in cells. */
  lotWidth: number;
  lotDepth: number;
  /** Blocks larger than this (cell area) get an alley. */
  blockMax: number;
  types: Record<string, number>;
}
export const WARD_LOT_PROFILES = wardData as Record<string, WardLotProfile>;
