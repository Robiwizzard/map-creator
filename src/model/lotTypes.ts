import data from './lotBuildingTypes.json';

/** Building types of a lot: enterable ones match src/generators/battlemap/buildingTypes.json. */
export const ENTERABLE_LOT_TYPES: readonly string[] = data.enterable;
export const NON_ENTERABLE_LOT_TYPES: readonly string[] = data.nonEnterable;
export const LOT_BUILDING_TYPES: readonly string[] = [...data.enterable, ...data.nonEnterable];
export const DEFAULT_LOT_TYPE = 'house';
