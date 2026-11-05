# 03: Map tree sidebar (create / rename / delete / parent links)

Status: todo
Depends on: 02

## Goal
A project sidebar shows the tree of maps. The user can create, rename and delete maps of any kind, set their parent, and open any map in the canvas.

## Acceptance criteria
- [ ] The sidebar renders the map tree from `project.json` (by `parent`), with an icon per kind (world, continent, settlement, battlemap).
- [ ] "New map" (context menu on a node, or a toolbar button) asks for name and kind, creates the map file under `maps/` and links it as a child of the selected map.
- [ ] Rename updates the display name. The id and file name stay stable.
- [ ] Delete asks for confirmation and removes the map file and its entry. Child maps are re-parented to the deleted map's parent. Markers whose `target` pointed to the deleted map get `target: null`. The root map cannot be deleted.
- [ ] Clicking a node opens that map in the editor canvas.
- [ ] Vitest tests for the pure tree operations (`addMap`, `renameMap`, `deleteMap` with re-parenting and marker un-linking) pass.

## Notes
- Spec: §1 Linking ("Any map can link to child maps"), Phase 1 "Map tree".
- Ids are slugs generated from the name plus a short suffix on collision. They never change after creation (export file names depend on them; see ticket 59).
- Any kind may be the child of any kind. Do not enforce a scale hierarchy.
- Put tree operations in `src/model/tree.ts` and UI in `src/app/`.
