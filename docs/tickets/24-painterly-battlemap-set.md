# 24: Painterly battlemap asset set + px-per-cell normalisation

Status: done
Depends on: 23

## Goal
Battlemaps can use a shipped painterly set (2-Minute Tabletop core plus CC BY gap fillers), normalised to one px-per-cell, with floor/wall textures and furniture/props tagged for later generators.

## Acceptance criteria
- [x] `npm run normalize-assets -- <pack>` rescales a pack's images to the target `pxPerCell` (default 70; decide per the 2MT source resolution and record it in `docs/decisions.md`) and updates manifest `pxPerCell` and `footprint`.
- [ ] Packs under `content/`: `2mt-core` (CC BY-NC 4.0, author "2-Minute Tabletop") and one folder per CC BY gap-filler source (license verified, attribution text in the pack license file). **Deferred by the human's decision:** `2mt-core` is not bought, so it is not built yet (see docs/decisions.md). No gap-filler source could be used (docs/licenses/unclear.md); the self-made CC0 `painterly-placeholder` pack stands in. Not ticked.
- [x] Manifest entries are tagged with room-type tags used by the furnishing generator (`tavern, bedroom, smithy, temple, kitchen, storage, hall`), function tags (`table, chair, bed, bar, counter, shelf, barrel, crate, hearth, altar, anvil, …`), `variants` for alternates, and `biomes` for nature props.
- [x] Floor (`category: floor`) and wall (`category: wall`) textures exist (placeholder pack). Walls from ticket 10 can choose a wall-texture style.
- [x] `npm run validate-assets` passes.

## Notes
- Spec: §1 Style (painterly battlemaps, 2MT core, CC BY-NC), Phase 2 painterly set, §4.2, §4.3 budget.
- **Human input needed:** buying the 2MT Furniture Map Assets Pack ($5) and placing the files in a staging folder. The implementer builds the pipeline and manifests from what is supplied. The remaining $25 is decided after ticket 27.
- Commercial-safe filtering of NC assets is ticket 25.
