# 27: Asset coverage / gap-analysis report

Status: done
Depends on: 26

## Goal
A command reports which biomes, settlement types and building/site types from the v1 coverage checklist are still missing assets, so the human can decide how to spend the remaining $25.

## Acceptance criteria
- [x] `npm run asset-coverage` reads all shipped manifests and prints (and writes `docs/asset-coverage.md`) a table against spec §4.4:
  - per biome (9): ground textures count (≥ 1 needed), nature props count (5–15 needed), world/continent symbol present
  - per settlement type (hamlet, village, town, city, capital, port, fortress/castle): symbol present, wall/gate pieces, roof styles
  - per building/site (house, tavern/inn, shop/smithy, temple, keep hall, dungeon, cave, forest clearing, road, ruins, camp): furniture/props per room type, floor and wall textures
  Each row is marked OK / MISSING.
- [x] The required counts and tags live in one config file (`content/coverage.json`), not hard-coded.
- [x] Vitest: the coverage calculation on a fixture library.

## Notes
- Spec: §4.3 (gap analysis at the end of Phase 2), §4.4 coverage checklist.
- **Human task after this ticket:** decide on the $25 2MT purchase or other sources. The implementer does not buy anything.
