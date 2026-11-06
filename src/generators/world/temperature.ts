// Ported from Azgaar's Fantasy Map Generator (MIT, see LICENSE-AZGAAR.txt):
// src/model/physical/temperature-generator.ts (compute), commit
// 83838f14f1fb0523aed0b5fbb252f4595443c7f9.
// Changes: pure function over WorldFeaturesData with explicit climate options; no logging.
import { DEFAULT_CLIMATE, type WorldClimateOptions } from './options';
import { SEA_LEVEL, type WorldFeaturesData } from './types';

/** Temperature (deg C) of every cell from its latitude row and its altitude. */
export function generateTemperature(
  data: WorldFeaturesData,
  options: WorldClimateOptions = DEFAULT_CLIMATE,
): Int8Array {
  const { grid, heights } = data;
  const { cellsX, points, height: mapHeight } = grid;
  const n = heights.length;
  const temp = new Int8Array(n);

  const equator = options.temperatureEquator;
  const tropics = [16, -20];
  const tropicalGradient = 0.15;
  const tempNorthTropic = equator - tropics[0] * tropicalGradient;
  const northernGradient = (tempNorthTropic - options.temperatureNorthPole) / (90 - tropics[0]);
  const tempSouthTropic = equator + tropics[1] * tropicalGradient;
  const southernGradient = (tempSouthTropic - options.temperatureSouthPole) / (90 + tropics[1]);

  const seaLevelTemperature = (latitude: number): number => {
    if (latitude <= 16 && latitude >= -20) return equator - Math.abs(latitude) * tropicalGradient;
    return latitude > 0
      ? tempNorthTropic - (latitude - tropics[0]) * northernGradient
      : tempSouthTropic + (latitude - tropics[1]) * southernGradient;
  };

  // 6.5 deg C colder per km of altitude
  const altitudeDrop = (h: number): number => {
    if (h < SEA_LEVEL) return 0;
    return Math.round(((h - 18) ** options.heightExponent / 1000) * 6.5);
  };

  for (let row = 0; row < n; row += cellsX) {
    const y = points[row][1];
    const latitude = options.latN - (y / mapHeight) * options.latT;
    const seaTemp = seaLevelTemperature(latitude);
    for (let cell = row; cell < row + cellsX && cell < n; cell++) {
      temp[cell] = Math.min(Math.max(seaTemp - altitudeDrop(heights[cell]), -128), 127);
    }
  }
  return temp;
}
