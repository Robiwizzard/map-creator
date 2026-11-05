# 26: In-app credits screen + correct credits in exports for mixed assets

Status: done
Depends on: 25

## Goal
A credits screen lists every shipped asset grouped by author and license. Exports of maps that mix asset sources produce correct credits and the NC notice.

## Acceptance criteria
- [x] The Help → Credits screen lists all shipped packs, grouped by author then license, with source links, asset counts, and an expandable asset list. It also shows third-party code notices (placeholder section; the Azgaar MIT notice is added in ticket 45).
- [x] The credits screen content is generated from manifests at runtime. No hand-maintained list.
- [x] A Vitest test builds a map with assets from at least four packs (CC0, CC BY, CC BY-NC, BYO `user-supplied`) and checks that the exported note's credits list every author with the correct license, that the NC notice is present, and that BYO assets are credited with their user-entered author.
- [x] A test asserts that every shipped manifest entry appears on the credits screen data.

## Notes
- Spec: Phase 2 "Credits screen in the app (all shipped assets, grouped by author and license)", Phase 2 done-when, §4.1.
- Reuses `collectCredits`/`formatCredits` from ticket 16.

- Carry-over from ticket 25 review: the "Commercial-safe only" toggle (`project.commercialSafeOnly`, `isCommercialSafe` in src/assets/browse.ts) only filters the asset browser. Apply it here, too, to the other asset pickers: floor-fill options, wall-texture picker and marker-icon list in src/app/App.tsx. Also clear a picked asset (`pickedId`) when it is hidden by the toggle or filters, and remove the now-unused `searchAssets` in src/assets/library.ts.
