# 08: Levels inside a battlemap

Status: done
Depends on: 07

## Goal
A battlemap can have several levels (building floors). The user can add, rename, reorder, delete and switch levels.

## Acceptance criteria
- [x] The level switcher (tabs or dropdown) is shown for battlemaps. "Add level" creates a level with the base layers from ticket 07.
- [x] Rename, reorder (above/below) and delete (with confirmation, and not the last level) work and are undoable.
- [x] Only the active level is drawn and edited. An optional "show level below at 30 % opacity" toggle is shown.
- [x] Levels persist through save/reopen.
- [x] Vitest: add/delete/reorder level commands, including undo.

## Notes
- Spec: §1 Linking ("building floors are **levels** inside one battlemap"), Phase 1 "levels", Phase 1 done-when (tavern with two levels).
- Level ids are stable slugs (`ground`, `upper-1`, `cellar`, …). Markers can later target `mapId#levelId` (see ticket 33 for stairs).
