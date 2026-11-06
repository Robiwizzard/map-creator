// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// default values from src/model/options/options-model.ts (getDefaultOptions: climate, coordinates,
// height exponent, resolveDepressionsSteps, lakeElevationLimit), commit
// 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: a plain interface instead of the global options object.

/** Climate and hydrology settings; the defaults are Azgaar's defaults for a whole-world map. */
export interface WorldClimateOptions {
  /** Sea-level temperature (deg C) at the equator and at each pole. */
  temperatureEquator: number;
  temperatureNorthPole: number;
  temperatureSouthPole: number;
  /** Precipitation in percent of normal. */
  precipitation: number;
  /** Wind direction in degrees for the six 30-degree latitude tiers, north to south. */
  winds: readonly number[];
  /** Latitude of the top map edge and the latitude span of the map. */
  latN: number;
  latT: number;
  /** Exponent that turns a 0-100 height into metres. */
  heightExponent: number;
  /** Iteration cap of the depression filling (Azgaar's older default; 250 leaves deep basins unfilled). */
  resolveDepressionsSteps: number;
  /** How far above a lake's surface its outlet may lie and still count as open. */
  lakeElevationLimit: number;
}

export const DEFAULT_CLIMATE: WorldClimateOptions = {
  temperatureEquator: 27,
  temperatureNorthPole: -30,
  temperatureSouthPole: -15,
  precipitation: 100,
  winds: [225, 45, 225, 315, 135, 315],
  latN: 90,
  latT: 180,
  heightExponent: 2,
  resolveDepressionsSteps: 1000,
  lakeElevationLimit: 20,
};
