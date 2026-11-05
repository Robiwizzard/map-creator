# 53: Continent: local features that drill down to generated maps

Status: todo
Depends on: 52

## Goal
The continent generator adds local features (villages, minor roads, forests, ruins, caves, camps). Each is a marker that drills down to a generated settlement map or battlemap.

## Acceptance criteria
- [ ] Local feature placement (seeded, biome-aware):
  - villages/hamlets (with size), connected by minor roads to each other and to world routes
  - forests (symbol clusters on forest biomes)
  - ruins, caves (in hills/mountains), camps
- [ ] Every feature except forest symbol clusters gets a lazy marker (ticket 35 mechanism) with a generator choice:
  - village/hamlet/town → size rule (ticket 41): settlement generator (39–40) or village battlemap (34)
  - cave → cave generator (44)
  - ruins → dungeon generator (43) with theme `ruin`
  - camp → outdoor scatter (31) on a small battlemap with tents/campfire tags
  - forest clearing (optional marker on forests) → outdoor scatter with clearing
  Biome passes through to the child generator.
- [ ] Vitest acceptance: for a generated continent, every lazy marker resolves (simulated click in View mode) to a new child map of the expected kind, with accepted generator data; none are left with `target: null` after clicking.
- [ ] Hand-placed markers on the continent can choose the same feature generators.

## Notes
- Spec: Phase 7 "Add local features: villages, minor roads, forests, ruins, caves, camps — each as a marker to a settlement map or a battlemap (size rule)", done-when ("every new local feature drills down to a generated settlement or battlemap").
