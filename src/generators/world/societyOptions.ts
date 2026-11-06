// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// default values from src/model/options/options-model.ts (generation.cultures, generation.states,
// generation.burgs, generation.provinces), commit 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: a plain interface instead of the global options object.

export interface WorldSocietyOptions {
  /** Most cultures to place. */
  culturesLimit: number;
  /** Most states (= capitals) to place. */
  statesLimit: number;
  /** Number of towns besides the capitals; 0 means "auto" from the number of populated cells. */
  townsLimit: number;
  /** Variety of culture and state expansionism, and growth multiplier of both. */
  sizeVariety: number;
  growthRate: number;
  /** Provinces per state burg, in percent. */
  provincesRatio: number;
}

export const DEFAULT_SOCIETY: WorldSocietyOptions = {
  culturesLimit: 12,
  statesLimit: 18,
  townsLimit: 0,
  sizeVariety: 4,
  growthRate: 1,
  provincesRatio: 20,
};
