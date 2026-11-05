# 04: Undo/redo per map, autosave, snapshot button

Status: done
Depends on: 03

## Goal
Every edit to a map goes through a command, can be undone and redone per map, is autosaved, and the user can take timestamped snapshots.

## Acceptance criteria
- [x] `src/model/commands.ts` provides a `Command` interface (`do`, `undo`, `label`) and a per-map `History` with undo/redo stacks. Ctrl+Z / Ctrl+Y (and Ctrl+Shift+Z) work on the active map only.
- [x] Switching maps keeps each map's own history. Undo on map B never changes map A.
- [x] Autosave writes dirty maps about 2 s after the last change (debounced) and on app close. A "saved/unsaved" indicator is visible.
- [x] The "Snapshot" button copies `project.json` and `maps/` into `snapshots/<YYYY-MM-DD_HH-mm-ss>/`.
- [x] Vitest: a sequence of commands followed by undo-all returns a deep-equal original map; redo restores the final state; a new command after undo clears the redo stack.
- [x] Map rename and create from ticket 03 run through commands (project-level history is fine for tree operations).

## Notes
- Spec: Phase 1 "Undo/redo per map (command pattern), autosave, snapshot button", §2.2 `snapshots/`.
- Decisions (ticket author): history is in memory only (not persisted) and capped at 200 entries per map. Autosave debounce is 2 s.
- All later editing tools (tickets 07–15 and beyond) must mutate map data only through commands.
