# 20: Vertical slice end-to-end check (World → Settlement → Tavern)

Status: todo
Depends on: 19

## Goal
Proves the Phase 1 "Done when": a world image map, a settlement image map and a two-level tavern battlemap are linked, navigable in View mode and exported, and drill-down works in Obsidian and quartz-leaflet with GM content absent.

## Acceptance criteria
- [ ] An automated Vitest integration test (in-memory store) builds: World (image background) → marker → Settlement (image background) → marker → Tavern battlemap with levels `ground` and `upper-1`, floor, walls with a door, objects, one GM-only object and one GM-only marker. It then exports all three maps and asserts:
  - three notes exist; the World note links `[[Settlement]]`, and the Settlement note links `[[Tavern]]`
  - the Tavern note has two leaflet blocks (one per level)
  - no GM marker label, GM note text or GM-only asset credit appears in any exported note
- [ ] `docs/sample-project/` holds a small sample project (with placeholder images) used by the test and by manual checking.
- [ ] `docs/checks/phase1-obsidian-quartz.md` gives step-by-step manual verification: open the vault in Obsidian with the Leaflet plugin, click World → Settlement → Tavern; build the Quartz v5 test site at `D:\Projects\quartz-leaflet-testsite` with the plugin from `D:\Projects\quartz-leaflet`; confirm drill-down and that GM content is absent. Includes a results table to tick off.
- [ ] Any bugs found by the test are fixed in this ticket (or split into a new ticket if large).

## Notes
- Spec: Phase 1 "Done when".
- quartz-leaflet target: the human's plugin at `D:\Projects\quartz-leaflet` (README answered question 1).

- Carry-over from ticket 17 review: View mode hides the level switcher (it holds edit controls), so a two-level battlemap can only change level via a `mapId#levelId` marker. The Phase 1 done-when needs "Tavern battlemap with two levels, navigate it in View mode": add a read-only level picker to View mode (e.g. in src/app/ViewBar.tsx) if it is still missing.
