# 16: "Licenses used" panel + credits text per map

Status: todo
Depends on: 15

## Goal
For the open map the user sees which licenses and authors are used by placed assets. A credits text is generated from them.

## Acceptance criteria
- [ ] `src/export/credits.ts` exports `collectCredits(map, library, { includeGm: boolean })` → list of `{ author, source, license, assetIds[] }`. It covers floor fills, objects, wall styles and any other asset references on all levels.
- [ ] `formatCredits(credits)` returns Markdown grouped by license then author, with links to sources and licenses (CC license deed URLs).
- [ ] If any credited asset is CC BY-NC, the credits text includes the notice: "This map contains CC BY-NC assets and may only be used non-commercially." (from i18n).
- [ ] The "Licenses used" panel shows the grouped list and a "Copy credits" button.
- [ ] Vitest: a map with CC0, CC BY and CC BY-NC assets produces the expected grouping and the NC notice. With `includeGm: false`, assets used only by GM-visible objects/layers are excluded.

## Notes
- Spec: Phase 1 "License tracking", §4.1 ("Exported maps containing CC BY-NC assets are non-commercial for the user; the app says so and adds credits automatically").
- The Azgaar MIT notice is not an asset credit. It is handled in tickets 45 and 62.
