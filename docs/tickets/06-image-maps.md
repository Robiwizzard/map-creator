# 06: Image maps (PNG background for world / continent / settlement)

Status: done
Depends on: 05

## Goal
Any map can use an imported PNG/JPG (for example an Azgaar export) as its background, so drill-down works before the generators exist.

## Acceptance criteria
- [x] The "Import background image" command on a map copies the chosen file into `assets/backgrounds/` and stores `background: { file, widthCells, heightCells }` in the map file.
- [x] The image renders under all layers at the correct scale. Changing `widthCells` (in map settings) rescales it, with aspect ratio preserved.
- [x] Reopening the project shows the same background.
- [x] Missing image files show a placeholder and a warning, not a crash.
- [x] Vitest: background import/scale is a command and can be undone.

## Notes
- Spec: Phase 1 "Image maps for other scales (temporary)", §7 Risks (image import keeps the world scale usable).
- Works for every kind, including battlemaps (useful for pre-made battlemap art), though it is mainly meant for world/continent/settlement.
- Store paths relative to the project folder.
