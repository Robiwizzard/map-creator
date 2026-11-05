# 26: In-app credits screen + correct credits in exports for mixed assets

Status: todo
Depends on: 25

## Goal
A credits screen lists every shipped asset grouped by author and license. Exports of maps that mix asset sources produce correct credits and the NC notice.

## Acceptance criteria
- [ ] The Help → Credits screen lists all shipped packs, grouped by author then license, with source links, asset counts, and an expandable asset list. It also shows third-party code notices (placeholder section; the Azgaar MIT notice is added in ticket 45).
- [ ] The credits screen content is generated from manifests at runtime. No hand-maintained list.
- [ ] A Vitest test builds a map with assets from at least four packs (CC0, CC BY, CC BY-NC, BYO `user-supplied`) and checks that the exported note's credits list every author with the correct license, that the NC notice is present, and that BYO assets are credited with their user-entered author.
- [ ] A test asserts that every shipped manifest entry appears on the credits screen data.

## Notes
- Spec: Phase 2 "Credits screen in the app (all shipped assets, grouped by author and license)", Phase 2 done-when, §4.1.
- Reuses `collectCredits`/`formatCredits` from ticket 16.
