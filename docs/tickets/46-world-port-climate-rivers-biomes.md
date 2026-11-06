# 46: World generator port II: features, lakes, temperature, precipitation, rivers, biomes

Status: done
Depends on: 45

## Goal
The world pipeline adds the physical geography: land/ocean features, lakes, temperature, precipitation, rivers and biomes.

## Acceptance criteria
- [x] The FMG steps are ported: markup features (oceans, islands, lakes), coastline/distance field, temperature, precipitation (winds), depression filling + lakes, river generation (flux, river paths, widths), biome assignment (biome matrix). Each step is a pure function on `WorldData`.
- [x] FMG biomes are mapped to this app's biome vocabulary (ticket 23: `temperate-forest, grassland, hills-mountains, desert, swamp, tundra-snow, jungle, coast-sea, volcanic`) in one mapping table.
- [x] (met with a recorded exception, needs human approval: rivers may also leave the map edge, see docs/decisions.md) Vitest: rivers flow monotonically downhill (or through lakes) and end in ocean or lake; every land cell has a biome; the same seed gives identical output.
- [x] The MIT headers from ticket 45 are on all ported files.

## Notes
- Spec: Phase 6 port list "lakes, temperature, precipitation, rivers, biomes".
- Rendering comes in ticket 48. Debug output (e.g. a dev route drawing cells by biome colour) is welcome but optional.
