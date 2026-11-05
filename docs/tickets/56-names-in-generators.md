# 56: Wire names and cultures into every generator

Status: todo
Depends on: 55

## Goal
Every generator names what it creates using the culture of the region, and changing a region's culture changes the naming style of new names.

## Acceptance criteria
- [ ] World (47): states, provinces, burgs, rivers and seas are named by culture (replacing placeholders). Continent (53): local features. Settlement (39–40): settlement name, wards, landmarks (temples, plazas), notable buildings (taverns, shops) on lots. Village (34) and building (32): tavern/shop names on lazy markers and as map names. Dungeon/cave (43–44): map names.
- [ ] Culture resolution: a map or region has `culture`. Children inherit their parent's culture at creation (stored on the child, no auto-change later). World cultures come from the FMG culture per cell.
- [ ] A "Change culture" action on a region (world culture area, continent, settlement map) changes `culture`. A "Rename with new culture" button regenerates only names (an explicit user action, undoable). Existing data is never renamed automatically.
- [ ] Vitest: generating the same settlement with culture A vs culture B yields names whose bigram profile matches A vs B; a child map created under a culture-B parent gets culture B.

## Notes
- Spec: Phase 8 done-when ("each generator can name what it creates; switching a region's culture changes the naming style").
- Respect §1: accepted data is not regenerated automatically. Renaming is an explicit, undoable user action.
