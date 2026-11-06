# Third-party code

Code that ships inside the app. Assets are listed on the credits screen from their manifests.
The same notices appear on the credits screen (`CODE_NOTICES` in `src/assets/creditsScreen.ts`).

## Azgaar's Fantasy Map Generator (MIT)

- Source: https://github.com/Azgaar/Fantasy-Map-Generator, commit `83838f14f1fb0523aed0b5fbb252f4595443c7f9`.
- License: MIT, Copyright 2017-2024 Max Haniyeu (Azgaar). Full text: `src/generators/world/LICENSE-AZGAAR.txt`.
- Ported to TypeScript in `src/generators/world/` (ticket 45): grid placement (`src/model/graph/lattice.ts`, `grid-generator.ts`), Voronoi (`voronoi.ts`), heightmap templates (`src/data/heightmap-templates.ts`) and heightmap steps (`src/model/physical/heightmap-generator.ts`, `getNumberInRange` from `src/utils/probability-utils.ts`). Each ported file names its source in its header.
- Ticket 46 ports, same commit, in `src/generators/world/`: `features.ts` (`src/model/physical/features-generator.ts`, shoreline and lake height from `lakes.ts`), `temperature.ts` (`temperature-generator.ts`), `precipitation.ts` (`precipitation-generator.ts`), `rivers.ts` (`river-generator.ts`, plus `lakes.ts` climate data, closed-lake detection and cleanup), `biomes.ts` (`biomes-generator.ts`), `options.ts` (default values from `src/model/options/options-model.ts`). No name lists were copied.
- Ticket 47 ports, same commit, in `src/generators/world/`: `population.ts` (`population-generator.ts`, biome tables from `biomes-generator.ts`), `cultures.ts` (`cultures-generator.ts`), `burgs.ts` (`burgs-generator.ts`), `states.ts` (`states-generator.ts`), `provinces.ts` (`provinces-generator.ts`), `routes.ts` (`routes-generator.ts`, `findPath` from `path-utils.ts`), `labels.ts` (replaces `getPolesOfInaccessibility`, no polylabel), `societyOptions.ts` (`options-model.ts`). No name lists, culture sets or name bases were copied; no new dependencies.

## d3-delaunay 6.0.6 (ISC)

- Source: https://github.com/d3/d3-delaunay, npm package `d3-delaunay`.
- License field in `package.json`: ISC, Copyright 2018-2026 Observable, Inc. and 2021 Mapbox. Full text: `src/generators/world/LICENSE-D3-DELAUNAY.txt`.
- Used for the Delaunay triangulation behind the Voronoi cells. It depends on `delaunator` and, through it, `robust-predicates` (both below).

## delaunator 5.1.0 (ISC)

- Source: https://github.com/mapbox/delaunator, npm package `delaunator`, imported by `d3-delaunay`.
- License: ISC, Copyright (c) 2026, Mapbox. Full text: `src/generators/world/LICENSE-DELAUNATOR.txt`.

## robust-predicates 3.0.3 (Unlicense)

- Source: https://github.com/mourner/robust-predicates, npm package `robust-predicates`, imported by `delaunator`.
- License: Unlicense (public domain dedication), so no notice is required; named here for completeness.
