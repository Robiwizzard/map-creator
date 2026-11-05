# 63: User documentation + release walkthrough

Status: todo
Depends on: 62

## Goal
A new user can install the app, build a world down to a tavern, export to Obsidian, and find out what they may do with exported maps, all from the shipped docs.

## Acceptance criteria
- [ ] `docs/user/` contains, and the app links from Help:
  - `getting-started.md`: install, new project, world → continent → settlement → tavern, View mode, export to Obsidian/Quartz
  - `generators.md`: each generator, its parameters, re-roll/accept, "accepted data is never regenerated", lazy buildings, size rule, parent-changed badge
  - `importing-assets.md`: BYO import, manifest fields, why some packs are bring-your-own only
  - `licensing-exported-maps.md`: CC BY-NC means exports are non-commercial; credits are added automatically; the commercial-safe filter; BYO asset licenses are the user's responsibility
- [ ] Help opens these docs (bundled; rendered in-app or opened in the browser).
- [ ] `docs/checks/release-walkthrough.md`: a scripted walkthrough of the Phase 11 done-when (install → world down to tavern → export → find licensing info), with a results table filled in once before release.

## Notes
- Spec: Phase 11 "User documentation: getting started, generators, importing assets, licensing of exported maps", done-when.
- Final release still depends on the human open checks in §8 (README).
